//! Rust re-implementation of the original app's request signing (`src/backend/signing.rs`).
//!
//! Fully verified dynamically against the shipped `libfanqie_novel_downloader_tauri.so`
//! (unidbg probe in `refs/fqnovel-unidbg`, entry `FUN_0xacbeb0`). The captured
//! vectors in the tests reproduce the native `x-argus` and both auxiliary
//! signatures byte for byte.
//!
//! Pipeline:
//!   protobuf body (20 fields)
//!     -> PKCS#7 to 16 -> Simon128/256 (custom z = 0x3dc94c3a046d678b)
//!     -> prepend 8-byte tag f2f7fcfff2f7fcff, XOR tail with that tag (8-byte cycle)
//!     -> reverse bytes -> "a66ead9f7701d00c" + 0x18 + payload + "ao"
//!     -> PKCS#7 -> AES-128-CBC -> base64( f2 81 + ciphertext ) = x-argus
//!
//! Auxiliary signatures (`sig2`, `sig3`, 48 chars each):
//!   md5_hex(v_le || seed_tag) as ASCII -> PRNG -> 34-round ARX over the padded
//!   "{ts}-1611921764-{fmt_tag}" message -> v_le + ciphertext -> base64.
//!
//! Dynamic fields: nonce3 (random u32), timestamp seconds, SM3-derived hashes.

use aes::Aes128;
use base64::Engine;
use cbc::cipher::{block_padding::Pkcs7, BlockEncryptMut, KeyIvInit};
use md5::{Digest as Md5Digest, Md5};
use rand::Rng;
use sm3::{Digest as Sm3Digest, Sm3};

type Aes128Cbc = cbc::Encryptor<Aes128>;

const KEY_SEED: [u8; 16] = [
    0xac, 0x1a, 0xda, 0xae, 0x95, 0xa7, 0xaf, 0x94, 0xa5, 0x11, 0x4a, 0xb3, 0xb3, 0xa9, 0x7d, 0xd8,
];
const IV_SEED: [u8; 16] = [
    0x00, 0x50, 0xaa, 0x0a, 0x39, 0x31, 0x4c, 0x40, 0x52, 0x8c, 0xae, 0xc9, 0x52, 0x56, 0xc2, 0x8c,
];

const ARGUS_MAGIC: [u8; 8] = [0xa6, 0x6e, 0xad, 0x9f, 0x77, 0x01, 0xd0, 0x0c];
const ARGUS_TAG: [u8; 2] = [0xf2, 0x81];

const SIMON_KEY: [u64; 4] = [
    0x740c_7a65_a9e0_78fc,
    0x03cf_3c90_5915_e58c,
    0xd732_f2cf_d351_0e51,
    0x0453_1c32_8ae8_4313,
];
const SIMON_ZC: u64 = 0x3dc9_4c3a_046d_678b;
const OBFUSCATION_KEY: [u8; 8] = [0xf2, 0xf7, 0xfc, 0xff, 0xf2, 0xf7, 0xfc, 0xff];

const BODY_FIELD15: [u8; 12] = [
    0x08, 0x01, 0x10, 0x01, 0x18, 0x01, 0x38, 0xcc, 0xd9, 0xcb, 0xbc, 0x0c,
];
const BODY_FIELD23: [u8; 17] = [
    0x0a, 0x06, 0x4e, 0x58, 0x35, 0x35, 0x31, 0x4a, 0x10, 0x84, 0x40, 0x20, 0x80, 0xb0, 0x83, 0x87,
    0x08,
];

fn md5_bytes(data: &[u8]) -> [u8; 16] {
    let mut h = Md5::new();
    h.update(data);
    let digest = h.finalize();
    let mut out = [0u8; 16];
    out.copy_from_slice(&digest);
    out
}

fn md5_hex(data: &[u8]) -> String {
    md5_bytes(data).iter().map(|b| format!("{:02x}", b)).collect()
}

fn sm3_bytes(data: &[u8]) -> [u8; 32] {
    let mut h = Sm3::new();
    h.update(data);
    let digest = h.finalize();
    let mut out = [0u8; 32];
    out.copy_from_slice(&digest);
    out
}

pub fn argus_key() -> [u8; 16] {
    md5_bytes(&KEY_SEED)
}

pub fn argus_iv() -> [u8; 16] {
    md5_bytes(&IV_SEED)
}

fn simon_keys_from(base: [u64; 4]) -> [u64; 72] {
    let mut k = [0u64; 72];
    k[..4].copy_from_slice(&base);
    for i in 0..68 {
        let idx = if i <= 61 { i } else { i - 62 };
        let zbit = (SIMON_ZC >> idx) & 1;
        let u = k[i + 1] ^ k[i + 3].rotate_right(3);
        k[i + 4] = k[i] ^ u.rotate_right(1) ^ u ^ (0xffff_ffff_ffff_fffc | zbit);
    }
    k
}

