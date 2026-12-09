//! Pure-Rust driver for the libmetasec signing VM.
//!
//! Stage 1: snapshot loading + memory model.
//! Stage 2: semantic-table driven bytecode execution (vm_ops.json).
//! Stage 3: native helper shims (malloc/memcpy/string) and header extraction.

use std::collections::HashMap;
use std::path::Path;

pub struct Snapshot {
    pub ip: u64,
    pub base: u64,
    pub ctx: u64,
    pub sp: u64,
    pub slots: [u64; 32],
    pub images: Vec<(u64, Vec<u8>)>,
}

fn parse_info(text: &str) -> HashMap<String, u64> {
    let mut m = HashMap::new();
    for line in text.split_whitespace() {
        if let Some((k, v)) = line.split_once('=') {
            if let Ok(x) = u64::from_str_radix(v.trim_start_matches("0x"), 16) {
                m.insert(k.to_string(), x);
            }
        }
    }
    m
}

fn load_hex(path: &Path) -> Option<Vec<u8>> {
    let text = std::fs::read_to_string(path).ok()?;
    let hex: String = text.chars().filter(|c| c.is_ascii_hexdigit()).collect();
    let mut out = Vec::with_capacity(hex.len() / 2);
    let bytes = hex.as_bytes();
    let mut i = 0;
    while i + 1 < bytes.len() {
        let hi = (bytes[i] as char).to_digit(16)?;
        let lo = (bytes[i + 1] as char).to_digit(16)?;
        out.push(((hi << 4) | lo) as u8);
        i += 2;
    }
    Some(out)
}

pub fn load_snapshot(dir: &Path) -> Result<Snapshot, String> {
    let info = parse_info(
        &std::fs::read_to_string(dir.join("vm_init_info.txt"))
            .map_err(|e| format!("read vm_init_info: {}", e))?,
    );
    let ip = *info.get("ip").ok_or("missing ip")?;
    let base = *info.get("base").ok_or("missing base")?;
    let ctx = *info.get("ctx").ok_or("missing ctx")?;
    let sp = *info.get("sp").ok_or("missing sp")?;
    let ctx_img = load_hex(&dir.join("vm_init_ctx.txt")).ok_or("read ctx")?;
    let mut slots = [0u64; 32];
    for i in 0..32 {
        let off = 8 + i * 8;
        if off + 8 <= ctx_img.len() {
            slots[i] = u64::from_le_bytes(ctx_img[off..off + 8].try_into().unwrap());
        }
    }
    let mut images: Vec<(u64, Vec<u8>)> = Vec::new();
    images.push((ctx, ctx_img));
    for (name, addr_key) in [
        ("vm_init_stack.txt", "sp"),
        ("vm_init_code.txt", "ip"),
        ("vm_init_heap.txt", "heap"),
        ("vm_init_data.txt", "data"),
        ("vm_init_vmstack.txt", "vmstack"),
    ] {
        let addr = match addr_key {
            "sp" => sp,
            "ip" => ip,
            "heap" => 0x40acf000,
            "data" => 0x40295000,
            _ => 0xbfffc000,
        };
        if let Some(img) = load_hex(&dir.join(name)) {
            let addr = if name == "vm_init_stack.txt" && img.len() != 0x2000 {
                0xbffff000u64.wrapping_sub(img.len() as u64)
            } else {
                addr
            };
            images.push((addr, img));
        }
    }
    Ok(Snapshot { ip, base, ctx, sp, slots, images })
}

pub struct Mem {
    base: u64,
    so: Vec<u8>,
    segs: Vec<(u64, u64, u64, u64)>, // (vstart, vend, file_off, file_size)
    overlay: HashMap<u64, u8>,
    imgs: Vec<(u64, Vec<u8>)>,
}

