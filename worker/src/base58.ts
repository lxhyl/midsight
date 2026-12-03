// Solana addresses: base58 (Bitcoin alphabet) text of a 32-byte public key.
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const INDEX = new Int8Array(128).fill(-1);
for (let i = 0; i < ALPHABET.length; i++) INDEX[ALPHABET.charCodeAt(i)] = i;

/** Decodes base58, or returns null for anything that is not base58. */
export function decode(s: string): Uint8Array | null {
  if (s.length === 0) return null;
  let zeros = 0;
  while (zeros < s.length && s[zeros] === "1") zeros++;
  const size = Math.floor(((s.length - zeros) * 733) / 1000) + 1;
  const buf = new Uint8Array(size);
  for (let i = zeros; i < s.length; i++) {
    const code = s.charCodeAt(i);
    const c = code < 128 ? INDEX[code] : -1;
    if (c < 0) return null;
    let carry = c;
    for (let j = size - 1; j >= 0; j--) {
      carry += 58 * buf[j];
      buf[j] = carry & 0xff;
      carry >>= 8;
    }
    if (carry !== 0) return null;
  }
  let k = 0;
  while (k < size && buf[k] === 0) k++;
  const out = new Uint8Array(zeros + size - k);
  out.set(buf.subarray(k), zeros);
  return out;
}

/** Reports whether s is exactly a Solana address. */
export function isAddress(s: unknown): s is string {
  return typeof s === "string" && s.length >= 32 && s.length <= 44 && decode(s)?.length === 32;
}