fn simon_keys() -> [u64; 72] {
    simon_keys_from(SIMON_KEY)
}

fn simon_encrypt_block(x0: u64, y0: u64, keys: &[u64; 72]) -> (u64, u64) {
    let (mut x, mut y) = (x0, y0);
    for kk in keys.iter() {
        let f = (y.rotate_left(1) & y.rotate_left(8)) ^ y.rotate_left(2);
        let ny = x ^ f ^ kk;
        x = y;
        y = ny;
    }
    (x, y)
}

fn pkcs7(data: &[u8]) -> Vec<u8> {
    let pad = 16 - (data.len() % 16);
    let mut out = data.to_vec();
    out.extend(std::iter::repeat(pad as u8).take(pad));
    out
}

fn varint(mut v: u64) -> Vec<u8> {
    let mut out = Vec::with_capacity(10);
    loop {
        let byte = (v & 0x7f) as u8;
        v >>= 7;
        if v == 0 {
            out.push(byte);
            break;
        }
        out.push(byte | 0x80);
    }
    out
}

fn field_varint(field: u32, value: u64) -> Vec<u8> {
    let mut out = varint(((field as u64) << 3) | 0);
    out.extend(varint(value));
    out
}

fn field_bytes(field: u32, data: &[u8]) -> Vec<u8> {
    let mut out = varint(((field as u64) << 3) | 2);
    out.extend(varint(data.len() as u64));
    out.extend_from_slice(data);
    out
}

/// Inner protobuf body, exactly the 20 fields produced by the native build.
pub fn build_body(url: &str, ts_s: u64, nonce3: u32) -> Vec<u8> {
    let mut m = Vec::new();
    m.extend(field_varint(1, 0x40401252));
    m.extend(field_varint(2, 2));
    m.extend(field_varint(3, nonce3 as u64));
    m.extend(field_bytes(4, b"13"));
    m.extend(field_bytes(5, b"0"));
    m.extend(field_bytes(6, b"1611921764"));
    m.extend(field_bytes(7, b"9.5.6"));
    m.extend(field_bytes(8, b"v04.04.05-ov-android"));
    m.extend(field_varint(9, 0x0808_0a40));
    m.extend(field_bytes(10, &[0u8; 8]));
    m.extend(field_varint(11, 0));
    m.extend(field_varint(12, ((ts_s << 1) as u32) as u64));
    let z = sm3_bytes(&[0u8; 16]);
    m.extend(field_bytes(13, &z[..6]));
    let u = sm3_bytes(url.as_bytes());
    m.extend(field_bytes(14, &u[..6]));
    m.extend(field_bytes(15, &BODY_FIELD15));
    m.extend(field_bytes(16, b""));
    m.extend(field_bytes(20, b"none"));
    m.extend(field_varint(21, 0x2e2));
    m.extend(field_bytes(23, &BODY_FIELD23));
    m.extend(field_varint(25, 2));
    m
}

fn encrypt_argus(body: &[u8]) -> String {
    let keys = simon_keys();
    let data = pkcs7(body);
    let mut ct = Vec::with_capacity(data.len());
    for chunk in data.chunks(16) {
        let a = u64::from_le_bytes(chunk[0..8].try_into().unwrap());
        let b = u64::from_le_bytes(chunk[8..16].try_into().unwrap());
        let (ea, eb) = simon_encrypt_block(a, b, &keys);
        ct.extend_from_slice(&ea.to_le_bytes());
        ct.extend_from_slice(&eb.to_le_bytes());
    }
    let mut payload = Vec::with_capacity(8 + ct.len());
    payload.extend_from_slice(&OBFUSCATION_KEY);
    payload.extend_from_slice(&ct);
    for i in 8..payload.len() {
        payload[i] ^= OBFUSCATION_KEY[i & 7];
    }
    payload.reverse();

    let mut plain = Vec::with_capacity(ARGUS_MAGIC.len() + 1 + payload.len() + 2);
    plain.extend_from_slice(&ARGUS_MAGIC);
    plain.push(0x18);
    plain.extend_from_slice(&payload);
    plain.extend_from_slice(b"ao");

    let key = argus_key();
    let iv = argus_iv();
    let ciphertext =
        Aes128Cbc::new(&key.into(), &iv.into()).encrypt_padded_vec_mut::<Pkcs7>(&plain);
    let mut framed = Vec::with_capacity(ARGUS_TAG.len() + ciphertext.len());
    framed.extend_from_slice(&ARGUS_TAG);
    framed.extend_from_slice(&ciphertext);
    base64::engine::general_purpose::STANDARD.encode(&framed)
}

