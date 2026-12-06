import crypto from "node:crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/**
 * Decodes an uppercase RFC 4648 Base32 secret (matching StaffTotp.cs).
 */
export function decodeBase32(input) {
  const cleaned = input.replace(/[\s=-]/g, "").toUpperCase();
  const bytes = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of cleaned) {
    const val = BASE32_ALPHABET.indexOf(ch);
    if (val < 0) {
      throw new Error(`Invalid Base32 character in TOTP secret: '${ch}'`);
    }
    buffer = (buffer << 5) | val;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

/**
 * Computes a 6-digit RFC 6238 TOTP code (HMAC-SHA1, 30-second step) for a given integer time step.
 */
export function generateTotpForStep(base32Secret, step) {
  const key = decodeBase32(base32Secret);
  const counter = Buffer.alloc(8);
  counter.writeBigInt64BE(BigInt(step), 0);
  const hmac = crypto.createHmac("sha1", key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

export function currentTotpStep(nowMs = Date.now()) {
  return Math.floor(nowMs / 1000 / 30);
}

/**
 * Returns the next valid TOTP code accepted by StaffTotp (+/- 1 step clock skew, strictly increasing
 * replay protection) while waiting only if the requested step is more than 1 step ahead of wall clock.
 */
export async function nextTotpCode(base32Secret, lastUsedStep = -1) {
  let nowStep = currentTotpStep();
  let targetStep = Math.max(nowStep, lastUsedStep + 1);
  while (targetStep > nowStep + 1) {
    const nextWindowMs = (nowStep + 1) * 30 * 1000 - Date.now() + 150;
    await new Promise((resolve) => setTimeout(resolve, Math.max(100, Math.min(nextWindowMs, 5000))));
    nowStep = currentTotpStep();
  }
  const code = generateTotpForStep(base32Secret, targetStep);
  return { code, step: targetStep };
}
