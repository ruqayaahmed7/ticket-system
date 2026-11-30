import { inflateRaw } from 'pako';
import { Buffer } from 'buffer';
export function inflateRawSync(buf) { return Buffer.from(inflateRaw(buf)); }
export default { inflateRawSync };
