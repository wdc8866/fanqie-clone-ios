//! Rust port of vm-re/emu.py: an ARM64-subset emulator for the libmetasec
//! interpreter handlers, plus the snapshot driver used for parity checks.

use crate::metasec_vm::Mem;
use capstone::prelude::*;
use capstone::arch::arm64::{Arm64OperandType, Arm64Shift};

pub const MASK32: u64 = 0xffff_ffff;
pub const MASK64: u64 = 0xffff_ffff_ffff_ffff;

pub fn sx(v: u64, bits: u32) -> i64 {
    let shift = 64 - bits;
    ((v << shift) as i64) >> shift
}

#[derive(Default, Clone, Copy)]
pub struct Flags {
    pub n: i32,
    pub z: i32,
    pub c: i32,
    pub v: i32,
}

#[derive(Clone, Debug)]
pub enum Ev {
    SlotLoad(u64, u64, u64),
    SlotStore(u64, u64, u64),
    ExtLoad(u64, u64),
    ExtStore(u64, u64),
}

pub struct Emu {
    pub r: [u64; 31],
    pub sp: u64,
    pub pc: u64,
    pub ctx: u64,
    pub slots: [u64; 32],
    pub fake: bool,
    pub flags: Flags,
    pub events: Vec<Ev>,
    pub stop: Option<String>,
    pub trace: Vec<(u64, String, String)>,
    // Full-execution mode: run native code straight from the .so image,
    // following calls/returns and shimming libc at the observed bionic base.
    pub full: bool,
    pub base: u64,
    pub heap_top: u64,
    pub allocs: Vec<(u64, u64)>,
    pub shim_counts: Vec<(u64, u64)>,
    pub call_targets: Vec<u64>,
    pub log_mem: bool,
    pub mem_log: Vec<(u64, u64, u64)>,
    pub tls: u64,
    pub trace_cap: usize,
    pub tls_vals: Vec<(u64, u64)>,
    pub next_key: u64,
    pub rng: u64,
    pub fixed_secs: u64,
    pub unknown_libc: Vec<u64>,
    pub v: [u128; 32],
    pub ext: Vec<(u64, Vec<u8>, Vec<(u64, u64, u64, u64)>)>,
    pub hostctx_done: Vec<u64>,
}

pub const LIBC_BASE: u64 = 0x400f_0000;
pub const LIBC_END: u64 = 0x4018_0000;
pub const SO_SEG2_VADDR: u64 = 0x32c328;
pub const SO_SEG2_SHIFT: u64 = 0x1000;

/// Apply the module's dynamic relocations to the emulated address space.
/// `REL` lines are R_AARCH64_RELATIVE (value = base + addend); `GOT` lines
/// already carry the resolved libc address.
pub fn apply_relocs(mem: &mut Mem, base: u64, path: &Path) {
    if let Ok(text) = std::fs::read_to_string(path) {
        for line in text.lines() {
            let p: Vec<&str> = line.split_whitespace().collect();
            if p.len() < 3 {
                continue;
            }
            let off = u64::from_str_radix(p[1], 16).unwrap_or(0);
            let val = u64::from_str_radix(p[2], 16).unwrap_or(0);
            // Captured memory images already contain the effective values.
            if mem.is_imaged(base + off, 8) {
                continue;
            }
            match p[0] {
                "REL" => mem.write(base + off, 8, base.wrapping_add(val)),
                "GOT" => {
                    if val != 0 {
                        mem.write(base + off, 8, val);
                    }
                }
                _ => {}
            }
        }
    }
}

impl Emu {
    pub fn new() -> Self {
        Emu {
            r: {
                let mut r = [0u64; 31];
                r[29] = 0x70_0000;
                r
            },
            sp: 0x80_0000,
            pc: 0,
            ctx: 0x60_0000,
            slots: [0; 32],
            fake: false,
            flags: Flags::default(),
            events: Vec::new(),
            stop: None,
            trace: Vec::new(),
            full: false,
            base: 0x402c_0000,
            heap_top: 0x40d0_0000,
            allocs: Vec::new(),
            shim_counts: Vec::new(),
            call_targets: Vec::new(),
            log_mem: false,
            mem_log: Vec::new(),
            tls: 0x40e0_0000,
            trace_cap: 400,
            tls_vals: Vec::new(),
            next_key: 1,
            rng: 0x1234_5678,
            fixed_secs: 1_796_240_000,
            unknown_libc: Vec::new(),
            v: [0; 32],
            ext: Vec::new(),
            hostctx_done: Vec::new(),
        }
    }

    pub fn add_module(&mut self, base: u64, file: Vec<u8>) {
        let segs = crate::metasec_vm::parse_so_segments(&file).unwrap_or_default();
        self.ext.push((base, file, segs));
    }

    /// Bytes + offset for the code at `pc`, across all loaded modules.
    fn code_slice<'a>(&'a self, pc: u64, main: &'a [u8]) -> (&'a [u8], usize) {
        for (mbase, file, segs) in &self.ext {
            if pc >= *mbase {
                let va = pc - mbase;
                for (vs, ve, off, fsz) in segs {
                    if *vs <= va && va < *ve && va - vs < *fsz {
                        return (file.as_slice(), (*off + (va - vs)) as usize);
                    }
                }
            }
        }
        (main, self.code_off(pc))
    }

    /// Map a code address (ELF vaddr or runtime address) to a file offset in
    /// the loaded .so image. Only the second LOAD segment has a nonzero
    /// file-offset/vaddr delta.
    fn code_off(&self, pc: u64) -> usize {
        let mut p = pc;
        if self.full && p >= self.base {
            p -= self.base;
        }
        if self.full && p >= SO_SEG2_VADDR {
            p -= SO_SEG2_SHIFT;
        }
        p as usize
    }

    fn vreg(name: &str) -> Option<usize> {
        if name.len() < 2 {
            return None;
        }
        let c = name.chars().next()?;
        if !matches!(c, 'v' | 'q' | 'd' | 's' | 'h' | 'b') {
            return None;
        }
        name[1..].parse::<usize>().ok().filter(|&i| i < 32)
    }

    pub fn reg(&self, name: &str) -> u64 {
        let name = match name {
            "fp" => "x29",
            "lr" => "x30",
            "ip0" => "x16",
            "ip1" => "x17",
            n => n,
        };
        if name == "xzr" || name == "wzr" {
            return 0;
        }
        if name == "sp" {
            return self.sp;
        }
        if let Some(num) = name.strip_prefix('w') {
            if let Ok(i) = num.parse::<usize>() {
                return if i < 31 { self.r[i] & MASK32 } else { 0 };
            }
        }
        if let Some(num) = name.strip_prefix('x') {
            if let Ok(i) = num.parse::<usize>() {
                return if i < 31 { self.r[i] } else { 0 };
            }
        }
        0
    }

    pub fn set_reg(&mut self, name: &str, v: u64) {
        let name = match name {
            "fp" => "x29",
            "lr" => "x30",
            "ip0" => "x16",
            "ip1" => "x17",
            n => n,
        };
        if name == "xzr" || name == "wzr" {
            return;
        }
        if name == "sp" {
            self.sp = v;
            return;
        }
        if let Some(num) = name.strip_prefix('w') {
            if let Ok(i) = num.parse::<usize>() {
                if i < 31 {
                    if i == 8 && std::env::var("X8DBG").is_ok() {
                        eprintln!("X8W pc={:x} val={:x}", self.pc.wrapping_sub(0x402c0000), v);
                    }
                    if i == 11 && std::env::var("W11W").is_ok() {
                        eprintln!("W11W pc={:x} val={:x}", self.pc.wrapping_sub(0x402c0000), v & MASK32);
                    }
                    if i == 10 && std::env::var("W10W").is_ok() {
                        eprintln!("W10W pc={:x} val={:x}", self.pc.wrapping_sub(0x402c0000), v & MASK32);
                    }
                    if i == 12 && std::env::var("W12DBG").is_ok() {
                        eprintln!("W12W pc={:x} val={:x}", self.pc.wrapping_sub(0x402c0000), v & MASK32);
                    }
                    self.r[i] = v & MASK32;
                }
            }
            return;
        }
        if let Some(num) = name.strip_prefix('x') {
            if let Ok(i) = num.parse::<usize>() {
                if i < 31 {
                    if i == 8 && std::env::var("X8DBG").is_ok() {
                        eprintln!("X8XW pc={:x} val={:x}", self.pc.wrapping_sub(0x402c0000), v);
                    }
                    if i == 11 && std::env::var("X11DBG").is_ok() {
                        eprintln!("X11W pc={:x} val={:x}", self.pc.wrapping_sub(0x402c0000), v);
                    }
                    self.r[i] = v;
                }
            }
        }
    }

    fn cond(&self, c: &str) -> bool {
        let (n, z, cc, v) = (self.flags.n, self.flags.z, self.flags.c, self.flags.v);
        match c {
            "eq" => z == 1,
            "ne" => z == 0,
            "hs" | "cs" => cc == 1,
            "lo" | "cc" => cc == 0,
            "mi" => n == 1,
            "pl" => n == 0,
            "vs" => v == 1,
            "vc" => v == 0,
            "hi" => cc == 1 && z == 0,
            "ls" => !(cc == 1 && z == 0),
            "ge" => n == v,
            "lt" => n != v,
            "gt" => z == 0 && n == v,
            "le" => !(z == 0 && n == v),
            _ => false,
        }
    }

    fn sets_flags(&mut self, a: u64, b: u64, bits: u32) {
        let m = if bits == 64 { MASK64 } else { MASK32 };
        let a = a & m;
        let b = b & m;
        let res = a.wrapping_sub(b) & m;
        self.flags.n = ((res >> (bits - 1)) & 1) as i32;
        self.flags.z = if res == 0 { 1 } else { 0 };
        self.flags.c = if a >= b { 1 } else { 0 };
        self.flags.v = (((a ^ b) & (a ^ res)) >> (bits - 1)) as i32 & 1;
    }

    fn sets_flags_add(&mut self, a: u64, b: u64, bits: u32) {
        let m = if bits == 64 { MASK64 } else { MASK32 };
        let a = a & m;
        let b = b & m;
        let res = a.wrapping_add(b) & m;
        self.flags.n = ((res >> (bits - 1)) & 1) as i32;
        self.flags.z = if res == 0 { 1 } else { 0 };
        self.flags.c = if res < a { 1 } else { 0 };
        self.flags.v = ((!((a ^ b)) & (a ^ res)) >> (bits - 1)) as i32 & 1;
    }

    fn is_slot_range(&self, addr: u64) -> Option<u64> {
        let lo = self.ctx + 8;
        let hi = lo + 32 * 8;
        if addr >= lo && addr < hi {
            Some((addr - lo) / 8)
        } else {
            None
        }
    }
}

// ---------------- instruction helpers ----------------

#[derive(Clone)]
enum Op {
    Reg(String, u32, u32, u32), // name, ext, shift type, shift value
    Imm(u64, u32),
    Mem(RegId, RegId, i32, u32, u32), // base, index, disp, index ext, index lsl
    Other,
}

fn is_w(name: &str) -> bool {
    name.starts_with('w')
}

fn size_of(name: &str) -> u64 {
    if is_w(name) {
        4
    } else {
        8
    }
}

fn ext_apply(v: u64, ext: u32) -> u64 {
    match ext {
        1 => v & 0xff,
        2 => v & 0xffff,
        3 => v & MASK32,
        5 => (sx(v, 8) as u64),
        6 => (sx(v, 16) as u64),
        7 => (sx(v, 32) as u64),
        _ => v,
    }
}

fn shift_apply(v: u64, bits: u32, st: u32, n: u32) -> u64 {
    let m = if bits == 32 { MASK32 } else { MASK64 };
    let v = v & m;
    match st {
        1 => (v << n) & m,
        2 => (v >> n) & m,
        3 => ((sx(v, bits) >> n) as u64) & m,
        4 if n != 0 => ((v >> n) | (v << (bits - n))) & m,
        _ => v,
    }
}

impl Emu {
    fn op_val(&self, op: &Op) -> u64 {
        match op {
            Op::Reg(name, _, _, _) => {
                if let Some(i) = Self::vreg(name) {
                    self.v[i] as u64
                } else {
                    self.reg(name)
                }
            }
            Op::Imm(v, _) => *v,
            _ => 0,
        }
    }

    fn op_getv(&self, op: &Op) -> u64 {
        match op {
            Op::Reg(name, ext, st, sn) => {
                let mut v = self.reg(name);
                if *ext != 0 {
                    v = ext_apply(v, *ext);
                }
                if *st != 0 {
                    let bits = if is_w(name) { 32 } else { 64 };
                    v = shift_apply(v, bits, *st, *sn);
                }
                v
            }
            Op::Imm(v, _) => *v,
            _ => 0,
        }
    }

    fn op_put(&mut self, op: &Op, v: u64) {
        if let Op::Reg(name, _, _, _) = op {
            if let Some(i) = Self::vreg(name) {
                self.v[i] = v as u128;
            } else {
                self.set_reg(name, v);
            }
        }
    }

    fn mem_addr(&self, cs: &Capstone, base: RegId, index: RegId, disp: i32, iext: u32, ishift: u32) -> (u64, String) {
        let bname = cs.reg_name(base).unwrap_or_default();
        let bname = match bname.as_str() {
            "fp" => "x29".to_string(),
            "lr" => "x30".to_string(),
            "ip0" => "x16".to_string(),
            "ip1" => "x17".to_string(),
            n => n.to_string(),
        };
        let mut addr = self.reg(&bname);
        if index.0 != 0 {
            let iname = cs.reg_name(index).unwrap_or_default();
            let mut idx = self.reg(&iname);
            if iext != 0 {
                idx = ext_apply(idx, iext);
            }
            idx = (idx << ishift) & MASK64;
            addr = addr.wrapping_add(idx);
        }
        (addr.wrapping_add(disp as u64), bname)
    }
}

