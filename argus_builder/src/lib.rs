//! Offline assembler & inspector for the Fanqie app (metasec) `X-Argus` header.
//!
//! Everything in this crate is derived from historical capture material in
//! `../refs` (see `docs/ARGUS_FORMAT.md`).  It is *pure assembly*: it never runs
//! the app, the metasec VM, adb, or any network request.  The per-message values
//! that the VM produces (`prefix`, `nonce`, `f3`, `trailer`, `master`) are inputs.
//!
//! Envelope (byte-verified against 14 captured headers):
//!
//! ```text
//! argus = base64( prefix[2] || AES-128-CBC(P, key=md5(KEY_SEED), iv=md5(IV_SEED)) )   // PKCS#7
//! P     = a6 | nonce[4] | 01 10 0c 18 | payload | trailer[2]
//! X     = 00*8 || SIMON128/256(PKCS#7(proto), keys = key_schedule(master))
//! payload[i] = X[len-1-i] XOR K[i%4]
//! K32   = ~( ((t0<<11)|t1) ^ (t0>>5) ^ t0 )      // t0,t1 = trailer, K stored big-endian
//! ```

pub mod p2;
pub mod bionic_rand;
pub mod official;

use aes::Aes128;
use base64::Engine;
use cbc::cipher::{block_padding::Pkcs7, BlockDecryptMut, BlockEncryptMut, KeyIvInit};
use md5::{Digest as Md5Digest, Md5};
use sm3::Sm3;

type Aes128CbcEnc = cbc::Encryptor<Aes128>;
type Aes128CbcDec = cbc::Decryptor<Aes128>;

pub const KEY_SEED: [u8; 16] = [
    0xac, 0x1a, 0xda, 0xae, 0x95, 0xa7, 0xaf, 0x94, 0xa5, 0x11, 0x4a, 0xb3, 0xb3, 0xa9, 0x7d, 0xd8,
];
pub const IV_SEED: [u8; 16] = [
    0x00, 0x50, 0xaa, 0x0a, 0x39, 0x31, 0x4c, 0x40, 0x52, 0x8c, 0xae, 0xc9, 0x52, 0x56, 0xc2, 0x8c,
];

/// Header tag of the outer plaintext `P`.
pub const P_MAGIC: u8 = 0xa6;
/// Classic header bytes that follow the 4-byte nonce (14 captured 2026-12-02 samples).
///
/// runL (2026-12-03) carries `01 50 0c 18` at the same position: byte 6 varies
/// (0x10 vs 0x50), bytes 5/7/8 are stable.  Use [`header_tail_ok`] for validation.
pub const P_HEADER_TAIL: [u8; 4] = [0x01, 0x10, 0x0c, 0x18];

/// Accept the observed header-tail family: `01 ?? ?? 18`.
///
/// Observed: `01 10 0c 18` (2026-12-02 batch), `01 50 0c 18` (runL batch),
/// `01 90 0c 18` (pfx_live B batch), `01 90 06 18` (pfx_live A registerkey).
/// Byte 5 and byte 8 are stable; bytes 6/7 are request/context dependent.
pub fn header_tail_ok(tail: &[u8]) -> bool {
    tail.len() == 4 && tail[0] == 0x01 && tail[3] == 0x18
}
/// SIMON key-schedule `z` sequence (identical to the app-format signer).
pub const SIMON_ZC: u64 = 0x3dc9_4c3a_046d_678b;

/// f15 submessage bytes that follow field 1 (fields 2..4).
///
/// REPORT.md prints the tail value as `0x54e1be`; that is the little-endian
/// reading of the on-wire varint bytes `be e1 54`.  The actual varint value is
/// `0x1530be`, and all 89 captured Schema-A protos carry exactly these bytes.
pub const F15_TAIL: [u8; 12] = [
    0x10, 0xbe, 0xe1, 0x54, 0x18, 0xbe, 0xe1, 0x54, 0x20, 0xbe, 0xe1, 0x54,
];
/// varint value of the f15 tail fields (fields 2..4).
pub const F15_CONST: u64 = 0x1530_be;

// ---------------------------------------------------------------------------
// hex helpers
// ---------------------------------------------------------------------------

pub fn hex_encode(data: &[u8]) -> String {
    let mut s = String::with_capacity(data.len() * 2);
    for b in data {
        s.push_str(&format!("{:02x}", b));
    }
    s
}

pub fn hex_decode(s: &str) -> Result<Vec<u8>, String> {
    let s = s.trim();
    if s.len() % 2 != 0 {
        return Err(format!("odd-length hex string ({} chars)", s.len()));
    }
    let mut out = Vec::with_capacity(s.len() / 2);
    let bytes = s.as_bytes();
    for i in (0..bytes.len()).step_by(2) {
        let hi = (bytes[i] as char)
            .to_digit(16)
            .ok_or_else(|| format!("invalid hex at {}", i))?;
        let lo = (bytes[i + 1] as char)
            .to_digit(16)
            .ok_or_else(|| format!("invalid hex at {}", i + 1))?;
        out.push(((hi << 4) | lo) as u8);
    }
    Ok(out)
}

#[allow(dead_code)]
fn fixed<const N: usize>(hex: &str, what: &str) -> Result<[u8; N], String> {
    let v = hex_decode(hex)?;
    if v.len() != N {
        return Err(format!("{} must be {} bytes, got {}", what, N, v.len()));
    }
    let mut out = [0u8; N];
    out.copy_from_slice(&v);
    Ok(out)
}

pub fn read_hex_arg(v: &str) -> Result<Vec<u8>, String> {
    if let Some(rest) = v.strip_prefix('@') {
        let text = std::fs::read_to_string(rest).map_err(|e| format!("read {}: {}", rest, e))?;
        hex_decode(&text)
    } else {
        hex_decode(v)
    }
}

// ---------------------------------------------------------------------------
// hashes / SEED envelope
// ---------------------------------------------------------------------------

pub fn md5_bytes(data: &[u8]) -> [u8; 16] {
    let mut h = Md5::new();
    h.update(data);
    let d = h.finalize();
    let mut out = [0u8; 16];
    out.copy_from_slice(&d);
    out
}

pub fn sm3_bytes(data: &[u8]) -> [u8; 32] {
    let mut h = Sm3::new();
    h.update(data);
    let d = h.finalize();
    let mut out = [0u8; 32];
    out.copy_from_slice(&d);
    out
}

/// Per-signing master: SM3(KEY_SEED || IV_SEED || le32(rand1) || KEY_SEED || IV_SEED).
/// rand1 is the first bionic rand() draw consumed by the signer; prefix16 = rand1 & 0xffff.
pub fn master_from_rand(rand1: u32) -> [u8; 32] {
    let mut m = [0u8; 68];
    m[0..16].copy_from_slice(&KEY_SEED);
    m[16..32].copy_from_slice(&IV_SEED);
    m[32..36].copy_from_slice(&rand1.to_le_bytes());
    m[36..52].copy_from_slice(&KEY_SEED);
    m[52..68].copy_from_slice(&IV_SEED);
    sm3_bytes(&m)
}