fn sig_keys(h: &[u8]) -> [u64; 35] {
    let q = |i: usize| u64::from_le_bytes(h[i * 8..i * 8 + 8].try_into().unwrap());
    let (d0, d1, d2, d3) = (q(0), q(1), q(2), q(3));
    let mut state = [d2, d3, d3, d3];
    let (mut u, mut acc) = (d1, d0);
    let mut keys = [0u64; 35];
    keys[0] = d0;
    for i in 0..34u64 {
        let t = (u.rotate_right(8).wrapping_add(acc)) ^ i;
        state[2] = t;
        acc = t ^ acc.rotate_right(61);
        keys[i as usize + 1] = acc;
        let next = state[0];
        state[0] = state[1];
        state[1] = t;
        u = next;
    }
    keys
}

fn sig_transform(msg: &[u8], keys: &[u64; 35]) -> Vec<u8> {
    let data = pkcs7(msg);
    let mut out = Vec::with_capacity(data.len());
    for chunk in data.chunks(16) {
        let mut a = u64::from_le_bytes(chunk[0..8].try_into().unwrap());
        let mut b = u64::from_le_bytes(chunk[8..16].try_into().unwrap());
        for kk in &keys[..34] {
            b = (b.rotate_right(8).wrapping_add(a)) ^ kk;
            a = b ^ a.rotate_left(3);
        }
        out.extend_from_slice(&a.to_le_bytes());
        out.extend_from_slice(&b.to_le_bytes());
    }
    out
}

fn assemble(ts_s: u64, fmt_tag: &str, seed_tag: &[u8], v: u32) -> String {
    let mut seed = v.to_le_bytes().to_vec();
    seed.extend_from_slice(seed_tag);
    let h = md5_hex(&seed);
    let keys = sig_keys(h.as_bytes());
    let msg = format!("{}-1611921764-{}", ts_s, fmt_tag);
    let ct = sig_transform(msg.as_bytes(), &keys);
    let mut raw = v.to_le_bytes().to_vec();
    raw.extend_from_slice(&ct);
    base64::engine::general_purpose::STANDARD.encode(raw)
}

pub struct SignHeaders {
    pub argus: String,
    pub sig2: String,
    pub sig3: String,
}

/// Sign with explicit nonces (deterministic, used by tests and replay tooling).
pub fn sign_with_nonces(url: &str, ts_s: u64, nonce3: u32, v2: u32, v3: u32) -> SignHeaders {
    SignHeaders {
        argus: encrypt_argus(&build_body(url, ts_s, nonce3)),
        sig2: assemble(ts_s, "13", b"13", v2),
        sig3: assemble(ts_s, "3019", b"1967", v3),
    }
}

/// Sign with fresh random nonces.
pub fn sign_headers(url: &str, ts_s: u64) -> SignHeaders {
    let mut rng = rand::thread_rng();
    sign_with_nonces(url, ts_s, rng.gen(), rng.gen(), rng.gen())
}

/// `x-argus` header value with fresh random nonce.
pub fn sign_argus(url: &str, ts_s: u64) -> String {
    let nonce3: u32 = rand::thread_rng().gen();
    encrypt_argus(&build_body(url, ts_s, nonce3))
}

// ---------------------------------------------------------------------------
// metasec (libmetasec_ml.so) X-Argus chain — the App-side signer
//
//   srand(tv_sec) -> bionic rand draws
//   slot20  = draw[1] (1st signing) or draw[10] (2nd signing)
//   prefix  = le16(slot20 & 0xffff),  trailer = le16(slot20 >> 16)
//   nonce31 = draw[slot-1] & 0x7fffffff,  nonce = le32(draw[slot+1])
//   master  = SM3(KEY_SEED || IV_SEED || le32(slot20) || KEY_SEED || IV_SEED)
//   X-Argus = base64(prefix || AES-128-CBC(P))
// ---------------------------------------------------------------------------

const DEG: usize = 31;
const SEP: usize = 3;

/// Android bionic `srand`/`rand` (BSD TYPE_3, signed Lehmer seed, 310 warm-up).
pub struct BionicRand {
    state: [i32; DEG],
    f: usize,
    r: usize,
}

impl BionicRand {
    pub fn new(seed: u32) -> Self {
        let mut x = seed as i64;
        if x == 0 {
            x = 1;
        }
        let mut state = [0i32; DEG];
        state[0] = x as i32;
        for i in 1..DEG {
            let hi = x / 127773;
            let lo = x % 127773;
            x = 16807 * lo - 2836 * hi;
            if x <= 0 {
                x += 2147483647;
            }
            state[i] = x as i32;
        }
        let mut g = Self { state, f: SEP, r: 0 };
        for _ in 0..(10 * DEG) {
            g.next();
        }
        g
    }