impl Emu {
    /// Execute one ARM64 instruction. Returns false when the handler stopped.
    pub fn step(&mut self, cs: &Capstone, code: &[u8], mem: &mut Mem) -> bool {
        let pc = self.pc;
        if let Ok(tv) = std::env::var("FORCE_TGT") {
            if self.full && pc == self.base + 0x52004 {
                if let Ok(t) = u64::from_str_radix(tv.trim().trim_start_matches("0x"), 16) {
                    if self.r[8] == t {
                        self.pc = self.base + 0x5200c;
                        return true;
                    }
                }
            }
        }
        if self.full && std::env::var("S1B4").is_ok() && pc == self.base + 0x51b60 {
            let ctx_now = self.reg("x27").wrapping_sub(0x140);
            if self.hostctx_done.contains(&ctx_now) && mem.read(ctx_now + 8 + 8, 8) == 0 {
                mem.write(ctx_now + 8 + 8, 8, 0xb4);
                eprintln!("S1B4 ctx={:x} slot1<-b4", ctx_now);
            }
        }
        if self.full && std::env::var("SLIDX").is_ok() && pc == self.base + 0x51b60 {
            let w8i = self.r[8] & 0xffffffff;
            let x6 = self.r[6];
            let va = x6.wrapping_add(w8i.wrapping_shl(3)).wrapping_add(8);
            eprintln!("SLIDX w8i={:x} x6={:x} slotval={:x} idx={:x}", w8i, x6, mem.read(va, 8),
                va.wrapping_sub(x6).wrapping_sub(8) >> 3);
        }
        if self.full && std::env::var("X9B8C").is_ok() && pc == self.base + 0x51b8c {
            eprintln!("X9B8C x9={:x} x8={:x} x27={:x}", self.r[9], self.r[8], self.r[27]);
        }
        if self.full && std::env::var("S51B").is_ok() && pc == self.base + 0x51b58 {
            let w9i = self.r[9] & 0xffffffff;
            let w8i = self.r[8] & 0xffffffff;
            let x6 = self.r[6];
            let v9 = mem.read(x6.wrapping_add(w9i.wrapping_shl(3)).wrapping_add(8), 8);
            let v8 = mem.read(x6.wrapping_add(w8i.wrapping_shl(3)).wrapping_add(8), 8);
            let mut sl = String::new();
            for k in 0..32u64 {
                sl.push_str(&format!("{:x},", mem.read(x6 + 8 + 8 * k, 8)));
            }
            eprintln!("S51B w8i={:x} w9i={:x} x6={:x} slot[w9]={:x} slot[w8]={:x} slots={}", w8i, w9i, x6, v9, v8, sl);
        }
        if self.full && std::env::var("X9DBG").is_ok() && pc == self.base + 0x51fd4 {
            eprintln!("X9DBG x8={:x} x9={:x} x10={:x} x11={:x} x12={:x} x27={:x}",
                self.r[8], self.r[9], self.r[10], self.r[11], self.r[12], self.r[27]);
        }
        if self.full && std::env::var("P51B").is_ok()
            && (pc == self.base + 0x51b30 || pc == self.base + 0x51b34 || pc == self.base + 0x51b38 || pc == self.base + 0x51b3c)
        {
            eprintln!("P51B pc={:x} x8={:x} x12={:x} x11={:x} w9={:x}", pc - self.base, self.r[8], self.r[12], self.r[11], self.r[9] & 0xffffffff);
        }
        if self.full && std::env::var("W3DBG").is_ok() && pc == self.base + 0x5018c {
            eprintln!("W3DBG x3={:x} x12={:x} x0={:x} x11={:x} x24={:x} x25={:x}",
                self.r[3], self.r[12], self.r[0], self.r[11], self.r[24], self.r[25]);
        }
        if self.full && std::env::var("W10SRC").is_ok() && pc == self.base + 0x501a0 {
            let w = mem.read(self.r[0], 4) as u32;
            eprintln!("W10SRC x0={:x} word={:08x} cip={:x} w8={:x} w11={:x}",
                self.r[0], w, mem.read(self.r[6], 8), self.r[8], self.r[11]);
        }
        if self.full && std::env::var("W10DBG").is_ok() && pc == self.base + 0x51aac {
            eprintln!("W10 x5={:x} x7={:x} x9={:x} x10={:x} x14={:x} x17={:x} x23={:x} x28={:x}",
                self.r[5], self.r[7], self.r[9], self.r[10], self.r[14], self.r[17], self.r[23], self.r[28]);
        }
        if self.full && std::env::var("TW2DBG").is_ok()
            && (pc == self.base + 0x51ff0 || pc == self.base + 0x51ffc || pc == self.base + 0x52000 || pc == self.base + 0x52004 || pc == self.base + 0x52008 || pc == self.base + 0x5200c)
        {
            eprintln!("TW2 pc={:x} x8={:x} x11={:x} x14={:x} x15={:x} x27={:x}",
                pc - self.base, self.r[8], self.r[11], self.r[14], self.r[15], self.r[27]);
        }
        if self.full && std::env::var("TWDBG").is_ok()
            && (pc == self.base + 0x5200c || pc == self.base + 0x52018 || pc == self.base + 0x5532c || pc == self.base + 0x5533c)
        {
            eprintln!("TW pc={:x} x8={:x} x27={:x} addr={:x}", pc - self.base, self.r[8], self.r[27], self.r[27].wrapping_sub(0x18));
        }
        if self.full && std::env::var("EPIDBG").is_ok()
            && (pc == self.base + 0x5454c || pc == self.base + 0x53314 || pc == self.base + 0x53318 || pc == self.base + 0x52910)
        {
            eprintln!("EPI pc={:x} x0={:x} x1={:x} x2={:x} x8={:x} x9={:x} x27={:x} tgt={:x}",
                pc - self.base, self.r[0], self.r[1], self.r[2], self.r[8], self.r[9], self.r[27],
                mem.read(self.ctx.wrapping_add(0x128), 8));
        }
        if self.full && std::env::var("SEEDBUF").is_ok() && pc == self.base + 0x1d0c80 {
            static SEEDED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
            if !SEEDED.swap(true, std::sync::atomic::Ordering::SeqCst) {
                if let Ok(t) = std::fs::read_to_string(std::env::var("SEEDBUF").unwrap_or_default()) {
                    if let Some(line) = t.lines().find(|l| l.starts_with("DATA ")) {
                        let hexpart = line.split_whitespace().last().unwrap_or("");
                        if let Ok(bytes) = (0..hexpart.len() / 2)
                            .map(|i| u8::from_str_radix(&hexpart[i * 2..i * 2 + 2], 16))
                            .collect::<Result<Vec<u8>, _>>()
                        {
                            let dst = self.r[7];
                            for (i, b) in bytes.iter().enumerate() {
                                mem.write(dst + i as u64, 1, *b as u64);
                            }
                            eprintln!("SEED {} bytes at {:x}", bytes.len(), dst);
                        }
                    }
                }
            }
        }
        if self.full && std::env::var("CASE") .is_ok() && pc == self.base + 0x1d0c80 {
            let tb = mem.read(self.r[27].wrapping_add(self.r[2] & 0xffff_ffff), 1);
            let mut dbg = Vec::new();
            for k in 0..48u64 {
                dbg.push(mem.read(self.r[7] + k, 1) as u8);
            }
            let hexs: String = dbg.iter().map(|b| format!("{:02x}", b)).collect();
            eprintln!("CASE x1={:x} x2={:x} x27={:x} sp={:x} tblbyte={:x} x7={:x} x23={:x} x24={:x} data={}",
                self.r[1], self.r[2] & 0xffff_ffff, self.r[27], self.sp, tb,
                self.r[7], self.r[23], self.r[24], hexs);
        }
        if self.full && std::env::var("BRDBG").is_ok()
            && (pc == self.base + 0x1a8ff4 || pc == self.base + 0x1a8ffc || pc == self.base + 0x1a9010 || pc == self.base + 0x1a9014 || pc == self.base + 0x1a9018)
        {
            eprintln!("BRD pc={:x} w8={:x} w9={:x} w10={:x} w26={:x} nzcv={}{}{}{}",
                pc - self.base, self.r[8] & 0xffffffff, self.r[9] & 0xffffffff, self.r[10] & 0xffffffff,
                self.r[26] & 0xffffffff, self.flags.n, self.flags.z, self.flags.c, self.flags.v);
        }
        if self.full && pc == self.base + 0x4e710 {
            if std::env::var("FORCE_SLOT1").is_ok() {
                let ctx_now = self.reg("x27").wrapping_sub(0x140);
                if ctx_now != self.ctx
                    && self.hostctx_done.iter().any(|&c| c == 0xF0CE_0000 | ctx_now)
                {
                    let s9 = mem.read(ctx_now + 8 + 8 * 9, 8);
                    mem.write(ctx_now + 8 + 8 * 1, 8, s9.wrapping_add(0x20));
                }
            }
            if let Ok(path) = std::env::var("HOSTCTX_FILE") {
                let ctx_now = self.reg("x27").wrapping_sub(0x140);
                let entry_ip = self.r[0];
                let fresh = mem.read(ctx_now, 8) == entry_ip && ctx_now != self.ctx;
                if std::env::var("HOSTCTXDBG").is_ok() && ctx_now != self.ctx {
                    eprintln!("HC ctx={:x} entry={:x} cip={:x} fresh={} done={}", ctx_now, entry_ip, mem.read(ctx_now,8), fresh, self.hostctx_done.len());
                }
                if fresh && !self.hostctx_done.contains(&ctx_now) {
                    if let Ok(txt) = std::fs::read_to_string(&path) {
                        // Sections: [0xENTRY_IP] header followed by slot=value lines.
                        let mut cur_key: Option<u64> = None;
                        let mut vals: Vec<(u64, String)> = Vec::new();
                        let mut chosen: Vec<(u64, String)> = Vec::new();
                        let mut seen_any_section = false;
                        for line in txt.lines() {
                            let line = line.trim();
                            if line.is_empty() || line.starts_with('#') {
                                continue;
                            }
                            if line.starts_with('[') && line.ends_with(']') {
                                seen_any_section = true;
                                if cur_key == Some(entry_ip) && chosen.is_empty() {
                                    chosen = vals.clone();
                                }
                                let key = line[1..line.len() - 1].trim().trim_start_matches("0x");
                                cur_key = u64::from_str_radix(key, 16).ok();
                                vals.clear();
                                continue;
                            }
                            if let Some((k, v)) = line.split_once('=') {
                                vals.push((k.trim().parse().unwrap_or(0), v.trim().to_string()));
                            }
                        }
                        if cur_key == Some(entry_ip) && chosen.is_empty() {
                            chosen = vals.clone();
                        }
                        if chosen.is_empty() && !seen_any_section {
                            // Legacy flat file: applies to all fresh ctxs.
                            chosen = vals.clone();
                        }
                        if !chosen.is_empty() {
                            self.hostctx_done.push(ctx_now);
                            let mut n = 0;
                            for (slot, expr) in &chosen {
                                if !(1..=14).contains(slot) {
                                    continue;
                                }
                                let mut parts = expr.split('+');
                                let base = parts.next().unwrap_or("0");
                                let v0 = if base.trim().eq_ignore_ascii_case("ctx") {
                                    ctx_now
                                } else {
                                    u64::from_str_radix(base.trim().trim_start_matches("0x"), 16).unwrap_or(0)
                                };
                                let add = parts.next()
                                    .and_then(|x| u64::from_str_radix(x.trim().trim_start_matches("0x"), 16).ok())
                                    .unwrap_or(0);
                                mem.write(ctx_now + 8 + 8 * *slot, 8, v0.wrapping_add(add));
                                n += 1;
                            }
                            eprintln!("HOSTCTX inject ctx={:x} entry={:x} slots={}", ctx_now, entry_ip, n);
                            if std::env::var("FORCE_SLOT1").is_ok() {
                                self.hostctx_done.push(0xF0CE_0000 | ctx_now);
                            }
                        }
                    }
                }
            }
        }
        if self.full && std::env::var("FETCHDBG").is_ok()
            && (pc == self.base + 0x4e6f4 || pc == self.base + 0x4e700 || pc == self.base + 0x4e710)
        {
            if self.ctx > 0x1000 {
                eprintln!(
                    "FD pc={:x} x0={:x} [sp20]={:x} [sp28]={:x} mode={:x} cip={:x}",
                    pc - self.base, self.r[0], mem.read(self.sp + 0x20, 8), mem.read(self.sp + 0x28, 8),
                    mem.read(self.ctx + 0x120, 8), mem.read(self.ctx, 8)
                );
            }
        }
        if self.full && std::env::var("CMPDBG").is_ok() && (pc == self.base + 0x51fc4 || pc == self.base + 0x51b58 || pc == self.base + 0x51ff0 || pc == self.base + 0x51bd8 || pc == self.base + 0x51bf8) {
            let ctx_now = self.r[27].wrapping_sub(0x140);
            let opip = mem.read(ctx_now, 8);
            if std::env::var("CMPDBG").ok().and_then(|v| u64::from_str_radix(v.trim_start_matches("0x"), 16).ok()) == Some(opip) {
                eprintln!("CMP pc={:x} x8={:x} x9={:x} x10={:x} x11={:x} x12={:x} s0={:x} s1={:x} s2={:x} s3={:x} m6={:x} x6={:x} ctx={:x}",
                    pc.wrapping_sub(self.base), self.r[8], self.r[9], self.r[10], self.r[11], self.r[12],
                    mem.read(self.r[6] + 8, 8), mem.read(self.r[6] + 0x10, 8), mem.read(self.r[6] + 0x18, 8), mem.read(self.r[6] + 0x20, 8),
                    mem.read(self.r[6], 8), self.r[6], self.r[27].wrapping_sub(0x140));
            }
        }
        if self.full && std::env::var("VTDBG").is_ok() && pc == self.base + 0x1c5838 {
            let x0 = self.reg("x0");
            let vt = mem.read(x0, 8);
            let fnp = mem.read(vt.wrapping_add(0x30), 8);
            eprintln!("VT x0={:x} [x0]={:x} [vt+30]={:x} x8={:x}", x0, vt, fnp, self.r[8]);
        }
        if self.full && std::env::var("CANDBG").is_ok() && pc == self.base + 0x17ce10 {
            eprintln!("CANARY x8={:x} x9={:x} x19={:x} x29={:x} [x19+28]={:x}", self.r[8], self.r[9], self.r[19], self.r[29], mem.read(self.r[19].wrapping_add(0x28), 8));
        }
        if self.full && std::env::var("OPDBG").is_ok() && pc == self.base + 0x119b8 {
            let x9 = self.reg("x9");
            let x10 = self.reg("x10");
            let x8 = self.reg("x8");
            eprintln!("OP19 x8={:x} x9={:x} x10={:x} w8={:x} w9={:x} addr={:x}", x8, x9, x10, x8 & 0xffffffff, x9 & 0xffffffff, x9.wrapping_add(x10));
        }
        if self.full && std::env::var("CALLDBG").is_ok() && pc == self.base + 0x4e648 {
            eprintln!("ENTRY x0={:x} x1={:x} x4={:x} sp={:x} lr={:x}", self.r[0], self.r[1], self.r[4], self.sp, self.r[30]);
        }
        let (cbytes, start) = self.code_slice(pc, code);
        if start + 4 > cbytes.len() {
            self.stop = Some("bad".into());
            return false;
        }
        let insns = match cs.disasm_count(&cbytes[start..start + 4], pc, 1) {
            Ok(i) => i,
            Err(_) => {
                self.stop = Some("bad".into());
                return false;
            }
        };
        let insn = match insns.iter().next() {
            Some(i) => i,
            None => {
                self.stop = Some("bad".into());
                return false;
            }
        };
        let mn = insn.mnemonic().unwrap_or_default().to_string();
        let opr = insn.op_str().unwrap_or_default().to_string();
        let ops: Vec<Op> = match cs.insn_detail(insn) {
            Ok(d) => match d.arch_detail().arm64() {
                Some(arm) => arm
                    .operands()
                    .map(|o| {
                        let (st, sv): (u32, u32) = match o.shift {
                            Arm64Shift::Lsl(n) => (1, n),
                            Arm64Shift::Msl(n) => (5, n),
                            Arm64Shift::Lsr(n) => (2, n),
                            Arm64Shift::Asr(n) => (3, n),
                            Arm64Shift::Ror(n) => (4, n),
                            Arm64Shift::Invalid => (0, 0),
                        };
                        match o.op_type {
                            Arm64OperandType::Reg(r) => {
                                let name = cs.reg_name(r).unwrap_or_default().to_string();
                                Op::Reg(name, o.ext as u32, st, sv)
                            }
                            Arm64OperandType::Imm(v) => Op::Imm(v as u64, if st == 1 { sv } else { 0 }),
                            Arm64OperandType::Mem(m) => {
                                Op::Mem(m.base(), m.index(), m.disp(), o.ext as u32, if st == 1 { sv } else { 0 })
                            }
                            _ => Op::Other,
                        }
                    })
                    .collect(),
                None => Vec::new(),
            },
            Err(_) => Vec::new(),
        };
        let nextpc = self.pc.wrapping_add(4);
        if self.trace.len() < self.trace_cap {
            self.trace.push((pc, mn.clone(), opr.clone()));
        }
        let mut handled = true;
        match mn.as_str() {
            "nop" => {}
            "mov" => {
                if ops.len() == 2 {
                    let s = self.op_val(&ops[1]);
                    let res = if matches!(&ops[0], Op::Reg(n,..) if is_w(n)) { s & MASK32 } else { s };
                    self.op_put(&ops[0], res);
                }
            }
            "movz" => {
                if ops.len() == 2 {
                    if let Op::Imm(v, sh) = ops[1] {
                        self.op_put(&ops[0], (v & 0xffff) << sh);
                    }
                }
            }
            "movn" => {
                if ops.len() == 2 {
                    if let Op::Imm(v, _) = ops[1] {
                        self.op_put(&ops[0], !v);
                    }
                }
            }
            "movk" => {
                if ops.len() == 2 {
                    if let Op::Imm(v, sh) = ops[1] {
                        let old = self.op_val(&ops[0]);
                        let m = !(0xffffu64 << sh);
                        self.op_put(&ops[0], (old & m) | ((v & 0xffff) << sh));
                    }
                }
            }
            "adrp" | "adr" => {
                if ops.len() == 2 {
                    if let Op::Imm(v, _) = ops[1] {
                        self.op_put(&ops[0], v);
                    }
                }
            }
            "add" | "adds" | "sub" | "subs" | "cmp" | "cmn" => {
                let bits = match &ops[0] {
                    Op::Reg(n, ..) if is_w(n) => 32,
                    _ => 64,
                };
                if mn == "cmp" || mn == "cmn" {
                    let a = self.op_getv(&ops[0]);
                    let b = if let Op::Imm(v, _) = ops[1] { v } else { self.op_getv(&ops[1]) };
                    if mn == "cmn" {
                        self.sets_flags_add(a, b, bits);
                    } else {
                        self.sets_flags(a, b, bits);
                    }
                } else if ops.len() >= 3 {
                    let b = if let Op::Imm(v, _) = ops[2] { v } else { self.op_getv(&ops[2]) };
                    let a1 = self.op_getv(&ops[1]);
                    let res = if mn == "sub" || mn == "subs" {
                        if mn == "subs" { self.sets_flags(a1, b, bits); }
                        a1.wrapping_sub(b)
                    } else {
                        if mn == "adds" { self.sets_flags_add(a1, b, bits); }
                        a1.wrapping_add(b)
                    };
                    let res = if matches!(&ops[0], Op::Reg(n,..) if is_w(n)) { res & MASK32 } else { res };
                    self.op_put(&ops[0], res);
                }
            }
            "and" | "ands" | "orr" | "eor" => {
                if let Op::Reg(n0, ..) = &ops[0] {
                    if let Some(i) = Self::vreg(n0) {
                        let a = if let Op::Reg(n1, ..) = &ops[1] { Self::vreg(n1).map(|j| self.v[j]).unwrap_or(self.op_getv(&ops[1]) as u128) } else { self.op_getv(&ops[1]) as u128 };
                        let b = if let Op::Reg(n2, ..) = &ops[2] { Self::vreg(n2).map(|j| self.v[j]).unwrap_or(self.op_getv(&ops[2]) as u128) } else { self.op_getv(&ops[2]) as u128 };
                        self.v[i] = match mn.as_str() { "and" | "ands" => a & b, "orr" => a | b, _ => a ^ b };
                        self.pc = nextpc;
                        return true;
                    }
                }
                if ops.len() >= 3 {
                    let a = self.op_getv(&ops[1]);
                    let b = if let Op::Imm(v, _) = ops[2] { v } else { self.op_getv(&ops[2]) };
                    let res = match mn.as_str() {
                        "and" | "ands" => a & b,
                        "orr" => a | b,
                        _ => a ^ b,
                    };
                    let res = if matches!(&ops[0], Op::Reg(n,..) if is_w(n)) { res & MASK32 } else { res };
                    self.op_put(&ops[0], res);
                    if mn == "ands" {
                        let w = matches!(&ops[0], Op::Reg(n,..) if is_w(n));
                        self.flags.n = ((res >> (if w { 31 } else { 63 })) & 1) as i32;
                        self.flags.z = if res == 0 { 1 } else { 0 };
                        self.flags.c = 0;
                        self.flags.v = 0;
                    }
                }
            }
            "lsl" | "lsr" | "asr" => {
                if ops.len() >= 3 {
                    let a = self.op_val(&ops[1]);
                    let sh = (self.op_val(&ops[2]) & 0x3f) as u32;
                    let w = matches!(&ops[0], Op::Reg(n,..) if is_w(n));
                    let m = if w { MASK32 } else { MASK64 };
                    let a = a & m;
                    let res = match mn.as_str() {
                        "lsl" => (a << sh) & m,
                        "lsr" => (a >> sh) & m,
                        _ => ((sx(a, if w { 32 } else { 64 }) >> sh) as u64) & m,
                    };
                    self.op_put(&ops[0], res);
                }
            }
            "bfxil" | "bfi" => {
                if ops.len() >= 4 {
                    let d = self.op_val(&ops[0]);
                    let sv = self.op_val(&ops[1]);
                    let lsb = if let Op::Imm(v, _) = ops[2] { v as u32 } else { 0 };
                    let width = if let Op::Imm(v, _) = ops[3] { v as u32 } else { 0 };
                    let wmask = if width >= 64 { MASK64 } else { (1u64 << width) - 1 };
                    let (mask, nv) = if mn == "bfxil" {
                        (wmask, (sv >> lsb) & wmask)
                    } else {
                        (wmask << lsb, (sv & wmask) << lsb)
                    };
                    let mut res = (d & !mask) | nv;
                    if matches!(&ops[0], Op::Reg(n,..) if is_w(n)) { res &= MASK32; }
                    self.op_put(&ops[0], res);
                }
            }
            "ubfx" | "ubfiz" | "sbfiz" | "sbfx" => {
                if ops.len() >= 4 {
                    let sv = self.op_val(&ops[1]);
                    let lsb = if let Op::Imm(v, _) = ops[2] { v as u32 } else { 0 };
                    let width = if let Op::Imm(v, _) = ops[3] { v as u32 } else { 0 };
                    let fm = if width >= 64 { MASK64 } else { (1u64 << width) - 1 };
                    let val = if mn == "ubfx" {
                        (sv >> lsb) & fm
                    } else if mn == "ubfiz" {
                        (sv & fm) << lsb
                    } else if mn == "sbfx" {
                        sx((sv >> lsb) & fm, width) as u64
                    } else {
                        ((sx(sv & fm, width) as u64) << lsb)
                    };
                    let val = if matches!(&ops[0], Op::Reg(n,..) if is_w(n)) { val & MASK32 } else { val };
                    self.op_put(&ops[0], val);
                }
            }
            "tst" => {
                if ops.len() >= 2 {
                    let a = self.op_val(&ops[0]);
                    let b = if let Op::Imm(v, _) = ops[1] { v } else { self.op_val(&ops[1]) };
                    let res = a & b;
                    self.flags.n = ((res >> 63) & 1) as i32;
                    self.flags.z = if res == 0 { 1 } else { 0 };
                }
            }
            "mvn" => {
                let v = if ops.len() > 1 { self.op_val(&ops[1]) } else { 0 };
                let mut res = !v;
                if matches!(&ops[0], Op::Reg(n,..) if is_w(n)) { res &= MASK32; }
                self.op_put(&ops[0], res);
            }
            "msub" => {
                if ops.len() >= 4 {
                    let a = self.op_val(&ops[1]);
                    let b = self.op_val(&ops[2]);
                    let c = self.op_val(&ops[3]);
                    let mut res = c.wrapping_sub(a.wrapping_mul(b));
                    if matches!(&ops[0], Op::Reg(n,..) if is_w(n)) { res &= MASK32; }
                    self.op_put(&ops[0], res);
                }
            }
            "bic" | "orn" | "eon" => {
                if ops.len() >= 3 {
                    let a = self.op_val(&ops[1]);
                    let b = if let Op::Imm(v, _) = ops[2] { v } else { self.op_val(&ops[2]) };
                    let mut res = match mn.as_str() {
                        "bic" => a & !b,
                        "orn" => a | !b,
                        _ => a ^ !b,
                    };
                    if matches!(&ops[0], Op::Reg(n,..) if is_w(n)) { res &= MASK32; }
                    self.op_put(&ops[0], res);
                }
            }
            "neg" | "negs" => {
                if ops.len() >= 2 {
                    let mut res = self.op_val(&ops[1]).wrapping_neg();
                    if matches!(&ops[0], Op::Reg(n,..) if is_w(n)) { res &= MASK32; }
                    self.op_put(&ops[0], res);
                }
            }
            "ror" | "rorv" => {
                if ops.len() >= 3 {
                    let a = self.op_val(&ops[1]);
                    let sh = (self.op_val(&ops[2]) & 0x3f) as u32;
                    let w = matches!(&ops[0], Op::Reg(n,..) if is_w(n));
                    let bitsz = if w { 32 } else { 64 };
                    let m = if w { MASK32 } else { MASK64 };
                    let a = a & m;
                    let sh = sh % bitsz;
                    let res = if sh == 0 { a } else { ((a >> sh) | (a << (bitsz - sh))) & m };
                    self.op_put(&ops[0], res);
                }
            }
            "sxth" | "sxtw" | "sxtb" => {
                if ops.len() >= 2 {
                    let v = self.op_val(&ops[1]);
                    let bits = if mn == "sxth" { 16 } else if mn == "sxtw" { 32 } else { 8 };
                    self.op_put(&ops[0], sx(v, bits) as u64);
                }
            }
            "uxth" | "uxtw" | "uxtb" => {
                if ops.len() >= 2 {
                    let v = self.op_val(&ops[1]);
                    let m = if mn == "uxth" { 0xffff } else if mn == "uxtw" { MASK32 } else { 0xff };
                    self.op_put(&ops[0], v & m);
                }
            }
            "mul" => {
                if ops.len() >= 3 {
                    let a = self.op_val(&ops[1]);
                    let b = self.op_val(&ops[2]);
                    let mut res = a.wrapping_mul(b);
                    if matches!(&ops[0], Op::Reg(n,..) if is_w(n)) { res &= MASK32; }
                    self.op_put(&ops[0], res);
                }
            }
            "madd" => {
                if ops.len() >= 4 {
                    let a = self.op_val(&ops[1]);
                    let b = self.op_val(&ops[2]);
                    let c = self.op_val(&ops[3]);
                    let mut res = a.wrapping_mul(b).wrapping_add(c);
                    if matches!(&ops[0], Op::Reg(n,..) if is_w(n)) { res &= MASK32; }
                    self.op_put(&ops[0], res);
                }
            }
            "umaddl" | "smaddl" => {
                if ops.len() >= 4 {
                    let a = self.op_val(&ops[1]) & MASK32;
                    let b = self.op_val(&ops[2]) & MASK32;
                    let c = self.op_val(&ops[3]);
                    let prod = if mn == "smaddl" {
                        (sx(a, 32).wrapping_mul(sx(b, 32))) as u64
                    } else {
                        a.wrapping_mul(b)
                    };
                    self.op_put(&ops[0], prod.wrapping_add(c));
                }
            }
            "umull" | "smull" => {
                if ops.len() >= 3 {
                    let a = self.op_val(&ops[1]) & MASK32;
                    let b = self.op_val(&ops[2]) & MASK32;
                    let res = if mn == "smull" {
                        (sx(a, 32).wrapping_mul(sx(b, 32))) as u64
                    } else {
                        a.wrapping_mul(b)
                    };
                    self.op_put(&ops[0], res);
                }
            }
            "smulh" => {
                if ops.len() >= 3 {
                    let a = self.op_val(&ops[1]);
                    let b = self.op_val(&ops[2]);
                    let res = ((a as i64 as i128) * (b as i64 as i128) >> 64) as u64;
                    self.op_put(&ops[0], res);
                }
            }
            "umulh" => {
                if ops.len() >= 3 {
                    let a = self.op_val(&ops[1]);
                    let b = self.op_val(&ops[2]);
                    let res = ((a as u128) * (b as u128) >> 64) as u64;
                    self.op_put(&ops[0], res);
                }
            }
            "cinc" | "cinv" | "cneg" => {
                let c = self.cond(&last_cond(&opr));
                if ops.len() >= 2 {
                    let a = self.op_val(&ops[1]);
                    let b = match mn.as_str() {
                        "cinc" => a.wrapping_add(1),
                        "cinv" => !a,
                        _ => a.wrapping_neg(),
                    };
                    self.op_put(&ops[0], if c { b } else { a });
                }
            }
            "csel" | "csinc" | "csinv" | "csneg" => {
                let c = self.cond(&last_cond(&opr));
                if ops.len() >= 3 {
                    let a = self.op_val(&ops[1]);
                    let b0 = self.op_val(&ops[2]);
                    let b = match mn.as_str() {
                        "csinc" => b0.wrapping_add(1),
                        "csinv" => !b0,
                        "csneg" => b0.wrapping_neg(),
                        _ => b0,
                    };
                    self.op_put(&ops[0], if c { a } else { b });
                }
            }
            "csetm" => {
                let c = self.cond(&last_cond(&opr));
                self.op_put(&ops[0], if c { u64::MAX } else { 0 });
            }
            "cset" => {
                let c = self.cond(&last_cond(&opr));
                self.op_put(&ops[0], if c { 1 } else { 0 });
            }
            _ => {
                handled = false;
            }
        }
        if handled {
            self.pc = nextpc;
            return true;
        }
        self.step_mem_control(cs, &mn, &opr, &ops, mem, nextpc)
    }
}

