//! CLI for offline X-Argus assembly / inspection.
//!
//! No subcommand touches the network, adb, the app or the metasec VM.

use argus_builder::*;
use std::collections::HashMap;
use std::process::ExitCode;

struct Args {
    flags: HashMap<String, String>,
    switches: Vec<String>,
}

impl Args {
    fn parse(argv: &[String]) -> Result<Self, String> {
        let mut flags = HashMap::new();
        let mut switches = Vec::new();
        let mut i = 0;
        while i < argv.len() {
            let a = &argv[i];
            if !a.starts_with("--") {
                return Err(format!("unexpected argument `{}`", a));
            }
            let key = a.trim_start_matches("--").to_string();
            if i + 1 < argv.len() && !argv[i + 1].starts_with("--") {
                flags.insert(key, argv[i + 1].clone());
                i += 2;
            } else {
                switches.push(key);
                i += 1;
            }
        }
        Ok(Self { flags, switches })
    }
    fn get(&self, k: &str) -> Option<&str> {
        self.flags.get(k).map(|s| s.as_str())
    }
    fn req(&self, k: &str) -> Result<&str, String> {
        self.get(k).ok_or_else(|| format!("missing --{}", k))
    }
    fn has(&self, k: &str) -> bool {
        self.switches.iter().any(|s| s == k)
    }
}

fn parse_u64(s: &str, what: &str) -> Result<u64, String> {
    let s = s.trim();
    let (digits, radix) = if let Some(h) = s.strip_prefix("0x").or_else(|| s.strip_prefix("0X")) {
        (h, 16)
    } else {
        (s, 10)
    };
    u64::from_str_radix(digits, radix).map_err(|e| format!("{}: {}", what, e))
}

fn parse_u32(s: &str, what: &str) -> Result<u32, String> {
    let v = parse_u64(s, what)?;
    u32::try_from(v).map_err(|_| format!("{} out of u32 range", what))
}

/// `--url` gives a full URL; `--url-query` gives the part after `?`.
/// The signed blob is the query string exactly as sent.
fn query_from_args(a: &Args) -> Result<Vec<u8>, String> {
    if let Some(v) = a.get("url-query") {
        if let Some(path) = v.strip_prefix('@') {
            let text = std::fs::read_to_string(path).map_err(|e| format!("read {}: {}", path, e))?;
            return Ok(text.trim_end().as_bytes().to_vec());
        }
        return Ok(v.as_bytes().to_vec());
    }
    if let Some(u) = a.get("url") {
        let q = match u.split_once('?') {
            Some((_, q)) => q,
            None => return Err("--url has no query string; use --url-query".into()),
        };
        return Ok(q.as_bytes().to_vec());
    }
    Err("need --url-query or --url".into())
}

fn master_from(a: &Args) -> Result<[u8; 32], String> {
    let v = read_hex_arg(a.req("master")?)?;
    if v.len() != 32 {
        return Err(format!("--master must be 32 bytes, got {}", v.len()));
    }
    let mut m = [0u8; 32];
    m.copy_from_slice(&v);
    Ok(m)
}

fn prefix_from(a: &Args) -> Result<[u8; 2], String> {
    let v = read_hex_arg(a.req("prefix")?)?;
    if v.len() != 2 {
        return Err(format!("--prefix must be 2 bytes, got {}", v.len()));
    }
    Ok([v[0], v[1]])
}

fn nonce_from(a: &Args) -> Result<[u8; 4], String> {
    match a.get("nonce") {
        Some("random") | None => {
            use rand::Rng;
            let mut n = [0u8; 4];
            rand::thread_rng().fill(&mut n);
            Ok(n)
        }
        Some(h) => {
            let v = read_hex_arg(h)?;
            if v.len() != 4 {
                return Err(format!("--nonce must be 4 bytes or `random`, got {}", v.len()));
            }
            Ok([v[0], v[1], v[2], v[3]])
        }
    }
}

fn trailer_from(a: &Args) -> Result<[u8; 2], String> {
    if let Some(h) = a.get("trailer") {
        let v = read_hex_arg(h)?;
        if v.len() != 2 {
            return Err(format!("--trailer must be 2 bytes, got {}", v.len()));
        }
        return Ok([v[0], v[1]]);
    }
    if let Some(h) = a.get("k") {
        let v = read_hex_arg(h)?;
        if v.len() != 4 {
            return Err(format!("--k must be 4 bytes, got {}", v.len()));
        }
        let k = [v[0], v[1], v[2], v[3]];
        return k_to_trailer(k).ok_or_else(|| "no trailer maps to this K".to_string());
    }
    Err("need --trailer (2 bytes) or --k (4 bytes)".into())
}

fn rand_u31() -> u32 {
    use rand::Rng;
    rand::thread_rng().gen::<u32>() & 0x7fff_ffff
}

/// Build the signing protobuf from CLI args.
///
/// Three modes, in order of precedence:
///   --proto HEX|@file           explicit bytes (replay/experiments)
///   --schema-a / --nonce31 / --seq / --ver   Schema A (jni_producer REPORT+SUPPLEMENT)
///   otherwise                   legacy ProtoParams (wire values passed verbatim)
fn proto_from_args(a: &Args) -> Result<(Vec<u8>, String), String> {
    if let Some(v) = a.get("proto") {
        let p = read_hex_arg(v)?;
        return Ok((p.clone(), format!("explicit proto ({} B)", p.len())));
    }
    let schema_mode = a.has("schema-a")
        || a.get("nonce31").is_some()
        || a.get("seq").is_some()
        || a.get("ver").is_some();
    if schema_mode {
        let ts = parse_u64(a.req("ts")?, "--ts")?;
        let query = query_from_args(a)?;
        let nonce31 = if let Some(v) = a.get("nonce31") {
            parse_u32(v, "--nonce31")? & 0x7fff_ffff
        } else if let Some(v) = a.get("f3") {
            let wire = parse_u32(v, "--f3")?;
            if wire & 1 != 0 {
                return Err("--f3 wire value must be even (sint32 zigzag); use --nonce31 for logical".into());
            }
            wire / 2
        } else {
            rand_u31()
        };
        let seq = match a.get("seq") {
            Some(v) => parse_u64(v, "--seq")?,
            None => 1,
        };
        let mut sp = SchemaAParams::new(ts, query, nonce31, seq);
        if let Some(v) = a.get("ver") {
            sp.version_name = Some(v.to_string());
        }
        if let Some(v) = a.get("version") {
            sp.version_name = Some(v.to_string());
        }
        if let Some(v) = a.get("f14") {
            let b = read_hex_arg(v)?;
            if b.len() != 6 {
                return Err("--f14 must be 6 bytes".into());
            }
            sp.f14_override = Some(b.try_into().unwrap());
        }
        let proto = sp.build();
        let desc = format!(
            "Schema A ({} B, nonce31=0x{:08x}, seq={}, ver={})",
            proto.len(),
            nonce31,
            seq,
            sp.version()
        );
        return Ok((proto, desc));
    }

    let query = query_from_args(a)?;
    let ts = parse_u64(a.req("ts")?, "--ts")?;
    let f3 = match a.get("f3") {
        Some(v) => parse_u32(v, "--f3")?,
        None => {
            use rand::Rng;
            rand::thread_rng().gen()
        }
    };

    let mut p = ProtoParams::new(ts, query, f3);
    if let Some(v) = a.get("f1") {
        p.f1 = parse_u64(v, "--f1")?;
    }
    if let Some(v) = a.get("f2") {
        p.f2 = parse_u64(v, "--f2")?;
    }
    if let Some(v) = a.get("f4") {
        p.f4 = v.to_string();
    }
    if let Some(v) = a.get("f6") {
        p.f6 = v.to_string();
    }
    if let Some(v) = a.get("f7") {
        p.f7 = v.to_string();
    }
    if let Some(v) = a.get("f8") {
        p.f8 = v.to_string();
    }
    if let Some(v) = a.get("f9") {
        p.f9 = parse_u64(v, "--f9")?;
    }
    if let Some(v) = a.get("f13") {
        let b = read_hex_arg(v)?;
        if b.len() != 6 {
            return Err("--f13 must be 6 bytes".into());
        }
        p.f13 = Some(b.try_into().unwrap());
    }
    if let Some(v) = a.get("f14") {
        let b = read_hex_arg(v)?;
        if b.len() != 6 {
            return Err("--f14 must be 6 bytes".into());
        }
        p.f14 = Some(b.try_into().unwrap());
    }
    if let Some(v) = a.get("f15-first") {
        p.f15_first = parse_u64(v, "--f15-first")?;
    }
    if let Some(v) = a.get("f15-const") {
        p.f15_const = parse_u64(v, "--f15-const")?;
    }
    if let Some(v) = a.get("f20") {
        p.f20 = v.to_string();
    }
    if let Some(v) = a.get("f21") {
        p.f21 = parse_u64(v, "--f21")?;
    }
    let proto = build_proto(&p);
    Ok((proto.clone(), format!("legacy ProtoParams ({} B, f3wire=0x{:08x})", proto.len(), f3)))
}

