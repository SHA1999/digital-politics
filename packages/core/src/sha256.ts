/** Synchronous SHA-256 (FIPS 180-4), so the audit chain is identical in browser, worker and server. */
const K = new Uint32Array(64);
{ let n = 0; for (let i = 2; n < 64; i++) { let p = true; for (let j = 2; j * j <= i; j++) if (i % j === 0) { p = false; break; } if (p) { const c = Math.cbrt(i); K[n++] = ((c - Math.floor(c)) * 2 ** 32) | 0; } } }
const r = (x: number, n: number) => (x >>> n) | (x << (32 - n));
export function sha256(s: string): string {
  const m = new TextEncoder().encode(s), L = ((m.length + 9 + 63) >> 6) << 6, b = new Uint8Array(L); b.set(m); b[m.length] = 0x80;
  const v = new DataView(b.buffer); v.setUint32(L - 8, Math.floor((m.length * 8) / 2 ** 32)); v.setUint32(L - 4, (m.length * 8) >>> 0);
  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19], w = new Int32Array(64);
  for (let o = 0; o < L; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = v.getInt32(o + i * 4);
    for (let i = 16; i < 64; i++) { const a = w[i - 15], c = w[i - 2]; w[i] = (w[i - 16] + (r(a, 7) ^ r(a, 18) ^ (a >>> 3)) + w[i - 7] + (r(c, 17) ^ r(c, 19) ^ (c >>> 10))) | 0; }
    let [a, c, d, e, f, g, i2, j] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (j + (r(f, 6) ^ r(f, 11) ^ r(f, 25)) + ((f & g) ^ (~f & i2)) + K[i] + w[i]) | 0, t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & c) ^ (a & d) ^ (c & d))) | 0;
      j = i2; i2 = g; g = f; f = (e + t1) | 0; e = d; d = c; c = a; a = (t1 + t2) | 0;
    }
    [a, c, d, e, f, g, i2, j].forEach((x, i) => (h[i] = (h[i] + x) | 0));
  }
  return h.map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
}