pub fn sm3_prefix6(data: &[u8]) -> [u8; 6] {
    let d = sm3_bytes(data);
    let mut out = [0u8; 6];
    out.copy_from_slice(&d[..6]);
    out
}

pub fn argus_aes_key() -> [u8; 16] {
    md5_bytes(&KEY_SEED)
}

pub fn argus_aes_iv() -> [u8; 16] {
    md5_bytes(&IV_SEED)
}

// ---------------------------------------------------------------------------
// SIMON 128/256 (same custom key schedule as the app)
// ---------------------------------------------------------------------------

fn rotr(x: u64, n: u32) -> u64 {
    x.rotate_right(n)
}

/// Expand the 32-byte per-message master into the 72-key table.
/// `master` is the raw memory image: 4 little-endian u64 words.
pub fn simon_keys(master: &[u8; 32]) -> [u64; 72] {
    let mut k = [0u64; 72];
    for i in 0..4 {
        k[i] = u64::from_le_bytes(master[i * 8..i * 8 + 8].try_into().unwrap());
    }
    for i in 0..68 {
        let idx = if i <= 61 { i } else { i - 62 };
        let zbit = (SIMON_ZC >> idx) & 1;
        let u = k[i + 1] ^ rotr(k[i + 3], 3);
        k[i + 4] = k[i] ^ rotr(u, 1) ^ u ^ (0xffff_ffff_ffff_fffc | zbit);
    }
    k
}

#[inline]
fn simon_f(y: u64) -> u64 {
    (y.rotate_left(1) & y.rotate_left(8)) ^ y.rotate_left(2)
}

pub fn simon_encrypt_block(x0: u64, y0: u64, keys: &[u64; 72]) -> (u64, u64) {
    let (mut x, mut y) = (x0, y0);
    for &kk in keys.iter() {
        let ny = x ^ simon_f(y) ^ kk;
        x = y;
        y = ny;
    }
    (x, y)
}

pub fn simon_decrypt_block(x0: u64, y0: u64, keys: &[u64; 72]) -> (u64, u64) {
    let (mut x, mut y) = (x0, y0);
    for &kk in keys.iter().rev() {
        let px = y ^ simon_f(x) ^ kk;
        y = x;
        x = px;
    }
    (x, y)
}

pub fn simon_encrypt_ct(data: &[u8], keys: &[u64; 72]) -> Vec<u8> {
    let mut out = Vec::with_capacity(data.len());
    for chunk in data.chunks(16) {
        let a = u64::from_le_bytes(chunk[0..8].try_into().unwrap());
        let b = u64::from_le_bytes(chunk[8..16].try_into().unwrap());
        let (ea, eb) = simon_encrypt_block(a, b, keys);
        out.extend_from_slice(&ea.to_le_bytes());
        out.extend_from_slice(&eb.to_le_bytes());
    }
    out
}

pub fn simon_decrypt_ct(ct: &[u8], keys: &[u64; 72]) -> Vec<u8> {
    let mut out = Vec::with_capacity(ct.len());
    for chunk in ct.chunks(16) {
        let a = u64::from_le_bytes(chunk[0..8].try_into().unwrap());
        let b = u64::from_le_bytes(chunk[8..16].try_into().unwrap());
        let (ea, eb) = simon_decrypt_block(a, b, keys);
        out.extend_from_slice(&ea.to_le_bytes());
        out.extend_from_slice(&eb.to_le_bytes());
    }
    out
}

// ---------------------------------------------------------------------------
// PKCS#7
// ---------------------------------------------------------------------------

pub fn pkcs7_pad(data: &[u8]) -> Vec<u8> {
    let pad = 16 - (data.len() % 16);
    let mut out = data.to_vec();
    out.extend(std::iter::repeat(pad as u8).take(pad));
    out
}

pub fn pkcs7_unpad(data: &[u8]) -> Result<Vec<u8>, String> {
    let n = *data.last().ok_or("empty PKCS#7 input")? as usize;
    if n == 0 || n > 16 || n > data.len() {
        return Err(format!("bad PKCS#7 pad byte 0x{:02x}", n));
    }
    if data[data.len() - n..].iter().any(|&b| b != n as u8) {
        return Err("PKCS#7 padding bytes inconsistent".into());
    }
    Ok(data[..data.len() - n].to_vec())
}

// ---------------------------------------------------------------------------
// trailer -> K
// ---------------------------------------------------------------------------

/// 4-byte big-endian K derived from the 2-byte trailer `t0, t1`.
pub fn trailer_k(trailer: &[u8; 2]) -> [u8; 4] {
    let t0 = trailer[0] as u32;
    let t1 = trailer[1] as u32;
    let k = !(((t0 << 11) | t1) ^ (t0 >> 5) ^ t0);
    k.to_be_bytes()
}

/// Invert `trailer_k` (brute force over the 256 possible t0 values).
pub fn k_to_trailer(k: [u8; 4]) -> Option<[u8; 2]> {
    let a = !u32::from_be_bytes(k);
    for t0 in 0u32..256 {
        let x = a ^ (t0 >> 5) ^ t0;
        if (x >> 11) == t0 && (x & 0x700) == 0 {
            return Some([t0 as u8, (x & 0xff) as u8]);
        }
    }
    None
}

// ---------------------------------------------------------------------------
// protobuf body
// ---------------------------------------------------------------------------

fn varint(mut v: u64) -> Vec<u8> {
    let mut out = Vec::with_capacity(10);
    loop {
        let b = (v & 0x7f) as u8;
        v >>= 7;
        if v == 0 {
            out.push(b);
            break;
        }
        out.push(b | 0x80);
    }
    out
}

fn f_varint(field: u32, value: u64) -> Vec<u8> {
    let mut out = varint(((field as u64) << 3) | 0);
    out.extend(varint(value));
    out
}

fn f_bytes(field: u32, data: &[u8]) -> Vec<u8> {
    let mut out = varint(((field as u64) << 3) | 2);
    out.extend(varint(data.len() as u64));
    out.extend_from_slice(data);
    out
}

/// All inputs that determine the metasec signing protobuf.
///
/// Defaults reproduce the shipped app 6.8.1.32 exactly (14 captured samples).
#[derive(Clone, Debug)]
pub struct ProtoParams {    pub ts: u64,
    pub url_query: Vec<u8>,
    pub f1: u64,
    pub f2: u64,
    pub f3: u32,
    pub f4: String,
    pub f6: String,
    pub f7: String,
    pub f8: String,
    pub f9: u64,
    pub f10: [u8; 8],
    pub f13: Option<[u8; 6]>,
    pub f14: Option<[u8; 6]>,
    pub f15_first: u64,
    pub f15_const: u64,
    pub f20: String,
    pub f21: u64,
}

impl ProtoParams {
    pub fn new(ts: u64, url_query: impl Into<Vec<u8>>, f3: u32) -> Self {
        Self {
            ts,
            url_query: url_query.into(),
            f1: 0x4040_1252,
            f2: 2,
            f3,
            f4: "3019".into(),
            f6: "1611921764".into(),
            f7: "6.8.1.32".into(),
            f8: "v04.07.01-ml-android".into(),
            f9: 0x080e_0200,
            f10: [0u8; 8],
            f13: None,
            f14: None,
            f15_first: 4,
            f15_const: 1_388_734,
            f20: "none".into(),
            f21: 0x2e2,
        }
    }
}

