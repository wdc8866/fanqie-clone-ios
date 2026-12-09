//! Android bionic `srand`/`rand` (BSD `random`, TYPE_3), zero dependencies.
//!
//! Recovered empirically from live slot20 values (low16=prefix, high16=trailer):
//! bionic seeds the BSD 31-state / separation-3 generator with a *signed* Lehmer
//! expansion of `seed`, discards 310 outputs, and `rand()` returns `random()`
//! (31-bit: `(state[f] += state[r]) as u32 >> 1`).
//!
//! All known samples reproduce exactly (see tests), including cases where the
//! signed-Lehmer and unsigned-wrap variants diverge (round3c A/B, round4).

const DEG: usize = 31;
const SEP: usize = 3;

#[derive(Clone)]
pub struct BionicRand {
    state: [i32; DEG],
    f: usize,
    r: usize,
}

impl BionicRand {
    /// `srand(seed)` + 310-output warm-up, as in bionic `srandom()`.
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
            // bionic seeder uses `cmp ...; csel ..., le` => if x <= 0 add 2^31-1
            if x <= 0 {
                x += 2147483647;
            }
            state[i] = x as i32;
        }
        let mut g = Self { state, f: SEP, r: 0 };
        for _ in 0..(10 * DEG) {
            g.next_raw();
        }
        g
    }

    fn next_raw(&mut self) -> u32 {
        let v = self.state[self.f].wrapping_add(self.state[self.r]);
        self.state[self.f] = v;
        let out = (v as u32) >> 1;
        self.f = (self.f + 1) % DEG;
        self.r = (self.r + 1) % DEG;
        out
    }

    /// `rand()` (0..=0x7fff_ffff).
    pub fn next(&mut self) -> u32 {
        self.next_raw()
    }
}

/// Return draw #`index` (0-based) of `srand(seed)`.
pub fn bionic_rand(seed: u32, index: usize) -> u32 {
    let mut g = BionicRand::new(seed);
    let mut v = 0;
    for _ in 0..=index {
        v = g.next();
    }
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    // (seed, index, expected slot20) — all from live native captures.
    const VECTORS: &[(u32, usize, u32)] = &[
        (1796279131, 1, 0x6F6D_7106),  // pfx_live1 A registerkey (ts+1, first signing)
        (1796279131, 10, 0x6F23_DD30), // pfx_live1 B batch (same session, 2nd signing)
        (1796279831, 1, 0x037B_7248),  // pfx_live2 A
        (1796279831, 10, 0x4090_721D), // pfx_live2 B
        (1796281562, 1, 0x07C1_B1A7),  // round3b A
        (1796282348, 1, 0x5E32_8BE5),  // round3c A (discriminates signed vs wrap)
        (1796282348, 10, 0x2ABE_6A8A), // round3c B
        (1796283159, 1, 0x5EA0_F4E2),  // round4 (discriminates signed vs wrap)
        (1796274011, 10, 0x71A9_08DC), // runL (session seeded 257s before its ts)
    ];

    #[test]
    fn reproduces_all_known_slot20_values() {
        for &(seed, idx, want) in VECTORS {
            assert_eq!(bionic_rand(seed, idx), want, "seed={} idx={}", seed, idx);
        }
    }

    #[test]
    fn output_is_31_bit() {
        let mut g = BionicRand::new(12345);
        for _ in 0..1000 {
            assert!(g.next() <= 0x7fff_ffff);
        }
    }

    #[test]
    fn two_variants_differ_where_expected() {
        // seed 1796282348: signed-Lehmer (correct) vs unsigned-wrap must differ.
        fn wrap_seq(seed: u32) -> u32 {
            let mut x = seed as i64;
            let mut state = [0i32; DEG];
            state[0] = x as i32;
            for i in 1..DEG {
                let hi = x / 127773;
                let lo = x % 127773;
                x = (16807 * lo - 2836 * hi) & 0xffff_ffff;
                state[i] = x as i32;
            }
            let mut g = BionicRand { state, f: SEP, r: 0 };
            for _ in 0..(10 * DEG) {
                g.next_raw();
            }
            g.next()
        }
        assert_ne!(wrap_seq(1796282348), 0x5E32_8BE5);
        assert_eq!(bionic_rand(1796282348, 1), 0x5E32_8BE5);
    }
}
