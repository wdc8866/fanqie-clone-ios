//! P2 request assembly, judging, and (opt-in) sending.
//!
//! Pure Rust.  `judge` is offline; `send` performs a real HTTP request and is
//! only ever called from the `p2-send` / `p2-pipeline --send` commands, which
//! additionally require `--confirm-live`.  Nothing here runs automatically.

use crate::{hex_encode, sm3_bytes};

pub const DEFAULT_BASELINE: usize = 12_900;
pub const SOTER_CONST: &str = "AAEAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
pub const DEFAULT_UA: &str = "com.dragon.read.oversea.gp/68132 (Linux; U; Android 13; zh_CN; PD1924; Build/V433IR;tt-ok/3.12.13.4-tiktok)";

#[derive(Clone, Debug)]
pub struct P2Config {
    pub url: String,
    pub argus: String,
    pub khronos: String,
    pub ladon: String,
    pub soter: String,
    pub cookie: Option<String>,
    pub ua: Option<String>,
    pub helios: Option<String>,
    pub medusa: Option<String>,
    pub gorgon: Option<String>,
    /// Extra headers (same-run request block) applied after the defaults;
    /// case-insensitive override, so exact Cookie/UA values win.
    pub extra: Vec<(String, String)>,
}

impl P2Config {
    /// Minimal set for the P2 gate: Argus + Ladon, plus Khronos/Soter and the
    /// device headers that historical accepted requests carried.
    pub fn new(url: &str, argus: &str, khronos: &str, ladon: &str) -> Self {
        Self {
            url: url.to_string(),
            argus: argus.to_string(),
            khronos: khronos.to_string(),
            ladon: ladon.to_string(),
            soter: SOTER_CONST.to_string(),
            cookie: None,
            ua: None,
            helios: None,
            medusa: None,
            gorgon: None,
            extra: Vec::new(),
        }
    }
}

#[derive(Clone, Debug)]
pub struct P2Request {
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
}