fn last_cond(opr: &str) -> String {
    opr.rsplit(',').next().unwrap_or("").trim().to_string()
}

impl Emu {
    fn step_mem_control(
        &mut self,
        cs: &Capstone,
        mn: &str,
        opr: &str,
        ops: &[Op],
        mem: &mut Mem,
        nextpc: u64,
    ) -> bool {
        let memop = |i: usize| -> Option<(RegId, RegId, i32, u32, u32)> {
            if let Some(Op::Mem(b, x, d, e, s)) = ops.get(i) {
                Some((*b, *x, *d, *e, *s))
            } else {
                None
            }
        };
        let dst_name = |i: usize| -> String {
            if let Some(Op::Reg(n, ..)) = ops.get(i) {
                n.clone()
            } else {
                String::new()
            }
        };
        let post_imm = |i: usize| -> Option<u64> {
            match ops.get(i) {
                Some(Op::Imm(v, _)) => Some(*v),
                _ => None,
            }
        };
        let pre_index = opr.contains('!');
        // Vector load/store (q/d/s/h/b register naming).
        if matches!(mn, "ldr" | "ldur" | "str" | "stur") {
            if let Some(Op::Reg(n0, ..)) = ops.get(0) {
                if let Some(i) = Self::vreg(n0) {
                    if let Some((b, x, d, e, sh)) = memop(1) {
                        let (addr, base) = self.mem_addr(cs, b, x, d, e, sh);
                        let size: usize = match n0.chars().next().unwrap() {
                            'q' | 'v' => 16,
                            'd' => 8,
                            's' => 4,
                            'h' => 2,
                            _ => 1,
                        };
                        if mn.starts_with('l') {
                            let bytes = mem.read_bytes(addr, size);
                            let mut val = 0u128;
                            for (k, bb) in bytes.iter().enumerate() {
                                val |= (*bb as u128) << (8 * k);
                            }
                            self.v[i] = val;
                        } else {
                            let val = self.v[i];
                            for k in 0..size {
                                mem.write(addr + k as u64, 1, ((val >> (8 * k)) & 0xff) as u64);
                            }
                        }
                        if let Some(offv) = post_imm(2) {
                            self.set_reg(&base, addr.wrapping_add(offv));
                        } else if pre_index && base != "xzr" {
                            self.set_reg(&base, addr);
                        }
                        self.pc = nextpc;
                        return true;
                    }
                }
            }
        }
        let apply_wb = |e: &mut Emu, base: &str, addr: u64, post: Option<u64>| {
            if let Some(off) = post {
                e.set_reg(base, addr.wrapping_add(off));
            } else if pre_index && base != "xzr" {
                e.set_reg(base, addr);
            }
        };
        match mn {
            "ldar" | "ldr" | "ldur" | "ldrsw" | "ldursw" | "ldrh" | "ldrb" | "ldrsb" | "ldrsh" | "ldarb" | "ldarh" | "ldaxr" | "ldaxrb" | "ldaxrh" | "ldxr" | "ldxrb" | "ldxrh" | "ldurb" | "ldurh" | "ldursb" | "ldursh" => {
                if let Some(Op::Imm(lit, _)) = ops.get(1) {
                    // PC-relative literal load: ldr xN, #addr
                    let dn = dst_name(0);
                    let size = match mn {
                        "ldrh" => 2,
                        "ldrb" => 1,
                        "ldrsw" => 4,
                        _ => size_of(&dn),
                    };
                    let mut v = mem.read(*lit, size as usize);
                    match mn {
                        "ldrsw" | "ldursw" => v = sx(v, 32) as u64,
                        "ldrsb" | "ldursb" => v = sx(v, 8) as u64,
                        "ldrsh" | "ldursh" => v = sx(v, 16) as u64,
                        _ => {}
                    }
                    self.op_put(&ops[0], v);
                    self.pc = nextpc;
                    return true;
                }
                let (b, x, d, e, s) = match memop(1) {
                    Some(v) => v,
                    None => {
                        self.stop = Some(format!("exc mem {} {}", mn, opr));
                        return false;
                    }
                };
                let (addr, base) = self.mem_addr(cs, b, x, d, e, s);
                let dn = dst_name(0);
                let size = match mn {
                    "ldrsw" | "ldursw" => 4,
                    "ldrh" | "ldarh" | "ldaxrh" | "ldxrh" | "ldurh" | "ldursh" => 2,
                    "ldrb" | "ldrsb" | "ldarb" | "ldaxrb" | "ldxrb" | "ldurb" | "ldursb" => 1,
                    "ldrsw" => 4,
                    _ => size_of(&dn),
                };
                let fake_effect = mn == "ldar";
                if base != "sp" && base != "x29" && !self.full {
                    if !self.fake && !fake_effect {
                        self.stop = Some(format!("load {}", base));
                        return false;
                    }
                    let mut v = if let Some(idx) = self.is_slot_range(addr) {
                        self.events.push(Ev::SlotLoad(addr, idx, self.slots[idx as usize]));
                        self.slots[idx as usize]
                    } else {
                        self.events.push(Ev::ExtLoad(addr, mem.read(addr, size as usize)));
                        mem.read(addr, size as usize)
                    };
                    match mn {
                        "ldrsw" | "ldursw" => v = sx(v, 32) as u64,
                        "ldrsb" => v = sx(v, 8) as u64,
                        "ldrsh" => v = sx(v, 16) as u64,
                        _ => {}
                    }
                    self.op_put(&ops[0], v);
                    self.pc = nextpc;
                    return true;
                }
                let mut v = mem.read(addr, size as usize);
                match mn {
                    "ldrsw" | "ldursw" => v = sx(v, 32) as u64,
                    "ldrsb" | "ldursb" => v = sx(v, 8) as u64,
                    "ldrsh" | "ldursh" => v = sx(v, 16) as u64,
                    _ => {}
                }
                self.op_put(&ops[0], v);
                apply_wb(self, &base, addr, post_imm(2));
            }
            "ldpsw" => {
                if let Some((b, x, d, e, sh)) = memop(2) {
                    let (addr, base) = self.mem_addr(cs, b, x, d, e, sh);
                    let v0 = sx(mem.read(addr, 4), 32) as u64;
                    let v1 = sx(mem.read(addr + 4, 4), 32) as u64;
                    self.op_put(&ops[0], v0);
                    self.op_put(&ops[1], v1);
                    apply_wb(self, &base, addr, post_imm(3));
                }
            }
            "ldp" => {
                let (b, x, d, e, s) = match memop(2) {
                    Some(v) => v,
                    None => {
                        self.stop = Some(format!("exc mem {} {}", mn, opr));
                        return false;
                    }
                };
                let (addr, base) = self.mem_addr(cs, b, x, d, e, s);
                let s0 = size_of(&dst_name(0));
                let s1 = size_of(&dst_name(1));
                if base != "sp" && base != "x29" && !self.full {
                    if !self.fake {
                        self.stop = Some(format!("load {}", base));
                        return false;
                    }
                    let v0 = if let Some(idx) = self.is_slot_range(addr) {
                        self.events.push(Ev::SlotLoad(addr, idx, self.slots[idx as usize]));
                        self.slots[idx as usize]
                    } else {
                        self.events.push(Ev::ExtLoad(addr, addr));
                        mem.read(addr, s0 as usize)
                    };
                    self.op_put(&ops[0], v0);
                    let v1 = if let Some(idx) = self.is_slot_range(addr + s0) {
                        self.slots[idx as usize]
                    } else {
                        mem.read(addr + s0, s1 as usize)
                    };
                    self.op_put(&ops[1], v1);
                    self.pc = nextpc;
                    return true;
                }
                self.op_put(&ops[0], mem.read(addr, s0 as usize));
                self.op_put(&ops[1], mem.read(addr + s0, s1 as usize));
                apply_wb(self, &base, addr, post_imm(3));
            }
            "str" | "stur" | "strb" | "strh" | "stlr" | "stlrb" | "stlrh" | "sturb" | "sturh" => {
                let (b, x, d, e, s) = match memop(1) {
                    Some(v) => v,
                    None => {
                        self.stop = Some(format!("exc mem {} {}", mn, opr));
                        return false;
                    }
                };
                let (addr, base) = self.mem_addr(cs, b, x, d, e, s);
                let size = match mn {
                    "strb" | "stlrb" | "sturb" => 1,
                    "strh" | "stlrh" | "sturh" => 2,
                    _ => size_of(&dst_name(0)),
                };
                let val = self.op_val(&ops[0]);
                if base != "sp" && base != "x29" && !self.full {
                    if !self.fake {
                        self.stop = Some(format!("store {}", base));
                        return false;
                    }
                    if let Some(idx) = self.is_slot_range(addr) {
                        self.events.push(Ev::SlotStore(addr, idx, val));
                        self.slots[idx as usize] = val;
                    } else {
                        self.events.push(Ev::ExtStore(addr, val));
                        mem.write(addr, size as usize, val);
                    }
                    self.pc = nextpc;
                    return true;
                }
                let mut val = val;
                if let Ok(fv) = std::env::var("FINDVAL") {
                    if let Ok(tv) = u64::from_str_radix(fv.trim_start_matches("0x"), 16) {
                        if val == tv {
                            let ctx_now = self.r[27].wrapping_sub(0x140);
                            eprintln!("FINDVAL pc={:x} off={:x} op={:x} ctx={:x} lr={:x} x0={:x} x8={:x} x9={:x} x10={:x} x11={:x} x12={:x} x13={:x} x14={:x}",
                                self.pc.wrapping_sub(self.base), addr.wrapping_sub(ctx_now), mem.read(ctx_now, 8), ctx_now, self.r[30],
                                self.r[0], self.r[8], self.r[9], self.r[10], self.r[11], self.r[12], self.r[13], self.r[14]);
                            if std::env::var("FINDVAL_SLOTS").is_ok() {
                                let mut sl = String::new();
                                for k in 0..32u64 {
                                    sl.push_str(&format!("{:x},", mem.read(ctx_now + 8 + 8 * k, 8)));
                                }
                                eprintln!("  slots={}", sl);
                            }
                        }
                    }
                }
                if let Ok(v) = std::env::var("CWDBG") {
                    let ctx_now = self.r[27].wrapping_sub(0x140);
                    if (addr == ctx_now.wrapping_add(0x120) || addr == ctx_now.wrapping_add(0x128)
                        || addr == ctx_now.wrapping_add(8) || addr == ctx_now.wrapping_add(0x10)) {
                        let opip = mem.read(ctx_now, 8);
                        let all = v.trim() == "ALL";
                        if all || u64::from_str_radix(v.trim_start_matches("0x"), 16) == Ok(opip) {
                            eprintln!("CW pc={:x} off={:x} val={:x} op={:x} ctx={:x}", self.pc.wrapping_sub(self.base), addr.wrapping_sub(ctx_now), val, opip, ctx_now);
                        }
                    }
                }
                if std::env::var("TGT_TABLE").is_ok() {
                    let ctx_now = self.r[27].wrapping_sub(0x140);
                    if addr == ctx_now.wrapping_add(0x128) {
                        static TT: std::sync::OnceLock<Vec<(u64, u64)>> = std::sync::OnceLock::new();
                        let tab = TT.get_or_init(|| {
                            let mut v = Vec::new();
                            if let Ok(path) = std::env::var("TGT_TABLE") {
                                if let Ok(t) = std::fs::read_to_string(&path) {
                                    for line in t.lines() {
                                        if let Some((a, b)) = line.split_once('=') {
                                            if let (Ok(x), Ok(y)) = (
                                                u64::from_str_radix(a.trim(), 16),
                                                u64::from_str_radix(b.trim(), 16),
                                            ) {
                                                v.push((x, y));
                                            }
                                        }
                                    }
                                }
                            }
                            v
                        });
                        let opip = mem.read(ctx_now, 8);
                        if let Some(&(_, tv)) = tab.iter().find(|(o, _)| *o == opip) {
                            if tv != val {
                                eprintln!("TGT ip={:x} {:x}->{:x}", opip, val, tv);
                            }
                            val = tv;
                        }
                    }
                }
                if self.full && std::env::var("S1PATCH").is_ok()
                    && self.pc.wrapping_sub(0x402c0000) == 0x4eeac
                    && addr == self.r[27].wrapping_sub(0x130)
                    && val == 0
                {
                    let ctx_now = self.r[27].wrapping_sub(0x140);
                    let s9 = mem.read(ctx_now + 8 + 8 * 9, 8);
                    if s9 != 0 && self.hostctx_done.contains(&ctx_now) {
                        val = s9.wrapping_add(0x20);
                        eprintln!("S1PATCH ctx={:x} slot1<-{:x}", ctx_now, val);
                    }
                }
                mem.write(addr, size as usize, val);
                if self.full && std::env::var("S1W").is_ok() && addr == self.r[27].wrapping_sub(0x130) {
                    eprintln!("S1W pc={:x} val={:x} x8={:x} x9={:x}", self.pc.wrapping_sub(0x402c0000), val, self.r[8], self.r[9]);
                }
                if self.log_mem {
                    self.mem_log.push((addr, size, val));
                }
                apply_wb(self, &base, addr, post_imm(2));
            }
            "stp" => {
                let (b, x, d, e, s) = match memop(2) {
                    Some(v) => v,
                    None => {
                        self.stop = Some(format!("exc mem {} {}", mn, opr));
                        return false;
                    }
                };
                let (addr, base) = self.mem_addr(cs, b, x, d, e, s);
                if base != "sp" && base != "x29" && !self.full {
                    if !self.fake {
                        self.stop = Some(format!("store {}", base));
                        return false;
                    }
                    let val = self.op_val(&ops[0]);
                    if let Some(idx) = self.is_slot_range(addr) {
                        self.events.push(Ev::SlotStore(addr, idx, val));
                        self.slots[idx as usize] = val;
                    } else {
                        self.events.push(Ev::ExtStore(addr, val));
                        mem.write(addr, 8, val);
                    }
                    self.pc = nextpc;
                    return true;
                }
                let s0 = size_of(&dst_name(0));
                let s1 = size_of(&dst_name(1));
                let v0 = self.op_val(&ops[0]);
                let v1 = self.op_val(&ops[1]);
                mem.write(addr, s0 as usize, v0);
                mem.write(addr + s0, s1 as usize, v1);
                if self.log_mem {
                    self.mem_log.push((addr, s0, v0));
                    self.mem_log.push((addr + s0, s1, v1));
                }
                apply_wb(self, &base, addr, post_imm(3));
            }
            "stxr" | "stlxr" => {
                if ops.len() >= 3 {
                    if let Some((b, x, d, e, sh)) = memop(2) {
                        let (addr, _) = self.mem_addr(cs, b, x, d, e, sh);
                        let val = self.op_val(&ops[1]);
                        mem.write(addr, 4, val);
                        self.op_put(&ops[0], 0);
                    }
                }
            }
            "br" => {
                let target = self.op_val(&ops[0]);
                if self.full && std::env::var("CALLDBG").is_ok() {
                    eprintln!("BR target={:x} x0={:x} x1={:x} x27={:x}", target, self.r[0], self.r[1], self.r[27]);
                }
                if self.full && (LIBC_BASE..LIBC_END).contains(&target) {
                    self.call_targets.push(target);
                    // pthread_once(once*, init): PLT stubs tail-call it via br.
                    if target - LIBC_BASE == 0x68fb8 {
                        let once = self.r[0];
                        let init = self.r[1];
                        if mem.read(once, 4) == 0 && init != 0 {
                            mem.write(once, 4, 1);
                            self.r[0] = 0;
                            self.pc = init;
                            return true;
                        }
                        self.r[0] = 0;
                        self.pc = self.reg("x30");
                        return true;
                    }
                    if !self.shim_libc(target, mem) {
                        return false;
                    }
                    // `br` is a tail call: the real return goes through lr.
                    self.pc = self.reg("x30");
                    return true;
                }
                if self.full && (target >= 0xfffe_0000 || target < 0x1000) {
                    eprintln!("EXT no-op br target={:x}", target);
                    self.r[0] = 0;
                    self.pc = self.reg("x30");
                    return true;
                }
                self.pc = target;
                return true;
            }
            "b" => {
                if let Op::Imm(v, _) = ops[0] {
                    if std::env::var("BRWIN").is_ok() {
                        eprintln!("BRW {:x} b -> {:x}", self.pc.wrapping_sub(self.base), v.wrapping_sub(self.base));
                    }
                    self.pc = v;
                    return true;
                }
            }
            _ if mn.starts_with("b.") => {
                let tk = self.cond(&mn[2..]);
                if std::env::var("BRWIN").is_ok() {
                    eprintln!("BRW {:x} {} taken={} nzcv={}{}{}{}", self.pc.wrapping_sub(self.base), mn, tk, self.flags.n, self.flags.z, self.flags.c, self.flags.v);
                }
                if tk {
                    if let Op::Imm(v, _) = ops[0] {
                        self.pc = v;
                        return true;
                    }
                }
            }
            "cbz" | "cbnz" => {
                let v = self.op_val(&ops[0]);
                let zero = v == 0;
                let take = if mn == "cbz" { zero } else { !zero };
                if std::env::var("BRWIN").is_ok() {
                    eprintln!("BRW {:x} {} v={:x} taken={}", self.pc.wrapping_sub(self.base), mn, v, take);
                }
                if take {
                    if let Op::Imm(t, _) = ops[1] {
                        self.pc = t;
                        return true;
                    }
                }
            }
            "tbz" | "tbnz" => {
                let v = self.op_val(&ops[0]);
                let bit = if let Op::Imm(b, _) = ops[1] { b } else { 0 };
                let is_zero = ((v >> bit) & 1) == 0;
                let take = if mn == "tbz" { is_zero } else { !is_zero };
                if std::env::var("BRWIN").is_ok() {
                    eprintln!("BRW {:x} {} bit={} v={:x} taken={}", self.pc.wrapping_sub(self.base), mn, bit, v, take);
                }
                if take {
                    if let Op::Imm(t, _) = ops[2] {
                        self.pc = t;
                        return true;
                    }
                }
            }
            "bl" | "blr" => {
                let target = match mn {
                    "bl" => {
                        if let Op::Imm(t, _) = ops[0] {
                            t
                        } else {
                            0
                        }
                    }
                    _ => self.op_val(&ops[0]),
                };
                if self.full {
                    if std::env::var("CALLDBG").is_ok() {
                        eprintln!("BLR target={:x} x0={:x} x1={:x} x27={:x} lr={:x}", target, self.r[0], self.r[1], self.r[27], self.r[30]);
                    }
                    if std::env::var("CALLDBG").is_ok() && target == 0x4043_81f4 {
                        eprintln!("BLR trampoline x0={:x} x1={:x} x2={:x} x3={:x} x4={:x} x27={:x} sp={:x}",
                            self.r[0], self.r[1], self.r[2], self.r[3], self.r[4], self.r[27], self.sp);
                    }
                    self.call_targets.push(target);
                    if (LIBC_BASE..LIBC_END).contains(&target) {
                        if !self.shim_libc(target, mem) {
                            return false;
                        }
                        self.pc = nextpc;
                        return true;
                    }
                    self.r[30] = nextpc;
                    if target == self.base + 0x201a0c {
                        // __android_log_write path (opens /dev/pmsg0): skip.
                        self.r[0] = 0;
                        self.pc = nextpc;
                        return true;
                    }
                    if target >= 0xfffe_0000 || target < 0x1000 {
                        // unidbg JNI/opaque pseudo-object call: emulate a no-op.
                        eprintln!("EXT no-op blr target={:x}", target);
                        self.r[0] = 0;
                        self.pc = nextpc;
                        return true;
                    }
                    self.pc = target;
                    return true;
                }
                self.stop = Some(format!("call {} {:x}", opr, target));
                return false;
            }
            "ret" => {
                if self.full {
                    self.pc = self.reg("x30");
                    return true;
                }
                self.stop = Some("ret".into());
                return false;
            }
            "ccmp" | "ccmn" => {
                if ops.len() >= 3 {
                    let cond = last_cond(&opr);
                    if self.cond(&cond) {
                        let a = self.op_getv(&ops[0]);
                        let b = if let Op::Imm(v, _) = ops[1] { v } else { self.op_getv(&ops[1]) };
                        let bits = match &ops[0] {
                            Op::Reg(n, ..) if is_w(n) => 32,
                            _ => 64,
                        };
                        let b = if mn == "ccmn" { b.wrapping_neg() } else { b };
                        self.sets_flags(a, b, bits);
                    } else {
                        let nz = if let Op::Imm(v, _) = ops[2] { v } else { 0 };
                        self.flags.n = ((nz >> 3) & 1) as i32;
                        self.flags.z = ((nz >> 2) & 1) as i32;
                        self.flags.c = ((nz >> 1) & 1) as i32;
                        self.flags.v = (nz & 1) as i32;
                    }
                }
            }
            "adc" | "adcs" | "sbc" | "sbcs" => {
                if ops.len() >= 3 {
                    let a = self.op_getv(&ops[1]);
                    let b = self.op_getv(&ops[2]);
                    let cin = self.flags.c as u64;
                    let bits = match &ops[0] { Op::Reg(n, ..) if is_w(n) => 32, _ => 64 };
                    let m = if bits == 32 { MASK32 } else { MASK64 };
                    let (res, carry_in) = if mn.starts_with('s') {
                        let nb = b.wrapping_add(cin ^ 1);
                        (a.wrapping_sub(nb) & m, (a as u128) >= ((b as u128) + (cin as u128)))
                    } else {
                        let nb = b.wrapping_add(cin);
                        (a.wrapping_add(nb) & m, (a as u128) + (b as u128) + (cin as u128) > m as u128)
                    };
                    if mn.ends_with('s') {
                        self.flags.n = ((res >> (bits - 1)) & 1) as i32;
                        self.flags.z = if res == 0 { 1 } else { 0 };
                        self.flags.c = carry_in as i32;
                        self.flags.v = 0;
                    }
                    self.op_put(&ops[0], res);
                }
            }
            "ngc" | "ngcs" => {
                if ops.len() >= 2 {
                    let a = self.op_val(&ops[1]);
                    let cin = self.flags.c as u64;
                    let res = (!a).wrapping_add(cin);
                    if mn == "ngcs" {
                        self.flags.z = if res == 0 { 1 } else { 0 };
                    }
                    self.op_put(&ops[0], res);
                }
            }
            "udiv" | "sdiv" => {
                if ops.len() >= 3 {
                    let a = self.op_getv(&ops[1]);
                    let b = self.op_getv(&ops[2]);
                    let w = matches!(&ops[0], Op::Reg(n, ..) if is_w(n));
                    let res = if b == 0 {
                        0
                    } else if mn == "udiv" {
                        if w { (a & MASK32) / (b & MASK32) } else { a / b }
                    } else if w {
                        ((sx(a, 32) / sx(b, 32)) as u64) & MASK32
                    } else {
                        (sx(a, 64) / sx(b, 64)) as u64
                    };
                    self.op_put(&ops[0], res);
                }
            }
            "extr" => {
                if ops.len() >= 4 {
                    let n = self.op_val(&ops[1]);
                    let m = self.op_val(&ops[2]);
                    let lsb = if let Op::Imm(v, _) = ops[3] { v as u32 } else { 0 };
                    let w = matches!(&ops[0], Op::Reg(nm, ..) if is_w(nm));
                    let bits: u32 = if w { 32 } else { 64 };
                    let mask = if w { MASK32 } else { MASK64 };
                    let n = n & mask;
                    let m = m & mask;
                    let res = if lsb == 0 { n } else { ((m << (bits - lsb)) | (n >> lsb)) & mask };
                    self.op_put(&ops[0], res);
                }
            }
            "rev" | "rev16" | "rev32" | "rbit" | "clz" | "cls" => {
                if ops.len() >= 2 {
                    let v = self.op_val(&ops[1]);
                    let w = matches!(&ops[0], Op::Reg(n, ..) if is_w(n));
                    let m = if w { MASK32 } else { MASK64 };
                    let v = v & m;
                    let res = match mn {
                        "rev" => {
                            if w { (v as u32).swap_bytes() as u64 } else { v.swap_bytes() }
                        }
                        "rev32" => {
                            let lo = ((v as u32).swap_bytes() as u64) << 32;
                            let hi = (((v >> 32) as u32).swap_bytes()) as u64;
                            (hi << 32) | lo
                        }
                        "rev16" => {
                            let mut r = 0u64;
                            for i in 0..8 {
                                let b = (v >> (16 * i)) & 0xffff;
                                r |= ((b as u16).swap_bytes() as u64) << (16 * i);
                            }
                            r
                        }
                        "rbit" => {
                            let mut r = 0u64;
                            for i in 0..(if w {32} else {64}) {
                                r |= ((v >> i) & 1) << (if w {31 - i} else {63 - i});
                            }
                            r
                        }
                        "clz" => {
                            if w { (v as u32).leading_zeros() as u64 } else { v.leading_zeros() as u64 }
                        }
                        _ => 0,
                    };
                    self.op_put(&ops[0], res & m);
                }
            }
            "xtn" | "xtn2" | "uxtl" | "sxtl" | "ushll" | "sshll" | "umov" => {
                if ops.len() >= 2 {
                    let src = if let Op::Reg(n, ..) = &ops[1] { Self::vreg(n).map(|j| self.v[j]).unwrap_or(self.op_getv(&ops[1]) as u128) } else { 0 };
                    if let Some(i) = if let Op::Reg(n, ..) = &ops[0] { Self::vreg(n) } else { None } {
                        match mn {
                            "umov" => {
                                let lane = if let Op::Imm(v, _) = &ops[2] { *v as usize } else { 0 };
                                let bits: u32 = match (ops[1].clone()) {
                                    Op::Reg(n, ..) => match n.chars().next().unwrap() { 'b' => 8, 'h' => 16, 's' => 32, _ => 64 },
                                    _ => 32,
                                };
                                let val = ((src >> (bits as usize * lane)) & ((1u128 << bits) - 1)) as u64;
                                self.op_put(&ops[0], val);
                            }
                            "xtn" | "xtn2" => {
                                let n = (src & 0xffff_ffff) | (((src >> 64) & 0xffff_ffff) << 32);
                                if mn == "xtn" {
                                    self.v[i] = n;
                                } else {
                                    self.v[i] = (self.v[i] & 0xffff_ffff_ffff_ffff) | (n << 64);
                                }
                            }
                            "ushll" | "uxtl" => {
                                let sh = if let Op::Imm(v, _) = ops.get(2).unwrap_or(&Op::Imm(0, 0)) { *v as u32 } else { 0 };
                                let lo = (src & 0xffff_ffff) << sh;
                                let hi = ((src >> 32) & 0xffff_ffff) << sh;
                                self.v[i] = lo | (hi << 64);
                            }
                            "sshll" | "sxtl" => {
                                let sh = if let Op::Imm(v, _) = ops.get(2).unwrap_or(&Op::Imm(0, 0)) { *v as u32 } else { 0 };
                                let lo = ((sx(src as u64 & 0xffff_ffff, 32) as i128) << sh) as u128;
                                let hi = ((sx((src >> 32) as u64 & 0xffff_ffff, 32) as i128) << sh) as u128;
                                self.v[i] = (lo & 0xffff_ffff_ffff_ffff) | ((hi & 0xffff_ffff_ffff_ffff) << 64);
                            }
                            _ => {}
                        }
                        self.pc = nextpc;
                        return true;
                    }
                }
            }
            "movi" | "mvni" => {
                if ops.len() >= 2 {
                    if let Op::Reg(n, ..) = &ops[0] {
                        if let Some(i) = Self::vreg(n) {
                            let bits: u32 = match n.chars().next().unwrap() {
                                'q' | 'v' => 64,
                                'd' => 64,
                                's' => 32,
                                'h' => 16,
                                _ => 8,
                            };
                            let raw = if let Op::Imm(x, _) = &ops[1] { *x } else { 0 };
                            let m: u128 = if bits >= 64 { u64::MAX as u128 } else { (1u128 << bits) - 1 };
                            let mut v = if mn == "mvni" { (!raw) as u128 } else { raw as u128 };
                            v &= m;
                            // replicate lanes to fill 128 bits
                            let mut full = 0u128;
                            let lanes = (128 / bits) as usize;
                            for l in 0..lanes {
                                full |= (v & m) << (bits as usize * l);
                            }
                            self.v[i] = full;
                            self.pc = nextpc;
                            return true;
                        }
                    }
                }
            }
            "dup" => {
                if ops.len() >= 2 {
                    if let Op::Reg(n, ..) = &ops[0] {
                        if let Some(i) = Self::vreg(n) {
                            let bits: u32 = match n.chars().next().unwrap() {
                                'q' | 'v' => 64,
                                'd' => 64,
                                's' => 32,
                                'h' => 16,
                                _ => 8,
                            };
                            let m: u128 = if bits >= 64 { u64::MAX as u128 } else { (1u128 << bits) - 1 };
                            let src = self.op_getv(&ops[1]) & m as u64;
                            let mut full = 0u128;
                            for l in 0..(128 / bits) as usize {
                                full |= ((src as u128) & m) << (bits as usize * l);
                            }
                            self.v[i] = full;
                            self.pc = nextpc;
                            return true;
                        }
                    }
                }
            }
            "fmov" => {
                if ops.len() >= 2 {
                    let dst_vec = if let Op::Reg(n, ..) = &ops[0] { Self::vreg(n) } else { None };
                    let src_vec = if let Op::Reg(n, ..) = &ops[1] { Self::vreg(n) } else { None };
                    match (dst_vec, src_vec) {
                        (Some(i), Some(j)) => { self.v[i] = self.v[j]; }
                        (Some(i), None) => { self.v[i] = self.op_getv(&ops[1]) as u128; }
                        (None, Some(j)) => { self.op_put(&ops[0], self.v[j] as u64); }
                        (None, None) => {}
                    }
                }
            }
            "svc" => {
                let nr = self.r[8];
                let a0 = self.r[0];
                let a1 = self.r[1];
                let a2 = self.r[2];
                let res: u64 = match nr {
                    98 => 0,          // futex
                    178 => 0x5678,    // gettid
                    172 => 0x1234,    // getpid
                    113 => {
                        mem.write(a1, 8, self.fixed_secs);
                        mem.write(a1 + 8, 8, 0);
                        0
                    }
                    318 => {          // getrandom
                        for i in 0..a1.max(1).min(64) {
                            mem.write(a0 + i, 1, 0x5a);
                        }
                        a1
                    }
                    222 => {          // mmap: hand out emulator heap
                        let len = (a1 + 0xfff) & !0xfff;
                        let p = self.heap_top;
                        self.heap_top = (p + len + 15) & !15;
                        mem.write(a0, 8, p);
                        p
                    }
                    214 => 0,         // brk
                    135 | 96 => 0,    // rt_sigprocmask / set_tid_address
                    169 => {          // inner helper syscall (0x192-0xe9); deterministic when SVCFIX set
                        if let Ok(v) = std::env::var("SVCFIX") {
                            u64::from_str_radix(v.trim_start_matches("0x"), 16).unwrap_or(0)
                        } else {
                            u64::MAX
                        }
                    }
                    _ => {
                        if std::env::var("SVCDBG").is_ok() {
                            eprintln!("SVC nr={} a0={:x} a1={:x} a2={:x}", nr, a0, a1, a2);
                        }
                        // Fail unknown syscalls (open/read/write of logs etc.).
                        u64::MAX
                    }
                };
                self.r[0] = res;
                self.pc = nextpc;
                return true;
            }
            "mrs" => {
                let base = self.r[0];
                let _ = base;
                let v = if opr.contains("nzcv") {
                    ((self.flags.n as u64) << 31)
                        | ((self.flags.z as u64) << 30)
                        | ((self.flags.c as u64) << 29)
                        | ((self.flags.v as u64) << 28)
                } else if opr.contains("tpidr_el0") {
                    self.tls
                } else if opr.contains("cntvct_el0") || opr.contains("cntpct_el0") {
                    0x1000
                } else if opr.contains("cntfrq_el0") {
                    0x1000000
                } else {
                    self.stop = Some(format!("unknown mrs {}", opr));
                    return false;
                };
                if let Some(Op::Reg(n, ..)) = ops.get(0) {
                    self.set_reg(n, v);
                }
            }
            "msr" => {
                if opr.contains("nzcv") {
                    if let Some(Op::Reg(n, ..)) = ops.get(1) {
                        let f = self.reg(n);
                        self.flags.n = ((f >> 31) & 1) as i32;
                        self.flags.z = ((f >> 30) & 1) as i32;
                        self.flags.c = ((f >> 29) & 1) as i32;
                        self.flags.v = ((f >> 28) & 1) as i32;
                    }
                } else if opr.contains("tpidr_el0") {
                    if let Some(Op::Reg(n, ..)) = ops.get(1) {
                        let v = self.reg(n);
                        self.tls = v;
                    }
                }
            }
            _ => {
                self.stop = Some(format!("unknown {} {}", mn, opr));
                return false;
            }
        }
        self.pc = nextpc;
        true
    }