impl Mem {
    pub fn new(base: u64, so: Vec<u8>) -> Self {
        let mut segs = Vec::new();
        if let Ok(elf) = parse_so_segments(&so) {
            segs = elf;
        }
        Mem { base, so, segs, overlay: HashMap::new(), imgs: Vec::new() }
    }

    pub fn add_image(&mut self, addr: u64, data: &[u8]) {
        self.imgs.push((addr, data.to_vec()));
    }

    pub fn overlay_len(&self) -> usize {
        self.overlay.len()
    }

    pub fn images_len(&self) -> usize {
        self.imgs.len()
    }

    pub fn add_image_front(&mut self, addr: u64, data: &[u8]) {
        self.imgs.insert(0, (addr, data.to_vec()));
    }

    pub fn is_imaged(&self, addr: u64, len: usize) -> bool {
        self.imgs
            .iter()
            .any(|(start, data)| addr >= *start && addr + len as u64 <= *start + data.len() as u64)
    }

    fn read8(&self, a: u64) -> u8 {
        if let Some(b) = self.overlay.get(&a) {
            return *b;
        }
        // Two address spaces: runtime (>= load base) and ELF-relative vaddrs
        // used when executing position-independent code from the file image.
        for (start, data) in &self.imgs {
            if a >= *start && a < *start + data.len() as u64 {
                return data[(a - start) as usize];
            }
        }
        let va = if a >= self.base { a.wrapping_sub(self.base) } else { a };
        for (vs, _ve, off, fsz) in &self.segs {
            if *vs <= va {
                let delta = va - vs;
                if delta < *fsz {
                    if let Some(b) = self.so.get((*off + delta) as usize) {
                        return *b;
                    }
                }
            }
        }
        0
    }

    pub fn read(&self, addr: u64, size: usize) -> u64 {
        let mut v = 0u64;
        for i in 0..size {
            v |= (self.read8(addr + i as u64) as u64) << (8 * i);
        }
        v
    }

    pub fn read_bytes(&self, addr: u64, size: usize) -> Vec<u8> {
        (0..size).map(|i| self.read8(addr + i as u64)).collect()
    }

    pub fn write(&mut self, addr: u64, size: usize, value: u64) {
        for i in 0..size {
            self.overlay.insert(addr + i as u64, ((value >> (8 * i)) & 0xff) as u8);
        }
    }
}

pub fn parse_so_segments(data: &[u8]) -> Result<Vec<(u64, u64, u64, u64)>, String> {
    if data.len() < 64 || &data[0..4] != b"\x7fELF" {
        return Err("not elf".into());
    }
    let is64 = data[4] == 2;
    if !is64 {
        return Err("only elf64".into());
    }
    let le = data[5] == 1;
    let rd16 = |o: usize| -> u16 {
        if le { u16::from_le_bytes([data[o], data[o + 1]]) } else { u16::from_be_bytes([data[o], data[o + 1]]) }
    };
    let rd32 = |o: usize| -> u32 {
        let b = [data[o], data[o + 1], data[o + 2], data[o + 3]];
        if le { u32::from_le_bytes(b) } else { u32::from_be_bytes(b) }
    };
    let rd64 = |o: usize| -> u64 {
        let mut b = [0u8; 8];
        b.copy_from_slice(&data[o..o + 8]);
        if le { u64::from_le_bytes(b) } else { u64::from_be_bytes(b) }
    };
    let phoff = rd64(0x20) as usize;
    let phentsize = rd16(0x36) as usize;
    let phnum = rd16(0x38) as usize;
    let mut out = Vec::new();
    for i in 0..phnum {
        let o = phoff + i * phentsize;
        if o + 0x38 > data.len() {
            break;
        }
        if rd32(o) == 1 {
            let off = rd64(o + 0x08);
            let va = rd64(o + 0x10);
            let fsz = rd64(o + 0x20);
            let memsz = rd64(o + 0x28);
            out.push((va, va + memsz, off, fsz));
        }
    }
    Ok(out)
}