impl P2Request {
    /// HTTP/1.1 wire form (headers only; GET has no body).
    pub fn to_http_string(&self) -> String {
        let (host, target) = split_origin(&self.url);
        let mut out = format!("{} {} HTTP/1.1
", self.method, target);
        if let Some(h) = &host {
            if self.header("Host").is_none() {
                out.push_str(&format!("Host: {}
", h));
            }
        }
        for (k, v) in &self.headers {
            out.push_str(k);
            out.push_str(": ");
            out.push_str(v);
            out.push_str("
");
        }
        out.push_str("
");
        out
    }

    pub fn to_curl(&self) -> String {
        let mut out = format!("curl -sS '{}'", self.url);
        for (k, v) in &self.headers {
            out.push_str(&format!(" -H '{}: {}'", k, v));
        }
        out
    }

    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }
}

/// Build the request with the minimal P2 header set.
pub fn build(cfg: &P2Config) -> P2Request {
    let mut headers: Vec<(String, String)> = Vec::new();
    headers.push(("Accept".into(), "application/json; charset=utf-8,application/x-protobuf".into()));
    headers.push(("Accept-Encoding".into(), "gzip".into()));
    headers.push(("User-Agent".into(), cfg.ua.clone().unwrap_or_else(|| DEFAULT_UA.into())));
    if let Some(c) = &cfg.cookie {
        headers.push(("Cookie".into(), c.clone()));
    }
    headers.push(("X-Khronos".into(), cfg.khronos.clone()));
    headers.push(("X-Argus".into(), cfg.argus.clone()));
    headers.push(("X-Ladon".into(), cfg.ladon.clone()));
    headers.push(("X-Soter".into(), cfg.soter.clone()));
    // Optional extras (not needed for the P2 gate; only if explicitly supplied).
    if let Some(v) = &cfg.helios {
        headers.push(("X-Helios".into(), v.clone()));
    }
    if let Some(v) = &cfg.medusa {
        headers.push(("X-Medusa".into(), v.clone()));
    }
    if let Some(v) = &cfg.gorgon {
        headers.push(("X-Gorgon".into(), v.clone()));
    }
    for (k, v) in &cfg.extra {
        let lower = k.to_ascii_lowercase();
        if lower == "host" || lower == "content-length" || lower == "transfer-encoding" {
            continue;
        }
        if let Some(slot) = headers.iter_mut().find(|(hk, _)| hk.eq_ignore_ascii_case(k)) {
            slot.1 = v.clone();
        } else {
            headers.push((k.clone(), v.clone()));
        }
    }
    P2Request {
        method: "GET".into(),
        url: cfg.url.clone(),
        headers,
    }
}

// ---------------------------------------------------------------------------
// judging
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verdict {
    Pass,
    Ambiguous,
    RiskControl,
    SignatureFailure,
    HttpError,
    Transport,
}

impl Verdict {
    pub fn as_str(self) -> &'static str {
        match self {
            Verdict::Pass => "PASS",
            Verdict::Ambiguous => "AMBIGUOUS",
            Verdict::RiskControl => "RISK",
            Verdict::SignatureFailure => "SIGNATURE/HTTP FAIL",
            Verdict::HttpError => "HTTP ERROR",
            Verdict::Transport => "TRANSPORT ERROR",
        }
    }
}

#[derive(Clone, Debug)]
pub struct P2Outcome {
    pub verdict: Verdict,
    pub status: Option<u16>,
    pub body_len: usize,
    pub code: Option<i64>,
    pub reason: String,
    pub body_sm3: String,
}

fn extract_json_code(body: &[u8]) -> Option<i64> {
    let text = String::from_utf8_lossy(body);
    for key in ["\"code\"", "\"status_code\"", "\"err_no\""] {
        let mut from = 0;
        while let Some(rel) = text[from..].find(key) {
            let mut i = from + rel + key.len();
            let bytes = text.as_bytes();
            while i < bytes.len() && (bytes[i] as char).is_whitespace() {
                i += 1;
            }
            if i < bytes.len() && bytes[i] == b':' {
                i += 1;
                while i < bytes.len() && (bytes[i] as char).is_whitespace() {
                    i += 1;
                }
                let start = i;
                if i < bytes.len() && (bytes[i] == b'-' || bytes[i].is_ascii_digit()) {
                    i += 1;
                    while i < bytes.len() && bytes[i].is_ascii_digit() {
                        i += 1;
                    }
                    if let Ok(v) = text[start..i].parse::<i64>() {
                        return Some(v);
                    }
                }
            }
            from = from + rel + key.len();
        }
    }
    None
}

fn contains_risk(body: &[u8]) -> bool {
    let t = String::from_utf8_lossy(body).to_ascii_lowercase();
    [
        "verify", "captcha", "risk", "blocked", "风控", "频繁", "异常", "人机", "安全验证",
    ]
    .iter()
    .any(|k| t.contains(k))
}

/// Success criterion: HTTP 200, no risk markers, business code 0/absent, and a
/// body length within +/-30% of the captured 12.9KB batch_full baseline.
pub fn judge(status: u16, body: &[u8], baseline: usize) -> P2Outcome {
    let len = body.len();
    let code = extract_json_code(body);
    let risk = contains_risk(body);
    let lo = baseline.saturating_mul(7) / 10;
    let hi = baseline.saturating_mul(13) / 10;
    let (verdict, reason) = if status >= 500 {
        (Verdict::Ambiguous, format!("upstream {} (retry once)", status))
    } else if status != 200 {
        if status == 400 || status == 401 || status == 403 || status == 404 {
            (Verdict::SignatureFailure, format!("HTTP {} (signature/device likely rejected)", status))
        } else {
            (Verdict::HttpError, format!("HTTP {}", status))
        }
    } else if let Some(c) = code {
        if c != 0 {
            if risk {
                (Verdict::RiskControl, format!("200 but business code {} with risk markers", c))
            } else {
                (Verdict::SignatureFailure, format!("200 but business code {}", c))
            }
        } else if risk {
            (Verdict::RiskControl, "200 code=0 but risk markers present".into())
        } else if len >= lo && len <= hi {
            (Verdict::Pass, format!("200 code=0 body {}B within baseline window [{}, {}]", len, lo, hi))
        } else if len == 0 {
            (Verdict::SignatureFailure, "200 code=0 but empty body".into())
        } else if len < 1000 {
            (Verdict::SignatureFailure, format!("200 code=0 but body only {}B (<1KB)", len))
        } else {
            (Verdict::Ambiguous, format!("200 code=0 body {}B outside [{}, {}]", len, lo, hi))
        }
    } else if risk {
        (Verdict::RiskControl, "200 with risk markers".into())
    } else if len >= lo && len <= hi {
        (Verdict::Pass, format!("200 body {}B within baseline window [{}, {}] (no code field)", len, lo, hi))
    } else if len == 0 {
        (Verdict::SignatureFailure, "200 but empty body".into())
    } else if len < 1000 {
        (Verdict::SignatureFailure, format!("200 but body only {}B (<1KB)", len))
    } else {
        (Verdict::Ambiguous, format!("200 body {}B outside [{}, {}]", len, lo, hi))
    };
    P2Outcome {
        verdict,
        status: Some(status),
        body_len: len,
        code,
        reason,
        body_sm3: hex_encode(&sm3_bytes(body)),
    }
}

// ---------------------------------------------------------------------------
// sending
// ---------------------------------------------------------------------------

pub struct RawResponse {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

/// Perform the request.  Caller must have obtained explicit user confirmation.
pub fn send(req: &P2Request, timeout_ms: u64) -> Result<RawResponse, String> {
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_millis(timeout_ms))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| format!("client: {}", e))?;
    let method = reqwest::Method::from_bytes(req.method.as_bytes())
        .map_err(|e| format!("method: {}", e))?;
    let mut rb = client.request(method, &req.url);
    for (k, v) in &req.headers {
        rb = rb.header(k, v);
    }
    let resp = rb.send().map_err(|e| format!("transport: {}", e))?;
    let status = resp.status().as_u16();
    let headers = resp
        .headers()
        .iter()
        .map(|(k, v)| (k.as_str().to_string(), v.to_str().unwrap_or("").to_string()))
        .collect();
    let body = resp.bytes().map_err(|e| format!("body: {}", e))?.to_vec();
    Ok(RawResponse { status, headers, body })
}

/// Split an absolute URL into (host, origin-form target).
pub fn split_origin(url: &str) -> (Option<String>, String) {
    for scheme in ["http://", "https://"] {
        if let Some(rest) = url.strip_prefix(scheme) {
            return match rest.find('/') {
                Some(i) => (Some(rest[..i].to_string()), rest[i..].to_string()),
                None => (Some(rest.to_string()), "/".to_string()),
            };
        }
    }
    (None, url.to_string())
}