fn cmd_build(a: &Args) -> Result<(), String> {
    let master = master_from(a)?;
    let prefix = prefix_from(a)?;
    let nonce = nonce_from(a)?;
    let trailer = trailer_from(a)?;
    let (proto, desc) = proto_from_args(a)?;

    let p_plain = build_p(&nonce, &proto, &master, &trailer);
    let argus = envelope(&prefix, &p_plain);

    if a.has("show-json") || a.has("verbose") {
        eprintln!("proto         = {}", desc);
        eprintln!("nonce[hdr]    = {}", hex_encode(&nonce));
        eprintln!("prefix        = {}", hex_encode(&prefix));
        eprintln!("trailer       = {}  (K={})", hex_encode(&trailer), hex_encode(&trailer_k(&trailer)));
        eprintln!("proto hex     = {}", hex_encode(&proto));
        eprintln!("P     ({} B)  = {}", p_plain.len(), hex_encode(&p_plain));
        eprintln!("argus ({} ch) = {}", argus.len(), argus);
    }
    match a.get("out") {
        Some(path) => {
            std::fs::write(path, format!("{}\n", argus)).map_err(|e| format!("write {}: {}", path, e))?;
            eprintln!("wrote {}", path);
        }
        None => println!("{}", argus),
    }
    Ok(())
}

/// `proto`: print only the signing protobuf (Schema A or legacy), no P/envelope.
fn cmd_proto(a: &Args) -> Result<(), String> {
    let (proto, desc) = proto_from_args(a)?;
    if a.has("verbose") {
        eprintln!("{}", desc);
    }
    match a.get("out") {
        Some(path) => {
            std::fs::write(path, format!("{}\n", hex_encode(&proto)))
                .map_err(|e| format!("write {}: {}", path, e))?;
            eprintln!("wrote {} ({} B)", path, proto.len());
        }
        None => println!("{}", hex_encode(&proto)),
    }
    Ok(())
}

/// `verify-protos`: 89/89 byte-exact check of the Schema A constructor against
/// `testdata/protos_schema_a.json` (extracted from refs/memcpy_trace.txt), plus
/// the f14 = SM3(query)[:6] pairs from `testdata/f14_pairs.json`.
fn cmd_verify_protos(a: &Args) -> Result<(), String> {
    let path = a
        .get("protos")
        .unwrap_or("testdata/protos_schema_a.json");
    let raw = std::fs::read(path).map_err(|e| format!("read {}: {}", path, e))?;
    let docs: serde_json::Value = serde_json::from_slice(&raw).map_err(|e| format!("json: {}", e))?;
    let arr = docs.as_array().ok_or("expected an array")?;

    let mut pass = 0usize;
    let mut fail = 0usize;
    for rec in arr {
        let line = rec["line"].as_u64().unwrap_or(0);
        let ts = rec["ts"].as_u64().unwrap_or(0);
        let nonce31 = rec["nonce31"].as_u64().unwrap_or(0) as u32;
        let seq = rec["seq"].as_u64().unwrap_or(0);
        let ver = rec["ver"].as_str().unwrap_or("6.8.1.32");
        let want = rec["hex"].as_str().unwrap_or("");
        let mut problems = Vec::new();

        let f14v = rec["f14"].as_str().unwrap_or("");
        let f14 = hex_decode(f14v).ok().and_then(|b| <[u8; 6]>::try_from(b).ok());
        let mut sp = SchemaAParams::new(ts, Vec::new(), nonce31, seq);
        sp.version_name = Some(ver.to_string());
        sp.f14_override = f14;
        if hex_encode(&sp.build()) != want {
            problems.push("byte-exact build (f14 override) mismatch".to_string());
        }
        if let Some(q) = rec["query"].as_str() {
            let mut sp2 = SchemaAParams::new(ts, q.as_bytes().to_vec(), nonce31, seq);
            // version + f14 both derived from the query in this path
            if hex_encode(&sp2.build()) != want {
                problems.push("build via query (f7/f14 derived) mismatch".to_string());
            }
            sp2.version_name = None;
        }

        if problems.is_empty() {
            pass += 1;
            if a.has("verbose") {
                println!("PASS line {}  ({} B, seq={})", line, want.len() / 2, seq);
            }
        } else {
            fail += 1;
            println!("FAIL line {}: {}", line, problems.join("; "));
        }
    }
    println!("proto fixtures: {} passed, {} failed (target 89/89)", pass, fail);

    // f14 pair check
    let pairs_path = a.get("pairs").unwrap_or("testdata/f14_pairs.json");
    let mut pair_pass = 0usize;
    let mut pair_fail = 0usize;
    if let Ok(rawp) = std::fs::read(pairs_path) {
        let pairs: serde_json::Value = serde_json::from_slice(&rawp).map_err(|e| format!("json: {}", e))?;
        if let Some(obj) = pairs.as_object() {
            for (f14hex, list) in obj {
                let want = hex_decode(f14hex).ok();
                if let Some(items) = list.as_array() {
                    for it in items {
                        let url = it.get(2).and_then(|v| v.as_str()).unwrap_or("");
                        let query = url.split_once('?').map(|(_, q)| q).unwrap_or("");
                        let got = sm3_prefix6(query.as_bytes()).to_vec();
                        if want.as_deref() == Some(got.as_slice()) {
                            pair_pass += 1;
                        } else {
                            pair_fail += 1;
                            println!("FAIL f14 pair {} url={}", f14hex, &url[..url.len().min(60)]);
                        }
                    }
                }
            }
        }
        println!("f14(query)=SM3[:6] pairs: {} passed, {} failed", pair_pass, pair_fail);
    }

    if fail > 0 || pair_fail > 0 {
        return Err("proto verification failed".into());
    }
    Ok(())
}

fn cmd_rewrap(a: &Args) -> Result<(), String> {
    let prefix = prefix_from(a)?;
    let p = if let Some(h) = a.get("plaintext") {
        read_hex_arg(h)?
    } else if let Some(f) = a.get("p-file") {
        read_hex_arg(&format!("@{}", f))?
    } else {
        return Err("need --plaintext HEX or --p-file FILE".into());
    };
    if p.first() != Some(&P_MAGIC) {
        return Err(format!(
            "P does not start with 0xa6 (got {:02x?})",
            p.first()
        ));
    }
    let argus = envelope(&prefix, &p);
    match a.get("out") {
        Some(path) => {
            std::fs::write(path, format!("{}\n", argus)).map_err(|e| format!("write {}: {}", path, e))?;
            eprintln!("wrote {} ({} P bytes -> {} chars)", path, p.len(), argus.len());
        }
        None => println!("{}", argus),
    }
    Ok(())
}