/// Serialize the signing protobuf (field order fixed as captured:
/// 1,2,3,4,6,7,8,9,10,12,13,14,15,20,21).
pub fn build_proto(p: &ProtoParams) -> Vec<u8> {
    let mut m = Vec::with_capacity(128);
    m.extend(f_varint(1, p.f1));
    m.extend(f_varint(2, p.f2));
    m.extend(f_varint(3, p.f3 as u64));
    m.extend(f_bytes(4, p.f4.as_bytes()));
    m.extend(f_bytes(6, p.f6.as_bytes()));
    m.extend(f_bytes(7, p.f7.as_bytes()));
    m.extend(f_bytes(8, p.f8.as_bytes()));
    m.extend(f_varint(9, p.f9));
    m.extend(f_bytes(10, &p.f10));
    m.extend(f_varint(12, p.ts << 1));
    let f13 = p.f13.unwrap_or_else(|| sm3_prefix6(&[0u8; 16]));
    m.extend(f_bytes(13, &f13));
    let f14 = p.f14.unwrap_or_else(|| sm3_prefix6(&p.url_query));
    m.extend(f_bytes(14, &f14));
    let mut f15 = Vec::new();
    f15.extend(f_varint(1, p.f15_first));
    f15.extend(f_varint(2, p.f15_const));
    f15.extend(f_varint(3, p.f15_const));
    f15.extend(f_varint(4, p.f15_const));
    m.extend(f_bytes(15, &f15));
    m.extend(f_bytes(20, p.f20.as_bytes()));
    m.extend(f_varint(21, p.f21));
    m
}

// ---------------------------------------------------------------------------
// Schema A constructor (jni_producer REPORT.md + SUPPLEMENT.md)
// ---------------------------------------------------------------------------

/// protobuf zigzag encoding (sint32/sint64).  For non-negative values this is
/// exactly `v << 1`, which is why the captured wire values are all even.
pub fn zigzag32(v: u32) -> u32 {
    (v << 1) ^ (((v as i32) >> 31) as u32)
}

pub fn zigzag64(v: i64) -> u64 {
    ((v << 1) ^ (v >> 63)) as u64
}

/// Find `key=value` in a raw query string (`&` separated), returning the value.
pub fn query_param(query: &[u8], key: &str) -> Option<String> {
    for part in query.split(|&b| b == b'&') {
        let part = if part.first() == Some(&b'?') { &part[1..] } else { part };
        if let Some(pos) = part.iter().position(|&b| b == b'=') {
            if &part[..pos] == key.as_bytes() {
                return Some(String::from_utf8_lossy(&part[pos + 1..]).into_owned());
            }
        }
    }
    None
}

/// Schema A inputs: everything the producer derives from the request itself.
#[derive(Clone, Debug)]
pub struct SchemaAParams {
    /// Unix seconds (must equal the X-Khronos header).
    pub ts: u64,
    /// URL query string: the bytes after the first `?` (no leading `?`).
    pub url_query: Vec<u8>,
    /// Logical 31-bit nonce (wire = 2*n).
    pub nonce31: u32,
    /// 1-based signing sequence within this process (wire = 2*seq).
    pub seq: u64,
    /// Override for f7; defaults to the query's `version_name`, then "6.8.1.32".
    pub version_name: Option<String>,
    /// Override for f14 (for replaying captures whose query is unknown).
    pub f14_override: Option<[u8; 6]>,
}

impl SchemaAParams {
    pub fn new(ts: u64, url_query: impl Into<Vec<u8>>, nonce31: u32, seq: u64) -> Self {
        Self {
            ts,
            url_query: url_query.into(),
            nonce31: nonce31 & 0x7fff_ffff,
            seq,
            version_name: None,
            f14_override: None,
        }
    }

    pub fn version(&self) -> String {
        self.version_name
            .clone()
            .or_else(|| query_param(&self.url_query, "version_name"))
            .unwrap_or_else(|| "6.8.1.32".to_string())
    }

    pub fn f14(&self) -> [u8; 6] {
        self.f14_override
            .unwrap_or_else(|| sm3_prefix6(&self.url_query))
    }

    pub fn build(&self) -> Vec<u8> {
        build_proto_schema_a(self)
    }
}

/// Build the 127/128-byte Schema A signing protobuf.
///
/// Numeric fields f3/f12/f15.1 are protobuf `sint32` (zigzag), so the wire
/// value is `2 * logical` (logical >= 0).  f15's tail is emitted from the
/// captured literal bytes `F15_TAIL`.
pub fn build_proto_schema_a(p: &SchemaAParams) -> Vec<u8> {
    let mut m = Vec::with_capacity(128);
    m.extend(f_varint(1, 0x4040_1252));
    m.extend(f_varint(2, 2));
    m.extend(f_varint(3, zigzag32(p.nonce31) as u64));
    m.extend(f_bytes(4, b"3019"));
    m.extend(f_bytes(6, b"1611921764"));
    m.extend(f_bytes(7, p.version().as_bytes()));
    m.extend(f_bytes(8, b"v04.07.01-ml-android"));
    m.extend(f_varint(9, 0x080e_0200));
    m.extend(f_bytes(10, &[0u8; 8]));
    m.extend(f_varint(12, zigzag32(p.ts as u32) as u64));
    m.extend(f_bytes(13, &[0x10, 0x6e, 0x34, 0xa2, 0xb8, 0xc7]));
    m.extend(f_bytes(14, &p.f14()));
    let mut f15 = Vec::with_capacity(16);
    f15.push(0x08);
    f15.extend(varint(zigzag64(p.seq as i64)));
    f15.extend_from_slice(&F15_TAIL);
    m.extend(f_bytes(15, &f15));
    m.extend(f_bytes(20, b"none"));
    m.extend(f_varint(21, 0x2e2));
    m
}

// ---------------------------------------------------------------------------
// P assembly / envelope
// ---------------------------------------------------------------------------

/// Per-message header values that the metasec VM produces (not derivable offline).
#[derive(Clone, Copy, Debug)]
pub struct HeaderParts {
    pub prefix: [u8; 2],
    pub nonce: [u8; 4],
    pub trailer: [u8; 2],
}

/// Build the 163- (or 158-) byte plaintext `P` with the classic header tail.
pub fn build_p(nonce: &[u8; 4], proto: &[u8], master: &[u8; 32], trailer: &[u8; 2]) -> Vec<u8> {
    build_p_with_tail(nonce, proto, master, trailer, &P_HEADER_TAIL)
}

