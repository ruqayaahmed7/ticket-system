// Minimal Express-compatible router so the real src/app.js runs unchanged in the browser.
function compile(path, end) {
  if (path === '*') return { re: /^.*$/, keys: [] };
  const keys = [];
  const src = path
    .replace(/\/:(\w+)(\(([^)]+)\))?/g, (m, k, _g, r) => { keys.push(k); return '/(' + (r || '[^/]+') + ')'; })
    .replace(/\*/g, '.*');
  return { re: new RegExp('^' + src + (end ? '/?$' : '(?=/|$)')), keys };
}
function makeRouter() {
  const layers = [];
  const add = (method, path, fns, end) => {
    const { re, keys } = compile(path, end);
    for (const fn of fns.flat()) layers.push({ method, path, re, keys, fn, mount: !end });
  };
  const router = {
    use(path, ...fns) {
      if (typeof path !== 'string') { fns.unshift(path); path = '/'; }
      add(null, path === '/' ? '' : path, fns, false);
      return router;
    },
    get: (p, ...f) => (add('GET', p, f, true), router),
    post: (p, ...f) => (add('POST', p, f, true), router),
    put: (p, ...f) => (add('PUT', p, f, true), router),
    delete: (p, ...f) => (add('DELETE', p, f, true), router),
    disable() {}, set() {},
    handle(req, res, done) {
      let i = 0;
      const baseUrl = req.baseUrl || '';
      const fullPath = req.path;
      const next = err => {
        if (res.finished) return;
        const layer = layers[i++];
        if (!layer) { req.baseUrl = baseUrl; req.path = fullPath; return done(err); }
        if (layer.method && layer.method !== req.method) return next(err);
        const m = layer.mount
          ? (layer.path === '' ? [''] : fullPath.match(layer.re))
          : fullPath.match(layer.re);
        if (!m) return next(err);
        const isErrHandler = layer.fn.length === 4;
        if (err ? !isErrHandler : isErrHandler) return next(err);
        if (!layer.mount) {
          req.params = {};
          layer.keys.forEach((k, j) => { req.params[k] = decodeURIComponent(m[j + 1]); });
        }
        req.baseUrl = baseUrl;
        req.path = fullPath;
        const call = () => {
          if (layer.mount && layer.path) {
            const sub = fullPath.slice(m[0].length) || '/';
            req.baseUrl = baseUrl + m[0];
            req.path = sub;
          }
          if (layer.fn.handle) {
            return layer.fn.handle(req, res, e => { req.baseUrl = baseUrl; req.path = fullPath; next(e); });
          }
          return err ? layer.fn(err, req, res, next) : layer.fn(req, res, next);
        };
        try { call(); } catch (e) { next(e); }
      };
      next();
    },
  };
  return router;
}
function express() { return makeRouter(); }
express.Router = makeRouter;
express.json = () => (req, res, next) => next();
express.static = () => (req, res, next) => next();
module.exports = express;
