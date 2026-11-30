// Portfolio demo entry point.
// Boots SQLite (WebAssembly) in the browser, runs the REAL server code (src/app.js) on it,
// and routes the frontend's /api/... calls to it instead of the network.
const STORE_KEY = 'helpdesk-demo-db-v1';
const SID_KEY = 'helpdesk-demo-sid';
const ACC_KEY = 'helpdesk-demo-accounts';

const b64encode = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };
const b64decode = str => Uint8Array.from(atob(str), c => c.charCodeAt(0));
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage full or blocked: demo keeps working in memory */ } },
  del: k => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

async function boot() {
  const SQL = await globalThis.initSqlJs({ locateFile: f => 'vendor/' + f });
  const saved = store.get(STORE_KEY);
  let fresh = !saved;
  try {
    globalThis.__HD_SQL_DB = saved ? new SQL.Database(b64decode(saved)) : new SQL.Database();
  } catch {
    globalThis.__HD_SQL_DB = new SQL.Database(); fresh = true;
  }
  const db = globalThis.__HD_SQL_DB;

  // Loading the real modules creates the schema and default data exactly like the server does.
  const app = require('../src/app');
  const { q, now } = require('../src/db');
  const auth = require('../src/auth');
  const { runJobs } = require('../src/tickets');
  const { seedDemo, DEMO_PASSWORD } = require('./seed');

  let accounts = JSON.parse(store.get(ACC_KEY) || 'null');
  if (fresh || !accounts) {
    if (!q.get(`SELECT id FROM users WHERE username = 'admin'`)) {
      q.run(`INSERT INTO users(username, full_name, password_hash, role, must_change_password, created_at)
        VALUES ('admin', 'مدير النظام', ?, 'admin', 0, ?)`, auth.hashPassword(DEMO_PASSWORD), now());
    }
    const a = seedDemo();
    accounts = [
      { label: 'موظف', hint: 'يفتح تكت ويتابعه', username: a.employee },
      { label: 'هيلب ديسك', hint: 'يستلم ويحل ويحوّل', username: a.helpdesk },
      { label: 'SOC', hint: 'تكتات أمن المعلومات', username: a.soc },
      { label: 'NOC', hint: 'تكتات الشبكات', username: a.noc },
      { label: 'أدمن', hint: 'الإحصاء والإدارة', username: 'admin' },
    ].map(x => ({ ...x, password: DEMO_PASSWORD }));
    store.set(ACC_KEY, JSON.stringify(accounts));
    store.del(SID_KEY);
  }
  try { runJobs(); } catch (e) { console.warn(e); }
  setInterval(() => { try { runJobs(); persist(); } catch (e) { console.warn(e); } }, 5 * 60 * 1000);

  function persist() {
    if (!globalThis.__HD_DIRTY) return;
    globalThis.__HD_DIRTY = false;
    store.set(STORE_KEY, b64encode(db.export()));
    db.exec('PRAGMA foreign_keys = ON;');
  }
  persist(); globalThis.__HD_DIRTY = true; persist();

  // ---- the "network": a request/response pair handed to the real Express-style app
  const files = require('fs').__files;
  function handle(method, path, search, headers, body) {
    return new Promise(resolve => {
      const sid = store.get(SID_KEY);
      const h = {};
      for (const [k, v] of Object.entries(headers || {})) h[k.toLowerCase()] = v;
      if (sid) h.cookie = `sid=${sid}`;
      let parsed = {};
      if (typeof body === 'string' && body) { try { parsed = JSON.parse(body); } catch { parsed = {}; } }
      const req = {
        method, path, originalUrl: path + search, url: path + search, baseUrl: '',
        query: Object.fromEntries(new URLSearchParams(search)), params: {}, body: parsed,
        headers: h, ip: '127.0.0.1', get: name => h[String(name).toLowerCase()],
      };
      const res = {
        statusCode: 200, headersOut: { 'content-type': 'application/json; charset=utf-8' }, headersSent: false, finished: false,
        status(c) { this.statusCode = c; return this; },
        setHeader(k, v) { this.headersOut[k.toLowerCase()] = v; },
        json(o) { this.headersOut['content-type'] = 'application/json; charset=utf-8'; this.end(JSON.stringify(o)); },
        send(s) { if (!this.headersOut['content-type'] || this.headersOut['content-type'].startsWith('application/json')) this.headersOut['content-type'] = 'text/plain; charset=utf-8'; this.end(s); },
        sendFile(p) { const data = files.get(p); if (!data) { this.statusCode = 404; return this.end(''); } this.end(new Blob([data], { type: this.headersOut['content-type'] })); },
        end(payload) {
          if (this.finished) return;
          this.finished = true; this.headersSent = true;
          const cookie = this.headersOut['set-cookie'];
          if (cookie) {
            const m = /sid=([^;]*)/.exec(cookie);
            if (m && m[1] && !/Max-Age=0/.test(cookie)) store.set(SID_KEY, m[1]); else store.del(SID_KEY);
          }
          if (method !== 'GET') persist();
          const outHeaders = { ...this.headersOut }; delete outHeaders['set-cookie'];
          resolve(new Response(payload ?? '', { status: this.statusCode, headers: outHeaders }));
        },
      };
      try {
        app.handle(req, res, err => {
          if (res.finished) return;
          if (err) { console.error(err); res.status(500).json({ error: 'خطأ بالسيرفر' }); } else res.status(404).json({ error: 'غير موجود' });
        });
      } catch (e) { console.error(e); if (!res.finished) res.status(500).json({ error: 'خطأ بالسيرفر' }); }
    });
  }

  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const raw = typeof input === 'string' ? input : input.url;
    const u = new URL(raw, location.href);
    const i = u.pathname.indexOf('/api/');
    if (i < 0) return realFetch(input, init);
    // Small delay so the UI behaves like it talks to a real server.
    await new Promise(r => setTimeout(r, 60));
    return handle((init.method || 'GET').toUpperCase(), u.pathname.slice(i), u.search, init.headers, init.body);
  };

  // Links and images that point at /api/... (CSV export, attachments) don't go through fetch: route them too.
  document.addEventListener('click', async e => {
    const a = e.target.closest && e.target.closest('a[href*="/api/"]');
    if (!a) return;
    e.preventDefault();
    const r = await window.fetch(a.getAttribute('href'));
    const blob = await r.blob();
    const disp = r.headers.get('content-disposition') || '';
    const name = (/filename="?([^";]+)"?/.exec(disp) || [])[1];
    const url = URL.createObjectURL(blob);
    if (name) { const d = document.createElement('a'); d.href = url; d.download = name; document.body.append(d); d.click(); d.remove(); }
    else window.open(url, '_blank');
  }, true);
  new MutationObserver(() => {
    for (const img of document.querySelectorAll('img[src*="/api/attachments/"]:not([data-demo])')) {
      img.dataset.demo = '1';
      window.fetch(img.getAttribute('src')).then(r => r.blob()).then(b => { img.src = URL.createObjectURL(b); });
    }
  }).observe(document.documentElement, { childList: true, subtree: true });

  // Demo helpers used by the patched frontend (quick-login buttons + banner).
  window.HD_DEMO = {
    accounts,
    reset() { store.del(STORE_KEY); store.del(SID_KEY); store.del(ACC_KEY); location.hash = ''; location.reload(); },
  };

  const s = document.createElement('script');
  s.src = 'app.js';
  document.body.append(s);
}

boot().catch(err => {
  console.error(err);
  document.getElementById('app').textContent = 'تعذر تشغيل نسخة العرض بهذا المتصفح. جرّب Chrome أو Edge أو Firefox حديث.';
});