    pub fn next(&mut self) -> u32 {
        let v = self.state[self.f].wrapping_add(self.state[self.r]);
        self.state[self.f] = v;
        let out = (v as u32) >> 1;
        self.f = (self.f + 1) % DEG;
        self.r = (self.r + 1) % DEG;
        out
    }
}

/// Draw #`index` (0-based) of `srand(seed)`.
pub fn bionic_rand(seed: u32, index: usize) -> u32 {
    let mut g = BionicRand::new(seed);
    let mut v = 0;
    for _ in 0..=index {
        v = g.next();
    }
    v
}

pub fn metasec_master_from_rand(rand1: u32) -> [u8; 32] {
    let mut m = [0u8; 68];
    m[..16].copy_from_slice(&KEY_SEED);
    m[16..32].copy_from_slice(&IV_SEED);
    m[32..36].copy_from_slice(&rand1.to_le_bytes());
    m[36..52].copy_from_slice(&KEY_SEED);
    m[52..68].copy_from_slice(&IV_SEED);
    sm3_bytes(&m)
}

fn metasec_simon_keys(master: &[u8; 32]) -> [u64; 72] {
    let mut base = [0u64; 4];
    for i in 0..4 {
        base[i] = u64::from_le_bytes(master[i * 8..i * 8 + 8].try_into().unwrap());
    }
    simon_keys_from(base)
}

fn metasec_trailer_k(trailer: &[u8; 2]) -> [u8; 4] {
    let t0 = trailer[0] as u32;
    let t1 = trailer[1] as u32;
    (!(((t0 << 11) | t1) ^ (t0 >> 5) ^ t0)).to_be_bytes()
}

fn zigzag32(v: u32) -> u32 {
    (v << 1) ^ (((v as i32) >> 31) as u32)
}

fn zigzag64(v: i64) -> u64 {
    ((v << 1) ^ (v >> 63)) as u64
}

fn query_value(query: &[u8], key: &str) -> Option<String> {
    for part in query.split(|&b| b == b'&') {
        let part = if part.first() == Some(&b'?') { &part[1..] } else { part };
        if let Some(p) = part.iter().position(|&b| b == b'=') {
            if &part[..p] == key.as_bytes() {
                return Some(String::from_utf8_lossy(&part[p + 1..]).into_owned());
            }
        }
    }
    None
}

const METASEC_F15_TAIL: [u8; 12] = [
    0x10, 0xbe, 0xe1, 0x54, 0x18, 0xbe, 0xe1, 0x54, 0x20, 0xbe, 0xe1, 0x54,
];

/// Schema A signing protobuf (128 bytes) as produced by the native signer.
pub fn metasec_build_proto(ts: u64, url_query: &[u8], nonce31: u32, seq: u64) -> Vec<u8> {
    let version = query_value(url_query, "version_name").unwrap_or_else(|| "6.8.1.32".into());
    let mut m = Vec::with_capacity(128);
    m.extend(field_varint(1, 0x4040_1252));
    m.extend(field_varint(2, 2));
    m.extend(field_varint(3, zigzag32(nonce31 & 0x7fff_ffff) as u64));
    m.extend(field_bytes(4, b"3019"));
    m.extend(field_bytes(6, b"1611921764"));
    m.extend(field_bytes(7, version.as_bytes()));
    m.extend(field_bytes(8, b"v04.07.01-ml-android"));
    m.extend(field_varint(9, 0x080e_0200));
    m.extend(field_bytes(10, &[0u8; 8]));
    m.extend(field_varint(12, zigzag32(ts as u32) as u64));
    m.extend(field_bytes(13, &sm3_bytes(&[0u8; 16])[..6]));
    m.extend(field_bytes(14, &sm3_bytes(url_query)[..6]));
    let mut f15 = Vec::with_capacity(16);
    f15.push(0x08);
    f15.extend(varint(zigzag64(seq as i64)));
    f15.extend_from_slice(&METASEC_F15_TAIL);
    m.extend(field_bytes(15, &f15));
    m.extend(field_bytes(20, b"none"));
    m.extend(field_varint(21, 0x2e2));
    m
}

