// In-memory file store (attachments live here during the demo session).
const files = new Map();
export const __files = files;
export function mkdirSync() {}
export function existsSync(p) { return files.has(p); }
export function writeFileSync(p, data) { files.set(p, data); }
export function readFileSync(p) { return files.get(p); }
export default { mkdirSync, existsSync, writeFileSync, readFileSync, __files };
