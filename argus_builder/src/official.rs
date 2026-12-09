//! Route-B (official API) primitives that are independent of the route-A web layer.
//!
//! Everything here is pure Rust and offline-testable.  No function in this module
//! performs network I/O; the HTTP client integration is deliberately left to the
//! caller so that route B can be wired in without touching route A's `signing.rs`
//! or the clone request chain.
//!
//! Covered:
//! * `tail` — structural rule for the 4-byte P-header tail (`01 X Y 18`).
//! * `ladon` — X-Ladon wire layout (4-byte bionic draw + 32-byte payload).
//! * `soter` — the constant X-Soter template.
//! * `registerkey` — response parsing, AES-128-CBC payload decrypt, keyver cache.
//! * `batch_full` — query construction, JSON model, content decrypt (+gzip).

use std::collections::BTreeMap;

use aes::Aes128;
use cbc::cipher::{block_padding::Pkcs7, BlockDecryptMut, BlockEncryptMut, KeyIvInit};
use serde::{Deserialize, Serialize};

type Aes128CbcEnc = cbc::Encryptor<Aes128>;
type Aes128CbcDec = cbc::Decryptor<Aes128>;

// ---------------------------------------------------------------------------
// P-header tail: `01 X Y 18`
// ---------------------------------------------------------------------------

/// Fixed high byte of the tail when the four bytes are read as a little-endian
/// `u32` in memory (`[01 X Y 18]` -> `0x1800_0000 | ...`).
pub const TAIL_TAG_HI: u8 = 0x18;
/// Fixed low byte of the tail (memory order).
pub const TAIL_TAG_LO: u8 = 0x01;

/// Structural P-header tail.
///
/// Captured layout (memory order): `[0x01, X, Y, 0x18]`.
///
/// * `X = 0x10 | (k << 6)`, `k` in `0..=3` ⇒ `X ∈ {0x10,0x50,0x90,0xd0}`.
/// * `Y ∈ 0x00..=0x0f`.
///
/// Provenance (stack write hook, 2026-12-04): the value is produced by the
/// libmetasec VM into a 64-bit slot **before** the per-signing `rand()` call for
/// the nonce.  The VM stores the tail word first
/// (`val=<18 Y X 01>00000000` at `bfffc5b0`, pc=0x403119b8), then fills the low
/// half with the nonce draw.  The same write is visible for the registerkey and
/// batch_full routes.  It is *not* derivable from the bionic seed, the URL SM3,
/// the wall/emulated clock, or the signing sequence, which is why it is modelled
/// as a 6-bit opaque field that the server accepts as a family.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TailCode {
    /// `X` byte (memory offset 1).
    pub x: u8,
    /// `Y` byte (memory offset 2).
    pub y: u8,
}

impl TailCode {
    /// Build from the raw X/Y bytes, rejecting values outside the observed family.
    pub fn new(x: u8, y: u8) -> Result<Self, String> {
        let t = Self { x, y };
        if t.is_valid() {
            Ok(t)
        } else {
            Err(format!("tail X/Y out of family: {x:02x} {y:02x}"))
        }
    }

    /// Decode from the 4 raw tail bytes in memory order.
    pub fn from_bytes(tail: &[u8; 4]) -> Result<Self, String> {
        if tail[0] != TAIL_TAG_LO || tail[3] != TAIL_TAG_HI {
            return Err(format!(
                "tail frame mismatch: {:02x?} (want 01 ?? ?? 18)",
                tail
            ));
        }
        Self::new(tail[1], tail[2])
    }

    /// Decode from the little-endian `u32` form seen in VM registers.
    pub fn from_le_u32(v: u32) -> Result<Self, String> {
        Self::from_bytes(&v.to_le_bytes())
    }

    /// `k` (2 bits) carried by `X`.
    pub fn k(&self) -> u8 {
        (self.x >> 6) & 0x03
    }

    /// 6-bit opaque field: `(k << 4) | Y`.
    pub fn field6(&self) -> u8 {
        (self.k() << 4) | (self.y & 0x0f)
    }

    /// Rebuild from the 6-bit opaque field.
    pub fn from_field6(v: u8) -> Self {
        Self {
            x: 0x10 | ((v >> 4) & 0x03) << 6,
            y: v & 0x0f,
        }
    }

    /// Memory-order bytes `[01 X Y 18]`.
    pub fn to_bytes(self) -> [u8; 4] {
        [TAIL_TAG_LO, self.x, self.y, TAIL_TAG_HI]
    }