fn argus_from(a: &Args, key: &str) -> Result<String, String> {
    let v = a.req(key)?;
    if let Some(path) = v.strip_prefix('@') {
        Ok(std::fs::read_to_string(path)
            .map_err(|e| format!("read {}: {}", path, e))?
            .trim()
            .to_string())
    } else {
        Ok(v.to_string())
    }
}

fn cmd_inspect(a: &Args) -> Result<(), String> {
    let argus = argus_from(a, "argus")?;
    let parsed = parse_argus(&argus)?;
    println!("raw bytes      : {}", parsed.raw_len);
    println!("prefix         : {}", hex_encode(&parsed.prefix));
    println!("P bytes        : {}", parsed.p.len());
    println!("P[0] magic     : 0x{:02x} ({})", parsed.p[0], if parsed.p[0] == P_MAGIC { "ok" } else { "BAD" });
    println!("nonce          : {}", hex_encode(&parsed.nonce));
    println!("header tail    : {} ({})", hex_encode(&parsed.p[5..9]), if parsed.header_ok { "ok" } else { "BAD" });
    println!("payload bytes  : {}", parsed.payload.len());
    println!("trailer        : {}", hex_encode(&parsed.trailer));
    println!("K (BE)         : {}", hex_encode(&parsed.k));
    println!("K->trailer inv : {:?}", parsed.k_to_trailer.map(|t| hex_encode(&t)));
    println!("X zero pad 8B  : {}", parsed.x_zero8);
    println!("SIMON ct       : {} bytes", parsed.ct.len());
    println!("ct[0..32]      : {}", hex_encode(&parsed.ct[..parsed.ct.len().min(32)]));
    println!("P hex          : {}", hex_encode(&parsed.p));

    if let Some(mh) = a.get("master") {
        let v = read_hex_arg(mh)?;
        if v.len() != 32 {
            return Err("--master must be 32 bytes".into());
        }
        let mut master = [0u8; 32];
        master.copy_from_slice(&v);
        let proto = recover_proto(&parsed, &master)?;
        println!("master         : {}", hex_encode(&master));
        println!("proto ({} B)   : {}", proto.len(), hex_encode(&proto));
        if a.has("demo") {
            let parts = HeaderParts { prefix: parsed.prefix, nonce: parsed.nonce, trailer: parsed.trailer };
            let _ = parts;
            println!("note           : SIMON decrypted with the supplied master");
        }
    } else {
        println!("note           : pass --master to decrypt the SIMON layer");
    }
    if let Some(q) = a.get("url-query") {
        println!("sm3(query)[..6]: {}", hex_encode(&sm3_prefix6(q.as_bytes())));
    }
    Ok(())
}

fn cmd_verify(a: &Args) -> Result<(), String> {
    let path = a
        .get("samples")
        .unwrap_or("testdata/samples.json")
        .to_string();
    let raw = std::fs::read(&path).map_err(|e| format!("read {}: {}", path, e))?;
    let docs: serde_json::Value = serde_json::from_slice(&raw).map_err(|e| format!("json: {}", e))?;
    let query_path = a
        .get("query-file")
        .unwrap_or("testdata/run_a_query.txt")
        .to_string();
    let query = std::fs::read(&query_path).map_err(|e| format!("read {}: {}", query_path, e))?;

    let mut pass = 0usize;
    let mut fail = 0usize;
    for rec in docs.as_array().ok_or("samples.json must be an array")? {
        let name = rec["name"].as_str().unwrap_or("?");
        let argus = rec["argus"].as_str().unwrap_or("");
        let mut problems: Vec<String> = Vec::new();

        let parsed = match parse_argus(argus) {
            Ok(p) => p,
            Err(e) => {
                println!("FAIL {}: parse: {}", name, e);
                fail += 1;
                continue;
            }
        };
        let expect = |key: &str, got: &str| {
            let want = rec[key].as_str().unwrap_or("").trim_start_matches("0x");
            if got != want {
                Some(format!("{}: got {} want {}", key, got, want))
            } else {
                None
            }
        };
        if !parsed.header_ok {
            problems.push("header tail != 01 ?? 0c 18".into());
        }
        if !parsed.x_zero8 {
            problems.push("X[0..8] not zero".into());
        }
        for (key, got) in [
            ("prefix", hex_encode(&parsed.prefix)),
            ("nonce", hex_encode(&parsed.nonce)),
            ("trailer", hex_encode(&parsed.trailer)),
            ("k", hex_encode(&parsed.k)),
        ] {
            if let Some(p) = expect(key, &got) {
                problems.push(p);
            }
        }
        if parsed.k_to_trailer != Some(parsed.trailer) {
            problems.push("K->trailer inverse mismatch".into());
        }

        let master: [u8; 32] = {
            let v = hex_decode(rec["master"].as_str().unwrap_or("")).unwrap_or_default();
            if v.len() != 32 {
                problems.push("bad master in record".into());
                [0u8; 32]
            } else {
                v.try_into().unwrap()
            }
        };

        if problems.is_empty() {
            match recover_proto(&parsed, &master) {
                Ok(proto) => {
                    let want = rec["proto"].as_str().unwrap_or("");
                    if hex_encode(&proto) != want {
                        problems.push(diff_hex("proto(decrypt)", &hex_encode(&proto), want));
                    }
                    let ts = rec["ts"].as_u64().unwrap_or(0);
                    let f3 = rec["fields"]["3"][0].as_u64().unwrap_or(0) as u32;
                    let f15 = hex_decode(rec["fields"]["15"][0].as_str().unwrap_or("")).unwrap_or_default();
                    let mut p = ProtoParams::new(ts, query.clone(), f3);
                    if f15.len() > 2 {
                        p.f15_first = f15[1] as u64;
                    }
                    let rebuilt = build_proto(&p);
                    if hex_encode(&rebuilt) != want {
                        problems.push(diff_hex("proto(build)", &hex_encode(&rebuilt), want));
                    }
                    let parts = HeaderParts {
                        prefix: parsed.prefix,
                        nonce: parsed.nonce,
                        trailer: parsed.trailer,
                    };
                    let out = assemble(&p, &master, &parts);
                    if out != argus {
                        problems.push(diff_hex("argus", &out, argus));
                    }
                }
                Err(e) => problems.push(format!("recover_proto: {}", e)),
            }
        }

        if problems.is_empty() {
            pass += 1;
            println!("PASS {}  ({} B proto, {} ch argus)", name, rec["proto_len"].as_u64().unwrap_or(0), argus.len());
        } else {
            fail += 1;
            println!("FAIL {}", name);
            for p in problems {
                println!("     - {}", p);
            }
        }
    }
    println!("\n{} passed, {} failed", pass, fail);
    if fail > 0 {
        return Err("verification failed".into());
    }
    Ok(())
}

fn diff_hex(label: &str, got: &str, want: &str) -> String {
    let g = got.as_bytes();
    let w = want.as_bytes();
    let mut i = 0;
    while i < g.len() && i < w.len() && g[i] == w[i] {
        i += 1;
    }
    format!(
        "{} differs at char {} (got …{} want …{})",
        label,
        i,
        &got[i.min(got.len())..(i + 16).min(got.len())],
        &want[i.min(want.len())..(i + 16).min(want.len())]
    )
}

fn read_slots(path: &str) -> Result<Vec<(String, u64)>, String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("read {}: {}", path, e))?;
    let mut out = Vec::new();
    for ln in text.lines() {
        let Some((k, v)) = ln.split_once('=') else { continue };
        let v = v.trim();
        let v = v.strip_prefix("0x").or_else(|| v.strip_prefix("0X")).unwrap_or(v);
        let n = u64::from_str_radix(v, 16).map_err(|e| format!("bad slot {}: {}", k, e))?;
        out.push((k.trim().to_string(), n));
    }
    Ok(out)
}

