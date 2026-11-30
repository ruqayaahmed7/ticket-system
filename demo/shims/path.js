export function join(...parts) {
  const out = [];
  for (const seg of parts.join('/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop(); else out.push(seg);
  }
  return '/' + out.join('/');
}
export const resolve = join;
export function basename(p) { return p.split('/').pop(); }
export default { join, resolve, basename };