/// Build `P` with an explicit 4-byte header tail (`01 ?? ?? 18`).
pub fn build_p_with_tail(
    nonce: &[u8; 4],
    proto: &[u8],
    master: &[u8; 32],
    trailer: &[u8; 2],
    tail: &[u8; 4],
) -> Vec<u8> {
    let keys = simon_keys(master);
    let data = pkcs7_pad(proto);
    let ct = simon_encrypt_ct(&data, &keys);

    let mut x = Vec::with_capacity(8 + ct.len());
    x.extend_from_slice(&[0u8; 8]);
    x.extend_from_slice(&ct);
    x.reverse();

    let k = trailer_k(trailer);
    let mut payload = Vec::with_capacity(x.len());
    for (i, b) in x.iter().enumerate() {
        payload.push(b ^ k[i % 4]);
    }

    let mut p = Vec::with_capacity(9 + payload.len() + 2);
    p.push(P_MAGIC);
    p.extend_from_slice(nonce);
    p.extend_from_slice(tail);
    p.extend_from_slice(&payload);
    p.extend_from_slice(trailer);
    p
}

/// AES-128-CBC + PKCS#7 + base64, with the 2-byte prefix in front of the ciphertext.
pub fn envelope(prefix: &[u8; 2], p: &[u8]) -> String {
    let key = argus_aes_key();
    let iv = argus_aes_iv();
    let ct = Aes128CbcEnc::new(&key.into(), &iv.into()).encrypt_padded_vec_mut::<Pkcs7>(p);
    let mut framed = Vec::with_capacity(2 + ct.len());
    framed.extend_from_slice(prefix);
    framed.extend_from_slice(&ct);
    base64::engine::general_purpose::STANDARD.encode(&framed)
}

/// Full synthesis: params + master + per-message header values -> X-Argus string.
pub fn assemble(params: &ProtoParams, master: &[u8; 32], parts: &HeaderParts) -> String {
    let proto = build_proto(params);
    let p = build_p(&parts.nonce, &proto, master, &parts.trailer);
    envelope(&parts.prefix, &p)
}

// ---------------------------------------------------------------------------
// decoding / inspection
// ---------------------------------------------------------------------------

#[derive(Clone, Debug)]
pub struct Parsed {
    pub raw_len: usize,
    pub prefix: [u8; 2],
    pub p: Vec<u8>,
    pub nonce: [u8; 4],
    pub header_tail: [u8; 4],
    pub header_ok: bool,
    pub payload: Vec<u8>,
    pub trailer: [u8; 2],
    pub k: [u8; 4],
    pub k_to_trailer: Option<[u8; 2]>,
    pub x_zero8: bool,
    pub ct: Vec<u8>,
}

pub fn decrypt_envelope(argus_b64: &str) -> Result<([u8; 2], Vec<u8>), String> {
    let raw = base64::engine::general_purpose::STANDARD
        .decode(argus_b64.trim())
        .map_err(|e| format!("base64: {}", e))?;
    if raw.len() < 2 + 16 {
        return Err(format!("too short: {} bytes", raw.len()));
    }
    let mut prefix = [0u8; 2];
    prefix.copy_from_slice(&raw[..2]);
    let key = argus_aes_key();
    let iv = argus_aes_iv();
    let pt = Aes128CbcDec::new(&key.into(), &iv.into())
        .decrypt_padded_vec_mut::<Pkcs7>(&raw[2..])
        .map_err(|e| format!("AES/PKCS#7: {:?}", e))?;
    Ok((prefix, pt))
}

/// slot20 layout: `(trailer16 << 16) | prefix16`.
pub fn pack_slot20(trailer16: u16, prefix16: u16) -> u32 {
    ((trailer16 as u32) << 16) | prefix16 as u32
}

pub fn unpack_slot20(v: u32) -> (u16, u16) {
    ((v >> 16) as u16, (v & 0xffff) as u16)
}

/// Prefix bytes from a same-run header (base64 raw[0..2]).
pub fn prefix_from_header(argus_b64: &str) -> Result<[u8; 2], String> {
    decrypt_envelope(argus_b64).map(|(p, _)| p)
}

/// Structural parse without needing the master (SIMON layer stays opaque).
pub fn parse_argus(argus_b64: &str) -> Result<Parsed, String> {
    let (prefix, p) = decrypt_envelope(argus_b64)?;
    if p.len() < 9 + 8 + 2 {
        return Err(format!("P too short: {} bytes", p.len()));
    }
    if p[0] != P_MAGIC {
        return Err(format!("P[0]=0x{:02x}, expected 0xa6", p[0]));
    }
    let mut nonce = [0u8; 4];
    nonce.copy_from_slice(&p[1..5]);
    let mut header_tail = [0u8; 4];
    header_tail.copy_from_slice(&p[5..9]);
    let header_ok = header_tail_ok(&header_tail);
    let payload = p[9..p.len() - 2].to_vec();
    let mut trailer = [0u8; 2];
    trailer.copy_from_slice(&p[p.len() - 2..]);
    let k = trailer_k(&trailer);
    let k_inv = k_to_trailer(k);

    let mut rev = Vec::with_capacity(payload.len());
    for (i, b) in payload.iter().enumerate() {
        rev.push(b ^ k[i % 4]);
    }
    rev.reverse();
    let x_zero8 = rev.len() >= 8 && rev[..8] == [0u8; 8];
    let ct = if rev.len() >= 8 { rev[8..].to_vec() } else { Vec::new() };

    Ok(Parsed {
        raw_len: p.len() + 2,
        prefix,
        p,
        nonce,
        header_tail,
        header_ok,
        payload,
        trailer,
        k,
        k_to_trailer: k_inv,
        x_zero8,
        ct,
    })
}

/// Recover the protobuf from the SIMON ciphertext using the per-message master.
pub fn recover_proto(parsed: &Parsed, master: &[u8; 32]) -> Result<Vec<u8>, String> {
    let keys = simon_keys(master);
    if parsed.ct.is_empty() || parsed.ct.len() % 16 != 0 {
        return Err(format!("ciphertext length {} not a multiple of 16", parsed.ct.len()));
    }
    let padded = simon_decrypt_ct(&parsed.ct, &keys);
    pkcs7_unpad(&padded)
}

// ---------------------------------------------------------------------------
// generic protobuf parsing + Schema A structural check (used by the pipeline)
// ---------------------------------------------------------------------------

#[derive(Clone, Debug)]
pub struct Field {
    pub no: u32,
    pub wire: u8,
    pub data: Vec<u8>,
    pub varint: Option<u64>,
}

pub fn parse_proto(bytes: &[u8]) -> Result<Vec<Field>, String> {
    let mut out = Vec::new();
    let mut i = 0usize;
    while i < bytes.len() {
        let (tag, n) = read_varint(&bytes[i..])?;
        i += n;
        let (no, wire) = ((tag >> 3) as u32, (tag & 7) as u8);
        match wire {
            0 => {
                let (v, n) = read_varint(&bytes[i..])?;
                i += n;
                out.push(Field { no, wire, data: Vec::new(), varint: Some(v) });
            }
            2 => {
                let (len, n) = read_varint(&bytes[i..])?;
                i += n;
                let len = len as usize;
                if i + len > bytes.len() {
                    return Err(format!("field {} truncated", no));
                }
                out.push(Field { no, wire, data: bytes[i..i + len].to_vec(), varint: None });
                i += len;
            }
            5 => {
                if i + 4 > bytes.len() {
                    return Err("fixed32 truncated".into());
                }
                out.push(Field { no, wire, data: bytes[i..i + 4].to_vec(), varint: None });
                i += 4;
            }
            1 => {
                if i + 8 > bytes.len() {
                    return Err("fixed64 truncated".into());
                }
                out.push(Field { no, wire, data: bytes[i..i + 8].to_vec(), varint: None });
                i += 8;
            }
            other => return Err(format!("unsupported wire type {}", other)),
        }
    }
    Ok(out)
}