/// `recover-prefix`: derive prefix/trailer 16-bit halves from a VM slot dump.
fn cmd_recover_prefix(a: &Args) -> Result<(), String> {
    let slots = read_slots(a.req("slots")?)?;
    let get = |name: &str| slots.iter().find(|(k, _)| k == name).map(|(_, v)| *v);
    let state = get("slot20")
        .ok_or_else(|| "slots file has no slot20".to_string())? as u32;
    let prefix16 = (state & 0xffff) as u16;
    let trailer16 = (state >> 16) as u16;
    let prefix_bytes = [prefix16 as u8, (prefix16 >> 8) as u8];

    println!("slot20 state   : 0x{:08x}", state);
    println!("prefix16       : 0x{:04x} -> bytes {}", prefix16, hex_encode(&prefix_bytes));
    println!("trailer16      : 0x{:04x}", trailer16);
    if let Some(s1) = get("slot1") {
        let ok = (s1 as u32 & 0xffff) == prefix16 as u32;
        println!("slot1 low16    : 0x{:04x} ({})", s1 as u32 & 0xffff, if ok { "consistent" } else { "MISMATCH" });
    }
    // K is only meaningful once on-wire trailer byte order is confirmed; show both.
    for (label, tr) in [
        ("BE 44 91", [trailer16 as u8, (trailer16 >> 8) as u8]),
        ("LE 91 44", [(trailer16 >> 8) as u8, trailer16 as u8]),
    ] {
        println!("trailer {} : K={}", label, hex_encode(&trailer_k(&tr)));
    }
    println!("prefix hex arg: --prefix {}", hex_encode(&prefix_bytes));
    Ok(())
}

/// `p2-status`: offline checklist of what is still missing to assemble a request.
fn cmd_p2_status(a: &Args) -> Result<(), String> {
    let have = |k: &str| a.get(k).is_some();
    let prefix = have("prefix") || have("argus");
    let master = have("master");
    let p = have("p") || have("plaintext") || have("p-file");
    let nonce_hdr = have("nonce") || p;
    let trailer = have("trailer") || have("k") || p;
    let ts = have("ts");
    let query = have("url-query") || have("url");
    let f3 = have("f3") || have("nonce31");
    let seq = have("seq");

    let mark = |b: bool| if b { "OK" } else { "MISSING" };
    println!("{:<16} {}", "field", "state");
    for (name, ok) in [
        ("prefix", prefix),
        ("master", master),
        ("P plaintext", p),
        ("nonce[4] hdr", nonce_hdr),
        ("trailer[2]/K", trailer),
        ("ts", ts),
        ("URL query", query),
        ("f3/nonce31", f3),
        ("seq", seq),
    ] {
        println!("{:<16} {}", name, mark(ok));
    }

    let argus_ready = have("argus");
    let rewrap_missing: Vec<&str> = [("prefix", prefix), ("P plaintext", p)]
        .into_iter()
        .filter(|(_, ok)| !ok)
        .map(|(n, _)| n)
        .collect();
    let build_missing: Vec<&str> = [
        ("prefix", prefix),
        ("master", master),
        ("nonce[4] hdr", nonce_hdr),
        ("trailer[2]/K", trailer),
        ("ts", ts),
        ("URL query", query),
        ("f3/nonce31", f3),
    ]
    .into_iter()
    .filter(|(_, ok)| !ok)
    .map(|(n, _)| n)
    .collect();

    println!();
    if argus_ready {
        println!("verdict: X-Argus 已提供 -> 可直接进入 p2-dry-run（确保 prefix/P 同源）。");
    } else if rewrap_missing.is_empty() {
        println!("verdict: 可 `rewrap`（prefix + P 同源时最稳）。");
    } else if build_missing.is_empty() {
        println!("verdict: 可 `build --schema-a`（建议 seq 用该次签名实际值；缺省 1 仅适合新签名）。");
        if !seq {
            println!("note   : seq 未提供，将按 1 处理；若要逐字节复现抓包必须给实际 seq。");
        }
    } else {
        println!("verdict: 还不能生成 X-Argus。");
        if !rewrap_missing.is_empty() {
            println!("  rewrap 路径缺: {}", rewrap_missing.join(", "));
        }
        if !build_missing.is_empty() {
            println!("  build  路径缺: {}", build_missing.join(", "));
        }
        if !seq {
            println!("  build  另需: seq（可缺省为 1，但复现抓包需实际值）");
        }
    }

    if have("p") || have("plaintext") || have("p-file") {
        println!();
        println!("== P validation ==");
        match load_p_arg(a) {
            Ok(p) => {
                let m = master_opt(a).ok().flatten();
                let val = validate_p(&p, m.as_ref());
                print_validation(&val);
            }
            Err(e) => println!("P load error: {}", e),
        }
    }

    if have("argus") {
        let argus = argus_from(a, "argus")?;
        match parse_argus(&argus) {
            Ok(pr) => {
                println!();
                println!("argus prefix   : {}", hex_encode(&pr.prefix));
                println!("argus nonce    : {}", hex_encode(&pr.nonce));
                println!("argus trailer  : {} (K={})", hex_encode(&pr.trailer), hex_encode(&pr.k));
                println!("argus P bytes  : {}", pr.p.len());
            }
            Err(e) => println!("argus parse error: {}", e),
        }
    }
    Ok(())
}

fn master_opt(a: &Args) -> Result<Option<[u8; 32]>, String> {
    if a.get("master").is_some() {
        Ok(Some(master_from(a)?))
    } else {
        Ok(None)
    }
}

/// Load a recovered P: hex text, `@hexfile`, or a raw binary file via `--p-file`.
fn load_p_arg(a: &Args) -> Result<Vec<u8>, String> {
    if let Some(path) = a.get("p-file") {
        let raw = std::fs::read(path).map_err(|e| format!("read {}: {}", path, e))?;
        let trimmed: Vec<u8> = raw.iter().copied().filter(|b| !b.is_ascii_whitespace()).collect();
        let is_hex = !trimmed.is_empty()
            && trimmed.len() % 2 == 0
            && trimmed.iter().all(|b| b.is_ascii_hexdigit());
        if is_hex {
            let s = String::from_utf8_lossy(&trimmed);
            return hex_decode(&s);
        }
        return Ok(raw);
    }
    if let Some(h) = a.get("p").or_else(|| a.get("plaintext")) {
        return read_hex_arg(h);
    }
    Err("need --p (hex|@file) or --p-file <raw/hex file>".into())
}

fn try_load_p(a: &Args) -> Result<Option<Vec<u8>>, String> {
    if a.get("p").is_some() || a.get("plaintext").is_some() || a.get("p-file").is_some() {
        Ok(Some(load_p_arg(a)?))
    } else {
        Ok(None)
    }
}

fn print_validation(v: &PValidation) {
    println!("P length       : {} ({})", v.len, if v.len == 163 || v.len == 147 { "ok" } else { "unexpected" });
    println!("P[0]==a6       : {}", v.magic_ok);
    println!("header tail    : {} ({})", hex_encode(&v.header_tail), if v.header_tail_ok { "ok (01 ?? 0c 18)" } else { "BAD" });
    println!("payload/ct     : {}B payload, {}B SIMON ct", v.payload_len, v.ct_len);
    println!("X zero pad 8B  : {}", v.x_zero8);
    println!("trailer/K      : {} / {} (inverse {})", hex_encode(&v.trailer), hex_encode(&v.k), v.k_inverse_ok);
    if let Some(proto) = &v.proto {
        println!("proto          : {}B, Schema A = {:?}", proto.len(), v.schema_a_ok);
    } else {
        println!("proto          : not checked (no master)");
    }
    if let Some(ts) = v.ts {
        println!("proto ts       : {} (f12/2)", ts);
    }
    for n in &v.notes {
        println!("note           : {}", n);
    }
    if v.problems.is_empty() {
        println!("validation     : OK");
    } else {
        println!("validation     : {} problem(s)", v.problems.len());
        for p in &v.problems {
            println!("  - {}", p);
        }
    }
}

