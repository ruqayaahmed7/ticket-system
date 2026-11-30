// Builds the static GitHub Pages demo into ./docs from the real project in ../helpdesk.
//   node build.js
const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, '..', 'docs');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'vendor'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'templates'), { recursive: true });
const S = p => path.join(__dirname, 'shims', p);

// 1) Server code + shims -> one browser bundle
esbuild.buildSync({
  entryPoints: [path.join(__dirname, 'main.js')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome100', 'firefox100', 'safari15'],
  outfile: path.join(OUT, 'demo.bundle.js'),
  minify: true,
  inject: [S('inject.js')],
  define: { __dirname: '"/srv/src"' },
  alias: {
    'node:sqlite': S('sqlite.js'), express: S('express.js'), fs: S('fs.js'), path: S('path.js'),
    crypto: S('crypto.js'), zlib: S('zlib.js'),
  },
  logLevel: 'warning',
});

// 2) Frontend: same files as the real app, with small demo hooks
let js = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const patch = (from, to) => {
  if (!js.includes(from)) throw new Error('patch target not found: ' + from.slice(0, 60));
  js = js.replace(from, to);
};
patch("href: '/templates/users-template.xlsx'", "href: 'templates/users-template.xlsx'");
patch("if (!location.hash) location.hash = '#/' + defaultRoute();", "location.hash = '#/' + defaultRoute();");
// quick-login buttons under the login form
patch(
  "el('p', { class: 'muted small' }, 'سجّل دخولك لفتح تكت أو متابعة تكتاتك'), form))));",
  `el('p', { class: 'muted small' }, 'سجّل دخولك لفتح تكت أو متابعة تكتاتك'), form),
    window.HD_DEMO ? el('div', { class: 'card demo-login' },
      el('h2', null, 'جرّب النظام بدور معيّن'),
      el('p', { class: 'muted small' }, 'نسخة عرض ببيانات وهمية. اختر دور وادخل بضغطة وحدة:'),
      el('div', { class: 'demo-roles' }, HD_DEMO.accounts.map(a => el('button', { type: 'button', onclick: () => {
        u.value = a.username; p.value = a.password; form.requestSubmit();
      } }, el('strong', null, a.label), el('span', { class: 'muted small' }, a.hint)))),
      el('p', { class: 'muted small' }, 'الباسورد لكل الحسابات: ', el('span', { class: 'code' }, HD_DEMO.accounts[0].password))) : null)));`);
// demo banner on every page
patch(
  "    el('div', { class: 'main' },",
  `    el('div', { class: 'main' },
      window.HD_DEMO ? el('div', { class: 'demo-banner' },
        el('span', null, 'نسخة عرض — كل الأسماء والبيانات وهمية، وتنحفظ بمتصفحك فقط.'),
        el('span', { class: 'row' },
          el('button', { onclick: async () => { await POST('/api/logout'); S.user = null; S.meta = null; location.hash = ''; render(); } }, 'تبديل الدور'),
          el('button', { onclick: () => HD_DEMO.reset() }, 'إرجاع البيانات للبداية'))) : null,`);
fs.writeFileSync(path.join(OUT, 'app.js'), js);

const css = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8') + `
/* ---- demo only */
.demo-banner { display: flex; justify-content: space-between; align-items: center; gap: 1rem; flex-wrap: wrap;
  background: #fef3e2; color: #7a3d06; border-bottom: 1px solid #f5d9b0; padding: .45rem 1.5rem; font-size: .88rem; }
.demo-banner button { padding: .25rem .7rem; font-size: .85rem; }
.login { max-width: 460px; }
.demo-login { margin-top: 1rem; }
.demo-roles { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: .5rem; margin: .5rem 0 .75rem; }
.demo-roles button { flex-direction: column; align-items: flex-start; gap: .15rem; padding: .6rem .75rem; white-space: normal; text-align: right; }
.demo-roles button:hover { border-color: var(--accent); background: var(--accent-soft); }
`;
fs.writeFileSync(path.join(OUT, 'style.css'), css);

fs.writeFileSync(path.join(OUT, 'index.html'), `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Helpdesk Ticket System — Demo</title>
  <meta name="description" content="Arabic helpdesk ticketing system (employee, helpdesk, SOC, NOC, admin) — live demo with fictional data.">
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <div id="app"><div class="boot">جاري تشغيل نسخة العرض...</div></div>
  <div id="toasts" aria-live="polite"></div>
  <noscript>هذه الصفحة تحتاج JavaScript.</noscript>
  <script src="vendor/sql-wasm.js"></script>
  <script src="demo.bundle.js"></script>
</body>
</html>
`);

for (const f of ['sql-wasm.js', 'sql-wasm.wasm']) {
  fs.copyFileSync(path.join(__dirname, 'node_modules', 'sql.js', 'dist', f), path.join(OUT, 'vendor', f));
}
fs.copyFileSync(path.join(ROOT, 'public', 'templates', 'users-template.xlsx'), path.join(OUT, 'templates', 'users-template.xlsx'));
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
const size = f => (fs.statSync(path.join(OUT, f)).size / 1024).toFixed(0) + ' KB';
console.log('built docs/:', ['demo.bundle.js', 'app.js', 'vendor/sql-wasm.wasm'].map(f => `${f} ${size(f)}`).join(', '));