/// Build the 163-byte plaintext `P` (magic | nonce | tail | payload | trailer).
pub fn metasec_build_p(
    nonce: &[u8; 4],
    proto: &[u8],
    master: &[u8; 32],
    trailer: &[u8; 2],
    tail: &[u8; 4],
) -> Vec<u8> {
    let keys = metasec_simon_keys(master);
    let data = pkcs7(proto);
    let mut ct = Vec::with_capacity(data.len());
    for chunk in data.chunks(16) {
        let a = u64::from_le_bytes(chunk[0..8].try_into().unwrap());
        let b = u64::from_le_bytes(chunk[8..16].try_into().unwrap());
        let (ea, eb) = simon_encrypt_block(a, b, &keys);
        ct.extend_from_slice(&ea.to_le_bytes());
        ct.extend_from_slice(&eb.to_le_bytes());
    }
    let mut x = vec![0u8; 8];
    x.extend_from_slice(&ct);
    x.reverse();
    let k = metasec_trailer_k(trailer);
    let payload: Vec<u8> = x.iter().enumerate().map(|(i, &b)| b ^ k[i % 4]).collect();

    let mut p = vec![0xa6u8];
    p.extend_from_slice(nonce);
    p.extend_from_slice(tail);
    p.extend_from_slice(&payload);
    p.extend_from_slice(trailer);
    p
}

/// base64(prefix || AES-128-CBC(P, md5(KEY_SEED), md5(IV_SEED))).
pub fn metasec_envelope(prefix: &[u8; 2], p: &[u8]) -> String {
    let key = argus_key();
    let iv = argus_iv();
    let ct = Aes128Cbc::new(&key.into(), &iv.into()).encrypt_padded_vec_mut::<Pkcs7>(p);
    let mut framed = Vec::with_capacity(2 + ct.len());
    framed.extend_from_slice(prefix);
    framed.extend_from_slice(&ct);
    base64::engine::general_purpose::STANDARD.encode(&framed)
}

/// Structural family of the 4-byte P header tail observed in captures:
/// `01 | X | Y | 18`, X in {0x10,0x50,0x90,0xd0}, Y in 0x03..=0x0f.
/// The exact X/Y values are runtime-context derived (not derivable from the
/// seed, URL, digests or bionic draws); callers must supply the captured pair.
pub fn metasec_tail_ok(tail: &[u8; 4]) -> bool {
    tail[0] == 0x01
        && tail[3] == 0x18
        && matches!(tail[1], 0x10 | 0x50 | 0x90 | 0xd0)
        && (0x03..=0x0f).contains(&tail[2])
}

/// Deterministic metasec X-Argus from the process `srand` seed.
///
/// `sign_seq` is the 1-based signing sequence (1 => draw #1, 2 => draw #10,
/// matching the App's session behaviour). Draws `slot-1 .. slot+1` give
/// nonce31, slot20 (prefix/trailer/master) and nonce respectively.
pub fn metasec_sign_with_seed(
    seed: u32,
    sign_seq: u64,
    url: &str,
    ts_s: u64,
    tail: [u8; 4],
) -> String {
    // Signing n consumes draws 9(n-1)+{0,1,2} = nonce31, slot20, nonce.
    let slot_idx = (9 * (sign_seq.saturating_sub(1)) + 1) as usize;
    let r = bionic_rand(seed, slot_idx);
    let nonce31 = bionic_rand(seed, slot_idx - 1) & 0x7fff_ffff;
    let nonce = bionic_rand(seed, slot_idx + 1).to_le_bytes();
    let prefix = [(r & 0xff) as u8, ((r >> 8) & 0xff) as u8];
    let trailer = [((r >> 16) & 0xff) as u8, ((r >> 24) & 0xff) as u8];
    let master = metasec_master_from_rand(r);
    let query = url.split_once('?').map(|(_, q)| q).unwrap_or(url).as_bytes();
    let proto = metasec_build_proto(ts_s, query, nonce31, sign_seq);
    let p = metasec_build_p(&nonce, &proto, &master, &trailer, &tail);
    metasec_envelope(&prefix, &p)
}

#[cfg(test)]
mod tests {
    use super::*;

    const URL: &str = "/api/novel/book/reader/content/v1?book_id=7143038691944959011";

    #[test]
    #[ignore]
    fn print_signature_for_env() {
        let url = std::env::var("SIGN_URL").expect("SIGN_URL");
        let ts: u64 = std::env::var("SIGN_TS").expect("SIGN_TS").parse().expect("ts");
        let h = sign_headers(&url, ts);
        println!("ARGUS={}", h.argus);
        println!("SIG2={}", h.sig2);
        println!("SIG3={}", h.sig3);
    }

    fn hex_of(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{:02x}", b)).collect()
    }

    #[test]
    fn key_and_iv_are_derived_from_constants() {
        assert_eq!(hex_of(&argus_key()), "d31e3718288a1027baab59f146a09a9c");
        assert_eq!(hex_of(&argus_iv()), "ea180a0336ed352fcd24e4d50018ae54");
    }