fn read_varint(b: &[u8]) -> Result<(u64, usize), String> {
    let mut v = 0u64;
    let mut s = 0u32;
    for (i, &c) in b.iter().enumerate() {
        if s >= 64 {
            return Err("varint too long".into());
        }
        v |= ((c & 0x7f) as u64) << s;
        if c & 0x80 == 0 {
            return Ok((v, i + 1));
        }
        s += 7;
    }
    Err("varint unterminated".into())
}

#[derive(Clone, Debug)]
pub struct PValidation {
    pub len: usize,
    pub magic_ok: bool,
    pub header_tail: [u8; 4],
    pub header_tail_ok: bool,
    pub payload_len: usize,
    pub x_zero8: bool,
    pub ct_len: usize,
    pub trailer: [u8; 2],
    pub k: [u8; 4],
    pub k_inverse_ok: bool,
    pub proto: Option<Vec<u8>>,
    pub schema_a_ok: Option<bool>,
    pub ts: Option<u64>,
    pub problems: Vec<String>,
    pub notes: Vec<String>,
}

/// Validate a recovered P plaintext (outer structure always; inner Schema A
/// proto when a master is supplied).
pub fn validate_p(p: &[u8], master: Option<&[u8; 32]>) -> PValidation {
    let mut problems = Vec::new();
    let mut notes = Vec::new();
    let len = p.len();
    let magic_ok = p.first() == Some(&P_MAGIC);
    if !magic_ok {
        problems.push(format!("P[0]={:?}, expected 0xa6", p.first()));
    }
    if len < 19 || len % 16 != 3 {
        problems.push(format!("unexpected P length {} (want 19+16k, e.g. 147/163)", len));
    } else if len != 147 && len != 163 {
        problems.push(format!("unusual P length {} (expected 147 or 163)", len));
    }
    let mut header_tail_bytes = [0u8; 4];
    if len >= 9 {
        header_tail_bytes.copy_from_slice(&p[5..9]);
    }
    let header_tail = len >= 9 && header_tail_ok(&p[5..9]);
    if !header_tail {
        problems.push(format!("header tail {:?} != 01 ?? 0c 18", p.get(5..9)));
    }
    let (payload, trailer, k, k_inv, x_zero8, ct) = if len >= 11 {
        let payload = p[9..len - 2].to_vec();
        let trailer = [p[len - 2], p[len - 1]];
        let k = trailer_k(&trailer);
        let k_inv = k_to_trailer(k).map(|t| t == trailer).unwrap_or(false);
        let mut rev = vec![0u8; payload.len()];
        for (i, b) in payload.iter().enumerate() {
            rev[i] = b ^ k[i % 4];
        }
        rev.reverse();
        let zero8 = rev.len() >= 8 && rev[..8] == [0u8; 8];
        let ct = if rev.len() >= 8 { rev[8..].to_vec() } else { Vec::new() };
        (payload.len(), trailer, k, k_inv, zero8, ct)
    } else {
        (0, [0u8; 2], [0u8; 4], false, false, Vec::new())
    };
    if !x_zero8 {
        problems.push("payload reverse/XOR does not yield 8 zero bytes".into());
    }
    if ct.len() % 16 != 0 || ct.is_empty() {
        problems.push(format!("SIMON ciphertext length {} not a positive multiple of 16", ct.len()));
    }

    let mut proto = None;
    let mut schema_a_ok = None;
    let mut ts = None;
    if let Some(m) = master {
        let keys = simon_keys(m);
        match pkcs7_unpad(&simon_decrypt_ct(&ct, &keys)) {
            Ok(pr) => {
                ts = schema_a_check(&pr, &mut problems);
                schema_a_ok = Some(problems.is_empty());
                proto = Some(pr);
            }
            Err(e) => problems.push(format!("SIMON/PKCS#7: {}", e)),
        }
    } else {
        notes.push("inner proto not checked (no --master supplied)".into());
    }

    PValidation {
        len,
        magic_ok,
        header_tail: header_tail_bytes,
        header_tail_ok: header_tail,
        payload_len: payload,
        x_zero8,
        ct_len: ct.len(),
        trailer,
        k,
        k_inverse_ok: k_inv,
        proto,
        schema_a_ok,
        ts,
        problems,
        notes,
    }
}

/// Structural Schema A check; returns the timestamp (f12/2) when parseable.
fn schema_a_check(proto: &[u8], problems: &mut Vec<String>) -> Option<u64> {
    let fields = match parse_proto(proto) {
        Ok(f) => f,
        Err(e) => {
            problems.push(format!("proto parse: {}", e));
            return None;
        }
    };
    let get = |no: u32| fields.iter().rev().find(|f| f.no == no);
    let vint = |no: u32| get(no).and_then(|f| f.varint);
    let bytes = |no: u32| get(no).map(|f| f.data.clone());

    if vint(1) != Some(0x4040_1252) {
        problems.push("Schema A: f1 != 0x40401252".into());
    }
    if vint(2) != Some(2) {
        problems.push("Schema A: f2 != 2".into());
    }
    if let Some(f3) = vint(3) {
        if f3 & 1 != 0 {
            problems.push("Schema A: f3 wire not even (not sint32 zigzag)".into());
        }
    } else {
        problems.push("Schema A: f3 missing".into());
    }
    if bytes(4).as_deref() != Some(b"3019") {
        problems.push("Schema A: f4 != \"3019\"".into());
    }
    if bytes(6).as_deref() != Some(b"1611921764") {
        problems.push("Schema A: f6 != \"1611921764\"".into());
    }
    match bytes(7) {
        Some(v) if !v.is_empty() => {}
        _ => problems.push("Schema A: f7 (version_name) missing/empty".into()),
    }
    if bytes(8).as_deref() != Some(b"v04.07.01-ml-android") {
        problems.push("Schema A: f8 != \"v04.07.01-ml-android\"".into());
    }
    if vint(9) != Some(0x080e_0200) {
        problems.push("Schema A: f9 != 0x080e0200".into());
    }
    if bytes(10).as_deref() != Some(&[0u8; 8]) {
        problems.push("Schema A: f10 != 8 zero bytes".into());
    }
    let ts = vint(12).and_then(|v| {
        if v & 1 != 0 {
            problems.push("Schema A: f12 wire not even".into());
            None
        } else {
            Some(v / 2)
        }
    });
    if ts.is_none() {
        problems.push("Schema A: f12 missing".into());
    }
    if bytes(13).as_deref() != Some(&[0x10, 0x6e, 0x34, 0xa2, 0xb8, 0xc7]) {
        problems.push("Schema A: f13 != 106e34a2b8c7".into());
    }
    match bytes(14) {
        Some(v) if v.len() == 6 => {}
        _ => problems.push("Schema A: f14 is not 6 bytes".into()),
    }
    match bytes(15) {
        Some(v) => {
            if v.len() < 13 || !v.ends_with(&F15_TAIL) || v[0] != 0x08 {
                problems.push("Schema A: f15 tail != be e1 54 ...".into());
            } else {
                match read_varint(&v[1..]) {
                    Ok((seqw, _)) if seqw % 2 == 0 => {}
                    Ok(_) => problems.push("Schema A: f15.1 wire not even".into()),
                    Err(e) => problems.push(format!("Schema A: f15.1 varint: {}", e)),
                }
            }
        }
        None => problems.push("Schema A: f15 missing".into()),
    }
    if bytes(20).as_deref() != Some(b"none") {
        problems.push("Schema A: f20 != \"none\"".into());
    }
    if vint(21) != Some(0x2e2) {
        problems.push("Schema A: f21 != 0x2e2".into());
    }
    ts
}