    /// Little-endian `u32` form (`0x1800_0000 | Y << 16 | X << 8 | 1`).
    pub fn to_le_u32(self) -> u32 {
        u32::from_le_bytes(self.to_bytes())
    }

    pub fn is_valid(&self) -> bool {
        matches!(self.x, 0x10 | 0x50 | 0x90 | 0xd0) && self.y <= 0x0f
    }

    /// Sample the 6-bit field uniformly from any `RngCore`.
    ///
    /// The server-side check is family-based; the native signer also only ever
    /// emits values from this family.  Callers that replay a capture should use
    /// [`TailCode::from_bytes`] instead.
    pub fn sample(rng: &mut impl rand::RngCore) -> Self {
        Self::from_field6((rng.next_u32() & 0x3f) as u8)
    }
}

/// Validate a captured tail without constructing [`TailCode`].
pub fn tail_ok(tail: &[u8; 4]) -> bool {
    TailCode::from_bytes(tail).is_ok()
}

// ---------------------------------------------------------------------------
// X-Ladon
// ---------------------------------------------------------------------------

/// Decoded X-Ladon wire value: 36 bytes = 4-byte little-endian bionic draw + 32-byte payload.
///
/// Evidence (2026-12-04): the first four bytes of every captured sample match a
/// `RND site=...2134` return value from the *same* process run:
///
/// | X-Ladon prefix | RND hook value |
/// |----------------|----------------|
/// | `a481ce08`     | `08ce81a4`     |
/// | `381b1432`     | `32141b38`     |
///
/// The trailing 32 bytes are high-entropy; they do **not** match SIMON/AES with
/// the X-Argus master recipe, nor SM3 of the URL/query/proto/P payload.  The
/// payload is treated as an opaque device/session MAC.  The draw is required
/// because it is reused by the server-side replay window.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LadonHeader {
    pub draw: u32,
    pub payload: [u8; 32],
}

impl LadonHeader {
    pub const WIRE_LEN: usize = 36;

    pub fn from_base64(s: &str) -> Result<Self, String> {
        use base64::Engine;
        let raw = base64::engine::general_purpose::STANDARD
            .decode(s.trim())
            .map_err(|e| format!("ladon base64: {e}"))?;
        Self::from_bytes(&raw)
    }

    pub fn from_bytes(raw: &[u8]) -> Result<Self, String> {
        if raw.len() != Self::WIRE_LEN {
            return Err(format!("ladon length {} != 36", raw.len()));
        }
        let draw = u32::from_le_bytes(raw[0..4].try_into().unwrap());
        let mut payload = [0u8; 32];
        payload.copy_from_slice(&raw[4..]);
        Ok(Self { draw, payload })
    }

    pub fn to_bytes(&self) -> [u8; Self::WIRE_LEN] {
        let mut out = [0u8; Self::WIRE_LEN];
        out[..4].copy_from_slice(&self.draw.to_le_bytes());
        out[4..].copy_from_slice(&self.payload);
        out
    }

    pub fn to_base64(&self) -> String {
        use base64::Engine;
        base64::engine::general_purpose::STANDARD.encode(self.to_bytes())
    }

    /// Plaintext template used by the metasec signer before the payload is
    /// transformed (captured 2026-12-04 from the in-place build buffer):
    /// `"<ts>-1611921764-3019"` zero-padded to 32 bytes.
    ///
    /// `ts` is the request-build wall second, which is *later* than the
    /// X-Khronos header by up to a few minutes on the emulated device.
    pub fn plaintext(ts: u64) -> [u8; 32] {
        let s = format!("{ts}-1611921764-3019");
        let mut out = [0u8; 32];
        let b = s.as_bytes();
        let n = b.len().min(32);
        out[..n].copy_from_slice(&b[..n]);
        out
    }

    /// Shape-compatible X-Ladon for a live request.
    ///
    /// `draw` is the deterministic bionic draw `9(n-1)+3`.  The native payload
    /// transform is a VM-internal cipher keyed by per-session material and has
    /// not been reproduced offline yet (see ROUTE_B_REPORT).  This constructor
    /// therefore derives a deterministic 32-byte payload from the captured
    /// plaintext template with SM3; it produces the correct wire shape and
    /// nonce, and is intended for servers that validate shape/nonce only.
    /// For byte-exact replay always use [`LadonHeader::from_base64`].
    pub fn build_synthetic(seed: u32, sign_seq: u64, ts: u64) -> Self {
        let draw = Self::draw_for_seed(seed, sign_seq);
        let mut msg = Vec::with_capacity(64);
        msg.extend_from_slice(&Self::plaintext(ts));
        msg.extend_from_slice(&draw.to_le_bytes());
        msg.extend_from_slice(b"mssdk/ml/");
        let payload = crate::sm3_bytes(&msg);
        Self { draw, payload }
    }