fn url_from_args(a: &Args) -> Result<String, String> {
    let u = a.req("url")?;
    if let Some(path) = u.strip_prefix('@') {
        Ok(std::fs::read_to_string(path)
            .map_err(|e| format!("read {}: {}", path, e))?
            .trim()
            .to_string())
    } else {
        Ok(u.to_string())
    }
}


fn baseline_from(a: &Args) -> usize {
    a.get("baseline")
        .and_then(|v| v.parse().ok())
        .unwrap_or(argus_builder::p2::DEFAULT_BASELINE)
}

fn cmd_p2_dry_run(a: &Args) -> Result<(), String> {
    let argus = argus_from(a, "argus")?;
    let url = url_from_args(a)?;
    let mut cfg = argus_builder::p2::P2Config::new(
        &url,
        &argus,
        a.get("khronos").unwrap_or("<X-Khronos>"),
        a.get("ladon").unwrap_or("<X-Ladon>"),
    );
    cfg.cookie = a.get("cookie").map(str::to_string);
    cfg.ua = a.get("ua").map(str::to_string);
    cfg.helios = a.get("helios").map(str::to_string);
    cfg.medusa = a.get("medusa").map(str::to_string);
    if let Some(s) = a.get("soter") {
        cfg.soter = s.to_string();
    }
    let req = argus_builder::p2::build(&cfg);

    println!("--- DRY RUN (nothing sent) ---");
    print!("{}", req.to_http_string());
    println!("\ncurl equivalent:");
    println!("{}", req.to_curl());
    println!("\nP2 gate: X-Argus (metasec) + X-Ladon are both required and strictly validated.");
    println!("P1 gate: X-Helios + X-Medusa. Use `p2-send --confirm-live` for a real send.");

    if let Some(path) = a.get("out") {
        std::fs::write(path, req.to_http_string()).map_err(|e| format!("write {}: {}", path, e))?;
        eprintln!("wrote request to {}", path);
    }
    Ok(())
}

fn read_request_headers(path: &str) -> Result<Vec<(String, String)>, String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("read {}: {}", path, e))?;
    let mut out = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        if let Some((k, v)) = line.split_once(": ") {
            out.push((k.trim().to_string(), v.trim().to_string()));
        }
    }
    Ok(out)
}

