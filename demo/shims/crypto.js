// Demo-only crypto: sha256-based stand-in for scrypt (no real secrets in the demo).
import { sha256 } from 'js-sha256';
import { Buffer } from 'buffer';
export function randomBytes(n) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  return Buffer.from(a);
}
export function scryptSync(pw, salt, len) {
  let h = sha256(`${salt}:${pw}`);
  for (let i = 0; i < 50; i++) h = sha256(h);
  let hex = '';
  while (hex.length < len * 2) hex += h;
  return Buffer.from(hex.slice(0, len * 2), 'hex');
}
export function timingSafeEqual(a, b) { return a.length === b.length && Buffer.compare(a, b) === 0; }
export default { randomBytes, scryptSync, timingSafeEqual };