    #[test]
    fn sm3_matches_native_derivations() {
        assert_eq!(&hex_of(&sm3_bytes(&[0u8; 16]))[..12], "106e34a2b8c7");
        assert_eq!(&hex_of(&sm3_bytes(URL.as_bytes()))[..12], "985f94eeeca8");
    }

    /// Full captured vector from the unidbg probe (`probe_v3.json`, 2026-12-02).
    #[test]
    fn captured_vector_reproduces_native_outputs() {
        let ts = 1_796_204_152u64;
        let h = sign_with_nonces(URL, ts, 0x72a5_62f7, 0xee68_3218, 0x2740_5351);
        assert_eq!(
            h.argus,
            "8oGWgilKQHD4eCdd0VB0vBSbTAkv/3xWE2YWJkxic35CgXkxrUlMTz05HJAak5b5Xx9YiCIBOTJF68r+g3q+2kVfHWMBYvSZZS9wQCXRC1FIBCabAFsSYt/KTDDTNRYAgvPXyvRLSSfDJj1H8w5WFXiKDJL5hqZYv1RatSGQgLwbjThf2reBYvshupd+vD2sx5ZzEnpB6qNv9Ul7dUL+VSte5m0pEJbHEtV5VPMX3keEjxqHtKMdUgFqnBQp6b4/gZ8="
        );
        assert_eq!(h.sig2, "GDJo7u6Uyszdzu40r8LGmb5PoVgmRugaldiBl5Ab3N+nVtku");
        assert_eq!(h.sig3, "UVNAJ9hkBGSfwOrMta8q0mawI9vCrrbZQhCHq0CTyFFihggj");
    }

    /// Second captured vector (different URL) from the same probe run batch.
    #[test]
    fn captured_vector_second_input() {
        let url = "/api/novel/book/reader/content/v1?book_id=9999999999999999999";
        let h = sign_with_nonces(url, 1_796_204_273, 0x05e9_fee9, 0xde5a_71e5, 0x4f18_5187);
        assert_eq!(
            h.argus,
            "8oFxg2B71a3Qh2hOVgCoyBC32Nm4F49puensWPYAMP9wJQG9ji4DqeeMT/FNtIACF2lE++FlDrpM80YsfhM76J3PhFuc0PssGbN87Q5I9w0+CwE6ad4kPQX1AzBOxY8KULqq9JWJ9lXhSgI29tRg2qVKh/NUvLdDiwkF4IHuH0IRoL1aEF9s1AbgBjK4+MaHmy6/YNFuGjR2QiRJRvfVFWZ83/faqk2LlEdERi28JpFCzmMS69JO9m01Mz3QQrdgLCc="
        );
        assert_eq!(h.sig2, "5XFa3jGNAkBTzBa1/p6vJB7Vg6AM0Km6yD5YbWaqiL4oa7bH");
        assert_eq!(h.sig3, "h1EYTywbca8LRT4HcQKZIS1q3SYEadaHzG/aO+Ij91g0NQuX");
    }

    #[test]
    fn protobuf_varint_roundtrip_shape() {
        assert_eq!(
            field_varint(1, 0x40401252),
            vec![0x08, 0xd2, 0xa4, 0x80, 0x82, 0x04]
        );
        assert_eq!(field_bytes(94, &[0u8; 10])[0], 0xf2);
    }

    #[test]
    fn argus_is_deterministic_for_fixed_nonce() {
        let a = sign_with_nonces(URL, 1_700_000_000, 1, 2, 3);
        let b = sign_with_nonces(URL, 1_700_000_000, 1, 2, 3);
        assert_eq!(a.argus, b.argus);
        assert_eq!(a.sig2, b.sig2);
        assert_eq!(a.sig3, b.sig3);
        assert_eq!(a.argus.len(), a.argus.len());
    }

    const METASEC_RUNL_ARGUS: &str = "3AgwyusB5wZ60kJeiEZxZRD3mQyyzJJ6vk0UXFZwM5XUZY2Cy/KL3He43qdkx1ILiO1HXe4DHPHX1MDebSijBlLFrspiW7IcXUjg9MFrbMmhWY9C4RbYczHmR16qc6glO+eGuMb2nbXQ4GsaqIVpq2SIvW/INhqtiBy+VdQH1uzJxnI1xLYpMTP7a6LcQSrv+59Ok+NMiUR+KWV3+G+WfS2VzZBSD2hogA76/rOuGOjwig==";