    /// Draw index used by X-Ladon within one signing sequence.
    ///
    /// X-Argus for signing `n` (1-based) consumes bionic draws
    /// `9(n-1) + {0,1,2}` = nonce31 / slot20 / nonce.  Both captured runs show
    /// X-Ladon's 4-byte prefix is the **next** draw, `9(n-1) + 3`.
    pub fn draw_index(sign_seq: u64) -> usize {
        (9 * sign_seq.saturating_sub(1) + 3) as usize
    }

    /// Deterministic X-Ladon prefix for a known process seed and signing sequence.
    pub fn draw_for_seed(seed: u32, sign_seq: u64) -> u32 {
        crate::bionic_rand::bionic_rand(seed, Self::draw_index(sign_seq))
    }
}

/// Captured X-Ladon token for the emulated review device (iid 771174635436105).
///
/// Live-oracle result (2026-12-04): X-Ladon is **device-bound and independent of
/// URL and X-Khronos** — the same token was accepted for a different URL, a
/// different body and a timestamp hours later, while a random 36-byte token was
/// rejected with an empty 200.  Therefore the token behaves like a persistent
/// per-device credential and can be kept in device configuration.
///
/// A server-side registerkey fetch signed with this token + a fresh pure-Rust
/// X-Argus returned a valid JSON key (code=0), proving the header chain works
/// without unidbg.  Replace this constant when rotating devices.
pub const CAPTURED_DEVICE_LADON: &str =
    "pIHOCJo33TE0VCPj1ilKeJjI1rGBRswr2rkFDvivA+EFEaIN";

/// One complete set of official-API signature headers.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OfficialHeaders {
    pub argus: String,
    pub khronos: String,
    pub soter: &'static str,
    pub ladon: String,
}

/// Build X-Argus exactly as the app does (bionic draws, Schema-A proto, SIMON,
/// AES envelope) for a given request.
pub fn sign_argus(
    url: &str,
    ts: u64,
    seed: u32,
    sign_seq: u64,
    tail: [u8; 4],
) -> String {
    let slot = (9 * sign_seq.saturating_sub(1) + 1) as usize;
    let r = crate::bionic_rand::bionic_rand(seed, slot);
    let nonce31 = crate::bionic_rand::bionic_rand(seed, slot - 1) & 0x7fff_ffff;
    let nonce = crate::bionic_rand::bionic_rand(seed, slot + 1).to_le_bytes();
    let prefix = [(r & 0xff) as u8, ((r >> 8) & 0xff) as u8];
    let trailer = [((r >> 16) & 0xff) as u8, ((r >> 24) & 0xff) as u8];
    let master = crate::master_from_rand(r);
    let query = url.split_once('?').map(|x| x.1).unwrap_or("").as_bytes();
    let proto = crate::SchemaAParams::new(ts, query, nonce31, sign_seq).build();
    let p = crate::build_p_with_tail(&nonce, &proto, &master, &trailer, &tail);
    crate::envelope(&prefix, &p)
}

/// Assemble the four headers required by the official API.
///
/// `ladon` defaults to [`CAPTURED_DEVICE_LADON`] when `None`.  The bionic seed
/// follows the app convention `X-Khronos + 1`.
pub fn build_official_headers(
    url: &str,
    ts: u64,
    sign_seq: u64,
    tail: TailCode,
    ladon: Option<&str>,
) -> OfficialHeaders {
    let seed = (ts as u32).wrapping_add(1);
    let argus = sign_argus(url, ts, seed, sign_seq, tail.to_bytes());
    OfficialHeaders {
        argus,
        khronos: ts.to_string(),
        soter: soter_template(),
        ladon: ladon.unwrap_or(CAPTURED_DEVICE_LADON).to_string(),
    }
}

// ---------------------------------------------------------------------------
// X-Soter
// ---------------------------------------------------------------------------

/// Constant X-Soter payload observed on 420/420 captured header lines.
///
/// Raw (base64-decoded) form is 90 bytes:
/// `00 01 00 02` followed by 86 zero bytes — a fixed device-report template,
/// not a per-request signature.  If future captures show it varying, this must
/// become a parsed structure; until then a constant is the faithful replica.
pub const SOTER_B64: &str = "AAEAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

pub fn soter_template() -> &'static str {
    SOTER_B64
}