// ---------------------------------------------------------------------------
// Schema A inference from a decrypted proto (for full-gen/replay checks)
// ---------------------------------------------------------------------------

#[derive(Clone, Debug)]
pub struct SchemaAInferred {
    pub ts: u64,
    pub nonce31: u32,
    pub seq: u64,
    pub version: String,
    pub f14: [u8; 6],
}

pub fn infer_schema_a(proto: &[u8]) -> Result<SchemaAInferred, String> {
    let fields = parse_proto(proto)?;
    let get = |no: u32| fields.iter().rev().find(|f| f.no == no);
    let ts_wire = get(12).and_then(|f| f.varint).ok_or("f12 missing")?;
    let f3 = get(3).and_then(|f| f.varint).ok_or("f3 missing")?;
    let ver = get(7).map(|f| f.data.clone()).unwrap_or_default();
    let f14 = get(14).map(|f| f.data.clone()).ok_or("f14 missing")?;
    let f15 = get(15).map(|f| f.data.clone()).ok_or("f15 missing")?;
    let (seq_wire, _) = read_varint(f15.get(1..).ok_or("f15 missing field1")?)?;
    if ts_wire & 1 != 0 || f3 & 1 != 0 || seq_wire & 1 != 0 {
        return Err("non-even sint wire value".into());
    }
    let f14v: [u8; 6] = f14.try_into().map_err(|_| "f14 not 6 bytes")?;
    Ok(SchemaAInferred {
        ts: ts_wire / 2,
        nonce31: (f3 / 2) as u32,
        seq: seq_wire / 2,
        version: String::from_utf8_lossy(&ver).into_owned(),
        f14: f14v,
    })
}