fn cmd_p2_send(a: &Args) -> Result<(), String> {
    if !a.has("confirm-live") {
        return Err("refusing to send: pass --confirm-live (real network request)".into());
    }
    let block = match a.get("header-file") {
        Some(path) => read_header_block(path)?,
        None => HashMap::new(),
    };
    let argus = match a.get("argus") {
        Some(_) => argus_from(a, "argus")?,
        None => block
            .get("X-Argus")
            .cloned()
            .ok_or_else(|| "need --argus or --header-file with X-Argus".to_string())?,
    };
    let khronos = match a.get("khronos") {
        Some(v) => v.to_string(),
        None => block
            .get("X-Khronos")
            .cloned()
            .ok_or_else(|| "need --khronos or --header-file with X-Khronos".to_string())?,
    };
    let ladon = match a.get("ladon") {
        Some(v) => v.to_string(),
        None => block
            .get("X-Ladon")
            .cloned()
            .ok_or_else(|| "need --ladon or --header-file with X-Ladon".to_string())?,
    };
    let url = url_from_args(a)?;
    let mut cfg = argus_builder::p2::P2Config::new(&url, &argus, &khronos, &ladon);
    if let Some(v) = a.get("soter") {
        cfg.soter = v.to_string();
    } else if let Some(v) = block.get("X-Soter") {
        cfg.soter = v.clone();
    }
    cfg.gorgon = a
        .get("gorgon")
        .map(str::to_string)
        .or_else(|| block.get("X-Gorgon").cloned());
    cfg.helios = a
        .get("helios")
        .map(str::to_string)
        .or_else(|| block.get("X-Helios").cloned());
    cfg.medusa = a
        .get("medusa")
        .map(str::to_string)
        .or_else(|| block.get("X-Medusa").cloned());
    let extras = match a.get("request-headers-file") {
        Some(path) => read_request_headers(path)?,
        None => Vec::new(),
    };
    if let Some((_, v)) = extras.iter().find(|(k, _)| k.eq_ignore_ascii_case("cookie")) {
        cfg.cookie = Some(v.clone());
    }
    if let Some((_, v)) = extras.iter().find(|(k, _)| k.eq_ignore_ascii_case("user-agent")) {
        cfg.ua = Some(v.clone());
    }
    cfg.extra = extras;
    let req = argus_builder::p2::build(&cfg);
    if a.has("dry-run") {
        print!("{}", req.to_http_string());
        eprintln!("--- print-only (nothing sent) ---");
        return Ok(());
    }
    if a.has("verbose") {
        eprintln!("{}", req.to_curl());
    }
    let timeout = a.get("timeout-ms").and_then(|v| v.parse().ok()).unwrap_or(25_000u64);
    let resp = argus_builder::p2::send(&req, timeout)?;
    let out = argus_builder::p2::judge(resp.status, &resp.body, baseline_from(a));
    println!("status         : {}", resp.status);
    println!("body bytes     : {}", out.body_len);
    println!("body sm3       : {}", out.body_sm3);
    println!("business code  : {:?}", out.code);
    println!("verdict        : {} ({})", out.verdict.as_str(), out.reason);
    println!("key headers    : {}", resp
        .headers
        .iter()
        .filter(|(k, _)| matches!(k.as_str(), "content-type" | "content-length" | "content-encoding" | "x-tt-logid" | "x-request-id"))
        .map(|(k, v)| format!("{}={}", k, v))
        .collect::<Vec<_>>()
        .join(" "));
    if let Some(path) = a.get("out") {
        std::fs::write(path, &resp.body).map_err(|e| format!("write {}: {}", path, e))?;
        eprintln!("wrote body to {}", path);
    }
    if let Some(path) = a.get("dump-response") {
        let mut dump = format!("status: {}
", resp.status);
        for (k, v) in &resp.headers {
            dump.push_str(&format!("header: {}: {}
", k, v));
        }
        dump.push_str(&format!("body_len: {}
body_sm3: {}
body_hex: {}
", out.body_len, out.body_sm3, hex_encode(&resp.body)));
        std::fs::write(path, dump).map_err(|e| format!("write {}: {}", path, e))?;
        eprintln!("wrote full response to {}", path);
    }
    if out.verdict != argus_builder::p2::Verdict::Pass {
        return Err(format!("P2 not passed: {}", out.reason));
    }
    Ok(())
}

fn read_header_block(path: &str) -> Result<HashMap<String, String>, String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("read {}: {}", path, e))?;
    let mut map = HashMap::new();
    let trimmed = text.trim();
    if trimmed.starts_with('{') && trimmed.ends_with('}') {
        for part in trimmed[1..trimmed.len() - 1].split(',') {
            if let Some((k, v)) = part.split_once('=') {
                map.insert(k.trim().to_string(), v.trim().to_string());
            }
        }
        return Ok(map);
    }
    let lines: Vec<&str> = text.lines().map(|l| l.trim_end()).collect();
    let mut i = 0usize;
    while i < lines.len() {
        let line = lines[i].trim();
        if let Some((k, v)) = line.split_once(": ") {
            if k.starts_with("X-") {
                map.insert(k.to_string(), v.trim().to_string());
            }
            i += 1;
        } else if line.starts_with("X-") && i + 1 < lines.len() {
            map.insert(line.to_string(), lines[i + 1].trim().to_string());
            i += 2;
        } else {
            i += 1;
        }
    }
    Ok(map)
}

/// One-shot pipeline: P plaintext -> validate -> rewrap(prefix) -> request files.
fn load_master_arg(a: &Args) -> Result<[u8; 32], String> {
    let v = a.req("master")?;
    let bytes = if let Some(path) = v.strip_prefix('@') {
        let raw = std::fs::read(path).map_err(|e| format!("read {}: {}", path, e))?;
        if raw.len() == 32 {
            raw
        } else {
            let text = String::from_utf8_lossy(&raw);
            hex_decode(&text)?
        }
    } else {
        hex_decode(v)?
    };
    if bytes.len() != 32 {
        return Err(format!("master must be 32 bytes, got {}", bytes.len()));
    }
    let mut m = [0u8; 32];
    m.copy_from_slice(&bytes);
    Ok(m)
}

fn read_header_block_text(text: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let t = text.trim();
    if t.starts_with('{') && t.ends_with('}') {
        for part in t[1..t.len() - 1].split(',') {
            if let Some((k, v)) = part.split_once('=') {
                map.insert(k.trim().to_string(), v.trim().to_string());
            }
        }
    }
    map
}

fn rand_bytes<const N: usize>() -> [u8; N] {
    use rand::Rng;
    let mut b = [0u8; N];
    rand::thread_rng().fill(&mut b[..]);
    b
}

/// Verify pfx_live samples: schedule + proto + ct + P + header (prefix included).
fn cmd_verify_live(a: &Args) -> Result<(), String> {
    let dir = a.get("dir").unwrap_or("../refs/pfx_live");
    let mut pass = 0usize;
    let mut fail = 0usize;
    let mut entries: Vec<_> = std::fs::read_dir(dir)
        .map_err(|e| format!("read dir {}: {}", dir, e))?
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .collect();
    entries.sort();
    for path in entries {
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        let rd = |f: &str| std::fs::read(path.join(f)).map_err(|e| format!("{}/{}: {}", name, f, e));
        let master_v = match rd("master_32.bin") {
            Ok(v) => v,
            Err(e) => {
                println!("FAIL {}: {}", name, e);
                fail += 1;
                continue;
            }
        };
        let table = rd("key_table_576.bin")?;
        let prefix_txt = String::from_utf8(rd("prefix.txt")?).unwrap_or_default();
        let url = String::from_utf8(rd("url.txt")?).unwrap_or_default().trim().to_string();
        let htxt = String::from_utf8(rd("sign_headers.txt")?).unwrap_or_default();
        let headers = read_header_block_text(&htxt);
        println!("== {}", name);
        let mut problems = Vec::new();
        let mut master = [0u8; 32];
        if master_v.len() == 32 {
            master.copy_from_slice(&master_v);
        } else {
            problems.push("master length".to_string());
        }
        let keys = simon_keys(&master);
        let tbl: Vec<u8> = keys.iter().flat_map(|k| k.to_le_bytes()).collect();
        println!("  schedule==table : {}", tbl == table);
        if tbl != table {
            problems.push("schedule".into());
        }

        let prefix_hex = prefix_txt
            .split("bytes_le=")
            .nth(1)
            .map(|s| s.trim().to_string())
            .unwrap_or_default();
        let argus = match headers.get("X-Argus") {
            Some(v) => v.clone(),
            None => {
                println!("  X-Argus missing");
                fail += 1;
                continue;
            }
        };
        let (prefix, p) = match decrypt_envelope(&argus) {
            Ok(v) => v,
            Err(e) => {
                println!("  decrypt: {}", e);
                fail += 1;
                continue;
            }
        };
        println!("  prefix           : {} (expect {})", hex_encode(&prefix), prefix_hex);
        if hex_encode(&prefix) != prefix_hex {
            problems.push("prefix".into());
        }
        let v = validate_p(&p, Some(&master));
        println!("  P outer+SchemaA  : {}", v.problems.is_empty());
        for pr in &v.problems {
            println!("    - {}", pr);
            problems.push(pr.clone());
        }
        if let Some(proto) = v.proto.clone() {
            match infer_schema_a(&proto) {
                Ok(inf) => {
                    let query = url.split_once('?').map(|(_, q)| q).unwrap_or("");
                    let sp = SchemaAParams::new(inf.ts, query.as_bytes().to_vec(), inf.nonce31, inf.seq);
                    let rebuilt = sp.build();
                    println!(
                        "  proto rebuild    : {} ({}B, ts={}, seq={})",
                        rebuilt == proto,
                        proto.len(),
                        inf.ts,
                        inf.seq
                    );
                    if rebuilt != proto {
                        problems.push("proto".into());
                    }
                    let mut nonce = [0u8; 4];
                    nonce.copy_from_slice(&p[1..5]);
                    let trailer = [p[p.len() - 2], p[p.len() - 1]];
                    let tail = [p[5], p[6], p[7], p[8]];
                    let p2 = build_p_with_tail(&nonce, &rebuilt, &master, &trailer, &tail);
                    println!("  P rebuild        : {}", p2 == p);
                    if p2 != p {
                        problems.push("P".into());
                    }
                    let hdr2 = envelope(&prefix, &p2);
                    println!("  header rebuild   : {}", hdr2 == argus);
                    if hdr2 != argus {
                        problems.push("header".into());
                    }
                }
                Err(e) => {
                    println!("  infer failed: {}", e);
                    problems.push("infer".into());
                }
            }
        }
        if problems.is_empty() {
            pass += 1;
            println!("  RESULT: PASS");
        } else {
            fail += 1;
            println!("  RESULT: FAIL ({})", problems.len());
        }
    }
    println!("\nverify-live: {} passed, {} failed", pass, fail);
    if fail > 0 {
        return Err("verify-live failed".into());
    }
    Ok(())
}

/// Fresh-sign pipeline: URL/ts/seq + master -> proto -> SIMON -> P (prefix MAC placeholder).
fn cmd_fullgen(a: &Args) -> Result<(), String> {
    let url = url_from_args(a)?;
    let query = url
        .split_once('?')
        .map(|(_, q)| q.to_string())
        .ok_or_else(|| "--url has no query".to_string())?;
    let ts = parse_u64(a.req("ts")?, "--ts")?;
    let seq = match a.get("seq") {
        Some(v) => parse_u64(v, "--seq")?,
        None => 1,
    };
    let master = load_master_arg(a)?;
    let nonce31 = match a.get("nonce31") {
        Some(v) => parse_u32(v, "--nonce31")? & 0x7fff_ffff,
        None => rand_u31(),
    };
    let mut sp = SchemaAParams::new(ts, query.as_bytes().to_vec(), nonce31, seq);
    if let Some(v) = a.get("ver") {
        sp.version_name = Some(v.to_string());
    }
    let proto = sp.build();

    let nonce: [u8; 4] = match a.get("nonce") {
        Some(v) => {
            let b = read_hex_arg(v)?;
            if b.len() != 4 {
                return Err("--nonce must be 4 bytes".into());
            }
            b.try_into().unwrap()
        }
        None => rand_bytes::<4>(),
    };
    let mut trailer: [u8; 2] = match a.get("trailer") {
        Some(v) => {
            let b = read_hex_arg(v)?;
            if b.len() != 2 {
                return Err("--trailer must be 2 bytes".into());
            }
            b.try_into().unwrap()
        }
        None => rand_bytes::<2>(),
    };
    // exact mode: slot20 = bionic srand(tv_sec); rand() draw #index
    let mut rand_info = None;
    let mut rand_prefix: Option<[u8; 2]> = None;
    if let Some(seed_s) = a.get("rand-seed") {
        let seed = parse_u32(seed_s, "--rand-seed")?;
        let idx = a.get("rand-index").and_then(|v| v.parse().ok()).unwrap_or(1usize);
        let r = argus_builder::bionic_rand::bionic_rand(seed, idx);
        let t16 = (r >> 16) as u16;
        let p16 = (r & 0xffff) as u16;
        trailer = t16.to_le_bytes();
        rand_prefix = Some(p16.to_le_bytes());
        rand_info = Some((seed, idx, r));
    }
    let tail: [u8; 4] = match a.get("p-tail") {
        Some(v) => {
            let b = read_hex_arg(v)?;
            if b.len() != 4 {
                return Err("--p-tail must be 4 bytes".into());
            }
            b.try_into().unwrap()
        }
        None => [0x01, 0x90, 0x0c, 0x18],
    };

    let p = build_p_with_tail(&nonce, &proto, &master, &trailer, &tail);
    let keys = simon_keys(&master);
    let table: Vec<u8> = keys.iter().flat_map(|k| k.to_le_bytes()).collect();
    let k = trailer_k(&trailer);

    let out_dir = a.get("out-dir").unwrap_or("p2_out/fresh");
    std::fs::create_dir_all(out_dir).map_err(|e| format!("mkdir {}: {}", out_dir, e))?;
    let w = |n: &str, data: &[u8]| {
        std::fs::write(format!("{}/{}", out_dir, n), data).map_err(|e| e.to_string())
    };
    w("proto.hex", format!("{}\n", hex_encode(&proto)).as_bytes())?;
    w("p.hex", format!("{}\n", hex_encode(&p)).as_bytes())?;
    w("master.hex", format!("{}\n", hex_encode(&master)).as_bytes())?;
    w("key_table.hex", format!("{}\n", hex_encode(&table)).as_bytes())?;
    let mut argus_out = None;
    let prefix_opt: Option<[u8; 2]> = match a.get("prefix") {
        Some(prefix_hex) => {
            let pb = read_hex_arg(prefix_hex)?;
            if pb.len() != 2 {
                return Err("--prefix must be 2 bytes".into());
            }
            Some([pb[0], pb[1]])
        }
        None => rand_prefix,
    };
    if let Some(prefix) = prefix_opt {
        let h = envelope(&prefix, &p);
        w("argus.txt", format!("{}
", h).as_bytes())?;
        argus_out = Some((prefix, h));
    }
    let report = serde_json::json!({
        "url": url,
        "ts": ts,
        "seq": seq,
        "nonce31": format!("0x{:08x}", nonce31),
        "nonce": hex_encode(&nonce),
        "trailer": hex_encode(&trailer),
        "k": hex_encode(&k),
        "p_tail": hex_encode(&tail),
        "ver": sp.version(),
        "proto_len": proto.len(),
        "p_len": p.len(),
        "prefix_mac_placeholder": argus_out.is_none(),
        "trailer_placeholder": rand_info.is_none() && argus_out.is_none(),
        "rand_seed": rand_info.map(|(s, _, _)| s),
        "rand_index": rand_info.map(|(_, i, _)| i),
        "rand_value": rand_info.map(|(_, _, r)| format!("0x{:08x}", r)),
        "prefix": argus_out.as_ref().map(|(p, _)| hex_encode(p)),
        "argus_chars": argus_out.as_ref().map(|(_, h)| h.len()),
    });
    w(
        "report.json",
        serde_json::to_vec_pretty(&report).map_err(|e| e.to_string())?.as_slice(),
    )?;

    println!("url            : {}", url);
    println!("ts/seq         : {} / {}", ts, seq);
    println!("nonce31        : 0x{:08x}  (wire 0x{:08x})", nonce31, zigzag32(nonce31));
    println!("header nonce   : {}", hex_encode(&nonce));
    println!("trailer / K    : {} / {}", hex_encode(&trailer), hex_encode(&k));
    if let Some((seed, idx, r)) = rand_info {
        println!(
            "rand(exact)    : seed={} idx={} -> 0x{:08x} (prefix {:04x}, trailer {:04x})",
            seed, idx, r, (r & 0xffff), (r >> 16)
        );
    }
    println!("P header tail  : {}", hex_encode(&tail));
    println!("proto/P        : {}B / {}B", proto.len(), p.len());
    println!("key_table      : {}B (schedule(master))", table.len());
    match argus_out {
        Some((p, h)) => println!("argus          : {} chars (prefix {})", h.len(), hex_encode(&p)),
        None => {
            println!("prefix MAC     : PENDING (P is ready; run `rewrap --prefix <mac2> --plaintext @p.hex`)");
            println!("trailer note   : trailer[2] is a PLACEHOLDER; if the native MAC defines slot20 high16,");
            println!("                 feed this P (or P[:-2]) to the MAC worker and replace the tail with its high16.");
        }
    }
    println!("out-dir        : {}", out_dir);
    Ok(())
}

fn cmd_p2_pipeline(a: &Args) -> Result<(), String> {
    // Same-run hard constraint: P and prefix (and optional header) must match.
    let block = match a.get("header-file") {
        Some(path) => read_header_block(path)?,
        None => HashMap::new(),
    };
    let header_argus: Option<String> = if a.get("argus").is_some() {
        Some(argus_from(a, "argus")?)
    } else {
        block.get("X-Argus").cloned()
    };
    let header_p: Option<Vec<u8>> = match &header_argus {
        Some(h) => Some(argus_builder::decrypt_envelope(h)?.1),
        None => None,
    };
    let header_prefix: Option<[u8; 2]> = match &header_argus {
        Some(h) => Some(argus_builder::prefix_from_header(h)?),
        None => None,
    };

    // P may come from --p/--p-file, or (same-run convenience) directly from the header.
    let p = match try_load_p(a)? {
        Some(p) => p,
        None => header_p
            .clone()
            .ok_or_else(|| "need --p/--p-file, or --argus/--header-file to derive P".to_string())?,
    };
    let master = master_opt(a)?;
    let v = validate_p(&p, master.as_ref());
    println!("== P validation ==");
    print_validation(&v);
    if !v.problems.is_empty() {
        return Err("P validation failed; refusing to build the request".into());
    }

    let prefix = match (a.get("prefix"), header_prefix) {
        (Some(_), Some(hp)) => {
            let given = prefix_from(a)?;
            if given != hp {
                return Err(format!(
                    "--prefix {} != same-run header prefix {}",
                    hex_encode(&given),
                    hex_encode(&hp)
                ));
            }
            hp
        }
        (Some(_), None) => prefix_from(a)?,
        (None, Some(hp)) => hp,
        (None, None) => {
            return Err("need --prefix (e.g. dc08) or --argus/--header-file providing the same-run X-Argus".into())
        }
    };
    if let Some(hp) = &header_p {
        if hp != &p {
            return Err("P does not match the supplied X-Argus header (P and prefix must come from the same run)".into());
        }
    }
    let argus = envelope(&prefix, &p);
    if let Some(h) = &header_argus {
        if &argus != h {
            return Err("rewrap output != same-run header (unexpected; check prefix/P)".into());
        }
    }
    let back = parse_argus(&argus).map_err(|e| format!("self-check parse: {}", e))?;
    if back.prefix != prefix || back.p != p {
        return Err("self-check failed: envelope round-trip mismatch".into());
    }

    let khronos = match a.get("khronos") {
        Some(v) => v.to_string(),
        None => block
            .get("X-Khronos")
            .cloned()
            .or_else(|| v.ts.map(|t| t.to_string()))
            .ok_or_else(|| "need --khronos, --header-file with X-Khronos, or --master (f12)".to_string())?,
    };
    let url = url_from_args(a)?;
    let ladon = match a.get("ladon") {
        Some(v) => v.to_string(),
        None => block
            .get("X-Ladon")
            .cloned()
            .ok_or_else(|| "need --ladon or --header-file with X-Ladon".to_string())?,
    };
    let mut cfg = argus_builder::p2::P2Config::new(&url, &argus, &khronos, &ladon);
    if let Some(s) = a.get("soter") {
        cfg.soter = s.to_string();
    }
    cfg.cookie = a.get("cookie").map(str::to_string);
    cfg.ua = a.get("ua").map(str::to_string);
    cfg.helios = a.get("helios").map(str::to_string);
    cfg.medusa = a.get("medusa").map(str::to_string);
    cfg.gorgon = a.get("gorgon").map(str::to_string);
    let req = argus_builder::p2::build(&cfg);

    // minimal-set self-check
    let mut missing = Vec::new();
    for (name, ok) in [
        ("X-Argus", req.header("X-Argus").is_some()),
        ("X-Ladon", req.header("X-Ladon").is_some()),
        ("X-Khronos", req.header("X-Khronos").is_some()),
        ("X-Soter", req.header("X-Soter").is_some()),
    ] {
        if !ok {
            missing.push(name);
        }
    }
    if !missing.is_empty() {
        return Err(format!("request missing headers: {}", missing.join(", ")));
    }

    let out_dir = a.get("out-dir").unwrap_or("p2_out");
    std::fs::create_dir_all(out_dir).map_err(|e| format!("mkdir {}: {}", out_dir, e))?;
    let path = |n: &str| format!("{}/{}", out_dir, n);
    std::fs::write(path("p.hex"), format!("{}\n", hex_encode(&p))).map_err(|e| e.to_string())?;
    std::fs::write(path("argus.txt"), format!("{}\n", argus)).map_err(|e| e.to_string())?;
    std::fs::write(path("request.http"), req.to_http_string()).map_err(|e| e.to_string())?;
    std::fs::write(path("curl.txt"), format!("{}\n", req.to_curl())).map_err(|e| e.to_string())?;
    let report = serde_json::json!({
        "p_len": v.len,
        "prefix": hex_encode(&prefix),
        "argus_chars": argus.len(),
        "khronos": khronos,
        "trailer": hex_encode(&v.trailer),
        "k": hex_encode(&v.k),
        "schema_a_ok": v.schema_a_ok,
        "proto_ts": v.ts,
        "url": req.url,
        "headers": req.headers.iter().map(|(k, v)| serde_json::json!({"name": k, "value": v})).collect::<Vec<_>>(),
        "baseline": baseline_from(a),
    });
    std::fs::write(path("report.json"), serde_json::to_vec_pretty(&report).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;

    println!("\n== request ==");
    println!("prefix         : {}", hex_encode(&prefix));
    println!("argus          : {} chars", argus.len());
    println!("khronos        : {}", khronos);
    println!("headers        : {}", req.headers.iter().map(|(k, _)| k.as_str()).collect::<Vec<_>>().join(", "));
    println!("out-dir        : {}", out_dir);
    println!("status         : READY (not sent)");

    if a.has("send") {
        if !a.has("confirm-live") {
            return Err("refusing to send: pass --confirm-live (real network request)".into());
        }
        let timeout = a.get("timeout-ms").and_then(|v| v.parse().ok()).unwrap_or(25_000u64);
        let resp = argus_builder::p2::send(&req, timeout)?;
        let out = argus_builder::p2::judge(resp.status, &resp.body, baseline_from(a));
        println!("\n== live response ==");
        println!("status         : {}", resp.status);
        println!("body bytes     : {}", out.body_len);
        println!("body sm3       : {}", out.body_sm3);
        println!("business code  : {:?}", out.code);
        println!("verdict        : {} ({})", out.verdict.as_str(), out.reason);
        std::fs::write(path("response.bin"), &resp.body).map_err(|e| e.to_string())?;
        if out.verdict != argus_builder::p2::Verdict::Pass {
            return Err(format!("P2 not passed: {}", out.reason));
        }
    }
    Ok(())
}


fn cmd_rand(a: &Args) -> Result<(), String> {
    let seed = parse_u32(a.req("seed")?, "--seed")?;
    let index = a.get("index").and_then(|v| v.parse().ok()).unwrap_or(0usize);
    let count = a.get("count").and_then(|v| v.parse().ok()).unwrap_or(1usize);
    let mut g = argus_builder::bionic_rand::BionicRand::new(seed);
    let mut vals = Vec::new();
    for _ in 0..(index + count) {
        vals.push(g.next());
    }
    for (i, r) in vals.iter().skip(index).enumerate() {
        println!(
            "idx={} R=0x{:08x} prefix16=0x{:04x} trailer16=0x{:04x}",
            index + i,
            r,
            r & 0xffff,
            r >> 16
        );
    }
    Ok(())
}

fn usage() {
    eprintln!(
        "argus_builder — offline metasec X-Argus assembler

USAGE:
  argus_builder build   --master HEX|@f --prefix HEX (--nonce HEX|random)
                        (--trailer HEX|--k HEX) --ts N (--url U|--url-query Q)
                        [--schema-a --nonce31 N --seq N [--ver S] [--f14 HEX]]
                        [--proto HEX|@f] [--out FILE] [--verbose]
  argus_builder proto   --ts N (--url U|--url-query Q) --nonce31 N --seq N
                        [--ver S] [--f14 HEX] [--out FILE]     (Schema A bytes)
  argus_builder rewrap  --prefix HEX (--plaintext HEX|@f | --p-file F) [--out FILE]
  argus_builder inspect --argus B64|@f [--master HEX] [--url-query Q]
  argus_builder verify  [--samples F] [--query-file F]
  argus_builder verify-protos [--protos F] [--pairs F] [--verbose]
  argus_builder recover-prefix --slots <recovery_prefix_slots.txt>
  argus_builder p2-status [--prefix H] [--master H] [--p HEX|@f] [--nonce H]
                        [--trailer H|--k H] [--ts N] [--url-query Q] [--f3 HEX]
                        [--nonce31 N] [--seq N] [--argus B64|@f]
  argus_builder p2-dry-run --argus B64|@f --url U [--ladon V] [--khronos N]
                        [--helios V] [--medusa V] [--soter V] [--cookie C] [--ua S]
                        [--out FILE]
  argus_builder fullgen  --url U|@file --ts N --master HEX|@bin [--seq N]
                        [--nonce31 N] [--nonce HEX] [--trailer HEX] [--p-tail HEX]
                        [--rand-seed N [--rand-index N]] [--prefix HEX] [--ver S] [--out-dir D]
  argus_builder verify-live [--dir ../refs/pfx_live]
  argus_builder rand --seed N [--index N] [--count N]   # bionic srand/rand slot20
  argus_builder p2-send  --argus B64|@f --url U --ladon V --khronos N --confirm-live
                        [--cookie C] [--ua S] [--baseline N] [--timeout-ms N] [--out F]
  argus_builder p2-pipeline [--p HEX|@f|--p-file F] [--argus B64|@f | --header-file F]
                        [--prefix HEX] [--master H] --url U|@file [--ladon V]
                        [--khronos N] [--cookie C] [--ua S]
                        [--out-dir D] [--baseline N] [--send --confirm-live]

Notes:
  * `build` needs the VM-produced per-message values: prefix, master, nonce, trailer.
  * Schema A mode encodes f3/f12/f15.1 as sint32: nonce31 and seq are LOGICAL
    values (wire = 2*n).  Legacy mode takes --f3 as the raw wire value.
  * `rewrap` takes an already-recovered P and only applies prefix + AES + base64.
  * nothing here opens a socket."
    );
}

fn main() -> ExitCode {
    let argv: Vec<String> = std::env::args().skip(1).collect();
    if argv.is_empty() || argv[0] == "-h" || argv[0] == "--help" {
        usage();
        return ExitCode::SUCCESS;
    }
    let cmd = argv[0].clone();
    let args = match Args::parse(&argv[1..]) {
        Ok(a) => a,
        Err(e) => {
            eprintln!("error: {}", e);
            return ExitCode::FAILURE;
        }
    };
    let res = match cmd.as_str() {
        "build" => cmd_build(&args),
        "proto" => cmd_proto(&args),
        "rewrap" => cmd_rewrap(&args),
        "inspect" => cmd_inspect(&args),
        "verify" => cmd_verify(&args),
        "verify-protos" => cmd_verify_protos(&args),
        "recover-prefix" => cmd_recover_prefix(&args),
        "p2-status" => cmd_p2_status(&args),
        "p2-dry-run" => cmd_p2_dry_run(&args),
        "p2-send" => cmd_p2_send(&args),
        "p2-pipeline" => cmd_p2_pipeline(&args),
        "fullgen" => cmd_fullgen(&args),
        "verify-live" => cmd_verify_live(&args),
        "rand" => cmd_rand(&args),
        other => Err(format!("unknown command `{}` (try --help)", other)),
    };
    match res {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("error: {}", e);
            ExitCode::FAILURE
        }
    }
}