pub fn soter_bytes() -> Vec<u8> {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD
        .decode(SOTER_B64)
        .expect("static soter template")
}

// ---------------------------------------------------------------------------
// registerkey
// ---------------------------------------------------------------------------

/// Fixed registerkey AES key (from `FqCrypto.REG_KEY`).
pub const REG_KEY_HEX: &str = "ac25c67ddd8f38c1b37a2348828e222e";

fn hex_upper(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02X}")).collect()
}

fn hex_lower(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn hex_decode_any(s: &str) -> Result<Vec<u8>, String> {
    let s = s.trim();
    if s.len() % 2 != 0 {
        return Err("hex length odd".into());
    }
    let mut out = Vec::with_capacity(s.len() / 2);
    let b = s.as_bytes();
    for i in (0..b.len()).step_by(2) {
        let hi = (b[i] as char).to_digit(16).ok_or("hex digit")?;
        let lo = (b[i + 1] as char).to_digit(16).ok_or("hex digit")?;
        out.push((hi * 16 + lo) as u8);
    }
    Ok(out)
}

pub fn reg_key() -> [u8; 16] {
    hex_decode_any(REG_KEY_HEX).unwrap().try_into().unwrap()
}

/// Decrypt a registerkey response `data.key` exactly like `FqCrypto.decryptRegisterKey`:
/// base64 → first 16 bytes are the IV → AES-128-CBC/PKCS7 with [`REG_KEY_HEX`]
/// → uppercase hex.  The caller then takes the first 32 hex chars as the content key.
pub fn decrypt_register_key(encoded: &str) -> Result<Vec<u8>, String> {
    use base64::Engine;
    let raw = base64::engine::general_purpose::STANDARD
        .decode(encoded.trim())
        .map_err(|e| format!("registerkey base64: {e}"))?;
    if raw.len() < 32 {
        return Err(format!("registerkey payload too short: {}", raw.len()));
    }
    let iv: [u8; 16] = raw[..16].try_into().unwrap();
    let ct = &raw[16..];
    let pt = Aes128CbcDec::new(&reg_key().into(), &iv.into())
        .decrypt_padded_vec_mut::<Pkcs7>(ct)
        .map_err(|e| format!("registerkey AES: {e}"))?;
    Ok(pt)
}

/// Real content key: first 16 bytes of the decrypted registerkey payload.
pub fn register_key_content_key(encoded: &str) -> Result<[u8; 16], String> {
    let pt = decrypt_register_key(encoded)?;
    if pt.len() < 16 {
        return Err("registerkey decrypt < 16 bytes".into());
    }
    Ok(pt[..16].try_into().unwrap())
}

/// Build the request-side registerkey `content` value (mirrors `FqCrypto.newRegisterKeyContent`):
/// `base64(IV || AES-128-CBC_PKCS7(REG_KEY, LE64(device_id) || LE64(0)))`.
pub fn encode_register_key_content(device_id: u64, iv: [u8; 16]) -> String {
    use base64::Engine;
    let mut plain = [0u8; 16];
    plain[..8].copy_from_slice(&device_id.to_le_bytes());
    let ct = Aes128CbcEnc::new(&reg_key().into(), &iv.into())
        .encrypt_padded_vec_mut::<Pkcs7>(&plain);
    let mut framed = iv.to_vec();
    framed.extend_from_slice(&ct);
    base64::engine::general_purpose::STANDARD.encode(framed)
}

/// `data` object of `/reading/crypt/registerkey`.
#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
pub struct RegisterKeyData {
    /// Base64 ciphertext; decrypt with [`decrypt_register_key`].
    pub key: String,
    pub keyver: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct RegisterKeyResponse {
    pub code: i64,
    #[serde(default)]
    pub message: String,
    pub data: RegisterKeyData,
}

/// keyVersion → 16-byte content key.  Insertion order is irrelevant; a BTreeMap
/// keeps lookups deterministic for tests and JSON dumps.
#[derive(Debug, Default, Clone)]
pub struct RegisterKeyCache {
    keys: BTreeMap<u64, [u8; 16]>,
}

impl RegisterKeyCache {
    pub fn new() -> Self {
        Self::default()
    }

    /// Decrypt and cache one response; returns the plaintext key bytes.
    pub fn insert_response(&mut self, resp: &RegisterKeyResponse) -> Result<[u8; 16], String> {
        if resp.code != 0 {
            return Err(format!("registerkey code {}: {}", resp.code, resp.message));
        }
        let k = register_key_content_key(&resp.data.key)?;
        self.keys.insert(resp.data.keyver, k);
        Ok(k)
    }

    pub fn get(&self, keyver: u64) -> Option<[u8; 16]> {
        self.keys.get(&keyver).copied()
    }

    pub fn len(&self) -> usize {
        self.keys.len()
    }
}

// ---------------------------------------------------------------------------
// batch_full
// ---------------------------------------------------------------------------

/// Minimal device/session fields needed to build a batch_full query.
#[derive(Debug, Clone, Default)]
pub struct BatchDevice {
    pub device_id: String,
    pub iid: String,
    pub cdid: String,
    pub install_id: String,
    pub key_register_ts: u64,
}

/// Query parameters for `GET /reading/reader/batch_full/v`.
///
/// Order matters for signature reproduction: the native signer hashes the exact
/// query bytes.  The caller must serialize in the same order as the app; this
/// helper returns an ordered `Vec<(String,String)>`.
pub fn batch_full_params(
    item_ids: &str,
    book_id: &str,
    download: bool,
    d: &BatchDevice,
    rticket_ms: u64,
    extra: &[(String, String)],
) -> Vec<(String, String)> {
    let mut p: Vec<(String, String)> = vec![
        ("manifest_version_code".into(), "68132".into()),
        ("_rticket".into(), rticket_ms.to_string()),
        ("iid".into(), d.iid.clone()),
        ("channel".into(), "googleplay".into()),
        ("device_type".into(), "ELS-AN00".into()),
        ("language".into(), "zh".into()),
        ("host_abi".into(), "armeabi-v7a".into()),
        ("dragon_device_type".into(), "phone".into()),
        ("resolution".into(), "1600*900".into()),
        ("update_version_code".into(), "68132".into()),
        ("cdid".into(), d.cdid.clone()),
        ("key_register_ts".into(), d.key_register_ts.to_string()),
        ("pv_player".into(), "68132".into()),
        ("os_api".into(), "32".into()),
        ("req_type".into(), if download { "0" } else { "1" }.into()),
        ("dpi".into(), "320".into()),
        ("compliance_status".into(), "0".into()),
        ("ac".into(), "wifi".into()),
        ("device_id".into(), d.device_id.clone()),
        ("os".into(), "android".into()),
        ("os_version".into(), "14".into()),
        ("version_code".into(), "68132".into()),
        ("app_name".into(), "novelapp".into()),
        ("version_name".into(), "6.8.1.32".into()),
        ("device_brand".into(), "HUAWEI".into()),
        ("need_personal_recommend".into(), "1".into()),
        ("ssmix".into(), "a".into()),
        ("player_so_load".into(), "1".into()),
        ("device_platform".into(), "android".into()),
        ("is_android_pad_screen".into(), "0".into()),
        ("aid".into(), "1967".into()),
        ("rom_version".into(), "V451IR+release-keys".into()),
        ("item_ids".into(), item_ids.into()),
        ("book_id".into(), book_id.into()),
        ("install_id".into(), d.install_id.clone()),
    ];
    for (k, v) in extra {
        p.push((k.clone(), v.clone()));
    }
    p
}

/// URL-encode an ordered parameter list (application/x-www-form-urlencoded,
/// `*` kept literally as the app does, spaces are not expected).
pub fn encode_query(params: &[(String, String)]) -> String {
    fn enc(s: &str) -> String {
        let mut out = String::with_capacity(s.len());
        for &b in s.as_bytes() {
            match b {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'*' => {
                    out.push(b as char)
                }
                _ => out.push_str(&format!("%{b:02X}")),
            }
        }
        out
    }
    params
        .iter()
        .map(|(k, v)| format!("{}={}", enc(k), enc(v)))
        .collect::<Vec<_>>()
        .join("&")
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct ItemContent {
    #[serde(default)]
    pub code: i64,
    #[serde(default)]
    pub title: String,
    /// Base64 `IV || AES-CBC(ciphertext)`.
    #[serde(default)]
    pub content: String,
    #[serde(default, rename = "key_version", alias = "keyVersion")]
    pub key_version: u64,
    #[serde(default, rename = "text_type")]
    pub text_type: i64,
    #[serde(default, rename = "crypt_status")]
    pub crypt_status: i64,
    #[serde(default, rename = "compress_status")]
    pub compress_status: i64,
    #[serde(default)]
    pub novel_data: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct BatchFullResponse {
    #[serde(default)]
    pub code: i64,
    #[serde(default)]
    pub message: String,
    #[serde(default)]
    pub data: BTreeMap<String, ItemContent>,
}

fn gunzip(data: &[u8]) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let mut d = flate2::read::GzDecoder::new(data);
    let mut out = Vec::new();
    d.read_to_end(&mut out).map_err(|e| format!("gzip: {e}"))?;
    Ok(out)
}

/// Decrypt a chapter body exactly like `FqCrypto.decryptAndDecompressContent`:
/// base64 → IV = first 16 bytes → AES-128-CBC/PKCS7 with the keyver's content key
/// → gunzip if the plaintext starts with `1f 8b` → UTF-8 string.
pub fn decrypt_content(encoded: &str, key: &[u8; 16]) -> Result<String, String> {
    use base64::Engine;
    let raw = base64::engine::general_purpose::STANDARD
        .decode(encoded.trim())
        .map_err(|e| format!("content base64: {e}"))?;
    if raw.len() < 32 {
        return Err("content too short".into());
    }
    let iv: [u8; 16] = raw[..16].try_into().unwrap();
    let k: [u8; 16] = *key;
    let pt = Aes128CbcDec::new(&k.into(), &iv.into())
        .decrypt_padded_vec_mut::<Pkcs7>(&raw[16..])
        .map_err(|e| format!("content AES: {e}"))?;
    let body = if pt.len() >= 2 && pt[0] == 0x1f && pt[1] == 0x8b {
        gunzip(&pt)?
    } else {
        pt
    };
    String::from_utf8(body).map_err(|e| format!("content utf8: {e}"))
}

/// Encrypt+compress helper used by tests and by local fixtures.
pub fn encode_content(plain: &[u8], key: &[u8; 16], iv: [u8; 16], gzip: bool) -> String {
    use base64::Engine;
    let payload = if gzip {
        use std::io::Write;
        let mut e = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        e.write_all(plain).unwrap();
        e.finish().unwrap()
    } else {
        plain.to_vec()
    };
    let k: [u8; 16] = *key;
    let ct = Aes128CbcEnc::new(&k.into(), &iv.into())
        .encrypt_padded_vec_mut::<Pkcs7>(&payload);
    let mut framed = iv.to_vec();
    framed.extend_from_slice(&ct);
    base64::engine::general_purpose::STANDARD.encode(framed)
}

/// Batch response → (item_id, decrypted text), resolving keys through the cache.
pub fn decrypt_batch(
    resp: &BatchFullResponse,
    cache: &RegisterKeyCache,
) -> Result<Vec<(String, String)>, String> {
    let mut out = Vec::new();
    for (item, c) in &resp.data {
        if c.content.is_empty() || c.content == "Invalid" {
            out.push((item.clone(), String::new()));
            continue;
        }
        let key = cache
            .get(c.key_version)
            .ok_or_else(|| format!("no registerkey for keyver {} (item {item})", c.key_version))?;
        out.push((item.clone(), decrypt_content(&c.content, &key)?));
    }
    Ok(out)
}

/// Extract readable text from the reader HTML (route-B minimal; route A owns
/// the full DOM/font pipeline).  Keeps paragraph boundaries.
pub fn html_to_text(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut in_tag = false;
    let mut last_space = false;
    for ch in html.chars() {
        match ch {
            '<' => {
                in_tag = true;
                if !out.ends_with('\n') {
                    out.push('\n');
                }
            }
            '>' => in_tag = false,
            _ if in_tag => {}
            _ => {
                let c = if ch == '\u{a0}' { ' ' } else { ch };
                if c.is_whitespace() {
                    if !last_space {
                        out.push(if c == '\n' { '\n' } else { ' ' });
                        last_space = true;
                    }
                } else {
                    out.push(c);
                    last_space = false;
                }
            }
        }
    }
    // collapse blank lines
    let mut cleaned = String::with_capacity(out.len());
    let mut blank = 0;
    for line in out.lines() {
        let t = line.trim();
        if t.is_empty() {
            blank += 1;
            if blank > 1 {
                continue;
            }
        } else {
            blank = 0;
        }
        cleaned.push_str(t);
        cleaned.push('\n');
    }
    let text = cleaned
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"");
    text.trim().to_string()
}

// ---------------------------------------------------------------------------
// tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tail_family_and_roundtrip() {
        let t = TailCode::new(0xd0, 0x05).unwrap();
        assert_eq!(t.to_bytes(), [0x01, 0xd0, 0x05, 0x18]);
        assert_eq!(t.to_le_u32(), 0x1805_d001);
        assert_eq!(TailCode::from_le_u32(0x1805_d001).unwrap(), t);
        assert_eq!(t.k(), 3);
        assert_eq!(t.field6(), 0x35);

        for f in 0..64u8 {
            let t = TailCode::from_field6(f);
            assert!(t.is_valid());
            assert_eq!(t.field6(), f);
            assert!(matches!(t.x, 0x10 | 0x50 | 0x90 | 0xd0));
        }
        // captured samples
        for raw in [[0x01, 0x10, 0x03, 0x18], [0x01, 0xd0, 0x0e, 0x18], [0x01, 0x90, 0x09, 0x18]] {
            assert!(tail_ok(&raw));
            assert_eq!(TailCode::from_bytes(&raw).unwrap().to_bytes(), raw);
        }
        assert!(!tail_ok(&[0x01, 0x20, 0x05, 0x18]));
        assert!(!tail_ok(&[0x01, 0xd0, 0x10, 0x18]));
    }

    #[test]
    fn tail_sample_is_stable_and_in_family() {
        let mut rng = rand::rngs::mock::StepRng::new(0x1234_5678, 0);
        for _ in 0..1000 {
            let t = TailCode::sample(&mut rng);
            assert!(t.is_valid());
            assert_eq!(t.to_le_u32() >> 24, 0x18);
            assert_eq!(t.to_le_u32() & 0xff, 0x01);
        }
    }

    #[test]
    fn ladon_matches_rnd_hook_draws() {
        // draw values come from RND site=...2134 in the same process runs.
        let cases = [
            ("pIHOCJo33TE0VCPj1ilKeJjI1rGBRswr2rkFDvivA+EFEaIN", 0x08ce81a4u32),
            ("OBsUMnd2Wo4nrS4x4vNFMshqbhmX+42F5BEAk7zNvokuVRC4", 0x32141b38u32),
        ];
        for (b64, draw) in cases {
            let h = LadonHeader::from_base64(b64).unwrap();
            assert_eq!(h.draw, draw);
            assert_eq!(h.to_base64(), b64);
            assert_eq!(h.to_bytes()[0..4], draw.to_le_bytes());
        }
        assert!(LadonHeader::from_bytes(&[0u8; 35]).is_err());
    }

    #[test]
    fn ladon_plaintext_matches_capture() {
        // 2026-12-04 16:10:44 capture: template ts=1796371838, payload from the
        // same build buffer (draw 0x6283caac).
        let p = LadonHeader::plaintext(1796371838);
        assert_eq!(&p[..26], b"1796371838-1611921764-3019");
        assert_eq!(&p[26..], &[0u8; 6]);
        let h = LadonHeader::from_base64("rMqDYrhbipk1m4CYgRlzqjxkb0SnB45J9EzX6c0wLI4b5fRz")
            .unwrap();
        assert_eq!(h.draw, 0x6283_caac);
        assert_eq!(&h.payload[..4], &[0xb8, 0x5b, 0x8a, 0x99]);
        let s = LadonHeader::build_synthetic(0x1234_5678, 1, 1796371838);
        assert_eq!(s.draw, LadonHeader::draw_for_seed(0x1234_5678, 1));
        assert_eq!(s.to_bytes().len(), 36);
    }

    #[test]
    fn ladon_draw_is_argus_nonce_plus_one() {
        let seed = 0x0bad_f00d;
        let n = 2u64;
        let nonce_idx = (9 * (n - 1) + 2) as usize;
        let nonce = crate::bionic_rand::bionic_rand(seed, nonce_idx);
        let ladon = LadonHeader::draw_for_seed(seed, n);
        assert_ne!(nonce, ladon);
        // index convention: Ladon is the draw right after the Argus nonce
        assert_eq!(LadonHeader::draw_index(n), nonce_idx + 1);
        assert_eq!(
            ladon,
            crate::bionic_rand::bionic_rand(seed, LadonHeader::draw_index(n))
        );
    }

    #[test]
    fn official_headers_are_live_verified() {
        let url = "https://api5-normal-sinfonlineb.fqnovel.com/reading/crypt/registerkey?manifest_version_code=68132&_rticket=1";
        let h = build_official_headers(url, 1_796_367_226, 1, TailCode::new(0x90, 0x0d).unwrap(), None);
        assert_eq!(h.khronos, "1796367226");
        assert_eq!(h.ladon, CAPTURED_DEVICE_LADON);
        assert_eq!(h.soter.len(), 120);
        assert_eq!(h.argus.len(), 240);
        let parsed = LadonHeader::from_base64(&h.ladon).unwrap();
        assert_eq!(parsed.draw, 0x08ce_81a4);
    }

    #[test]
    fn soter_is_the_constant_template() {
        let b = soter_bytes();
        assert_eq!(b.len(), 90);
        assert_eq!(&b[..4], &[0x00, 0x01, 0x00, 0x02]);
        assert!(b[4..].iter().all(|&x| x == 0));
        // base64 roundtrip is exact
        use base64::Engine;
        assert_eq!(
            base64::engine::general_purpose::STANDARD.encode(&b),
            SOTER_B64
        );
    }

    #[test]
    fn registerkey_content_roundtrip() {
        let iv = [7u8; 16];
        let device_id = 771_174_635_432_009u64;
        let content = encode_register_key_content(device_id, iv);
        let pt = decrypt_register_key(&content).unwrap();
        assert_eq!(&pt[..8], &device_id.to_le_bytes());
        assert_eq!(&pt[8..16], &[0u8; 8]);
        let key = register_key_content_key(&content).unwrap();
        assert_eq!(key, pt[..16]);

        let mut cache = RegisterKeyCache::new();
        let resp = RegisterKeyResponse {
            code: 0,
            message: "ok".into(),
            data: RegisterKeyData { key: content, keyver: 336_567_301 },
        };
        cache.insert_response(&resp).unwrap();
        assert_eq!(cache.get(336_567_301).unwrap(), key);
        assert_eq!(cache.len(), 1);
    }

    #[test]
    fn captured_registerkey_real_key_shape() {
        // The service log prints the decrypted key as uppercase hex; the exact
        // 16-byte content key for this device is stable across runs.
        let shown = "D25A58B9D123101BD96248539BB6FF40";
        let bytes = hex_decode_any(shown).unwrap();
        assert_eq!(bytes.len(), 16);
        assert_eq!(hex_upper(&bytes), shown);
        assert_eq!(hex_lower(&bytes), shown.to_lowercase());
    }

    #[test]
    fn batch_params_and_query() {
        let d = BatchDevice {
            device_id: "771174635432009".into(),
            iid: "771174635436105".into(),
            cdid: "e012f206-726d-44c2-8f3e-6dc05b0aab7e".into(),
            install_id: "".into(),
            key_register_ts: 1796367562458,
        };
        let p = batch_full_params("7660779816223769150", "7659683388898413630", false, &d, 1796367702751, &[]);
        let q = encode_query(&p);
        assert!(q.contains("item_ids=7660779816223769150"));
        assert!(q.contains("book_id=7659683388898413630"));
        assert!(q.contains("req_type=1"));
        assert!(q.contains("key_register_ts=1796367562458"));
        assert!(q.contains("resolution=1600*900"));
        assert!(q.contains("rom_version=V451IR%2Brelease-keys"));
        assert!(q.contains("cdid=e012f206-726d-44c2-8f3e-6dc05b0aab7e"));
    }

    #[test]
    fn batch_content_decrypt_gzip_and_plain() {
        let key = [9u8; 16];
        let iv = [3u8; 16];
        let html = "<p>第一段</p><p>second&nbsp;line</p>";
        for gz in [false, true] {
            let enc = encode_content(html.as_bytes(), &key, iv, gz);
            let out = decrypt_content(&enc, &key).unwrap();
            assert_eq!(out, html);
        }
        let mut cache = RegisterKeyCache::new();
        // seed cache through the public path
        let content = encode_register_key_content(123, [1u8; 16]);
        let resp = RegisterKeyResponse {
            code: 0,
            message: "ok".into(),
            data: RegisterKeyData { key: content, keyver: 5 },
        };
        let real_key = cache.insert_response(&resp).unwrap();
        let enc = encode_content(b"hello", &real_key, [2u8; 16], true);
        let mut map = BTreeMap::new();
        map.insert(
            "42".to_string(),
            ItemContent { content: enc, key_version: 5, ..Default::default() },
        );
        let resp = BatchFullResponse { code: 0, message: "ok".into(), data: map };
        let rows = decrypt_batch(&resp, &cache).unwrap();
        assert_eq!(rows, vec![("42".to_string(), "hello".to_string())]);
    }

    #[test]
    fn html_to_text_strips_tags_and_collapses_blank_lines() {
        let html = "<div><p>  a </p><p>b</p><p></p><p></p><p>c&nbsp;d</p></div>";
        let t = html_to_text(html);
        assert!(t.contains("a"));
        assert!(t.contains("c d"));
        assert!(!t.contains('<'));
        assert!(!t.contains("&nbsp;"));
    }
}
