// SHA-256 of a plain ASCII string, as lowercase hex (Zepp OS offers none).
const primes = []
for (let n = 2; primes.length < 64; n++) if (primes.every((p) => n % p)) primes.push(n)
const frac = (x) => ((x - Math.floor(x)) * 4294967296) | 0
const K = primes.map((p) => frac(Math.cbrt(p)))
const START = primes.slice(0, 8).map((p) => frac(Math.sqrt(p)))
const rot = (x, n) => (x >>> n) | (x << (32 - n))

export function sha256(text) {
  const blocks = ((text.length + 8) >> 6) + 1
  const words = new Array(blocks * 16).fill(0)
  for (let i = 0; i < text.length; i++) words[i >> 2] |= text.charCodeAt(i) << (24 - (i % 4) * 8)
  words[text.length >> 2] |= 128 << (24 - (text.length % 4) * 8)
  words[words.length - 1] = text.length * 8
  const h = START.slice()
  for (let b = 0; b < blocks; b++) {
    const w = words.slice(b * 16, b * 16 + 16)
    let v = h.slice()
    for (let i = 0; i < 64; i++) {
      if (i > 15) {
        const x = w[i - 15], y = w[i - 2]
        w[i] = (w[i - 16] + (rot(x, 7) ^ rot(x, 18) ^ (x >>> 3)) + w[i - 7] + (rot(y, 17) ^ rot(y, 19) ^ (y >>> 10))) | 0
      }
      const e = v[4], a = v[0]
      const t = (v[7] + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & v[5]) ^ (~e & v[6])) + K[i] + w[i]) | 0
      const u = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & v[1]) ^ (a & v[2]) ^ (v[1] & v[2]))) | 0
      v = [(t + u) | 0, a, v[1], v[2], (v[3] + t) | 0, e, v[5], v[6]]
    }
    for (let i = 0; i < 8; i++) h[i] = (h[i] + v[i]) | 0
  }
  return h.map((x) => ('0000000' + (x >>> 0).toString(16)).slice(-8)).join('')
}