// ---------------------------------------------------------------------------
// tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aes_seeds_match_known_values() {
        assert_eq!(hex_encode(&argus_aes_key()), "d31e3718288a1027baab59f146a09a9c");
        assert_eq!(hex_encode(&argus_aes_iv()), "ea180a0336ed352fcd24e4d50018ae54");
    }

    #[test]
    fn f13_is_sm3_of_zero_block() {
        assert_eq!(hex_encode(&sm3_prefix6(&[0u8; 16])), "106e34a2b8c7");
    }

    #[test]
    fn trailer_k_vectors() {
        let cases: [([u8; 2], &str); 6] = [
            ([0x78, 0x67], "fffc3fe3"),
            ([0x89, 0x13], "fffbb761"),
            ([0x53, 0x4f], "fffd67e1"),
            ([0x76, 0x6e], "fffc4fe4"),
            ([0x31, 0x4e], "fffe7781"),
            ([0xe7, 0x02], "fff8c71d"),
        ];
        for (tr, k) in cases {
            assert_eq!(hex_encode(&trailer_k(&tr)), k);
            assert_eq!(k_to_trailer(trailer_k(&tr)), Some(tr));
        }
    }

    fn testdata(name: &str) -> Vec<u8> {
        let p = format!("{}/testdata/{}", env!("CARGO_MANIFEST_DIR"), name);
        std::fs::read(&p).unwrap_or_else(|e| panic!("read {}: {}", p, e))
    }

    fn samples() -> serde_json::Value {
        serde_json::from_slice(&testdata("samples.json")).unwrap()
    }

    #[test]
    fn prefix_is_raw_two_bytes_and_roundtrips() {
        // runL recovered prefix: prefix16=0xa8f9 -> on-wire bytes f9 a8
        let s = samples();
        let rec = &s.as_array().unwrap()[0];
        let parsed = parse_argus(rec["argus"].as_str().unwrap()).unwrap();
        let prefix = [0xf9u8, 0xa8u8];
        let argus = envelope(&prefix, &parsed.p);
        let back = parse_argus(&argus).unwrap();
        assert_eq!(back.prefix, prefix);
        assert_eq!(back.p, parsed.p, "P must be untouched by the prefix swap");
        assert_eq!(back.nonce, parsed.nonce);
        assert_eq!(back.trailer, parsed.trailer);

        // base64 form: first 2 raw bytes are the prefix, before the AES ciphertext.
        let raw = base64::engine::general_purpose::STANDARD
            .decode(argus.as_bytes())
            .unwrap();
        assert_eq!(&raw[..2], &prefix);
        assert_eq!(raw.len(), 2 + parsed.p.len() + 16 - parsed.p.len() % 16);
    }

    #[test]
    fn k_to_trailer_roundtrip_is_total_and_unique() {
        let mut seen = std::collections::HashSet::new();
        for t0 in 0u8..=255 {
            for t1 in 0u8..=255 {
                let k = trailer_k(&[t0, t1]);
                assert_eq!(k_to_trailer(k), Some([t0, t1]));
                seen.insert(k);
            }
        }
        assert_eq!(seen.len(), 256 * 256);
    }

    #[test]
    fn proto_shape_and_lengths() {
        let p = ProtoParams::new(1_796_237_339, b"a=1&b=2".to_vec(), 0x67ec6062);
        let m = build_proto(&p);
        assert_eq!(&hex_encode(&m[..9]), "08d2a4808204100218");
        assert!(m.len() <= 128);
        assert_eq!(pkcs7_pad(&m).len() % 16, 0);
        assert_eq!(p.f9, 0x080e_0200);
    }

    #[test]
    fn parse_rejects_garbage() {
        assert!(parse_argus("not base64 !!!").is_err());
        let junk = base64::engine::general_purpose::STANDARD.encode(vec![0u8; 40]);
        assert!(parse_argus(&junk).is_err());
    }

    #[test]
    fn key_table_matches_captured_72_keys() {
        let s = samples();
        let rec = &s.as_array().unwrap()[0];
        let master_hex = rec["master"].as_str().unwrap();
        let table_hex = rec["key_table"].as_str().expect("key_table");
        let master: [u8; 32] = fixed(master_hex, "master").unwrap();
        let table = hex_decode(table_hex).unwrap();
        let keys = simon_keys(&master);
        assert_eq!(table.len(), 576);
        for (i, k) in keys.iter().enumerate() {
            assert_eq!(&table[i * 8..i * 8 + 8], &k.to_le_bytes(), "key {}", i);
        }
    }

    #[test]
    fn decrypts_every_captured_sample() {
        let s = samples();
        let query = testdata("run_a_query.txt");
        for rec in s.as_array().unwrap() {
            let name = rec["name"].as_str().unwrap();
            let argus = rec["argus"].as_str().unwrap();
            let parsed = parse_argus(argus).unwrap_or_else(|e| panic!("{}: {}", name, e));
            assert!(parsed.header_ok, "{}: header tail", name);
            assert!(parsed.x_zero8, "{}: X zero pad", name);
            assert_eq!(hex_encode(&parsed.prefix), rec["prefix"].as_str().unwrap(), "{}", name);
            assert_eq!(hex_encode(&parsed.nonce), rec["nonce"].as_str().unwrap(), "{}", name);
            assert_eq!(hex_encode(&parsed.trailer), rec["trailer"].as_str().unwrap(), "{}", name);
            assert_eq!(hex_encode(&parsed.k), rec["k"].as_str().unwrap().trim_start_matches("0x"), "{}", name);
            assert_eq!(parsed.k_to_trailer, Some(parsed.trailer), "{}", name);

            let master: [u8; 32] = fixed(rec["master"].as_str().unwrap(), "master").unwrap();
            let proto = recover_proto(&parsed, &master).unwrap();
            assert_eq!(hex_encode(&proto), rec["proto"].as_str().unwrap(), "{} proto", name);

            // Rebuild the protobuf from primitives (ts + query + f3 + f15.first).
            let ts = rec["ts"].as_u64().unwrap();
            let fields = &rec["fields"];
            let f3 = fields["3"][0].as_u64().unwrap() as u32;
            let f15 = hex_decode(fields["15"][0].as_str().unwrap()).unwrap();
            let f15_first = f15[1] as u64; // 08 <first>
            let mut p = ProtoParams::new(ts, query.clone(), f3);
            p.f15_first = f15_first;
            let rebuilt = build_proto(&p);
            assert_eq!(hex_encode(&rebuilt), rec["proto"].as_str().unwrap(), "{} proto rebuild", name);
            assert_eq!(rebuilt.len(), rec["proto_len"].as_u64().unwrap() as usize);

            // Full chain: assemble() must reproduce the captured header byte-exactly.
            let parts = HeaderParts {
                prefix: parsed.prefix,
                nonce: parsed.nonce,
                trailer: parsed.trailer,
            };
            assert_eq!(assemble(&p, &master, &parts), argus, "{} reassemble", name);

            // Schema A constructor (sint32/zigzag numeric fields) must reproduce
            // the same proto and the same X-Argus end-to-end.
            assert_eq!(f3 & 1, 0, "{}: f3 wire must be even", name);
            assert_eq!(f15_first & 1, 0, "{}: f15.1 wire must be even", name);
            let sp = SchemaAParams::new(ts, query.clone(), f3 / 2, f15_first / 2);
            let sa = sp.build();
            assert_eq!(hex_encode(&sa), rec["proto"].as_str().unwrap(), "{} schema A", name);
            assert_eq!(sp.version(), "6.8.1.32");
            assert_eq!(
                hex_encode(&sp.f14()),
                rec["fields"]["14"][0].as_str().unwrap(),
                "{} schema A f14",
                name
            );
            let p_plain = build_p(&parsed.nonce, &sa, &master, &parsed.trailer);
            assert_eq!(envelope(&parsed.prefix, &p_plain), argus, "{} schema A chain", name);
        }
    }

    #[test]
    fn zigzag_semantics() {
        assert_eq!(zigzag32(0), 0);
        assert_eq!(zigzag32(1), 2);
        assert_eq!(zigzag32(2), 4);
        assert_eq!(zigzag32(0x7fff_ffff), 0xffff_fffe);
        assert_eq!(zigzag32(0xffff_ffff), 1); // -1
        assert_eq!(zigzag64(-1), 1);
        assert_eq!(zigzag64(1), 2);
        assert_eq!(query_param(b"a=1&version_name=6.8.1.32&x=2", "version_name").as_deref(), Some("6.8.1.32"));
        assert_eq!(query_param(b"?version_name=1&b=2", "version_name").as_deref(), Some("1"));
        assert_eq!(query_param(b"a=1&b=2", "version_name"), None);
    }

    #[test]
    fn schema_a_reproduces_all_89_captured_protos() {
        let docs: serde_json::Value =
            serde_json::from_slice(&testdata("protos_schema_a.json")).unwrap();
        let arr = docs.as_array().unwrap();
        assert_eq!(arr.len(), 89, "fixture must hold 89 captured protos");
        let mut with_query = 0usize;
        for rec in arr {
            let line = rec["line"].as_u64().unwrap();
            let ts = rec["ts"].as_u64().unwrap();
            let nonce31 = rec["nonce31"].as_u64().unwrap() as u32;
            let seq = rec["seq"].as_u64().unwrap();
            let ver = rec["ver"].as_str().unwrap();
            let want = rec["hex"].as_str().unwrap();
            assert!(nonce31 < 0x8000_0000, "line {}: nonce31 out of range", line);
            assert_eq!(want.len() / 2, rec["proto_len"].as_u64().unwrap() as usize);
            assert!(want.len() / 2 == 127 || want.len() / 2 == 128, "line {}", line);

            let f14 = fixed::<6>(rec["f14"].as_str().unwrap(), "f14").unwrap();
            let mut sp = SchemaAParams::new(ts, Vec::new(), nonce31, seq);
            sp.version_name = Some(ver.to_string());
            sp.f14_override = Some(f14);
            assert_eq!(hex_encode(&sp.build()), want, "line {} (f14 override)", line);

            if let Some(q) = rec["query"].as_str() {
                with_query += 1;
                // f7 (version_name) and f14 both derived from the query.
                let sp2 = SchemaAParams::new(ts, q.as_bytes().to_vec(), nonce31, seq);
                assert_eq!(sp2.version(), ver, "line {} version from query", line);
                assert_eq!(hex_encode(&sp2.build()), want, "line {} (via query)", line);
            }
        }
        assert!(
            with_query >= 13,
            "expected at least 13 query-paired samples, got {}",
            with_query
        );
    }

    #[test]
    fn f14_is_sm3_of_url_query() {
        let pairs: serde_json::Value =
            serde_json::from_slice(&testdata("f14_pairs.json")).unwrap();
        let mut n = 0usize;
        for (f14hex, list) in pairs.as_object().unwrap() {
            let want = hex_decode(f14hex).unwrap();
            for it in list.as_array().unwrap() {
                let url = it[2].as_str().unwrap();
                let query = url.split_once('?').expect("url has query").1;
                assert_eq!(sm3_prefix6(query.as_bytes()).to_vec(), want, "{}", &url[..60.min(url.len())]);
                n += 1;
            }
        }
        assert!(n >= 13, "expected >= 13 f14 pairs, got {}", n);
    }

    fn parse_header_brace(text: &str) -> std::collections::HashMap<String, String> {
        let mut m = std::collections::HashMap::new();
        for part in text.trim().trim_matches('{').trim_matches('}').split(',') {
            if let Some((k, v)) = part.split_once('=') {
                m.insert(k.trim().to_string(), v.trim().to_string());
            }
        }
        m
    }

    #[test]
    fn pfx_live_schedule_and_full_pipeline_except_prefix_mac() {
        for name in ["A_registerkey", "B_batch_full"] {
            let base = format!("pfx_live/{}", name);
            let master_v = testdata(&format!("{}/master.bin", base));
            let table = testdata(&format!("{}/key_table.bin", base));
            let url = String::from_utf8(testdata(&format!("{}/url.txt", base)))
                .unwrap()
                .trim()
                .to_string();
            let headers = parse_header_brace(
                &String::from_utf8(testdata(&format!("{}/headers.txt", base))).unwrap(),
            );
            let prefix_txt = String::from_utf8(testdata(&format!("{}/prefix.txt", base))).unwrap();
            let prefix_hex = prefix_txt
                .split("bytes_le=")
                .nth(1)
                .map(|s| s.trim().to_string())
                .unwrap();
            let mut master = [0u8; 32];
            master.copy_from_slice(&master_v);
            assert_eq!(master_v.len(), 32, "{} master", name);

            // 1) schedule == native 576B table
            let keys = simon_keys(&master);
            let tbl: Vec<u8> = keys.iter().flat_map(|k| k.to_le_bytes()).collect();
            assert_eq!(tbl, table, "{} key_table", name);

            // 2) decrypt the canonical header -> P
            let argus = headers.get("X-Argus").expect("X-Argus");
            let (prefix, p) = decrypt_envelope(argus).unwrap();
            assert_eq!(hex_encode(&prefix), prefix_hex, "{} prefix", name);
            assert_eq!(p.len(), 163, "{} P len", name);

            // 3) inner Schema A: decrypt with master, infer params, rebuild
            let v = validate_p(&p, Some(&master));
            assert!(v.problems.is_empty(), "{} validate: {:?}", name, v.problems);
            assert_eq!(v.schema_a_ok, Some(true), "{} schema A", name);
            let proto = v.proto.clone().unwrap();
            let inf = infer_schema_a(&proto).unwrap();
            let query = url.split_once('?').expect("query").1;
            let sp = SchemaAParams::new(inf.ts, query.as_bytes().to_vec(), inf.nonce31, inf.seq);
            assert_eq!(sp.version(), inf.version, "{} version", name);
            assert_eq!(hex_encode(&sp.f14()), hex_encode(&inf.f14), "{} f14", name);
            let rebuilt_proto = sp.build();
            assert_eq!(rebuilt_proto, proto, "{} proto rebuild", name);

            // 4) full P rebuild with the sample's actual header tail
            let mut nonce = [0u8; 4];
            nonce.copy_from_slice(&p[1..5]);
            let trailer = [p[p.len() - 2], p[p.len() - 1]];
            let tail = [p[5], p[6], p[7], p[8]];
            let p2 = build_p_with_tail(&nonce, &rebuilt_proto, &master, &trailer, &tail);
            assert_eq!(p2, p, "{} P rebuild", name);

            // 5) envelope (prefix is the only external MAC) reproduces the header
            assert_eq!(envelope(&prefix, &p2), *argus, "{} header rebuild", name);
        }
    }

    #[test]
    fn slot20_packing_matches_all_known_samples() {
        let docs: serde_json::Value =
            serde_json::from_slice(&testdata("slot20_pairs.json")).unwrap();
        let arr = docs.as_array().unwrap();
        assert!(arr.len() >= 15);
        for r in arr {
            let p16 = u16::from_str_radix(r["prefix16"].as_str().unwrap(), 16).unwrap();
            let t16 = u16::from_str_radix(r["trailer16"].as_str().unwrap(), 16).unwrap();
            let s20 = u32::from_str_radix(r["slot20"].as_str().unwrap(), 16).unwrap();
            assert_eq!(pack_slot20(t16, p16), s20, "{}", r["name"]);
            assert_eq!(unpack_slot20(s20), (t16, p16), "{}", r["name"]);
        }
        // native anchors
        assert_eq!(pack_slot20(0x71a9, 0x08dc), 0x71a9_08dc); // runL
        assert_eq!(pack_slot20(0x5e32, 0x8be5), 0x5e32_8be5); // round3c A
        assert_eq!(pack_slot20(0x2abe, 0x6a8a), 0x2abe_6a8a); // round3c B
        assert_eq!(pack_slot20(0x6f6d, 0x7106), 0x6f6d_7106); // pfx_live1 A
        // runL P tail bytes == trailer16 LE
        let runl: serde_json::Value =
            serde_json::from_slice(&testdata("runl.json")).unwrap();
        let p = hex_decode(runl["P"].as_str().unwrap()).unwrap();
        assert_eq!(u16::from_le_bytes([p[p.len() - 2], p[p.len() - 1]]), 0x71a9);
    }

    #[test]
    fn pfx_live1_exact_bionic_rand_reproduces_headers() {
        // (dir, seed, draw index) derived from native captures.
        for (name, seed, idx) in [
            ("A_registerkey", 1796279131u32, 1usize),
            ("B_batch_full", 1796279131u32, 10usize),
        ] {
            let base = format!("pfx_live/{}", name);
            let master_v = testdata(&format!("{}/master.bin", base));
            let mut master = [0u8; 32];
            master.copy_from_slice(&master_v);
            let url = String::from_utf8(testdata(&format!("{}/url.txt", base)))
                .unwrap()
                .trim()
                .to_string();
            let headers = parse_header_brace(
                &String::from_utf8(testdata(&format!("{}/headers.txt", base))).unwrap(),
            );
            let argus = headers.get("X-Argus").unwrap();
            let (sample_prefix, p) = decrypt_envelope(argus).unwrap();

            // rand-derived slot20 must equal the sample's trailer/prefix packing.
            let r = crate::bionic_rand::bionic_rand(seed, idx);
            let rand_prefix = ((r & 0xffff) as u16).to_le_bytes();
            let rand_trailer = ((r >> 16) as u16).to_le_bytes();
            assert_eq!(rand_prefix, sample_prefix, "{} prefix", name);
            assert_eq!(rand_trailer, [p[p.len() - 2], p[p.len() - 1]], "{} trailer", name);

            // Rebuild everything from URL/ts/seq/master + rand draw only.
            let proto = validate_p(&p, Some(&master)).proto.unwrap();
            let inf = infer_schema_a(&proto).unwrap();
            let query = url.split_once('?').unwrap().1;
            let sp = SchemaAParams::new(inf.ts, query.as_bytes().to_vec(), inf.nonce31, inf.seq);
            let rebuilt = sp.build();
            let nonce = [p[1], p[2], p[3], p[4]];
            let tail = [p[5], p[6], p[7], p[8]];
            let p2 = build_p_with_tail(&nonce, &rebuilt, &master, &rand_trailer, &tail);
            assert_eq!(p2, p, "{} P", name);
            assert_eq!(envelope(&rand_prefix, &p2), *argus, "{} header", name);
        }
    }
}
