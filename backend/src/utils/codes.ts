import crypto from 'node:crypto';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
/** 10 random bytes = 80 bits, rendered as 16 base32 characters. Unrelated to the accession number. */
export function randomQrCode(): string {
  const bytes = crypto.randomBytes(10);
  let bits = 0, value = 0, out = '';
  for (const b of bytes) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  return out;
}
export const QR_CODE_RE = /^[a-z2-7]{16}$/;
export const ACCESSION_RE = /^[A-Z]{2,6}-\d{4}-\d{6}$/;