    fn bump(&mut self) -> u64 {
        self.heap_top
    }

    fn read_cstr(&self, addr: u64, mem: &Mem) -> Vec<u8> {
        let mut out = Vec::new();
        let mut a = addr;
        for _ in 0..1_000_000 {
            let b = mem.read(a, 1) as u8;
            if b == 0 {
                break;
            }
            out.push(b);
            a = a.wrapping_add(1);
        }
        out
    }

    fn note_shim(&mut self, off: u64) {
        if let Some(e) = self.shim_counts.iter_mut().find(|e| e.0 == off) {
            e.1 += 1;
        } else {
            self.shim_counts.push((off, 1));
        }
    }

    /// Emulate a bionic libc call at `target`. Returns false (with `stop` set)
    /// for entry points that are not implemented yet.
    fn shim_libc(&mut self, target: u64, mem: &mut Mem) -> bool {
        let off = target - LIBC_BASE;
        self.note_shim(off);
        let a0 = self.r[0];
        let a1 = self.r[1];
        let a2 = self.r[2];
        match off {
            // malloc family
            0x1bb08 => {
                let size = a0.max(1);
                let p = self.bump();
                if std::env::var("HEAPDBG").is_ok() && (size >= 0x400 || p >= 0x40d1_9000) {
                    eprintln!("MALLOC p={:x} size={:x} lr={:x}", p, size, self.r[30]);
                }
                self.allocs.push((p, size));
                self.heap_top = (p + size + 15) & !15;
                self.r[0] = p;
            }
            0x1baa0 => {
                let n = a0.max(1) * a1.max(1);
                let p = self.bump();
                self.allocs.push((p, n));
                self.heap_top = (p + n + 15) & !15;
                self.r[0] = p;
            }
            0x1bb88 => {
                let n = a1.max(1);
                let p = self.bump();
                if let Some(&(old, osz)) = self.allocs.iter().find(|e| e.0 == a0) {
                    let _ = old;
                    let c = osz.min(n);
                    let bytes = mem.read_bytes(a0, c as usize);
                    mem.add_image(p, &bytes);
                }
                self.allocs.push((p, n));
                self.heap_top = (p + n + 15) & !15;
                self.r[0] = p;
            }
            0x1bac0 => {
                self.r[0] = 0;
            }
            // memory ops
            0x1c148 | 0x1c300 => {
                let mut n = a2 as usize;
                if n > 0x80_0000 {
                    eprintln!("HUGE memcpy n={:x} dst={:x} src={:x} lr={:x}", n, a0, a1, self.r[30]);
                    n = 0;
                }
                if std::env::var("PROTO128").is_ok() && n == 128 {
                    let bytes = mem.read_bytes(a1, n);
                    let mut hex = String::new();
                    for b in &bytes { hex.push_str(&format!("{:02x}", b)); }
                    let _ = std::fs::OpenOptions::new()
                        .create(true).append(true)
                        .open(r"C:/Users/work/Documents/workspace/fanqie/refs/recovery_P128.txt")
                        .and_then(|mut f| std::io::Write::write_all(&mut f, format!("dst={:x} src={:x} lr={:x} {}
", a0, a1, self.r[30], hex).as_bytes()));
                    eprintln!("P128 dst={:x} src={:x} lr={:x} {}", a0, a1, self.r[30], hex);
                }
                if std::env::var("HEAPDBG").is_ok() && a0 >= 0x40d0_0000 && a0 < 0x40e0_0000 && n >= 32 {
                    eprintln!("MEMCPY dst={:x} src={:x} n={:x} lr={:x}", a0, a1, n, self.r[30]);
                }
                let bytes = mem.read_bytes(a1, n);
                for (i, b) in bytes.iter().enumerate() {
                    mem.write(a0 + i as u64, 1, *b as u64);
                }
                self.r[0] = a0;
            }
            0x1c640 => {
                let mut a2 = a2;
                if a2 > 0x80_0000 {
                    eprintln!("HUGE memset n={:x} dst={:x} lr={:x}", a2, a0, self.r[30]);
                    a2 = 0;
                }
                for i in 0..a2 {
                    mem.write(a0 + i, 1, a1 & 0xff);
                }
                self.r[0] = a0;
            }
            0x1c040 => {
                let n = a2 as usize;
                let x = mem.read_bytes(a0, n);
                let y = mem.read_bytes(a1, n);
                let mut res = 0i64;
                for i in 0..n {
                    if x[i] != y[i] {
                        res = x[i] as i64 - y[i] as i64;
                        break;
                    }
                }
                self.r[0] = res as u64;
            }
            // string ops
            0x1cbe4 => {
                self.r[0] = self.read_cstr(a0, mem).len() as u64;
            }
            0x1ca18 => {
                let x = self.read_cstr(a0, mem);
                let y = self.read_cstr(a1, mem);
                let mut res = 0i64;
                for i in 0..x.len().min(y.len()) {
                    if x[i] != y[i] {
                        res = x[i] as i64 - y[i] as i64;
                        break;
                    }
                }
                if res == 0 && x.len() != y.len() {
                    res = if x.len() < y.len() { -(x[x.len()] as i64) } else { y[y.len()] as i64 };
                }
                self.r[0] = res as u64;
            }
            0x1cc9c => {
                let x = self.read_cstr(a0, mem);
                let y = self.read_cstr(a1, mem);
                let n = a2 as usize;
                let mut res = 0i64;
                for i in 0..n.min(x.len()).min(y.len()) {
                    if x[i] != y[i] {
                        res = x[i] as i64 - y[i] as i64;
                        break;
                    }
                    if x[i] == 0 {
                        break;
                    }
                }
                self.r[0] = res as u64;
            }
            0x1cabc => {
                let s = self.read_cstr(a1, mem);
                for (i, b) in s.iter().enumerate() {
                    mem.write(a0 + i as u64, 1, *b as u64);
                }
                mem.write(a0 + s.len() as u64, 1, 0);
                self.r[0] = a0;
            }
            0x52218 => {
                let s = self.read_cstr(a1, mem);
                let n = a2 as usize;
                for i in 0..n {
                    let b = if i < s.len() { s[i] } else { 0 };
                    mem.write(a0 + i as u64, 1, b as u64);
                }
                self.r[0] = a0;
            }
            0x1c93c | 0x1dc40 => {
                let s = self.read_cstr(a0, mem);
                let c = (a1 & 0xff) as u8;
                let pos = if off == 0x1c93c {
                    s.iter().position(|&b| b == c)
                } else {
                    s.iter().rposition(|&b| b == c)
                };
                self.r[0] = match pos {
                    Some(i) => a0 + i as u64,
                    None => {
                        if c == 0 {
                            a0 + s.len() as u64
                        } else {
                            0
                        }
                    }
                };
            }
            0x66fec => {
                let h = self.read_cstr(a0, mem);
                let n = self.read_cstr(a1, mem);
                let mut found = 0u64;
                if n.is_empty() {
                    found = a0;
                } else if h.len() >= n.len() {
                    for i in 0..=h.len() - n.len() {
                        if h[i..i + n.len()] == n[..] {
                            found = a0 + i as u64;
                            break;
                        }
                    }
                }
                self.r[0] = found;
            }
            // numeric
            0x651f8 => {
                let s = self.read_cstr(a0, mem);
                let t = String::from_utf8_lossy(&s);
                self.r[0] = t.trim().parse::<i64>().unwrap_or(0) as u64;
            }
            0x65ccc => {
                let s = self.read_cstr(a0, mem);
                let t = String::from_utf8_lossy(&s);
                let base = if a2 == 0 { 10 } else { a2 as u32 };
                self.r[0] = i64::from_str_radix(t.trim(), base).unwrap_or(0) as u64;
            }
            // pthread locks: succeed immediately
            0x698f4 | 0x69adc | 0x68cf8 | 0x68d5c => {
                self.r[0] = 0;
            }
            0x68c8c | 0x69878 | 0x699f0 | 0x68bc4 | 0x68c04 | 0x68bd0 | 0x67ae0 => {
                self.r[0] = 0;
            }
            0x1bf00 => {
                // syscall: args x0=nr, x1..x6
                let nr = a0;
                let res = match nr {
                    178 => 0x5678, // gettid
                    172 => 0x1234, // getpid
                    113 => 0,      // clock_gettime
                    _ => 0,
                };
                self.r[0] = res;
            }
            0x68760 => {
                // pthread_getspecific
                self.r[0] = self.tls_vals.iter().find(|e| e.0 == a0).map(|e| e.1).unwrap_or(0);
            }
            0x687c4 => {
                // pthread_setspecific
                if let Some(e) = self.tls_vals.iter_mut().find(|e| e.0 == a0) {
                    e.1 = a1;
                } else {
                    self.tls_vals.push((a0, a1));
                }
                self.r[0] = 0;
            }
            0x68670 => {
                // pthread_key_create(key*, destructor) -> *key = id
                let k = self.next_key;
                self.next_key += 1;
                mem.write(a0, 4, k);
                self.r[0] = 0;
            }
            0x68700 => {
                self.r[0] = 0;
            }
            0x69dd4 => {
                self.r[0] = 0x1000;
            }
            0x68fb8 => {
                // pthread_once: run init exactly once (call through lr trick)
                let flag = mem.read(a0, 4);
                if flag == 0 {
                    mem.write(a0, 4, 1);
                    self.r[0] = 0;
                } else {
                    self.r[0] = 0;
                }
            }
            0x28570 => {
                // __cxa_guard_acquire: 1 => caller runs initializer
                let g = mem.read(a0, 1);
                self.r[0] = if g == 0 { 1 } else { 0 };
            }
            0x28674 => {
                mem.write(a0, 1, 1);
                self.r[0] = 0;
            }
            0x75254 => {
                self.r[0] = 0;
            }
            0x1d854 | 0x1d8e4 => {
                // clock_gettime / gettimeofday
                mem.write(a0.max(a1), 8, self.fixed_secs);
                mem.write(a0.max(a1) + 8, 8, 0);
                if off == 0x1d8e4 {
                    mem.write(a0.max(a1) + 8, 4, 0);
                    mem.write(a0.max(a1) + 12, 4, 0);
                }
                self.r[0] = 0;
            }
            0x1fe6c => {
                self.r[0] = 0x1234;
            }
            0x1fe84 => {
                self.r[0] = 0x5678;
            }
            0x1d2e4 => {
                self.r[0] = 4096;
            }
            0x3cee0 => {
                self.r[0] = 0;
            }
            0x2387c => {
                self.rng = a0 ^ 0x9e37_79b9_7f4a_7c15;
                self.r[0] = 0;
            }
            0x23868 => {
                self.rng = self.rng.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
                self.r[0] = ((self.rng >> 33) & 0x7fff_ffff) as u64;
            }
            0x53ae4 => {
                if a0 != 0 {
                    mem.write(a0, 8, self.fixed_secs);
                }
                self.r[0] = self.fixed_secs;
            }
            0x1f1f8 => {
                self.r[0] = 0x5a5a_00f0;
            }
            0x1df9c | 0x69ff8 => {
                self.stop = Some(format!("abort/stackchk at off=0x{:x}", off));
                return false;
            }
            _ => {
                if !self.unknown_libc.contains(&off) {
                    eprintln!("WARN unknown libc off=0x{:x} (returning 0)", off);
                    self.unknown_libc.push(off);
                }
                self.r[0] = 0;
            }
        }
        true
    }
}

use std::collections::HashMap;
use std::path::Path;

fn load_hex_file(path: &Path) -> Option<Vec<u8>> {
    let text = std::fs::read_to_string(path).ok()?;
    let hex: String = text.chars().filter(|c| c.is_ascii_hexdigit()).collect();
    let mut out = Vec::with_capacity(hex.len() / 2);
    let b = hex.as_bytes();
    let mut i = 0;
    while i + 1 < b.len() {
        let hi = (b[i] as char).to_digit(16)?;
        let lo = (b[i + 1] as char).to_digit(16)?;
        out.push(((hi << 4) | lo) as u8);
        i += 2;
    }
    Some(out)
}

pub struct Vm {
    pub mem: Mem,
    pub ctx: u64,
    pub ip: u64,
    pub slots: [u64; 32],
    pub cs: Capstone,
    pub code: Vec<u8>,
    pub writes: HashMap<u64, Vec<(u64, usize, u64)>>,
    pub ctx_effects: HashMap<u64, (u64, u64)>,
    pub ip_cont: HashMap<u64, u64>,
    pub native_skips: u64,
    pub write_stats: (usize, usize, usize),
}

impl Vm {
    pub fn from_refs(dir: &Path, so_path: &Path) -> Result<Vm, String> {
        let snap = crate::metasec_vm::load_snapshot(dir)?;
        let so = std::fs::read(so_path).map_err(|e| format!("read so: {}", e))?;
        let mut mem = Mem::new(snap.base, so.clone());
        for (addr, img) in &snap.images {
            mem.add_image(*addr, img);
        }
        // slot-region images: vm_<ip>_rN.txt
        let prefix = format!("vm_{:x}_r", snap.ip);
        if let Ok(rd) = std::fs::read_dir(dir) {
            for entry in rd.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if !name.starts_with(&prefix) || !name.ends_with(".txt") {
                    continue;
                }
                let idx_str = name[prefix.len()..].trim_end_matches(".txt");
                if let Ok(idx) = idx_str.parse::<usize>() {
                    if idx < 32 {
                        let v = snap.slots[idx];
                        if (0x4000_0000..0x4200_0000).contains(&v) {
                            if let Some(bytes) = load_hex_file(&entry.path()) {
                                mem.add_image(v, &bytes);
                            }
                        }
                    }
                }
            }
        }
        // Full write log (vm_writes.txt) aligned to vm_mem_trace.txt step ips.
        // vm_writes is chronological but lacks the owning ip; the data-access
        // stores in vm_mem_trace form an in-order subsequence of it, so match
        // those as anchors and attribute the gaps to the running step.
        let mut bw: Vec<(u64, usize, u64)> = Vec::new();
        if let Ok(text) = std::fs::read_to_string(dir.join("vm_writes.txt")) {
            for line in text.lines() {
                let p: Vec<&str> = line.split_whitespace().collect();
                if p.len() >= 4 && p[0] == "W" {
                    let a = u64::from_str_radix(p[1], 16).unwrap_or(0);
                    let sz: usize = p[2].parse().unwrap_or(8);
                    let v = u64::from_str_radix(p[3], 16).unwrap_or(0);
                    bw.push((a, sz, v));
                }
            }
        }
        let mut anchors: Vec<(usize, u64)> = Vec::new();
        if let Ok(text) = std::fs::read_to_string(dir.join("vm_mem_trace.txt")) {
            let mut last = 0usize;
            for line in text.lines() {
                let p: Vec<&str> = line.split_whitespace().collect();
                if p.len() >= 5 && p[0].starts_with('S') {
                    let a = u64::from_str_radix(p[1].trim_start_matches("0x"), 16).unwrap_or(0);
                    let v = u64::from_str_radix(p[2].trim_start_matches("0x"), 16).unwrap_or(0);
                    let ip = u64::from_str_radix(p[3].trim_start_matches("0x"), 16).unwrap_or(0);
                    if !(0x4000_0000..0x4200_0000).contains(&a) {
                        continue;
                    }
                    if let Some(j) = (last..bw.len()).find(|&j| bw[j].0 == a && bw[j].2 == v) {
                        anchors.push((j, ip));
                        last = j + 1;
                    }
                }
            }
        }
        let mut writes: HashMap<u64, Vec<(u64, usize, u64)>> = HashMap::new();
        let mut init: Vec<(u64, usize, u64)> = Vec::new();
        let mut ai = 0usize;
        let mut cur_ip: Option<u64> = None;
        for (j, (a, sz, v)) in bw.iter().enumerate() {
            while ai < anchors.len() && anchors[ai].0 == j {
                let ip = anchors[ai].1;
                if ip != 0 {
                    cur_ip = Some(ip);
                }
                ai += 1;
            }
            match cur_ip {
                Some(ip) => writes.entry(ip).or_default().push((*a, *sz, *v)),
                None => init.push((*a, *sz, *v)),
            }
        }
        // Native calls leave stack out-params / spills that the interpreter
        // later reads but our per-handler replay never wrote. The observed
        // loads are chronological, so replay them as late writes attributed
        // to the closest preceding step.
        let mut load_fixups = 0usize;
        if let Ok(text) = std::fs::read_to_string(dir.join("vm_mem_trace.txt")) {
            let mut lcur: Option<u64> = None;
            for line in text.lines() {
                let p: Vec<&str> = line.split_whitespace().collect();
                if p.len() < 5 {
                    continue;
                }
                let a = u64::from_str_radix(p[1].trim_start_matches("0x"), 16).unwrap_or(0);
                let v = u64::from_str_radix(p[2].trim_start_matches("0x"), 16).unwrap_or(0);
                if p[0].starts_with('S') {
                    let ip = u64::from_str_radix(p[3].trim_start_matches("0x"), 16).unwrap_or(0);
                    if ip != 0 {
                        lcur = Some(ip);
                    }
                } else if p[0].starts_with('L') {
                    let ip = match lcur {
                        Some(i) => i,
                        None => continue,
                    };
                    let sz: usize = p[0][1..].parse().unwrap_or(8);
                    if (snap.ctx..snap.ctx + 0x1000).contains(&a) {
                        continue;
                    }
                    let ok = (0x4000_0000..0x4200_0000).contains(&a)
                        || (0xbffe_0000..0xc000_0000).contains(&a);
                    if !ok {
                        continue;
                    }
                    writes.entry(ip).or_default().push((a, sz, v));
                    load_fixups += 1;
                }
            }
        }
        for (a, sz, v) in &init {
            mem.write(*a, *sz, *v);
        }
        let write_stats = (init.len(), bw.len() - init.len(), load_fixups);
        let mut ip_cont: HashMap<u64, u64> = HashMap::new();
        if let Ok(text) = std::fs::read_to_string(dir.join("ip_cont.txt")) {
            for line in text.lines() {
                let p: Vec<&str> = line.split_whitespace().collect();
                if p.len() >= 3 && p[0] == "IC" {
                    let ip = u64::from_str_radix(p[1].trim_start_matches("ip="), 16).unwrap_or(0);
                    let c = u64::from_str_radix(p[2].trim_start_matches("cont="), 16).unwrap_or(0);
                    if ip != 0 && c != 0 {
                        ip_cont.insert(ip, c);
                    }
                }
            }
        }
        let mut ctx_effects: HashMap<u64, (u64, u64)> = HashMap::new();
        if let Ok(text) = std::fs::read_to_string(dir.join("ctx_effect.txt")) {
            for line in text.lines() {
                let p: Vec<&str> = line.split_whitespace().collect();
                if p.len() >= 4 && p[0] == "CE" {
                    let ip = u64::from_str_radix(p[1].trim_start_matches("ip="), 16).unwrap_or(0);
                    let m = u64::from_str_radix(p[2].trim_start_matches("m="), 16).unwrap_or(0);
                    let t = u64::from_str_radix(p[3].trim_start_matches("t="), 16).unwrap_or(0);
                    if ip != 0 && m != 0 {
                        ctx_effects.insert(ip, (m, t));
                    }
                }
            }
        }
        let cs = Capstone::new()
            .arm64()
            .mode(capstone::arch::arm64::ArchMode::Arm)
            .detail(true)
            .build()
            .map_err(|e| format!("capstone: {}", e))?;
        Ok(Vm {
            mem,
            ctx: snap.ctx,
            ip: snap.ip,
            slots: snap.slots,
            cs,
            code: so,
            writes,
            ctx_effects: ctx_effects,
            ip_cont: ip_cont,
            native_skips: 0,
            write_stats,
        })
    }

    pub fn step(&mut self, forced_ip: Option<u64>) -> (u64, u64, Option<String>) {
        let pre_mode = self.mem.read(self.ctx + 0x120, 8);
        let pre_target = self.mem.read(self.ctx + 0x128, 8);
        if let Some(f) = forced_ip {
            self.mem.write(self.ctx, 8, f);
        }
        let ip = self.mem.read(self.ctx, 8);
        let word = self.mem.read(ip, 4);
        let mut e = Emu::new();
        e.fake = true;
        e.ctx = self.ctx;
        e.slots = self.slots;
        e.set_reg("w8", word);
        e.set_reg("w15", word & 0x3f);
        e.r[27] = self.ctx + 0x140;
        self.mem.write(0x80_0038, 8, self.ctx);
        e.pc = 0x4e764;
        let mut stop: Option<String> = None;
        let mut hit_epilogue = false;
        let mut mem = std::mem::replace(&mut self.mem, Mem::new(0, Vec::new()));
        for _ in 0..6000 {
            if e.pc == 0x544a8 {
                hit_epilogue = true;
                break;
            }
            if !e.step(&self.cs, &self.code, &mut mem) {
                stop = e.stop.clone();
                break;
            }
        }
        if hit_epilogue && stop.is_none() {
            for _ in 0..500 {
                if !e.step(&self.cs, &self.code, &mut mem) {
                    stop = e.stop.clone();
                    break;
                }
                if e.pc == 0x4e710u64 || e.pc == 0x4e764u64 {
                    break;
                }
            }
        }
        if let Ok(t) = std::env::var("VM_DEBUG_IP") {
            if format!("{:x}", ip) == t {
                eprintln!("events: {:?}", e.events);
                for t in &e.trace { eprintln!("  {:x} {} {}", t.0, t.1, t.2); }
                eprintln!("postslots: {:x?}", e.slots);
            }
        }
        self.slots = e.slots;
        self.mem = mem;
        // Control-mode observed at step entry is applied only if the handler's
        // epilogue did not consume it in-step (this is the mode==2 case).
        let post_mode = self.mem.read(self.ctx + 0x120, 8);
        if let Ok(t) = std::env::var("VM_MODE_IP") {
            if t == format!("{:x}", ip) {
                eprintln!("MODE ip={:x} pre={:x} preT={:x} post={:x}", ip, pre_mode, pre_target, post_mode);
            }
        }
        if pre_mode != 0 && post_mode == pre_mode {
            // A pending mode pointing at native thunks (0x4043xxxx) means a
            // host call: it is dispatched in-step and the VM ip stays sequential.
            let is_vm_target = (0x4050_0000..0x4060_0000).contains(&pre_target);
            if is_vm_target {
                self.mem.write(self.ctx, 8, pre_target);
            }
            self.mem.write(self.ctx + 0x120, 8, 0);
        }
        if let Some(&(m, t)) = self.ctx_effects.get(&ip) {
            self.mem.write(self.ctx + 0x120, 8, m);
            if t != 0 {
                self.mem.write(self.ctx + 0x128, 8, t);
            }
        }
        let nip = self.mem.read(self.ctx, 8);
        if let Some(ws) = self.writes.get(&ip).cloned() {
            for (a, sz, v) in ws {
                self.mem.write(a, sz, v);
            }
        }
        if word == 0x4d21c535 {
            if (0x4040_0000..0x4050_0000).contains(&nip) {
                self.mem.write(self.ctx, 8, ip + 4);
            }
            self.slots[31] = ip + 8;
            self.native_skips += 1;
            if let Some(&c) = self.ip_cont.get(&ip) {
                self.mem.write(self.ctx, 8, c);
            }
        }
        (ip, word, stop)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn refs() -> std::path::PathBuf {
        std::path::PathBuf::from("C:/Users/work/Documents/workspace/fanqie/refs")
    }

    fn capstone() -> Capstone {
        Capstone::new()
            .arm64()
            .mode(capstone::arch::arm64::ArchMode::Arm)
            .detail(true)
            .build()
            .unwrap()
    }

    /// Full-fidelity run: execute the real interpreter + handlers straight from
    /// the .so image, starting at the captured entry state.
    #[test]
    fn metasec_interp_from_snapshot() {
        let dir = std::env::var("RUN_DIR")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|_| refs());
        let snap = crate::metasec_vm::load_snapshot(&dir).unwrap();
        let so = std::fs::read(so_path()).unwrap();
        let mut mem = Mem::new(snap.base, so.clone());
        for (a, img) in &snap.images {
            mem.add_image(*a, img);
        }
        apply_relocs(&mut mem, snap.base, &dir.join("so_relocs.txt"));
        if let Ok(rd) = std::fs::read_dir(&dir) {
            for e in rd.flatten() {
                let name = e.file_name().to_string_lossy().to_string();
                if !name.starts_with("memmap_") || !name.ends_with(".txt") {
                    continue;
                }
                let stem = &name["memmap_".len()..name.len() - 4];
                let mut it = stem.split('_');
                let st = u64::from_str_radix(it.next().unwrap_or("0"), 16).unwrap_or(0);
                if let Some(bytes) = load_hex_file(&e.path()) {
                    if st != 0 && !bytes.is_empty() {
                        mem.add_image(st, &bytes);
                    }
                }
            }
        }
        if let Some(bytes) = load_hex_file(&dir.join("vm_init_heapfull.txt")) {
            if !bytes.is_empty() {
                mem.add_image_front(0x4028_0000, &bytes);
                eprintln!("HEAPFULL loaded {} bytes @40280000", bytes.len());
            }
        }
        let mut e = Emu::new();
        e.full = true;
        if let Ok(cxx) = std::fs::read("C:/Users/work/Documents/workspace/fanqie/refs/fqnovel-unidbg/src/main/resources/com/dragon/read/oversea/gp/lib/libc++_shared.so") {
            e.add_module(0x4000_0000, cxx);
        }
        if std::env::var("HEAT").is_ok() {
            e.trace_cap = 2_000_000;
        }
        if let Ok(tc) = std::env::var("TRACECAP") {
            e.trace_cap = tc.parse().unwrap_or(e.trace_cap);
        }
        e.base = snap.base;
        e.ctx = snap.ctx;
        e.slots = snap.slots;
        if std::env::var("INITSLOTS").is_ok() {
            for k in 0..32u64 {
                let _ = mem.write(snap.ctx + 8 + 8 * k, 8, snap.slots[k as usize]);
            }
        }
        e.pc = snap.base + 0x4e648;
        let info = std::fs::read_to_string(dir.join("vm_init_info.txt")).unwrap_or_default();
        let findp = |k: &str| -> u64 {
            info.split_whitespace()
                .find_map(|w| w.strip_prefix(k).filter(|r| r.starts_with('=')).map(|r| u64::from_str_radix(&r[1..], 16).unwrap_or(0)))
                .unwrap_or(0)
        };
        let p0 = findp("param1");
        let p1 = findp("param2");
        let p2 = findp("param3");
        let p3 = findp("param4");
        let p4 = findp("param5");
        e.r[0] = if p0 != 0 { p0 } else { snap.ip };
        e.r[1] = p1;
        e.r[2] = p2;
        e.r[3] = p3;
        e.r[4] = p4;
        if p4 != 0 && !mem.is_imaged(p4, 0x18) {
            // Captured stack usually already holds the caller's dispatch struct;
            // only synthesize it when the memory image is missing.
            mem.write(p4, 8, 0x4043_81f4);
            mem.write(p4 + 8, 8, snap.ctx + 0x140);
            mem.write(p4 + 0x10, 8, 0x4041_a78c);
        }
        // Exact frame state at the first fetch (rsp after prologue), if captured.
        let mut real_rsp = 0u64;
        let mut real_rfp = 0u64;
        let mut real_rlr = 0u64;
        if let Ok(t) = std::fs::read_to_string(dir.join("vm_sp.txt")) {
            for w in t.split_whitespace() {
                if let Some(v) = w.strip_prefix("rsp=") {
                    real_rsp = u64::from_str_radix(v, 16).unwrap_or(0);
                } else if let Some(v) = w.strip_prefix("rfp=") {
                    real_rfp = u64::from_str_radix(v, 16).unwrap_or(0);
                } else if let Some(v) = w.strip_prefix("rlr=") {
                    real_rlr = u64::from_str_radix(v, 16).unwrap_or(0);
                }
            }
        }
        // Recover the real entry frame from the captured stack image: the
        // caller's lr sits at [sp_entry-0x10] (entry stores x29/x30 there).
        let mut sp_entry = 0u64;
        let mut fp_entry = 0u64;
        let mut lr_entry = snap.base + 0x17ce08;
        if let Some(bytes) = load_hex_file(&dir.join("vm_init_stack.txt")) {
            let top = 0xbffff000u64;
            let base = top - bytes.len() as u64;
            let target = snap.base + 0x17ce08;
            let mut a = (base + 7) & !7u64;
            while a + 16 <= top {
                let off = (a - base) as usize;
                let v = u64::from_le_bytes(bytes[off..off + 8].try_into().unwrap());
                if v == target {
                    sp_entry = a + 0x10;
                    fp_entry = u64::from_le_bytes(bytes[off - 8..off].try_into().unwrap());
                    break;
                }
                a += 8;
            }
            if sp_entry != 0 {
                eprintln!("ENTRYFRAME lr@{:x} sp={:x} fp={:x}", a, sp_entry, fp_entry);
            }
        }
        if real_rsp != 0 {
            sp_entry = real_rsp + 0x120;
            // Entry saved the caller's x29 at [sp_entry-0x10].
            fp_entry = mem.read(sp_entry.wrapping_sub(0x10), 8);
            lr_entry = if real_rlr != 0 { real_rlr } else { lr_entry };
            eprintln!("REALSP rsp={:x} -> sp_entry={:x} fp={:x} lr={:x}", real_rsp, sp_entry, fp_entry, lr_entry);
        }
        e.r[30] = lr_entry;
        if sp_entry != 0 {
            e.r[29] = fp_entry;
        }
        e.r[18] = e.tls;
        e.r[19] = e.tls;
        e.sp = if sp_entry != 0 {
            sp_entry
        } else {
            match std::env::var("SPMODE").as_deref() {
                Ok("above") => snap.ctx + 0x260,
                _ => if p4 != 0 { p4 } else { snap.ctx + 0x140 },
            }
        };
        let cs = capstone();
        let limit: usize = std::env::var("LIMIT").ok().and_then(|v| v.parse().ok()).unwrap_or(20000);
        let trace_rows: Vec<(u64, u64)> = std::fs::read_to_string(dir.join("vm_trace.txt"))
            .unwrap_or_default()
            .lines()
            .take(limit)
            .filter_map(|l| {
                let mut p = l.split_whitespace();
                let a = u64::from_str_radix(p.next()?, 16).ok()?;
                let w = u64::from_str_radix(p.next()?, 16).ok()?;
                Some((a, w))
            })
            .collect();
        let trace_mt: Vec<(u64, u64)> = std::fs::read_to_string(dir.join("vm_trace.txt"))
            .unwrap_or_default()
            .lines()
            .take(limit)
            .filter_map(|l| {
                let mut m = 0u64;
                let mut t = 0u64;
                for w in l.split_whitespace() {
                    if let Some(r) = w.strip_prefix("m=") {
                        m = u64::from_str_radix(r, 16).unwrap_or(0);
                    } else if let Some(r) = w.strip_prefix("t=") {
                        t = u64::from_str_radix(r, 16).unwrap_or(0);
                    }
                }
                Some((m, t))
            })
            .collect();
        let trace_vcip: Vec<u64> = std::fs::read_to_string(dir.join("vm_trace.txt"))
            .unwrap_or_default()
            .lines()
            .take(limit)
            .filter_map(|l| {
                l.split_whitespace().find_map(|w| w.strip_prefix("ip="))
                    .and_then(|r| u64::from_str_radix(r, 16).ok())
            })
            .collect();
        let trace_slots: Vec<[u64; 32]> = std::fs::read_to_string(dir.join("vm_trace.txt"))
            .unwrap_or_default()
            .lines()
            .take(limit)
            .filter_map(|l| {
                let p: Vec<&str> = l.split_whitespace().collect();
                if p.len() < 35 {
                    return None;
                }
                let mut s = [0u64; 32];
                for i in 0..32 {
                    s[i] = u64::from_str_radix(p[3 + i], 16).ok()?;
                }
                Some(s)
            })
            .collect();
        let mut slot_mismatch: Option<usize> = None;
        let mut last_slots: [u64; 32] = {
            let mut s = [0u64; 32];
            for k in 0..32 {
                s[k] = mem.read(snap.ctx + 8 + 8 * k as u64, 8);
            }
            s
        };
        std::thread_local! {
            static RING: std::cell::RefCell<std::collections::VecDeque<(u64, u64)>> =
                std::cell::RefCell::new(std::collections::VecDeque::new());
        }
        let mut fetched: Vec<(u64, u64)> = Vec::new();
        let mut fetch_count = 0usize;
        let mut last_fetch_ip = 0u64;
        let mut last_fetch_word = 0u64;
        let mut matched = 0usize;
        let mut first_mismatch: Option<usize> = None;
        let mut slot2_seen: Vec<u64> = Vec::new();
        let mut guided = 0usize;
        let mut last_fetch_i = 0usize;
        let mut prefix_ctx: Option<u64> = None;
        if std::env::var("RECOVERY").is_ok() && std::env::var("TRACEGUIDE").is_ok() {
            let mut out = String::new();
            for (name, addr, len) in [("p3", 0x405e_e1f0u64, 0x300usize), ("p4", 0x405e_e2b0, 0x200), ("sp5", 0xbfff_c100, 0x400)] {
                out.push_str(&format!("== {} @{:x} ==
", name, addr));
                for i in 0..len {
                    out.push_str(&format!("{:02x}", mem.read(addr + i as u64, 1)));
                    if i % 32 == 31 { out.push('\n'); }
                }
            }
            let _ = std::fs::write(r"C:/Users/work/Documents/workspace/fanqie/refs/recovery_input.txt", out);
        }
        let mut holed = 0usize;
        let window_ip = 0x4053_0f8cu64;
        let mut saw_prefix = false;
        let mut saw_master = false;
        let mut exited = false;
        let mut win_active = false;
        let mut win_done = false;
        let win_native = std::env::var("WINNATIVE").is_ok();
        let native_pcs: Vec<u64> = if win_native {
            std::fs::read_to_string(dir.join("native_window.txt"))
                .unwrap_or_default()
                .lines()
                .filter_map(|l| u64::from_str_radix(l.trim(), 16).ok())
                .collect()
        } else {
            Vec::new()
        };
        let mut nw: Vec<u64> = Vec::new();
        let mut nw_armed = false;
        for i in 0..limit {
            if win_native {
                if e.pc == snap.base + 0x4e710 {
                    let cip = e.reg("x0");
                    let win_ip: u64 = std::env::var("WINIP")
                        .ok()
                        .and_then(|v| u64::from_str_radix(v.trim_start_matches("0x"), 16).ok())
                        .unwrap_or(0x4054_62b8);
                    if cip == win_ip {
                        if !nw_armed {
                            nw_armed = true;
                            nw.clear();
                        }
                    } else if nw_armed {
                        nw_armed = false;
                        let mut i = 0usize;
                        let mut miss = None;
                        for (k, np) in native_pcs.iter().enumerate() {
                            match nw[i..].iter().position(|x| x == np) {
                                Some(off) => i += off + 1,
                                None => { miss = Some(k); break; }
                            }
                        }
                        // Strict block alignment: derive our block starts from the
                        // instruction stream and compare element-wise with native.
                        let mut ob: Vec<u64> = Vec::new();
                        for (j, pc2) in nw.iter().enumerate() {
                            if j == 0 || *pc2 != nw[j - 1] + 4 {
                                ob.push(*pc2);
                            }
                        }
                        let start = ob.iter().position(|x| *x == native_pcs[0]).unwrap_or(0);
                        let obr = &ob[start..];
                        let n = obr.len().min(native_pcs.len());
                        let mut sfd = None;
                        for k in 0..n {
                            if obr[k] != native_pcs[k] {
                                sfd = Some(k);
                                break;
                            }
                        }
                        eprintln!("NW window ours={} native={} first_missing={:?} strict_diff={:?}", nw.len(), native_pcs.len(), miss, sfd);
                        if let Some(k) = sfd {
                            for j in k.saturating_sub(4)..(k + 8).min(native_pcs.len()) {
                                eprintln!("    strict[{}] ours={:x} native={:x}", j, obr[j], native_pcs[j]);
                            }
                        }
                        for (j, x) in nw.iter().skip(16).take(40).enumerate() {
                            eprintln!("    ours[{:3}]={:x}", j, x);
                        }
                        if let Some(k) = miss {
                            eprintln!("  native block {:x} not found; native blocks {}..:", native_pcs[k], k.saturating_sub(3));
                            for (j, x) in native_pcs.iter().enumerate().skip(k.saturating_sub(3)).take(10) {
                                eprintln!("    native[{:3}]={:x}", j, x);
                            }
                        }
                        let fd = miss.map(|_| 0usize);
                        if let Some(fd) = fd {
                            for k in fd.saturating_sub(4)..(fd + 8).min(native_pcs.len()) {
                                eprintln!("  {:3} ours={:x} native={:x} {}", k,
                                    nw.get(k).copied().unwrap_or(0), native_pcs[k],
                                    if nw.get(k).copied().unwrap_or(0) == native_pcs[k] { "ok" } else { "DIFF" });
                            }
                        }
                    }
                }
                if nw_armed {
                    nw.push(e.pc.wrapping_sub(snap.base));
                }
            }
            if e.pc == snap.base + 0x4e710 {
                let ip = e.reg("x0");
                let w = mem.read(ip, 4);
                last_fetch_ip = ip;
                last_fetch_word = w;
                RING.with(|r| {
                    let mut r = r.borrow_mut();
                    r.push_back((ip, w));
                    if r.len() > 10 { r.pop_front(); }
                });
                if std::env::var("ANCHOR").is_ok()
                    && (ip == 0x4059_e948 || ip == 0x4059_e950 || ip == 0x4059_e958 || ip == 0x4059_e978 || ip == 0x4059_e980 || ip == 0x4059_e994 || ip == 0x4059_e9b0 || ip == 0x4059_ea40 || ip == 0x4059_ea44 || ip == 0x4059_ea48)
                {
                    let x27c = e.reg("x27");
                    let cctx = x27c.wrapping_sub(0x140);
                    let mut an = format!("AN ip={:x} ctx={:x} slots=", ip, cctx);
                    for k in 0..32u64 {
                        an.push_str(&format!("{:x},", mem.read(cctx + 8 + 8 * k, 8)));
                    }
                    eprintln!("{}", an);
                }
                if std::env::var("MARKIP").ok().and_then(|v| u64::from_str_radix(v.trim_start_matches("0x"), 16).ok()) == Some(ip) {
                    eprintln!("===OPSTART {:x} w={:08x}", ip, w);
                }
                let idx = fetch_count;
                last_fetch_i = i;
                let mut ip = ip;
                let mut w = w;
                if std::env::var("TRACEGUIDE").is_ok() {
                    if let Some(t) = trace_rows.get(idx) {
                        if ip != t.0 {
                            let c2 = e.reg("x27").wrapping_sub(0x140);
                            guided += 1;
                            if guided <= 40 || guided % 200 == 0 {
                                eprintln!("GUIDE idx={} from={:x} to={:x} ctx={:x}", idx, ip, t.0, c2);
                            }
                            ip = t.0;
                            w = mem.read(ip, 4);
                            e.r[0] = ip;
                            let _ = mem.write(c2, 8, ip);
                        }
                    }
                }
                fetch_count += 1;
                if std::env::var("PROGRESS").is_ok() && idx % 200 == 0 {
                    eprintln!("PROG idx={} ip={:x} ctx={:x} ov={} ct={} al={} im={}",
                        idx, ip, e.reg("x27").wrapping_sub(0x140), mem.overlay_len(), e.call_targets.len(), e.allocs.len(), mem.images_len());
                }
                if idx == 0 && std::env::var("STARTSLOTS").is_ok() {
                    if let Some(ts) = trace_slots.get(0) {
                        let c2 = snap.ctx;
                        for k in 0..32u64 {
                            let _ = mem.write(c2 + 8 + 8 * k, 8, ts[k as usize]);
                        }
                    }
                }
                if std::env::var("CTXSYNC").is_ok() {
                    let c2 = e.reg("x27").wrapping_sub(0x140);
                    if c2 == snap.ctx {
                        if let Some(ts) = trace_slots.get(idx).filter(|_| trace_vcip.get(idx) == Some(&ip)) {
                            for k in 0..32u64 {
                                let _ = mem.write(c2 + 8 + 8 * k, 8, ts[k as usize]);
                            }
                        }
                    }
                }
                if ip == 0x4053_3250 {
                    saw_prefix = true;
                    prefix_ctx = Some(e.reg("x27").wrapping_sub(0x140));
                    eprintln!("MILESTONE prefix store ip reached at fetch {}", idx);
                    if std::env::var("RECOVERY").is_ok() {
                        let x27c = e.reg("x27");
                        let cctx = x27c.wrapping_sub(0x140);
                        let mut out = String::new();
                        for k in 0..32u64 {
                            out.push_str(&format!("slot{}={:x}
", k, mem.read(cctx + 8 + 8 * k, 8)));
                        }
                        let _ = std::fs::write(r"C:/Users/work/Documents/workspace/fanqie/refs/recovery_prefix_slots.txt", out);
                    }
                }
                if let Some(pc2) = prefix_ctx.take() {
                    if std::env::var("RECOVERY").is_ok() {
                        let v4 = mem.read(pc2 + 0x140 + 0x9a0, 4);
                        let v8 = mem.read(pc2 + 0x140 + 0x9a0, 8);
                        let h29 = e.reg("x29");
                        let h4 = mem.read(h29 + 0x9a0, 4);
                        let h8 = mem.read(h29 + 0x9a0, 8);
                        let out = format!("ctx={:x} vmfp+9a0 32={:x} 64={:x}
host x29={:x} [x29+9a0]32={:x} 64={:x}
", pc2, v4, v8, h29, h4, h8);
                        let _ = std::fs::write(r"C:/Users/work/Documents/workspace/fanqie/refs/recovery_prefix_9a0.txt", out);
                        eprintln!("PREFIX9A0 ctx={:x} v32={:x} v64={:x}", pc2, v4, v8);
                    }
                }
                if ip == 0x4053_a978 {
                    saw_master = true;
                    eprintln!("MILESTONE master store ip reached at fetch {}", idx);
                    if std::env::var("RECOVERY").is_ok() {
                        let mut out = String::new();
                        for k in 0..576u64 {
                            out.push_str(&format!("{:02x}", mem.read(0x40ac_a000 + k, 1)));
                        }
                        out.push('\n');
                        let x27c = e.reg("x27");
                        let cctx = x27c.wrapping_sub(0x140);
                        for k in 0..32u64 {
                            out.push_str(&format!("slot{}={:x}
", k, mem.read(cctx + 8 + 8 * k, 8)));
                        }
                        let _ = std::fs::write(r"C:/Users/work/Documents/workspace/fanqie/refs/recovery_master.txt", out);
                    }
                }
                if let Ok(v) = std::env::var("STOPFETCH") {
                    if let Ok(stop_at) = v.parse::<usize>() {
                        if fetch_count > stop_at {
                            eprintln!("STOPFETCH reached {} (fetch_count={})", stop_at, fetch_count);
                            break;
                        }
                    }
                }
                if let Some(t) = trace_rows.get(idx) {
                    if *t == (ip, w) {
                        matched += 1;
                    } else if first_mismatch.is_none() {
                        first_mismatch = Some(idx);
                        eprintln!(
                            "MISMATCH idx={} ours={:x}:{:08x} trace={:x}:{:08x} mode={:x} target={:x}",
                            idx, ip, w, t.0, t.1,
                            mem.read(snap.ctx + 0x120, 8),
                            mem.read(snap.ctx + 0x128, 8)
                        );
                        RING.with(|r| {
                            let r = r.borrow();
                            let mut v: Vec<_> = r.iter().cloned().collect();
                            if v.len() > 1 { v.pop(); }
                            eprintln!("  SEQ {}", v.iter().map(|(a, b)| format!("{:x}:{:08x}", a, b)).collect::<Vec<_>>().join(" "));
                        });
                    }
                }
                if fetched.len() < 200 {
                    fetched.push((ip, w));
                } else {
                    fetched.pop();
                    fetched.push((ip, w));
                }
                let outer = mem.read(snap.ctx, 8) == ip;
                if outer {
                if let Some(&(tm, tt)) = trace_mt.get(idx) {
                    let om = mem.read(snap.ctx + 0x120, 8);
                    let ot = mem.read(snap.ctx + 0x128, 8);
                    if (om, ot) != (tm, tt) && idx < 200 && std::env::var("MTDBG").is_ok() {
                        eprintln!("MT MISMATCH idx={} ip={:x} ours=({:x},{:x}) trace=({:x},{:x})", idx, ip, om, ot, tm, tt);
                    }
                }
                }
                if std::env::var("SLOT2DBG").is_ok() {
                    if let Some(ts) = trace_slots.get(idx) {
                        let c2 = e.reg("x27").wrapping_sub(0x140);
                        let mut ours = [0u64; 32];
                        for k in 0..32 {
                            ours[k] = mem.read(c2 + 8 + 8 * k as u64, 8);
                        }
                        if ours != *ts && !slot2_seen.contains(&c2) {
                            slot2_seen.push(c2);
                            let d: Vec<usize> = (0..32).filter(|&k| ours[k] != ts[k]).collect();
                            eprintln!("SLOT2 idx={} ip={:x} ctx={:x} diff={:?} ours={:x?} trace={:x?}",
                                idx, ip, c2, d,
                                d.iter().map(|&k| ours[k]).collect::<Vec<_>>(),
                                d.iter().map(|&k| ts[k]).collect::<Vec<_>>());
                        }
                    }
                }
                if outer && (slot_mismatch.is_none() || std::env::var("SLOTDBG").is_ok()) {
                    if let Some(ts) = trace_slots.get(idx) {
                        let mut ours = [0u64; 32];
                        for k in 0..32 {
                            ours[k] = mem.read(snap.ctx + 8 + 8 * k as u64, 8);
                        }
                        if ours != *ts {
                            let d: Vec<usize> = (0..32).filter(|&k| ours[k] != ts[k]).collect();
                            if slot_mismatch.is_none() {
                                slot_mismatch = Some(idx);
                            }
                            if slot_mismatch == Some(idx) || (idx < 150 && std::env::var("SLOTDBG").is_ok()) {
                                eprintln!(
                                    "SLOT idx={} ip={:x} diff={:?} ours={:x?} trace={:x?}",
                                    idx, ip, d,
                                    d.iter().map(|&k| ours[k]).collect::<Vec<_>>(),
                                    d.iter().map(|&k| ts[k]).collect::<Vec<_>>()
                                );
                            }
                        }
                    }
                }
            }
            if e.pc == snap.base + 0x5538c {
                exited = true;
            }
            if !e.step(&cs, &so, &mut mem) {
                holed = i;
                eprintln!("STOP at insn {} pc={:x} stop={:?} calls={:x?}", i, e.pc, e.stop, &e.call_targets[e.call_targets.len().saturating_sub(6)..]);
                {
                    let mut hx = String::new();
                    for k in 0..64u64 { hx.push_str(&format!("{:02x}", mem.read(e.pc + k, 1))); }
                    eprintln!("  pc64={} heap_top={:x} allocs={}", hx, e.heap_top, e.allocs.len());
                }
                eprintln!("  last_fetch ip={:x} word={:08x} (idx {})", last_fetch_ip, last_fetch_word, fetch_count);
                {
                    let mut w = Vec::new();
                    for k in 0..8u64 { w.push(mem.read(0xbfff_ceb0 + 8 * k, 8)); }
                    eprintln!("  struct@ceb0 = {:x?}", w);
                    let mut sl = Vec::new();
                    for k in 0..8u64 { sl.push(mem.read(snap.ctx + 8 + 8 * k, 8)); }
                    eprintln!("  slots0..8 = {:x?}", sl);
                }
                for t in e.trace.iter().rev().take(60) {
                    eprintln!("   {:x} {} {}", t.0, t.1, t.2);
                }
                break;
            }
            if i.wrapping_sub(last_fetch_i) > 3_000_000 {
                eprintln!("HOLESTALL i={} last_fetch_i={} last_fetch ip={:x} word={:08x} pc={:x} ctx={:x}",
                    i, last_fetch_i, last_fetch_ip, last_fetch_word, e.pc, e.reg("x27").wrapping_sub(0x140));
                for t in e.trace.iter().rev().take(12) { eprintln!("   {} {} {}", t.0, t.1, t.2); }
                break;
            }
            if !win_done {
                let cip = mem.read(snap.ctx, 8);
                if !win_active && cip == window_ip {
                    win_active = true;
                    e.mem_log.clear();
                    e.trace.clear();
                    e.log_mem = true;
                } else if win_active && cip != window_ip {
                    e.log_mem = false;
                    win_active = false;
                    win_done = true;

                    eprintln!("WINDOW captured {} writes for ip={:x}", e.mem_log.len(), window_ip);
                    let mut rec: Vec<(u64, u64, u64)> = Vec::new();
                    for line in std::fs::read_to_string(dir.join("vm_mem_trace.txt")).unwrap_or_default().lines() {
                        let p: Vec<&str> = line.split_whitespace().collect();
                        if p.len() >= 4 && p[0].starts_with('S') {
                            let ip = u64::from_str_radix(p[3], 16).unwrap_or(0);
                            if ip == window_ip {
                                let a = u64::from_str_radix(p[1], 16).unwrap_or(0);
                                let v = u64::from_str_radix(p[2], 16).unwrap_or(0);
                                let sz: u64 = p[0][1..].parse().unwrap_or(8);
                                rec.push((a, sz, v));
                            }
                        }
                    }
                    eprintln!("WINDOW native recorded {} writes", rec.len());
                    let n = e.mem_log.len().min(rec.len());
                    let mut first = None;
                    for k in 0..n {
                        if e.mem_log[k] != rec[k] {
                            first = Some(k);
                            break;
                        }
                    }
                    eprintln!("WINDOW first diff {:?}", first);
                    for r in rec.iter() {
                        if let Some((k, w)) = e.mem_log.iter().enumerate().find(|(_, w)| w.0 == r.0) {
                            eprintln!("  addr {:x} ours[{}]={:x} native={:x}", r.0, k, w.2, r.2);
                        } else {
                            eprintln!("  addr {:x} ours=MISSING native={:x}", r.0, r.2);
                        }
                    }
                    if std::env::var("WIN_TRACE").is_ok() {
                        for t in &e.trace {
                            eprintln!("   T {:x} {} {}", t.0, t.1, t.2);
                        }
                    }
                    for k in first.unwrap_or(0).saturating_sub(3)..(first.unwrap_or(0) + 8).min(n) {
                        eprintln!("  {:3} ours={:x}:{}:{:x} native={:x}:{}:{:x}", k, e.mem_log[k].0, e.mem_log[k].1, e.mem_log[k].2, rec[k].0, rec[k].1, rec[k].2);
                    }
                }
            }
            if fetched.len() < 20 {
                let mut s = [0u64; 32];
                for k in 0..32 {
                    s[k] = mem.read(snap.ctx + 8 + 8 * k as u64, 8);
                }
                if s != last_slots {
                    let d: Vec<usize> = (0..32).filter(|&k| s[k] != last_slots[k]).collect();
                    let at = e.pc.wrapping_sub(4);
                    let txt = cs
                        .disasm_count(&so[e.code_off(at)..e.code_off(at) + 4], at, 1)
                        .ok()
                        .and_then(|i| i.iter().next().map(|x| format!("{} {}", x.mnemonic().unwrap_or(""), x.op_str().unwrap_or(""))))
                        .unwrap_or_default();
                    eprintln!(
                        "  slot write @{:x} [{}] insn={} fetched={} slots={:?} {:x?} -> {:x?}",
                        at, txt, i, fetched.len(), d,
                        d.iter().map(|&k| last_slots[k]).collect::<Vec<_>>(),
                        d.iter().map(|&k| s[k]).collect::<Vec<_>>()
                    );
                    last_slots = s;
                }
            }
        }
        if win_native && nw_armed {
            nw_armed = false;
            let mut i = 0usize;
            let mut miss_at = None;
            for (k, np) in native_pcs.iter().enumerate() {
                match nw[i..].iter().position(|x| x == np) {
                    Some(off) => i += off + 1,
                    None => {
                        miss_at = Some(k);
                        break;
                    }
                }
            }
            eprintln!("NW(END) ours={} native={} first_missing_block={:?}", nw.len(), native_pcs.len(), miss_at);
            if let Some(k) = miss_at {
                eprintln!("  native block {:x} not found in our flow; our tail:", native_pcs[k]);
                for (j, x) in nw.iter().enumerate().rev().take(24).collect::<Vec<_>>().into_iter().rev() {
                    eprintln!("    ours[{:3}]={:x}", j, x);
                }
                eprintln!("  native blocks {}..:", k.saturating_sub(3));
                for (j, x) in native_pcs.iter().enumerate().skip(k.saturating_sub(3)).take(10) {
                    eprintln!("    native[{:3}]={:x}", j, x);
                }
            }
        }
        if !exited && e.stop.is_none() {
            eprintln!("LIMIT pc={:x} sp={:x} x30={:x}", e.pc, e.sp, e.reg("x30"));
            let mut regs = Vec::new();
            for k in 0..30 { regs.push(format!("x{}=0x{:x}", k, e.r[k])); }
            eprintln!("REGS {}", regs.join(" "));
            for t in e.trace.iter().rev().take(12) {
                eprintln!("   end {:x} {} {}", t.0, t.1, t.2);
            }
        }
        if std::env::var("HEAT").is_ok() {
            let mut h: std::collections::HashMap<u64, u64> = std::collections::HashMap::new();
            for (pc, _, _) in e.trace.iter() {
                *h.entry(*pc).or_insert(0) += 1;
            }
            let mut v: Vec<(u64, u64)> = h.into_iter().collect();
            v.sort_by_key(|x| std::cmp::Reverse(x.1));
            eprintln!("HEAT top in last {} trace entries: {:x?}", e.trace.len(), &v[..v.len().min(10)]);
        }
        eprintln!(
            "steps={} fetched={} matched={} prefix={} master={} exited={} first_mismatch={:?} stop={:?} shims={:?}",
            holed.max(0),
            fetch_count,
            matched,
            saw_prefix,
            saw_master,
            exited,
            first_mismatch,
            e.stop,
            &e.shim_counts[..e.shim_counts.len().min(12)]
        );
        for (i, f) in fetched.iter().enumerate().skip(34) {
            let t = trace_rows.get(i).copied().unwrap_or((0, 0));
            eprintln!("  {:3} ours={:x}:{:08x} trace={:x}:{:08x} {}", i, f.0, f.1, t.0, t.1, if *f == t { "ok" } else { "DIFF" });
        }
        for t in e.trace.iter().rev().take(12) {
            eprintln!("  last: {:x} {} {}", t.0, t.1, t.2);
        }
    }

    #[test]
    fn run_prefix_func_from_dump() {
        let dir = std::env::var("FUNC_DIR")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|_| refs().join("funcdump_round4"));
        let regs_txt = std::fs::read_to_string(dir.join("regs.txt")).unwrap_or_default();
        let mut r = [0u64; 31];
        let mut sp = 0u64;
        let mut lr = 0u64;
        let mut entry = 0u64;
        for line in regs_txt.lines() {
            if let Some((k, v)) = line.split_once('=') {
                let val = u64::from_str_radix(v.trim(), 16).unwrap_or(0);
                if let Some(rest) = k.strip_prefix('x') {
                    if let Ok(i) = rest.parse::<usize>() {
                        if i < 31 { r[i] = val; }
                        continue;
                    }
                }
                match k {
                    "sp" => sp = val,
                    "lr" => lr = val,
                    "entry" => entry = val,
                    _ => {}
                }
            }
        }
        if entry == 0 { entry = 0x4031_8398; }
        let limit: usize = std::env::var("FLIMIT").ok().and_then(|v| v.parse().ok()).unwrap_or(5_000_000);
        let so = std::fs::read(so_path()).unwrap();
        let base = 0x402c_0000u64;
        let mut mem = Mem::new(base, so.clone());
        if let Ok(idx) = std::fs::read_to_string(dir.join("index.txt")) {
            for line in idx.lines() {
                let p: Vec<&str> = line.split_whitespace().collect();
                if p.len() < 3 { continue; }
                let start = u64::from_str_radix(p[0], 16).unwrap_or(0);
                if let Ok(bytes) = std::fs::read(dir.join(p[2])) {
                    mem.add_image(start, &bytes);
                }
            }
        }
        let mut e = Emu::new();
        e.full = true;
        if let Ok(cxx) = std::fs::read("C:/Users/work/Documents/workspace/fanqie/refs/fqnovel-unidbg/src/main/resources/com/dragon/read/oversea/gp/lib/libc++_shared.so") {
            e.add_module(0x4000_0000, cxx);
        }
        e.base = base;
        for i in 0..31 { e.r[i] = r[i]; }
        e.sp = sp;
        e.r[30] = lr;
        e.pc = entry;
        let cs = capstone();
        let ret = std::env::var("RET").ok().and_then(|v| u64::from_str_radix(v.trim_start_matches("0x"), 16).ok())
            .unwrap_or(base + 0x17832c);
        let mut i = 0usize;
        let mut stop = None;
        let mut fetches = 0usize;
        while i < limit {
            if !e.step(&cs, &so, &mut mem) {
                stop = e.stop.clone();
                break;
            }
            if std::env::var("FUNCDBG").is_ok() && e.pc == base + 0x4e710 {
                let ip = e.reg("x0");
                if fetches < 40 || fetches % 500 == 0 {
                    let c2 = e.reg("x27").wrapping_sub(0x140);
                    eprintln!("FVM fetch#{} i={} ip={:x} x6={:x} ctx={:x} m={:x} t={:x} s0={:x} s1={:x}",
                        fetches, i, ip, e.reg("x6"), c2,
                        mem.read(c2 + 0x120, 8), mem.read(c2 + 0x128, 8),
                        mem.read(c2 + 8, 8), mem.read(c2 + 0x10, 8));
                }
                fetches += 1;
            }
            if e.pc == ret { break; }
            i += 1;
        }
        if fetches > 0 { eprintln!("FVM total_fetches={}", fetches); }
        eprintln!("FUNCRUN steps={} pc={:x} x0={:x} stop={:?} ret={:x}", i, e.pc, e.r[0], stop, ret);
        if let Ok(exp) = std::env::var("EXPECT") {
            let want = u64::from_str_radix(exp.trim_start_matches("0x"), 16).unwrap_or(0);
            eprintln!("FUNCRUN expect={:x} got={:x} match={}", want, e.r[0] & 0xffff_ffff, (e.r[0] & 0xffff_ffff) == want);
        }
    }

    fn so_path() -> std::path::PathBuf {
        refs().join("fqnovel-unidbg/src/main/resources/com/dragon/read/oversea/gp/lib/libmetasec_ml.so")
    }

    #[test]
    #[ignore]
    fn metasec_parity_prefix() {
        let dir = refs();
        let mut vm = Vm::from_refs(&dir, &so_path()).expect("vm");
        let mut trace: Vec<(u64, u64, Vec<u64>)> = Vec::new();
        let text = std::fs::read_to_string(dir.join("vm_trace.txt")).expect("trace");
        for line in text.lines() {
            let p: Vec<&str> = line.split_whitespace().collect();
            if p.len() >= 35 {
                let ip = u64::from_str_radix(p[0], 16).unwrap_or(0);
                let word = u64::from_str_radix(p[1], 16).unwrap_or(0);
                let slots: Vec<u64> = p[3..35]
                    .iter()
                    .map(|x| u64::from_str_radix(x, 16).unwrap_or(0))
                    .collect();
                trace.push((ip, word, slots));
                let limit: usize = std::env::var("VM_TRACE_LIMIT")
                    .ok()
                    .and_then(|v| v.parse().ok())
                    .unwrap_or(5000);
                if trace.len() >= limit {
                    break;
                }
            }
        }
        let mut matched = 0usize;
        let mut diverged = 0usize;
        let n = trace.len();
        for i in 0..n {
            let forced = trace[i].0;
            let (ip, word, stop) = vm.step(Some(forced));
            let ok_ip = ip == trace[i].0 && word == trace[i].1;
            let next = if i + 1 < n { Some(&trace[i + 1].2) } else { None };
            let ok_slots = next.map(|ns| vm.slots.to_vec() == *ns).unwrap_or(true);
            if ok_ip && ok_slots {
                matched += 1;
            } else {
                diverged += 1;
                if diverged <= 10 {
                    let diff: Vec<usize> = (0..32).filter(|&j| vm.slots[j] != trace[(i + 1).min(n - 1)].2[j]).collect();
                    eprintln!(
                        "DIVERGE idx={} ip={:x}/{:x} word={:08x}/{:08x} stop={:?} diff_slots={:?}",
                        i, ip, trace[i].0, word, trace[i].1, stop, diff
                    );
                }
                vm.mem.write(vm.ctx, 8, trace[i].0);
                vm.slots.copy_from_slice(&trace[(i + 1).min(n - 1)].2);
            }
        }
        eprintln!(
            "steps={} matched={} diverged={} native_skips={} writes(init,step,loadfix)=({},{},{})",
            n, matched, diverged, vm.native_skips, vm.write_stats.0, vm.write_stats.1, vm.write_stats.2
        );
        assert!(matched > 3000, "parity too low: {} / {}", matched, n);
    }

    fn find_sub(hay: &[u8], needle: &[u8]) -> Option<usize> {
        hay.windows(needle.len()).position(|w| w == needle)
    }

    #[test]
    #[ignore]
    fn metasec_run_from_start() {
        let dir = refs();
        let mut vm = Vm::from_refs(&dir, &so_path()).expect("vm");
        let text = std::fs::read_to_string(dir.join("vm_trace.txt")).expect("trace");
        let mut trace: Vec<(u64, u64, Vec<u64>)> = Vec::new();
        for line in text.lines() {
            let p: Vec<&str> = line.split_whitespace().collect();
            if p.len() >= 35 {
                let ip = u64::from_str_radix(p[0], 16).unwrap_or(0);
                let word = u64::from_str_radix(p[1], 16).unwrap_or(0);
                let slots: Vec<u64> = p[3..35]
                    .iter()
                    .map(|x| u64::from_str_radix(x, 16).unwrap_or(0))
                    .collect();
                trace.push((ip, word, slots));
            }
            if trace.len() >= 12000 {
                break;
            }
        }
        let mut ok = 0;
        let mut first_div = None;
        let mut divs: Vec<(usize, u64, u64, u64, u64)> = Vec::new();
        let mut div_ops: std::collections::HashMap<u8, u32> = std::collections::HashMap::new();
        let mut reached: std::collections::HashSet<u64> = std::collections::HashSet::new();
        let mut had_unsync_div = false;
        let mut prefix_hit: Option<u64> = None;
        for i in 0..trace.len() - 1 {
            let (ip, word, stop) = vm.step(None);
            reached.insert(ip);
            if ip == 0x40533250 {
                prefix_hit = Some(vm.slots[1]);
            }
            let want = &trace[i + 1];
            if ip == trace[i].0 && word == trace[i].1 && vm.slots.to_vec() == want.2 {
                ok += 1;
            } else {
                if first_div.is_none() {
                    first_div = Some((i, ip, trace[i].0, word, trace[i].1, stop.clone()));
                }
                if divs.len() < 30 {
                    divs.push((i, trace[i].0, trace[i].1, ip, word));
                }
                if std::env::var("VM_NORESYNC").is_ok() {
                    had_unsync_div = true;
                    break;
                }
                div_ops.entry((trace[i].1 & 0x3f) as u8).and_modify(|c| *c += 1).or_insert(1);
                vm.slots.copy_from_slice(&want.2);
                vm.mem.write(vm.ctx, 8, want.0);
            }
        }
        eprintln!("from-start ok={} first_div={:?}", ok, first_div);
        if let Some(pv) = prefix_hit {
            let mut want = None;
            for row in trace.iter().skip(1) {
                if row.0 == 0x40533250 {
                    want = Some(row.2[1]);
                    break;
                }
            }
            eprintln!("PREFIX ours={:x} trace={:?} unsync_div={}", pv, want, had_unsync_div);
        }
        eprintln!("reached prefix_store={} master_store={} u64_store={}",
            reached.contains(&0x40533250u64), reached.contains(&0x4053a978u64), reached.contains(&0x40531390u64));
        for d in &divs {
            eprintln!("DIV idx={} tip={:x} tw={:08x} gip={:x} gw={:08x} op={:02x}", d.0, d.1, d.2, d.3, d.4, d.2 & 0x3f);
        }
        eprintln!("div_ops={:?}", div_ops);
    }

    #[test]
    #[ignore]
    fn metasec_derive_standalone() {
        let dir = refs();
        let mut vm = Vm::from_refs(&dir, &so_path()).expect("vm");
        let text = std::fs::read_to_string(dir.join("vm_trace.txt")).expect("trace");
        let mut trace: Vec<(u64, u64, Vec<u64>)> = Vec::new();
        for line in text.lines() {
            let p: Vec<&str> = line.split_whitespace().collect();
            if p.len() >= 35 {
                let ip = u64::from_str_radix(p[0], 16).unwrap_or(0);
                let word = u64::from_str_radix(p[1], 16).unwrap_or(0);
                let slots: Vec<u64> = p[3..35]
                    .iter()
                    .map(|x| u64::from_str_radix(x, 16).unwrap_or(0))
                    .collect();
                trace.push((ip, word, slots));
            }
            if trace.len() >= 2000 {
                break;
            }
        }
        let mut start = None;
        for i in 0..trace.len() {
            if trace[i].0 == 0x40531320 {
                start = Some(i);
                break;
            }
        }
        let start = match start {
            Some(s) => s,
            None => {
                eprintln!("target ip not in first 2000 rows");
                return;
            }
        };
        // replay forced up to start
        for i in 0..start {
            let _ = vm.step(Some(trace[i].0));
            // resync to the traced slots to isolate the segment under test
            if i + 1 < trace.len() {
                vm.slots.copy_from_slice(&trace[i + 1].2);
                vm.mem.write(vm.ctx, 8, trace[i + 1].0);
            }
        }
        let mut ok = 0;
        let mut bad = 0;
        for k in 0..80 {
            let idx = start + k;
            if idx + 1 >= trace.len() {
                break;
            }
            let (ip, word, stop) = vm.step(None);
            let want = &trace[idx + 1];
            let same = vm.slots.to_vec() == want.2;
            if same {
                ok += 1;
            } else {
                bad += 1;
                if bad <= 6 {
                    let diff: Vec<usize> = (0..32).filter(|&j| vm.slots[j] != want.2[j]).collect();
                    eprintln!(
                        "STANDALONE div idx={} ip={:x}/{:x} word={:08x}/{:08x} stop={:?} diff={:?}",
                        idx, ip, trace[idx].0, word, trace[idx].1, stop, diff
                    );
                }
            }
        }
        eprintln!("standalone ok={} bad={}", ok, bad);
    }

    #[test]
    #[ignore]
    fn metasec_full_replay() {
        let dir = refs();
        let mut vm = Vm::from_refs(&dir, &so_path()).expect("vm");
        let text = std::fs::read_to_string(dir.join("vm_trace.txt")).expect("trace");
        let mut ips: Vec<(u64, u64)> = Vec::new();
        for line in text.lines() {
            let p: Vec<&str> = line.split_whitespace().collect();
            if p.len() >= 35 {
                let ip = u64::from_str_radix(p[0], 16).unwrap_or(0);
                let word = u64::from_str_radix(p[1], 16).unwrap_or(0);
                ips.push((ip, word));
            }
        }
        let n = ips.len();
        let mut stops = 0usize;
        for i in 0..n {
            let (_ip, _w, stop) = vm.step(Some(ips[i].0));
            if stop.is_some() {
                stops += 1;
                if stops <= 3 {
                    eprintln!("stop idx={} {:?}", i, stop);
                }
            }
        }
        eprintln!("full replay steps={} stops={}", n, stops);
        let base = 0x402a0000u64;
        let blob = vm.mem.read_bytes(base, 0x10000);
        for name in ["X-Argus", "X-Ladon", "X-Helios", "X-Gorgon", "X-Soter", "X-Medusa", "X-Khronos"] {
            match find_sub(&blob, name.as_bytes()) {
                Some(p) => {
                    let s1 = (p + 500).min(blob.len());
                    let s = String::from_utf8_lossy(&blob[p..s1]).to_string();
                    eprintln!("FOUND {} @ {:x}: {}", name, base + p as u64, s.escape_debug());
                }
                None => eprintln!("MISS {}", name),
            }
        }
    }
}