    const METASEC_RUNL_URL: &str = "https://api5-normal-sinfonlineb.fqnovel.com/reading/reader/batch_full/v?manifest_version_code=68132&_rticket=1796274265659&iid=85079200678416&channel=googleplay&device_type=ELS-AN00&language=zh&host_abi=arm64-v8a&dragon_device_type=phone&resolution=2340*1080&update_version_code=68132&cdid=bdf62bba-e71a-487e-bc1d-9bf9df850b2f&key_register_ts=1796273993555&pv_player=68132&os_api=32&req_type=0&dpi=440&compliance_status=0&ac=wifi&device_id=436922921038544&os=android&os_version=14&version_code=68132&book_id=7276384138653862966&app_name=novelapp&version_name=6.8.1.32&device_brand=HUAWEI&need_personal_recommend=1&ssmix=a&player_so_load=1&item_ids=7282975997584998953,7282975997584998954&device_platform=android&is_android_pad_screen=0&aid=1967&rom_version=V451IR+release-keys";

    #[test]
    fn metasec_bionic_rand_runl_draws() {
        assert_eq!(bionic_rand(1796274011, 9), 0x53aa_262d);
        assert_eq!(bionic_rand(1796274011, 10), 0x71a9_08dc);
        assert_eq!(bionic_rand(1796274011, 11), 0x21ec_bab4);
    }

    #[test]
    fn metasec_master_vectors() {
        assert_eq!(
            hex_of(&metasec_master_from_rand(0x256d_ea8c)),
            "6d7d2ecf161e31f72ebcf84ae8f033b3b63c166cf56c7c1a3eb6f5c06d292db9"
        );
        assert_eq!(
            hex_of(&metasec_master_from_rand(0x1359_62ec)),
            "c89e6787762bcc3781669a7675dedf33f9cc6e44399986132286d80e1ae514bd"
        );
    }

    #[test]
    fn metasec_runl_end_to_end() {
        let out = metasec_sign_with_seed(
            1796274011,
            2,
            METASEC_RUNL_URL,
            1796274268,
            [0x01, 0x50, 0x0c, 0x18],
        );
        assert_eq!(out, METASEC_RUNL_ARGUS, "runL X-Argus mismatch");
    }

    const METASEC_PHW_ARGUS: &str = "qEdSSkyfritcuRFNJF1NvfMKFRchQUhb5CPGG9A8758drG0Dwws8O7WmCQo/sRXXWZvnswBkEcMwsjO9BqC8aEzHNcCohMdkwKKEglA0DXdPf1KQ3bv1hgMDSTNzH5lX/sFUGycAEIbASVLWWN8Etj+nQXbJjubgjWE6D4j0fTc74S8KGZYKaOz9eYSxkRjeOdR6o4lauSC4VhM8jWp4rnLDVXLNhdGFacJGzv2tvLBuzw==";

    const METASEC_PHW_URL: &str = "https://api5-normal-sinfonlineb.fqnovel.com/reading/crypt/registerkey?manifest_version_code=68132&_rticket=1796362763602&iid=771174635436105&channel=googleplay&device_type=ELS-AN00&language=zh&host_abi=armeabi-v7a&dragon_device_type=phone&resolution=1600*900&update_version_code=68132&cdid=e012f206-726d-44c2-8f3e-6dc05b0aab7e&pv_player=68132&os_api=32&dpi=320&compliance_status=0&ac=wifi&device_id=771174635432009&os=android&os_version=14&version_code=68132&app_name=novelapp&version_name=6.8.1.32&device_brand=HUAWEI&need_personal_recommend=1&ssmix=a&player_so_load=1&device_platform=android&is_android_pad_screen=0&aid=1967&rom_version=V451IR+release-keys";

    #[test]
    fn metasec_seq_draw_mapping() {
        // Same-process captures: signing n uses draws 9(n-1)+{0,1,2}.
        let s = 1796361856u32; // signn seed (X-Khronos+1)
        assert_eq!(bionic_rand(s, 0), 0x2593_9f02);
        assert_eq!(bionic_rand(s, 1), 0x07ce_5bb6);
        assert_eq!(bionic_rand(s, 2), 0x47f2_54aa);
        assert_eq!(bionic_rand(s, 9), 0x704c_3636);
        assert_eq!(bionic_rand(s, 10), 0x1ed4_df3e);
        assert_eq!(bionic_rand(s, 11), 0x0e45_4a3c);
        assert_eq!(bionic_rand(s, 18), 0x6ec4_ea70);
        assert_eq!(bionic_rand(s, 19), 0x5faf_eb89);
        assert_eq!(bionic_rand(s, 20), 0x461b_01ef);

        let s = 1796362784u32; // phw seed
        assert_eq!(bionic_rand(s, 0), 0x6eea_e766);
        assert_eq!(bionic_rand(s, 1), 0x31e4_47a8);
        assert_eq!(bionic_rand(s, 2), 0x3569_dfba); // nonce bytes ba df 69 35
    }

    #[test]
    fn metasec_phw_registerkey_end_to_end() {
        let out = metasec_sign_with_seed(
            1796362784,
            1,
            METASEC_PHW_URL,
            1796362781,
            [0x01, 0x90, 0x09, 0x18],
        );
        assert_eq!(out, METASEC_PHW_ARGUS, "phw registerkey X-Argus mismatch");
    }

    #[test]
    fn metasec_tail_family() {
        let observed: [[u8; 4]; 6] = [
            [0x01, 0x50, 0x0e, 0x18],
            [0x01, 0xd0, 0x0a, 0x18],
            [0x01, 0x10, 0x08, 0x18],
            [0x01, 0x50, 0x09, 0x18],
            [0x01, 0x90, 0x09, 0x18],
            [0x01, 0x50, 0x0c, 0x18],
        ];
        for t in observed {
            assert!(metasec_tail_ok(&t), "observed tail {:02x?} rejected", t);
        }
        assert!(!metasec_tail_ok(&[0x00, 0x50, 0x0c, 0x18]));
        assert!(!metasec_tail_ok(&[0x01, 0x20, 0x0c, 0x18]));
        assert!(!metasec_tail_ok(&[0x01, 0x50, 0x02, 0x18]));
        assert!(!metasec_tail_ok(&[0x01, 0x50, 0x0c, 0x17]));
    }

    /// Experiment: which URL form must be signed for the app API to accept it.
    ///   cargo test live_probe_signature -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn live_probe_signature() {
        use std::time::{SystemTime, UNIX_EPOCH};
        let ts_ms = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis();
        let ts_s = (ts_ms / 1000) as u64;
        let tmpl = std::fs::read_to_string(
            "C:/Users/work/Documents/workspace/fanqie/refs/live_url_template.txt",
        )
        .expect("template");
        let url = tmpl.trim().replace("{RT}", &ts_ms.to_string());
        let pathq = url.replacen("https://api5-normal-sinfonlinec.fqnovel.com", "", 1);
        let (path, query) = pathq.split_once('?').unwrap_or((pathq.as_str(), ""));
        let variants: Vec<(&str, String)> = vec![
            ("full-url", url.clone()),
            ("path-query", pathq.clone()),
            ("path-only", path.to_string()),
            ("query-only", query.to_string()),
            ("host-path-query", url.replacen("https://", "", 1)),
            ("query-sorted", {
                let mut parts: Vec<&str> = query.split('&').collect();
                parts.sort();
                parts.join("&")
            }),
        ];
        let ua = "com.dragon.read.oversea.gp/68132 (Linux; U; Android 13; zh_CN; PD1924; Build/V433IR;tt-ok/3.12.13.4-tiktok)";
        let client = reqwest::Client::new();
        for (name, sign_src) in variants {
            let h = sign_headers(&sign_src, ts_s);
            let req = client
                .get(&url)
                .header("User-Agent", ua)
                .header("Cookie", "store-region=cn-zj; store-region-src=did; install_id=2442431815774236;")
                .header("Accept", "application/json; charset=utf-8,application/x-protobuf")
                .header("Accept-Encoding", "gzip")
                .header("Authorization", "Bearer")
                .header("x-xs-from-web", "0")
                .header("x-vc-bdturing-sdk-version", "3.7.2.cn")
                .header("x-reading-request", format!("{}-1285465836", ts_ms))
                .header("sdk-version", "2")
                .header("x-tt-store-region-src", "did")
                .header("x-tt-store-region", "cn-zj")
                .header("lc", "101")
                .header("x-ss-req-ticket", ts_ms.to_string())
                .header("passport-sdk-version", "50564")
                .header("x-ss-stub", "d41d8cd98f00b204e9800998ecf8427e")
                .header("x-argus", &h.argus)
                .header("x-ladon", &h.sig2)
                .header("x-helios", &h.sig3)
                .header("x-khronos", ts_s.to_string())
                .timeout(std::time::Duration::from_secs(25));
            match req.send().await {
                Ok(r) => {
                    let st = r.status();
                    let body = r.text().await.unwrap_or_default();
                    println!("[{}] status={} len={} head={}", name, st, body.len(), &body[..body.len().min(140)]);
                }
                Err(e) => println!("[{}] error: {}", name, e),
            }
        }
    }

}

/// Kept for callers that still reference the historical helper.
pub fn sign_value(url: &str, ts_ms: u64) -> String {
    let mut data = Vec::new();
    data.extend_from_slice(b"1967");
    data.extend_from_slice(&ts_ms.to_le_bytes());
    data.extend_from_slice(url.as_bytes());
    md5_hex(&data)
}
