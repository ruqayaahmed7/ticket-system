'use strict';
/* Helpdesk frontend — vanilla JS, no build step. All untrusted text is inserted with textContent. */

const $app = document.getElementById('app');
const S = { user: null, meta: null, counts: {}, notif: { unread: 0, items: [] }, gen: 0 };

/* ------------------------------------------------------------------ helpers */
// replaceChildren() does not flatten arrays; this does.
function put(node, ...kids) {
  node.replaceChildren(...kids.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false));
}
function el(tag, props, ...kids) {
  const e = document.createElement(tag);
  let value;
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'value') value = v;
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const k of kids.flat(Infinity)) {
    if (k === null || k === undefined || k === false) continue;
    e.append(k instanceof Node ? k : String(k));
  }
  if (value !== undefined) e.value = value;
  return e;
}
const p2 = n => String(n).padStart(2, '0');
function fmt(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
function ago(iso) {
  if (!iso) return '';
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (m < 1) return 'الآن';
  if (m < 60) return `قبل ${m} دقيقة`;
  const h = Math.round(m / 60);
  if (h < 24) return `قبل ${h} ساعة`;
  return `قبل ${Math.round(h / 24)} يوم`;
}
const dur = (min) => {
  if (min === null || min === undefined) return '—';
  if (min < 60) return `${Math.round(min)} دقيقة`;
  if (min < 1440) return `${(min / 60).toFixed(1)} ساعة`;
  return `${(min / 1440).toFixed(1)} يوم`;
};
const today = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
const dateStr = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;

function toast(msg, err) {
  const t = el('div', { class: 'toast' + (err ? ' err' : '') }, msg);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), err ? 6000 : 3500);
}

class ApiError extends Error {}
async function api(method, url, body) {
  let r;
  try { r = await fetch(url, {
    method, credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'helpdesk' },
    body: body ? JSON.stringify(body) : undefined,
  }); } catch {
    throw new ApiError('ما كدرت أوصل للسيرفر. تأكد إن نافذة npm start بعدها شغّالة على الحاسبة المضيفة، وإن الشبكة متصلة.');
  }
  let data = null;
  try { data = await r.json(); } catch { /* not json */ }
  if (r.status === 401 && url !== '/api/login') {
    S.user = null; render();
    throw new ApiError('انتهت الجلسة، سجّل الدخول');
  }
  if (r.status === 403 && data && data.must_change_password) {
    S.user.must_change_password = 1; render();
  }
  if (!r.ok) {
    const e = new ApiError((data && data.error) || 'حدث خطأ');
    e.status = r.status; e.data = data;
    throw e;
  }
  return data;
}
const GET = u => api('GET', u);
const POST = (u, b) => api('POST', u, b || {});
const PUT = (u, b) => api('PUT', u, b || {});
const DEL = u => api('DELETE', u);
const qs = o => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v !== null && v !== undefined)).toString();

// Run an async action with error toast; disables the button while running.
async function run(btn, fn) {
  if (btn) btn.disabled = true;
  try { return await fn(); } catch (e) { toast(e.message, true); return undefined; } finally { if (btn) btn.disabled = false; }
}

const isStaff = () => S.user && S.user.role !== 'employee';
const isAdmin = () => S.user && S.user.role === 'admin';
const TYPES = () => S.meta.types;
const statusBadge = s => el('span', { class: `badge s-${s}` }, S.meta.statuses[s] || s);
const prioBadge = p => el('span', { class: `badge p-${p}` }, S.meta.priorities[p] || p);
const ROLE_AR = { employee: 'موظف', agent: 'هيلب ديسك', admin: 'أدمن' };

/* ------------------------------------------------------------------ modal */
function modal(title, body, actions) {
  return new Promise(resolve => {
    const close = v => { ov.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = e => { if (e.key === 'Escape') close(null); };
    const btns = (actions || [{ label: 'إغلاق' }]).map(a => {
      const b = el('button', { class: a.class || '', type: 'button' }, a.label);
      b.addEventListener('click', async () => {
        if (!a.onClick) return close(a.value ?? null);
        const r = await run(b, a.onClick);
        if (r !== undefined && r !== false) close(r);
      });
      return b;
    });
    const ov = el('div', { class: 'overlay', onclick: e => { if (e.target === ov) close(null); } },
      el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' }, el('h2', null, title), body, el('div', { class: 'actions' }, btns)));
    document.body.append(ov);
    document.addEventListener('keydown', onKey);
    const f = ov.querySelector('input, textarea, select');
    if (f) f.focus();
  });
}
async function promptNote(title, label, { required = true, okLabel = 'حفظ', okClass = 'primary', extra } = {}) {
  const ta = el('textarea', { placeholder: label });
  const body = el('div', null, extra || null, el('div', { class: 'field' }, el('label', null, label), ta));
  return modal(title, body, [
    { label: okLabel, class: okClass, onClick: async () => {
      const v = ta.value.trim();
      if (required && !v) { toast('هذا الحقل مطلوب', true); return false; }
      return { note: v };
    } },
    { label: 'إلغاء' },
  ]);
}
function showSecret(title, rows) {
  return modal(title, el('div', null,
    el('div', { class: 'alert warn' }, 'انسخ الباسورد هسه وسلّمه للموظف — ما راح يظهر مرة ثانية. النظام يطلب تغييره بأول دخول.'),
    el('dl', { class: 'kv' }, rows.map(([k, v]) => [el('dt', null, k), el('dd', null, el('span', { class: 'code' }, v))]))));
}
function download(name, text, type = 'text/csv;charset=utf-8') {
  const a = el('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a); a.click(); a.remove();
}
async function readFile(file, asText) {
  if (asText) {
    // Excel may save CSV as UTF-8 or as Arabic Windows-1256 — try UTF-8 strictly, then fall back.
    const buf = await file.arrayBuffer();
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1256').decode(buf); }
  }
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result); r.onerror = rej;
    r.readAsDataURL(file);
  });
}
const FILE_ACCEPT = '.xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv';
async function uploadBody(file) {
  if (/\.xlsx$/i.test(file.name)) return { xlsx: await readFile(file) };
  if (/\.xls$/i.test(file.name)) throw new Error('صيغة .xls القديمة غير مدعومة — احفظ الملف بصيغة .xlsx');
  return { csv: await readFile(file, true) };
}
const ALLOWED = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf'];
async function uploadFiles(ticketId, files) {
  for (const f of files) {
    if (!ALLOWED.includes(f.type)) { toast(`${f.name}: نوع غير مسموح (صور أو PDF)`, true); continue; }
    if (f.size > 5 * 1024 * 1024) { toast(`${f.name}: أكبر من 5 ميغا`, true); continue; }
    const data = await readFile(f);
    await POST(`/api/tickets/${ticketId}/attachments`, { name: f.name, mime: f.type, data });
  }
}

/* ------------------------------------------------------------------ routing */
function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const [path, query] = h.split('?');
  return { parts: path.split('/').filter(Boolean).map(decodeURIComponent), params: new URLSearchParams(query || '') };
}
const go = h => { location.hash = h; };
function defaultRoute() {
  return S.user.role === 'employee' ? 'my' : S.user.role === 'agent' ? 'queue' : 'dashboard';
}

function navItems() {
  const r = S.user.role;
  const c = S.counts;
  if (r === 'employee') {
    return [
      ['new', 'تكت جديد'],
      ['my', 'تكتاتي', c.action || null],
      ['profile', 'حسابي'],
    ];
  }
  const items = [];
  const teams = (S.meta && S.meta.teams) || [];
  if (r === 'admin') items.push(['dashboard', 'لوحة الإحصاء']);
  items.push(['queue', 'الطابور', c.queue || null], ['mine', 'فولدري', c.mine_open || null]);
  if (r === 'admin') {
    items.push('فولدرات الفرق', ...teams.map(t => [`team/${t.id}`, `فولدر ${t.name}`]), ['agents', 'فولدرات الموظفين']);
  } else if (S.user.team_id) {
    items.push([`team/${S.user.team_id}`, `فولدر ${S.user.team_name || 'الفريق'}`]);
  }
  items.push(['all', 'كل التكتات'], ['employee', 'سجل موظف']);
  if (r === 'admin') items.push('الإدارة', ['users', 'المستخدمين'], ['structure', 'الأقسام والفرق والتصنيفات'], ['settings', 'الإعدادات']);
  items.push(['profile', 'حسابي']);
  return items;
}

const VIEWS = {
  new: { title: 'تكت جديد', fn: viewNewTicket },
  my: { title: 'تكتاتي', fn: v => viewList(v, 'requested') },
  queue: { title: 'الطابور', fn: v => viewList(v, 'queue'), staff: true },
  mine: { title: 'فولدري', fn: v => viewList(v, 'mine'), staff: true },
  all: { title: 'كل التكتات', fn: v => viewList(v, 'all'), staff: true },
  ticket: { title: 'تفاصيل التكت', fn: viewTicket },
  team: { title: 'فولدر الفريق', fn: v => viewList(v, 'team'), staff: true },
  employee: { title: 'سجل موظف', fn: viewEmployee, staff: true },
  dashboard: { title: 'لوحة الإحصاء', fn: viewDashboard, admin: true },
  agents: { title: 'فولدرات الموظفين', fn: viewAgents, admin: true },
  users: { title: 'المستخدمين', fn: viewUsers, admin: true },
  structure: { title: 'الأقسام والفرق والتصنيفات', fn: viewStructure, admin: true },
  settings: { title: 'الإعدادات', fn: viewSettings, admin: true },
  profile: { title: 'حسابي', fn: viewProfile },
};

let navEl, bellEl;
async function render() {
  const gen = ++S.gen;
  if (!S.user) return renderLogin();
  if (S.user.must_change_password) return renderForcePassword();
  if (!S.meta) S.meta = await GET('/api/meta');

  const route = parseHash();
  let key = route.parts[0] || defaultRoute();
  let view = VIEWS[key];
  if (!view || (view.staff && !isStaff()) || (view.admin && !isAdmin())) { key = defaultRoute(); view = VIEWS[key]; }

  const content = el('div', { class: 'content' });
  navEl = el('nav', { class: 'nav' });
  bellEl = el('div', { class: 'bell' });
  const titleEl = el('strong', null, view.title);
  put($app, el('div', { class: 'shell' },
    el('aside', { class: 'side' },
      el('div', { class: 'brand' }, 'نظام الهيلب ديسك', el('small', null, `${S.user.full_name} — ${ROLE_AR[S.user.role]}`)), navEl),
    el('div', { class: 'main' },
      window.HD_DEMO ? el('div', { class: 'demo-banner' },
        el('span', null, 'نسخة عرض — كل الأسماء والبيانات وهمية، وتنحفظ بمتصفحك فقط.'),
        el('span', { class: 'row' },
          el('button', { onclick: async () => { await POST('/api/logout'); S.user = null; S.meta = null; location.hash = ''; render(); } }, 'تبديل الدور'),
          el('button', { onclick: () => HD_DEMO.reset() }, 'إرجاع البيانات للبداية'))) : null,
      el('header', { class: 'top' }, titleEl,
        el('div', { class: 'who' }, bellEl,
          el('button', { onclick: async () => { await POST('/api/logout'); S.user = null; S.meta = null; render(); } }, 'خروج'))),
      content)));
  drawNav(key === 'team' ? `team/${route.parts[1]}` : key);
  drawBell();
  refreshBadges();
  try {
    await view.fn({ root: content, route, gen, setTitle: t => { titleEl.textContent = t; } });
  } catch (e) {
    if (gen === S.gen && !(e instanceof ApiError && e.status === 401)) {
      put(content, el('div', { class: 'alert warn' }, e.message));
    }
  }
}
function drawNav(active) {
  if (!navEl) return;
  put(navEl, ...navItems().map(it => typeof it === 'string'
    ? el('div', { class: 'nav-group' }, it)
    : el('a', { href: '#/' + it[0], class: it[0] === active ? 'active' : '' }, el('span', null, it[1]),
      it[2] ? el('span', { class: 'count' }, it[2]) : null)));
}
function drawBell() {
  if (!bellEl) return;
  const btn = el('button', { 'aria-label': 'الإشعارات', onclick: toggleNotif }, 'الإشعارات',
    S.notif.unread ? el('span', { class: 'dot' }, S.notif.unread) : null);
  put(bellEl, btn);
}
let notifOpen = null;
async function toggleNotif() {
  if (notifOpen) { notifOpen.remove(); notifOpen = null; return; }
  const items = S.notif.items;
  notifOpen = el('div', { class: 'dropdown' },
    items.length ? items.map(n => el('a', {
      class: 'item' + (n.is_read ? '' : ' unread'), href: n.ticket_id ? `#/ticket/${n.ticket_id}` : '#',
      onclick: () => { notifOpen && notifOpen.remove(); notifOpen = null; },
    }, el('div', null, n.message), el('div', { class: 'muted small' }, ago(n.created_at))))
      : el('div', { class: 'item muted' }, 'لا توجد إشعارات'));
  document.querySelector('.main').append(notifOpen);
  if (S.notif.unread) { await POST('/api/notifications/read'); S.notif.unread = 0; drawBell(); }
}
async function refreshBadges() {
  try {
    const [n, c] = await Promise.all([GET('/api/notifications'), GET('/api/tickets/counts')]);
    const prevTop = S.notif.items[0] && S.notif.items[0].id;
    const newUnread = S.notifLoaded && n.items[0] && n.items[0].id !== prevTop;
    const prevCounts = JSON.stringify(S.counts);
    S.notif = n; S.counts = c; S.notifLoaded = true;
    // Auto-refresh list views when counts change (new ticket arrived, etc.), unless a dialog is open.
    const h = parseHash();
    const cur = h.parts[0] || defaultRoute();
    const listChanged = prevCounts !== '{}' && prevCounts !== JSON.stringify(c) && ['queue', 'mine', 'my'].includes(cur);
    const ticketChanged = newUnread && cur === 'ticket' && String(n.items[0].ticket_id) === h.parts[1];
    const typing = document.activeElement && ['TEXTAREA', 'INPUT'].includes(document.activeElement.tagName) && document.activeElement.value;
    if ((listChanged || ticketChanged) && !document.querySelector('.overlay') && !typing) {
      render();
      return;
    }
    drawBell();
    { const h0 = parseHash(); drawNav(h0.parts[0] === 'team' ? `team/${h0.parts[1]}` : (h0.parts[0] || defaultRoute())); }
    if (newUnread && document.hidden === false && n.items[0] && !n.items[0].is_read) toast(n.items[0].message);
  } catch { /* ignore */ }
}
setInterval(() => { if (S.user && !S.user.must_change_password) refreshBadges(); }, 30000);
window.addEventListener('hashchange', () => { if (notifOpen) { notifOpen.remove(); notifOpen = null; } render(); });

/* ------------------------------------------------------------------ login / password */
function renderLogin() {
  const u = el('input', { autocomplete: 'username', required: true, dir: 'ltr' });
  const p = el('input', { type: 'password', autocomplete: 'current-password', required: true, dir: 'ltr' });
  const btn = el('button', { class: 'primary', type: 'submit', style: 'width:100%;justify-content:center' }, 'دخول');
  const form = el('form', { onsubmit: async e => {
    e.preventDefault();
    await run(btn, async () => {
      const r = await POST('/api/login', { username: u.value, password: p.value });
      S.user = r.user; S.meta = null;
      location.hash = '#/' + defaultRoute();
      render();
    });
  } },
  el('div', { class: 'field' }, el('label', null, 'اسم المستخدم (اليوزر نيم)'), u),
  el('div', { class: 'field' }, el('label', null, 'الباسورد'), p), btn);
  put($app, el('div', { class: 'login-wrap' }, el('div', { class: 'login' },
    el('div', { class: 'card' }, el('h1', null, 'نظام الهيلب ديسك'), el('p', { class: 'muted small' }, 'سجّل دخولك لفتح تكت أو متابعة تكتاتك'), form),
    window.HD_DEMO ? el('div', { class: 'card demo-login' },
      el('h2', null, 'جرّب النظام بدور معيّن'),
      el('p', { class: 'muted small' }, 'نسخة عرض ببيانات وهمية. اختر دور وادخل بضغطة وحدة:'),
      el('div', { class: 'demo-roles' }, HD_DEMO.accounts.map(a => el('button', { type: 'button', onclick: () => {
        u.value = a.username; p.value = a.password; form.requestSubmit();
      } }, el('strong', null, a.label), el('span', { class: 'muted small' }, a.hint)))),
      el('p', { class: 'muted small' }, 'الباسورد لكل الحسابات: ', el('span', { class: 'code' }, HD_DEMO.accounts[0].password))) : null)));
  u.focus();
}

function passwordForm(onDone) {
  const cur = el('input', { type: 'password', autocomplete: 'current-password', dir: 'ltr' });
  const n1 = el('input', { type: 'password', autocomplete: 'new-password', dir: 'ltr' });
  const n2 = el('input', { type: 'password', autocomplete: 'new-password', dir: 'ltr' });
  const btn = el('button', { class: 'primary', type: 'submit' }, 'تغيير الباسورد');
  return el('form', { onsubmit: async e => {
    e.preventDefault();
    if (n1.value !== n2.value) return toast('الباسورد الجديد غير متطابق', true);
    await run(btn, async () => {
      await POST('/api/change-password', { current: cur.value, password: n1.value });
      toast('تم تغيير الباسورد');
      onDone();
    });
  } },
  el('div', { class: 'field' }, el('label', null, 'الباسورد الحالي (المؤقت)'), cur),
  el('div', { class: 'field' }, el('label', null, 'الباسورد الجديد (8 أحرف على الأقل، حروف وأرقام)'), n1),
  el('div', { class: 'field' }, el('label', null, 'تأكيد الباسورد الجديد'), n2), btn);
}
function renderForcePassword() {
  put($app, el('div', { class: 'login-wrap' }, el('div', { class: 'login' }, el('div', { class: 'card' },
    el('h1', null, `أهلاً ${S.user.full_name}`),
    el('div', { class: 'alert info' }, 'هذا أول دخول إلك أو تم تصفير الباسورد. لازم تختار باسورد جديد قبل ما تكمل.'),
    passwordForm(() => { S.user.must_change_password = 0; render(); }),
    el('p', null, el('a', { href: '#', onclick: async e => { e.preventDefault(); await POST('/api/logout'); S.user = null; render(); } }, 'خروج'))))));
}

/* ------------------------------------------------------------------ new ticket */
// The employee only says WHAT is wrong; location comes from the profile and the ticket goes to the helpdesk automatically.
async function viewNewTicket({ root }) {
  const u = S.user;
  const state = { type: null };
  const sub = el('select');
  const title = el('input', { maxlength: 150, placeholder: 'مثال: الطابعة ما تطبع' });
  const typeBtns = el('div', { class: 'type-pick' });
  function pickType(t) {
    state.type = t;
    [...typeBtns.children].forEach(b => b.classList.toggle('sel', b.dataset.t === t));
    put(sub, el('option', { value: '' }, '— اختر —'),
      S.meta.subcategories.filter(s => s.type === t).map(s => el('option', { value: s.id }, s.name)));
  }
  Object.entries(S.meta.types).forEach(([k, v]) =>
    typeBtns.append(el('button', { type: 'button', 'data-t': k, onclick: () => pickType(k) }, v)));
  // A picked sub-category fills the title if the employee left it empty.
  sub.addEventListener('change', () => {
    const opt = sub.selectedOptions[0];
    if (sub.value && !title.value.trim()) title.value = `${S.meta.types[state.type]}: ${opt.textContent}`;
  });

  const submit = el('button', { class: 'primary', type: 'submit' }, 'إرسال التكت');
  async function send(force) {
    if (!state.type) return toast('اختر نوع المشكلة', true);
    const body = { type: state.type, subcategory_id: sub.value || null, title: title.value, force };
    try {
      const r = await POST('/api/tickets', body);
      toast('تم إرسال التكت');
      go(`#/ticket/${r.id}`);
    } catch (e) {
      if (e.status === 409 && e.data && e.data.duplicates) {
        const again = await modal('عندك تكت مفتوح على نفس المشكلة', el('div', null,
          el('p', null, 'التكتات المفتوحة:'),
          el('ul', null, e.data.duplicates.map(d => el('li', null, el('a', { href: `#/ticket/${d.id}` }, d.number), ` — ${d.title} `, statusBadge(d.status)))),
          el('p', { class: 'muted' }, 'الأفضل تضيف تعليق على التكت الموجود بدل ما تفتح واحد جديد.')),
        [{ label: 'افتح تكت جديد على كل حال', class: 'primary', value: true }, { label: 'رجوع' }]);
        if (again) await send(true);
      } else toast(e.message, true);
    }
  }
  const info = (k, v) => el('div', null, el('label', null, k), el('div', null, v || '—'));
  put(root, el('form', { onsubmit: async e => { e.preventDefault(); await run(submit, () => send(false)); } },
    el('div', { class: 'card' }, el('h2', null, 'معلومات الموظف'),
      el('div', { class: 'grid g3' },
        info('الاسم', u.full_name), info('المسمى الوظيفي', u.job_title), info('اليوزر نيم', el('span', { class: 'ltr' }, u.username)),
        info('القسم', u.department_name), info('الشعبة', u.division_name),
        info('الطابق / الغرفة', `${u.floor || '—'}${u.room ? ' / ' + u.room : ''}`)),
      el('p', { class: 'muted small' }, 'إذا أي معلومة غلط (القسم، الطابق...) بلّغ الأدمن حتى يصححها.')),
    el('div', { class: 'card' }, el('h2', null, 'نوع المشكلة'), typeBtns),
    el('div', { class: 'card' }, el('h2', null, 'المشكلة'),
      el('div', { class: 'grid g2' },
        el('div', { class: 'field' }, el('label', null, 'التصنيف'), sub),
        el('div', { class: 'field' }, el('label', null, 'وصف مختصر'), title)),
      submit)));
  put(sub, el('option', { value: '' }, 'اختر نوع المشكلة أولاً'));
}

/* ------------------------------------------------------------------ ticket lists */
function ticketTable(items, { scope, onChange }) {
  const staff = isStaff();
  if (!items.length) return el('div', { class: 'card muted' }, 'لا توجد تكتات');
  const head = ['الرقم', 'العنوان', staff && 'الموظف', staff && 'القسم / الطابق', 'النوع', 'الحالة',
    staff && 'الفريق', 'المسؤول', 'آخر تحديث', scope === 'queue' && ''].filter(x => x !== false);
  return el('div', { class: 'card table-wrap', style: 'padding:0' }, el('table', null,
    el('thead', null, el('tr', null, head.map(h => el('th', null, h)))),
    el('tbody', null, items.map(t => {
      const attn = !staff && ['resolved', 'waiting_user'].includes(t.status);
      return el('tr', { class: 'click' + (attn ? ' attn' : ''), onclick: () => go(`#/ticket/${t.id}`) },
        el('td', { class: 'nowrap' }, t.number),
        el('td', null, t.title, t.reopen_count ? el('span', { class: 'muted small' }, ` (أعيد فتحه ${t.reopen_count})`) : null),
        staff && el('td', null, t.requester_name, el('div', { class: 'muted small ltr' }, t.requester_username)),
        staff && el('td', { class: 'small' }, t.department_name || '—', el('div', { class: 'muted' }, `ط ${t.floor || '—'}${t.room ? ' / غ ' + t.room : ''}`)),
        el('td', null, TYPES()[t.type], t.subcategory_name ? el('div', { class: 'muted small' }, t.subcategory_name) : null),
        el('td', null, statusBadge(t.status)),
        staff && el('td', { class: 'small' }, t.team_name || '—'),
        el('td', { class: 'small' }, t.agent_name || el('span', { class: 'muted' }, '—')),
        el('td', { class: 'small nowrap', title: fmt(t.updated_at) }, ago(t.updated_at)),
        scope === 'queue' && el('td', null, el('button', { class: 'primary', onclick: async e => {
          e.stopPropagation();
          await run(e.currentTarget, async () => { await POST(`/api/tickets/${t.id}/accept`); toast(`تم قبول ${t.number}`); onChange(); });
        } }, 'قبول')));
    }))));
}
function pager(total, page, size, onPage, noun = 'تكت') {
  const pages = Math.max(1, Math.ceil(total / size));
  return el('div', { class: 'pager' }, el('span', { class: 'muted small' }, `${total} ${noun} — صفحة ${page} من ${pages}`),
    el('button', { disabled: page <= 1, onclick: () => onPage(page - 1) }, 'السابق'),
    el('button', { disabled: page >= pages, onclick: () => onPage(page + 1) }, 'التالي'));
}

async function viewList({ root, route, setTitle }, scope) {
  const P = route.params;
  const f = {
    q: P.get('q') || '', status: P.get('status') || (scope === 'mine' ? 'open' : ''), type: P.get('type') || '',
    team_id: scope === 'team' ? (route.parts[1] || '') : (P.get('team_id') || ''), page: Number(P.get('page')) || 1,
    agent_id: P.get('agent_id') || '', requester: P.get('requester') || '', asset_id: P.get('asset_id') || '',
  };
  let realScope = scope;
  if (scope === 'all' && f.agent_id) realScope = 'agent';
  if (realScope === 'agent') {
    const a = (S.meta.agents || []).find(x => String(x.id) === f.agent_id);
    setTitle(`فولدر: ${a ? a.full_name : ''}`);
  }
  if (f.requester) setTitle(`تكتات الموظف: ${f.requester}`);
  if (scope === 'team') {
    const tm = (S.meta.teams || []).find(x => String(x.id) === f.team_id);
    setTitle(`فولدر ${tm ? tm.name : 'الفريق'}`);
  }

  const qIn = el('input', { value: f.q, placeholder: 'بحث: رقم التكت، العنوان، اليوزر، الاسم', style: 'min-width:280px;flex:1' });
  const sts = el('select', { class: 'inline-input', value: f.status }, el('option', { value: '' }, 'كل الحالات'),
    el('option', { value: 'open' }, 'المفتوحة'), el('option', { value: 'done' }, 'المنتهية'),
    Object.entries(S.meta.statuses).map(([k, v]) => el('option', { value: k }, v)));
  const typ = el('select', { class: 'inline-input', value: f.type }, el('option', { value: '' }, 'كل الأنواع'),
    Object.entries(S.meta.types).map(([k, v]) => el('option', { value: k }, v)));
  const pri = scope === 'all' ? el('select', { class: 'inline-input', value: f.team_id }, el('option', { value: '' }, 'كل الفرق'),
    (S.meta.teams || []).map(t => el('option', { value: t.id }, t.name))) : null;
  const agentSel = isAdmin() && scope === 'all' ? el('select', { class: 'inline-input', value: f.agent_id },
    el('option', { value: '' }, 'كل الموظفين'), (S.meta.agents || []).map(a => el('option', { value: a.id }, a.full_name))) : null;

  const apply = (page = 1) => {
    const o = { q: qIn.value.trim(), status: sts.value, type: typ.value, team_id: pri && scope === 'all' ? pri.value : '', page: page > 1 ? page : '',
      agent_id: agentSel ? agentSel.value : f.agent_id, requester: f.requester, asset_id: f.asset_id };
    go(`#/${scope === 'team' ? 'team/' + f.team_id : (route.parts[0] || scope)}?${qs(o)}`);
  };
  const filters = el('form', { class: 'card row', onsubmit: e => { e.preventDefault(); apply(); } },
    qIn, scope !== 'queue' ? sts : null, typ, pri, agentSel, el('button', { class: 'primary', type: 'submit' }, 'بحث'),
    (f.requester || f.asset_id) ? el('a', { class: 'btn', href: `#/${route.parts[0]}` }, 'إزالة الفلتر') : null);
  [sts, typ, pri, agentSel].forEach(s => s && s.addEventListener('change', () => apply()));

  const size = 25;
  const query = qs({ scope: realScope, q: f.q, status: scope === 'queue' ? '' : f.status, type: f.type, team_id: f.team_id,
    agent_id: f.agent_id, requester: f.requester, asset_id: f.asset_id, page: f.page, size });
  const data = await GET('/api/tickets?' + query);
  const reload = () => render();
  const intro = scope === 'queue'
    ? el('div', { class: 'alert info' }, isAdmin()
      ? 'التكتات غير المستلمة لكل الفرق. اضغط "قبول" حتى تنتقل لفولدرك.'
      : `التكتات الجديدة الخاصة بفريق ${S.user.team_name || ''}، والتكتات المعاد فتحها الخاصة بك. اضغط "قبول" حتى تنتقل لفولدرك.`)
    : scope === 'team'
      ? el('div', { class: 'alert info' }, 'كل التكتات اللي عند هذا الفريق، المستلمة وغير المستلمة.')
    : scope === 'requested' && !data.total && !f.q && !f.status
      ? el('div', { class: 'card' }, 'ما عندك تكتات بعد. ', el('a', { href: '#/new' }, 'افتح تكت جديد')) : null;
  put(root, intro || '', filters, ticketTable(data.items, { scope, onChange: reload }),
    pager(data.total, data.page, size, p => apply(p)));
}

/* ------------------------------------------------------------------ ticket detail */
const EVENT_AR = {
  created: 'فتح التكت', accepted: 'استلم التكت', started: 'بدأ العمل', waiting_user: 'طلب معلومات من الموظف',
  resolved: 'حل المشكلة', released: 'أرجع التكت للطابور', assigned: 'وزّع التكت', closed: 'أكد الحل وأغلق التكت',
  reopened: 'أعاد فتح التكت', cancelled: 'ألغى التكت', comment: 'علّق',
  auto_released: 'النظام: رجوع تلقائي للطابور', auto_closed: 'النظام: إغلاق تلقائي', transferred: 'حوّل التكت',
};

async function viewTicket({ root, route, setTitle }) {
  const id = Number(route.parts[1]);
  const d = await GET(`/api/tickets/${id}`);
  const t = d.ticket;
  const me = S.user;
  setTitle(`${t.number} — ${t.title}`);
  const isReq = t.requester_id === me.id;
  const isAsg = t.assigned_to === me.id;
  const act = async (btn, action, body) => run(btn, async () => {
    await POST(`/api/tickets/${t.id}/${action}`, body || {});
    toast('تم'); render();
  });

  // ---- actions
  const A = [];
  const open = ['new', 'accepted', 'in_progress', 'waiting_user', 'reopened'].includes(t.status);
  if (isStaff()) {
    const myTeam = isAdmin() || isAsg || me.team_id === t.team_id;
    if (['new', 'reopened'].includes(t.status) && (!t.assigned_to || isAsg || isAdmin()) && myTeam) {
      A.push(el('button', { class: 'primary', onclick: e => act(e.currentTarget, 'accept') }, 'قبول التكت'));
    }
    if (isAsg || isAdmin()) {
      if (['accepted', 'waiting_user'].includes(t.status)) {
        A.push(el('button', { onclick: e => act(e.currentTarget, 'start') }, 'بدء العمل'));
      }
      if (['accepted', 'in_progress', 'waiting_user'].includes(t.status)) {
        A.push(el('button', { class: 'ok', onclick: async () => {
          const r = await promptNote('حل المشكلة', 'شنو كان الحل؟ (يظهر للموظف وبالإحصاء)', { okLabel: 'تم الحل', okClass: 'ok' });
          if (r) act(null, 'resolve', r);
        } }, 'تم الحل'));
      }
      if (['accepted', 'in_progress'].includes(t.status)) {
        A.push(el('button', { onclick: async () => {
          const r = await promptNote('طلب معلومات من الموظف', 'شنو تحتاج من الموظف؟');
          if (r) act(null, 'wait_user', r);
        } }, 'طلب معلومات'));
      }
      if (open && t.assigned_to) {
        A.push(el('button', { onclick: async () => {
          const r = await promptNote('إرجاع للطابور', 'السبب (اختياري)', { required: false, okLabel: 'إرجاع' });
          if (r) act(null, 'release', r);
        } }, 'إرجاع للطابور'));
      }
    }
    if (open && myTeam) {
      const others = (S.meta.teams || []).filter(x => x.id !== t.team_id);
      if (others.length) {
        A.push(el('button', { onclick: async () => {
          const sel = el('select', null, others.map(x => el('option', { value: x.id }, x.name)));
          const r = await promptNote('تحويل التكت لفريق آخر', 'ملاحظة للفريق (اختياري)', {
            required: false, okLabel: 'تحويل',
            extra: el('div', { class: 'field' }, el('label', null, 'الفريق'), sel) });
          if (r) act(null, 'transfer', { ...r, team_id: Number(sel.value) });
        } }, 'تحويل لفريق آخر'));
      }
    }
    if (isAdmin() && open) {
      A.push(el('button', { onclick: async () => {
        const sel = el('select', null, (S.meta.agents || []).map(a => el('option', { value: a.id }, a.full_name)));
        const r = await modal('توزيع التكت', el('div', { class: 'field' }, el('label', null, 'إلى موظف الهيلب ديسك'), sel),
          [{ label: 'توزيع', class: 'primary', onClick: async () => ({ agent_id: Number(sel.value) }) }, { label: 'إلغاء' }]);
        if (r) act(null, 'assign', r);
      } }, 'توزيع على موظف'));
      A.push(el('button', { class: 'danger', onclick: async () => {
        const r = await promptNote('إلغاء التكت', 'سبب الإلغاء', { okLabel: 'إلغاء التكت', okClass: 'danger' });
        if (r) act(null, 'cancel', r);
      } }, 'إلغاء'));
    }
  }
  if (isReq) {
    if (t.status === 'resolved') {
      A.push(el('button', { class: 'ok', onclick: async () => {
        let rating = 0;
        const stars = el('div', { class: 'stars' });
        const draw = () => put(stars, ...[1, 2, 3, 4, 5].map(i =>
          el('button', { type: 'button', class: i <= rating ? 'on' : '', 'aria-label': `${i} من 5`, onclick: () => { rating = i; draw(); } }, '★')));
        draw();
        const r = await promptNote('تأكيد الحل', 'ملاحظة (اختياري)', {
          required: false, okLabel: 'تأكيد وإغلاق', okClass: 'ok',
          extra: el('div', { class: 'field' }, el('label', null, 'تقييم الخدمة (اختياري)'), stars) });
        if (r) act(null, 'confirm', { ...r, rating });
      } }, 'انحلت — أكّد الإغلاق'));
    }
    if (['resolved', 'closed'].includes(t.status)) {
      A.push(el('button', { class: 'danger', onclick: async () => {
        const r = await promptNote('إعادة فتح التكت', 'ليش المشكلة ما انحلت؟', { okLabel: 'إعادة إرسال', okClass: 'danger' });
        if (r) act(null, 'reopen', r);
      } }, 'المشكلة باقية — أعد الفتح'));
    }
    if (t.status === 'new') {
      A.push(el('button', { class: 'danger', onclick: async () => {
        const r = await promptNote('إلغاء التكت', 'السبب (اختياري)', { required: false, okLabel: 'إلغاء التكت', okClass: 'danger' });
        if (r) act(null, 'cancel', r);
      } }, 'إلغاء التكت'));
    }
  }

  // ---- banner for the employee
  let banner = null;
  if (isReq && t.status === 'waiting_user') banner = el('div', { class: 'alert warn' }, 'موظف الهيلب ديسك ينتظر ردك — اكتب الرد بالأسفل.');
  if (isReq && t.status === 'resolved') {
    banner = el('div', { class: 'alert ok' }, 'تم حل المشكلة. إذا انحلت فعلاً أكّد الإغلاق، وإذا باقية اضغط "أعد الفتح" وراح ترجع لنفس الموظف.');
  }
  if (t.status === 'reopened' && t.assigned_to && isStaff()) {
    banner = el('div', { class: 'alert warn' }, `معاد فتحه ومحجوز لـ ${t.agent_name}. إذا ما انقبل خلال المهلة يرجع للطابور العام تلقائياً.`);
  }

  // ---- timeline + comment box
  const timeline = el('ul', { class: 'timeline' }, d.events.map(e => el('li', { class: e.user_role === 'employee' ? 'emp' : 'staff' },
    el('div', null, el('strong', null, e.user_name || 'النظام'), ' — ', EVENT_AR[e.action] || e.action,
      e.to_status && e.from_status !== e.to_status ? [' ', statusBadge(e.to_status)] : null),
    el('div', { class: 'muted small' }, fmt(e.created_at)),
    e.note ? el('div', { class: 'note' }, e.note) : null)));

  const canComment = !['closed', 'cancelled'].includes(t.status) && (isReq || isAsg || isAdmin() || (isStaff() && !t.assigned_to && me.team_id === t.team_id));
  let commentBox = null;
  if (canComment) {
    const ta = el('textarea', { placeholder: isReq ? 'اكتب ردك أو معلومات إضافية...' : 'اكتب رد للموظف...' });
    const fi = el('input', { type: 'file', multiple: true, accept: ALLOWED.join(',') });
    const b = el('button', { class: 'primary' }, 'إرسال');
    b.addEventListener('click', () => run(b, async () => {
      if (!ta.value.trim() && !fi.files.length) return toast('اكتب شي أو أرفق ملف', true);
      if (fi.files.length) await uploadFiles(t.id, fi.files);
      if (ta.value.trim()) await POST(`/api/tickets/${t.id}/comment`, { note: ta.value });
      toast('تم الإرسال'); render();
    }));
    commentBox = el('div', { class: 'card' }, el('h3', null, 'إضافة رد'), ta, el('div', { class: 'row', style: 'margin-top:.5rem' }, fi, b));
  }

  const atts = d.attachments.length ? el('div', null, el('h3', { style: 'margin-top:1rem' }, 'المرفقات'),
    d.attachments.map(a => el('a', { class: 'attach', href: `/api/attachments/${a.id}`, target: '_blank', rel: 'noopener' },
      a.mime.startsWith('image/') ? el('img', { class: 'thumb', src: `/api/attachments/${a.id}`, alt: a.original_name }) : null,
      a.original_name))) : null;

  // ---- side info
  const kv = (k, v) => [el('dt', null, k), el('dd', null, v ?? '—')];
  const reqLink = isStaff()
    ? el('a', { href: `#/employee/${encodeURIComponent(t.requester_username)}` }, t.requester_name)
    : t.requester_name;
  const info = el('div', { class: 'card' }, el('h3', null, 'المعلومات'), el('dl', { class: 'kv' },
    kv('الحالة', statusBadge(t.status)), kv('الفريق', t.team_name),
    kv('الموظف', reqLink), kv('المسمى الوظيفي', t.requester_job_title), kv('اليوزر', el('span', { class: 'ltr' }, t.requester_username)),
    kv('الهاتف', t.requester_phone), kv('القسم', t.department_name), kv('الشعبة', t.division_name),
    kv('الطابق / الغرفة', `${t.floor || '—'} / ${t.room || '—'}`),
    kv('النوع', TYPES()[t.type]), kv('التصنيف', t.subcategory_name),
    kv('تاريخ الفتح', fmt(t.created_at)), kv('المسؤول', t.agent_name), kv('أول من استلم', t.first_agent_name),
    kv('وقت الاستلام', fmt(t.accepted_at)), kv('إعادة الفتح', t.reopen_count ? `${t.reopen_count} مرة` : 'لا'),
    t.resolution ? kv('الحل', t.resolution) : null,
    t.rating ? kv('التقييم', '★'.repeat(t.rating)) : null));

  let hist = null;
  if (d.history) {
    const h = d.history;
    hist = el('div', { class: 'card' }, el('h3', null, 'سجل هذا الموظف'),
      h.requester_by_type.length ? el('div', { class: 'small' }, h.requester_by_type.map(x => el('div', { class: 'spread' },
        el('span', null, TYPES()[x.type]), el('strong', null, x.c)))) : el('div', { class: 'muted small' }, 'أول تكت'),
      h.requester_recent.length ? el('div', { class: 'small', style: 'margin-top:.5rem' }, el('div', { class: 'muted' }, 'آخر التكتات:'),
        h.requester_recent.map(r => el('div', null, el('a', { href: `#/ticket/${r.id}` }, r.number), ` ${TYPES()[r.type]} `, statusBadge(r.status)))) : null,
      el('p', { class: 'small' }, el('a', { href: `#/employee/${encodeURIComponent(t.requester_username)}` }, 'السجل الكامل ←')));
  }

  put(root, banner || '', el('div', { class: 'detail-grid' },
    el('div', null,
      el('div', { class: 'card' },
        el('div', { class: 'spread' }, el('h2', { style: 'margin:0' }, t.title), el('div', { class: 'row' }, statusBadge(t.status))),
        el('p', { class: 'muted small' }, `${t.number} — ${TYPES()[t.type]}${t.subcategory_name ? ' / ' + t.subcategory_name : ''}`),
        t.description ? el('div', { class: 'desc' }, t.description) : null, atts,
        A.length ? el('div', { class: 'row', style: 'margin-top:1rem' }, A) : null),
      commentBox,
      el('div', { class: 'card' }, el('h3', null, 'سجل التكت'), timeline)),
    el('div', null, info, hist)));
}

/* ------------------------------------------------------------------ date range control */
function rangeControl(params, onApply) {
  const from = el('input', { type: 'date', class: 'inline-input', value: params.get('from') || '' });
  const to = el('input', { type: 'date', class: 'inline-input', value: params.get('to') || '' });
  const preset = (label, f, t) => el('button', { type: 'button', onclick: () => onApply(f, t) }, label);
  const d = new Date();
  const monthStart = dateStr(new Date(d.getFullYear(), d.getMonth(), 1));
  const weekAgo = dateStr(new Date(Date.now() - 6 * 86400000));
  const yearStart = `${d.getFullYear()}-01-01`;
  return el('div', { class: 'card row' }, el('span', { class: 'muted small' }, 'الفترة:'),
    preset('آخر 7 أيام', weekAgo, today()), preset('هذا الشهر', monthStart, today()), preset('هذه السنة', yearStart, today()),
    preset('الكل', '', ''), el('span', { class: 'muted small' }, 'من'), from, el('span', { class: 'muted small' }, 'إلى'), to,
    el('button', { class: 'primary', type: 'button', onclick: () => onApply(from.value, to.value) }, 'تطبيق'));
}
function bars(rows, { label, value, max }) {
  if (!rows.length) return el('div', { class: 'muted small' }, 'لا توجد بيانات');
  const m = max || Math.max(...rows.map(value), 1);
  return el('div', { class: 'bars' }, rows.map(r => el('div', { class: 'bar-row' },
    el('span', null, label(r)), el('div', { class: 'track' }, el('div', { class: 'fill', style: `width:${(value(r) / m) * 100}%` })),
    el('span', { class: 'val' }, value(r)))));
}

/* ------------------------------------------------------------------ donut chart */
// Categorical palette (fixed order, validated for colour-blind separation); the tail folds into "أخرى".
const SERIES = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300'];
const OTHER_COLOR = '#9a998f';
function donut(rows, { label, value, max = 6, centerLabel = 'المجموع' }) {
  let items = rows.map(r => ({ name: label(r), v: Number(value(r)) || 0 })).filter(x => x.v > 0).sort((a, b) => b.v - a.v);
  if (!items.length) return el('div', { class: 'muted small' }, 'لا توجد بيانات');
  if (items.length > max) {
    const rest = items.slice(max - 1);
    items = items.slice(0, max - 1).concat([{ name: 'أخرى', v: rest.reduce((s, x) => s + x.v, 0), other: true }]);
  }
  const total = items.reduce((s, x) => s + x.v, 0);
  items.forEach((x, i) => { x.color = x.other ? OTHER_COLOR : SERIES[i]; x.pct = Math.round((x.v / total) * 1000) / 10; });

  const NS = 'http://www.w3.org/2000/svg';
  const mk = (tag, attrs) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
  const svg = mk('svg', { viewBox: '0 0 120 120', class: 'donut', role: 'img',
    'aria-label': items.map(x => `${x.name} ${x.v}`).join('، ') });
  const cx = 60, cy = 60, R = 56, r = 36;
  const pt = (rad, a) => `${(cx + rad * Math.cos(a)).toFixed(3)} ${(cy + rad * Math.sin(a)).toFixed(3)}`;
  let a0 = -Math.PI / 2;
  items.forEach(x => {
    const frac = x.v / total;
    let d;
    if (frac > 0.9999) {
      d = `M ${cx} ${cy - R} A ${R} ${R} 0 1 1 ${cx - 0.01} ${cy - R} Z M ${cx} ${cy - r} A ${r} ${r} 0 1 0 ${cx - 0.01} ${cy - r} Z`;
    } else {
      const a1 = a0 + frac * 2 * Math.PI, large = frac > 0.5 ? 1 : 0;
      d = `M ${pt(R, a0)} A ${R} ${R} 0 ${large} 1 ${pt(R, a1)} L ${pt(r, a1)} A ${r} ${r} 0 ${large} 0 ${pt(r, a0)} Z`;
      a0 = a1;
    }
    const path = mk('path', { d, fill: x.color, 'fill-rule': 'evenodd' });
    const tip = mk('title', {}); tip.textContent = `${x.name}: ${x.v} (${x.pct}%)`;
    path.append(tip);
    svg.append(path);
  });
  const t1 = mk('text', { x: cx, y: cy + 2, 'text-anchor': 'middle', class: 'donut-total' }); t1.textContent = total;
  const t2 = mk('text', { x: cx, y: cy + 15, 'text-anchor': 'middle', class: 'donut-sub' }); t2.textContent = centerLabel;
  svg.append(t1, t2);
  return el('div', { class: 'donut-wrap' }, el('div', { class: 'donut-box' }, svg),
    el('ul', { class: 'legend' }, items.map(x => el('li', { title: `${x.name}: ${x.v} (${x.pct}%)` },
      el('span', { class: 'sw', style: `background:${x.color}` }), el('span', { class: 'nm' }, x.name),
      el('span', { class: 'vl' }, x.v), el('span', { class: 'pc' }, `${x.pct}%`)))));
}

/* ------------------------------------------------------------------ dashboard */
async function viewDashboard({ root, route }) {
  const P = route.params;
  const r = qs({ from: P.get('from') || '', to: P.get('to') || '' });
  const [ov, ag, emp, dp] = await Promise.all([
    GET('/api/admin/stats/overview?' + r), GET('/api/admin/stats/agents?' + r), GET('/api/admin/stats/employees?' + r),
    GET('/api/admin/stats/departments?' + r)]);
  const T0 = ov.totals;
  const tile = (v, l) => el('div', { class: 'tile' }, el('div', { class: 'v' }, v ?? 0), el('div', { class: 'l' }, l));
  const exp = kind => el('a', { class: 'btn', href: `/api/admin/export/${kind}?${r}`, download: '' }, `تصدير ${{
    tickets: 'كل التكتات', employees: 'إحصاء الموظفين', agents: 'إحصاء الفرق' }[kind]} (Excel)`);

  put(root,
    rangeControl(P, (f, t) => go(`#/dashboard?${qs({ from: f, to: t })}`)),
    el('div', { class: 'grid g4', style: 'margin-bottom:1rem' },
      tile(T0.total, 'كل التكتات'), tile(T0.open, 'مفتوحة حالياً'), tile(T0.unaccepted, 'جديدة غير مستلمة'),
      tile(T0.solved, 'محلولة'), tile(T0.reopened, 'أُعيد فتحها'),
      tile(dur(T0.avg_response_min), 'متوسط وقت الاستلام'), tile(dur(T0.avg_resolution_h === null ? null : T0.avg_resolution_h * 60), 'متوسط وقت الحل'),
      tile(T0.avg_rating ? `${T0.avg_rating} / 5` : '—', 'متوسط التقييم')),
    el('div', { class: 'grid g2' },
      el('div', { class: 'card' }, el('h2', null, 'حسب نوع المشكلة'), donut(ov.by_type, { label: x => TYPES()[x.type], value: x => x.c, centerLabel: 'تكت' })),
      el('div', { class: 'card' }, el('h2', null, 'أكثر المشاكل تكراراً'), donut(ov.by_subcategory, { label: x => `${TYPES()[x.type]}: ${x.name}`, value: x => x.c, centerLabel: 'تكت' })),
      el('div', { class: 'card' }, el('h2', null, 'حسب الفريق'), donut(ov.by_team, { label: x => x.name, value: x => x.c, centerLabel: 'تكت' })),
      el('div', { class: 'card' }, el('h2', null, 'حسب الحالة'), donut(ov.by_status, { label: x => S.meta.statuses[x.status] || x.status, value: x => x.c, centerLabel: 'تكت' }))),
    el('div', { class: 'card' }, el('div', { class: 'spread' }, el('h2', null, 'أداء الموظفين'), exp('agents')), agentsTable(ag.items)),
    el('div', { class: 'card' }, el('div', { class: 'spread' }, el('h2', null, 'أكثر الموظفين تكتات'), exp('employees')),
      el('div', { class: 'table-wrap' }, el('table', null,
        el('thead', null, el('tr', null, ['الموظف', 'القسم', 'الطابق', 'المجموع', 'حاسبة', 'طابعة', 'سكانر', 'شبكة', 'أخرى']
          .map((h, i) => el('th', { class: i > 2 ? 'num' : '' }, h)))),
        el('tbody', null, emp.items.slice(0, 20).map(x => el('tr', { class: 'click', onclick: () => go(`#/employee/${encodeURIComponent(x.username)}?${r}`) },
          el('td', null, x.full_name, el('div', { class: 'muted small ltr' }, x.username)), el('td', { class: 'small' }, x.department_name || '—'),
          el('td', null, x.floor || '—'), el('td', { class: 'num' }, el('strong', null, x.total)),
          [x.pc, x.printer, x.scanner, x.network, x.other].map(v => el('td', { class: 'num' }, v || 0)))))))),
    el('div', { class: 'grid g2' },
      el('div', { class: 'card' }, el('h2', null, 'حسب القسم'), donut(dp.departments, { label: x => x.name, value: x => x.total, centerLabel: 'تكت' })),
      el('div', { class: 'card' }, el('h2', null, 'حسب الطابق'), donut(dp.floors, { label: x => `طابق ${x.floor}`, value: x => x.total, centerLabel: 'تكت' }))),
    el('div', { class: 'card row' }, exp('tickets')));
}
function agentsTable(items) {
  return el('div', { class: 'table-wrap' }, el('table', null,
    el('thead', null, el('tr', null, ['الموظف', 'الفريق', 'المستلمة', 'المحلولة', 'مفتوحة حالياً', 'أُعيد فتحها', 'نسبة إعادة الفتح', 'متوسط الاستلام', 'متوسط الحل', 'التقييم', '']
      .map((h, i) => el('th', { class: i > 1 && i < 10 ? 'num' : '' }, h)))),
    el('tbody', null, items.map(a => el('tr', null,
      el('td', null, a.full_name, el('div', { class: 'muted small ltr' }, a.username), a.active ? null : el('span', { class: 'muted small' }, ' (معطل)')),
      el('td', { class: 'small' }, a.team_name || '—'),
      el('td', { class: 'num' }, a.handled), el('td', { class: 'num' }, a.solved), el('td', { class: 'num' }, a.open_now),
      el('td', { class: 'num' }, a.reopened), el('td', { class: 'num' }, a.reopen_rate === null ? '—' : `${a.reopen_rate}%`),
      el('td', { class: 'num' }, dur(a.avg_response_min)), el('td', { class: 'num' }, dur(a.avg_resolution_h === null ? null : a.avg_resolution_h * 60)),
      el('td', { class: 'num' }, a.avg_rating ?? '—'),
      el('td', null, el('a', { href: `#/all?agent_id=${a.id}` }, 'الفولدر')))))));
}

async function viewAgents({ root, route }) {
  const P = route.params;
  const r = qs({ from: P.get('from') || '', to: P.get('to') || '' });
  const ag = await GET('/api/admin/stats/agents?' + r);
  put(root, rangeControl(P, (f, t) => go(`#/agents?${qs({ from: f, to: t })}`)),
    el('div', { class: 'card' }, el('p', { class: 'muted small' }, 'كل موظف (هيلب ديسك، SOC، NOC) إله فولدر بالتكتات المسندة إله. اضغط "الفولدر" لعرضها.'),
      agentsTable(ag.items)));
}

/* ------------------------------------------------------------------ employee history */
async function viewEmployee({ root, route, setTitle }) {
  const username = route.parts[1] || '';
  const P = route.params;
  const inp = el('input', { value: username, placeholder: 'اكتب اليوزر نيم', dir: 'ltr', style: 'max-width:260px' });
  const results = el('div');
  const search = el('form', { class: 'card row', onsubmit: e => { e.preventDefault(); if (inp.value.trim()) go(`#/employee/${encodeURIComponent(inp.value.trim())}`); } },
    inp, el('button', { class: 'primary', type: 'submit' }, 'عرض السجل'));
  if (isAdmin()) {
    let tmr;
    inp.addEventListener('input', () => {
      clearTimeout(tmr);
      tmr = setTimeout(async () => {
        const v = inp.value.trim();
        if (v.length < 2) return put(results);
        const r = await GET('/api/admin/users?' + qs({ q: v, size: 8 }));
        put(results, ...r.items.map(u => el('a', { class: 'btn', style: 'margin:.2rem', href: `#/employee/${encodeURIComponent(u.username)}` },
          `${u.full_name} (${u.username})`)));
      }, 250);
    });
    inp.setAttribute('placeholder', 'اكتب اليوزر نيم أو الاسم');
  }
  if (!username) return put(root, search, results);

  const rq = qs({ from: P.get('from') || '', to: P.get('to') || '' });
  const d = await GET(`/api/staff/stats/employee/${encodeURIComponent(username)}?${rq}`);
  const u = d.user;
  setTitle(`سجل الموظف: ${u.full_name}`);
  const statusRows = Object.entries(d.tickets.reduce((m, t) => { m[t.status] = (m[t.status] || 0) + 1; return m; }, {}))
    .map(([status, c]) => ({ status, c }));
  put(root, search, results,
    rangeControl(P, (f, t) => go(`#/employee/${encodeURIComponent(username)}?${qs({ from: f, to: t })}`)),
    el('div', { class: 'grid g2', style: 'margin-bottom:1rem' },
      el('div', { class: 'card' }, el('h2', null, u.full_name), el('dl', { class: 'kv' },
        el('dt', null, 'اليوزر'), el('dd', { class: 'ltr' }, u.username), el('dt', null, 'المسمى الوظيفي'), el('dd', null, u.job_title || '—'),
        el('dt', null, 'القسم'), el('dd', null, u.department_name || '—'), el('dt', null, 'الشعبة'), el('dd', null, u.division_name || '—'),
        el('dt', null, 'الطابق / الغرفة'), el('dd', null, `${u.floor || '—'} / ${u.room || '—'}`),
        el('dt', null, 'الهاتف'), el('dd', null, u.phone || '—'), el('dt', null, 'مجموع التكتات'), el('dd', null, el('strong', null, d.total)))),
      el('div', { class: 'card' }, el('h3', null, 'حسب نوع المشكلة'), donut(d.by_type, { label: x => TYPES()[x.type], value: x => x.c, centerLabel: 'تكت' })),
      el('div', { class: 'card' }, el('h3', null, 'أكثر المشاكل'), donut(d.by_subcategory, { label: x => `${TYPES()[x.type]}: ${x.name}`, value: x => x.c, centerLabel: 'تكت' })),
      el('div', { class: 'card' }, el('h3', null, 'حالة التكتات'), donut(statusRows, { label: x => S.meta.statuses[x.status] || x.status, value: x => x.c, centerLabel: 'تكت' }))),
    el('div', null, el('h3', null, 'التكتات'), ticketTable(d.tickets.map(t => ({ ...t, requester_name: u.full_name, requester_username: u.username,
      department_name: u.department_name, updated_at: t.created_at })), { scope: 'history' })));
}

/* ------------------------------------------------------------------ users */
async function viewUsers({ root, route }) {
  const P = route.params;
  const qv = P.get('q') || '', rv = P.get('role') || '', dv = P.get('department_id') || '', page = Number(P.get('page')) || 1;
  const size = 50;
  const d = await GET('/api/admin/users?' + qs({ q: qv, role: rv, department_id: dv, page, size }));
  const teams = S.meta.teams || [];
  const qIn = el('input', { value: qv, placeholder: 'بحث بالاسم أو اليوزر أو المسمى الوظيفي', style: 'flex:1;min-width:220px' });
  const rSel = el('select', { class: 'inline-input', value: rv }, el('option', { value: '' }, 'كل الأدوار'), Object.entries(ROLE_AR).map(([k, v]) => el('option', { value: k }, v)));
  const dSel = el('select', { class: 'inline-input', value: dv }, el('option', { value: '' }, 'كل الأقسام'), S.meta.departments.map(x => el('option', { value: x.id }, x.name)));
  const apply = (pg = 1) => go(`#/users?${qs({ q: qIn.value.trim(), role: rSel.value, department_id: dSel.value, page: pg > 1 ? pg : '' })}`);
  [rSel, dSel].forEach(s => s.addEventListener('change', () => apply()));

  function deptDivSelects(depId, divId) {
    const dep = el('select', { value: depId || '' }, el('option', { value: '' }, '—'), S.meta.departments.map(x => el('option', { value: x.id }, x.name)));
    const div = el('select');
    const fill = () => {
      const dd = S.meta.departments.find(x => String(x.id) === dep.value);
      put(div, el('option', { value: '' }, '—'), (dd ? dd.divisions : []).map(x => el('option', { value: x.id }, x.name)));
    };
    dep.addEventListener('change', fill); fill(); div.value = divId || '';
    return [dep, div];
  }
  async function edit(u) {
    const [dep, div] = deptDivSelects(u && u.department_id, u && u.division_id);
    const f = {
      full_name: el('input', { value: u ? u.full_name : '' }),
      username: el('input', { value: u ? u.username : '', dir: 'ltr', placeholder: u ? '' : 'فارغ = يتولّد من الاسم' }),
      job_title: el('input', { value: u ? u.job_title || '' : '' }),
      role: el('select', { value: u ? u.role : 'employee' }, Object.entries(ROLE_AR).map(([k, v]) => el('option', { value: k }, v))),
      team_id: el('select', { value: u && u.team_id ? u.team_id : '' }, el('option', { value: '' }, '—'), teams.map(t => el('option', { value: t.id }, t.name))),
      department_id: dep, division_id: div,
      floor: el('input', { value: u ? u.floor || '' : '' }), room: el('input', { value: u ? u.room || '' : '' }),
      phone: el('input', { value: u ? u.phone || '' : '', dir: 'ltr' }),
      active: el('select', { value: u ? String(u.active) : '1' }, el('option', { value: '1' }, 'فعّال'), el('option', { value: '0' }, 'معطّل')),
    };
    const L = { full_name: 'الاسم الكامل', username: 'اليوزر نيم', job_title: 'المسمى الوظيفي', role: 'الدور', team_id: 'الفريق (للهيلب ديسك / SOC / NOC)',
      department_id: 'القسم', division_id: 'الشعبة', floor: 'الطابق', room: 'الغرفة', phone: 'الهاتف', active: 'الحالة' };
    const teamField = el('div', { class: 'field' }, el('label', null, L.team_id), f.team_id);
    const syncTeam = () => { teamField.hidden = f.role.value === 'employee'; };
    f.role.addEventListener('change', () => { syncTeam(); if (f.role.value === 'agent' && !f.team_id.value && teams[0]) f.team_id.value = teams[0].id; });
    syncTeam();
    const r = await modal(u ? 'تعديل مستخدم' : 'إضافة مستخدم', el('div', { class: 'grid g2' },
      Object.entries(f).map(([k, inp]) => (k === 'team_id' ? teamField : el('div', { class: 'field' }, el('label', null, L[k]), inp)))),
    [{ label: 'حفظ', class: 'primary', onClick: async () => {
      const body = Object.fromEntries(Object.entries(f).map(([k, inp]) => [k, inp.value]));
      body.active = body.active === '1';
      if (u) { await PUT(`/api/admin/users/${u.id}`, body); return { ok: true }; }
      return POST('/api/admin/users', body);
    } }, { label: 'إلغاء' }]);
    if (r) {
      if (r.temp_password) await showSecret('تم إنشاء المستخدم', [['اليوزر', r.username], ['الباسورد الأولي', r.temp_password]]);
      else toast('تم الحفظ');
      S.meta = await GET('/api/meta'); render();
    }
  }
  async function reset(u) {
    const ok = await modal('تصفير الباسورد', el('p', null, `راح يرجع باسورد ${u.full_name} للباسورد الافتراضي، ويطلع من كل الأجهزة، وينطلب منه يغيّره بأول دخول. تكمل؟`),
      [{ label: 'تصفير', class: 'danger', value: true }, { label: 'إلغاء' }]);
    if (!ok) return;
    const r = await run(null, () => POST(`/api/admin/users/${u.id}/reset-password`));
    if (r) await showSecret('تم التصفير', [['اليوزر', r.username], ['الباسورد', r.temp_password]]);
  }
  async function importExcel() {
    const fi = el('input', { type: 'file', accept: FILE_ACCEPT });
    const r = await modal('إضافة موظفين من Excel', el('div', null,
      el('p', { class: 'small' }, 'الأعمدة المطلوبة بالصف الأول:'),
      el('div', { class: 'code', style: 'margin-bottom:.5rem;direction:rtl;display:block' }, 'اسم الموظف | المسمى الوظيفي | القسم | الشعبة | الطابق'),
      el('ul', { class: 'small muted' },
        el('li', null, 'اليوزر يتولّد تلقائياً من الاسم بالإنكليزي: الاسم الأول.الاسم الثالث (مثال: علي حسن محمد ← ali.mohammed). إذا تكرر يضيف رقم.'),
        el('li', null, 'الباسورد الأولي لكل الموظفين الجدد ', el('span', { class: 'code' }, 'Aa12341234'), '، وكل موظف يُجبر يغيّره بأول دخول.'),
        el('li', null, 'الأقسام والشعب تنضاف تلقائياً. إذا استوردت نفس الملف مرة ثانية، الموظف الموجود تتحدث معلوماته وما يتكرر.'),
        el('li', null, 'أعمدة اختيارية: الغرفة، الهاتف، اليوزر (إذا تريد تحدد اليوزر بنفسك).'),
        el('li', null, 'موظفي الهيلب ديسك وSOC وNOC تضيفهم يدوياً من زر "إضافة مستخدم".')),
      el('p', null, el('a', { href: 'templates/users-template.xlsx', download: '' }, 'تحميل قالب Excel')),
      el('div', { class: 'field' }, el('label', null, 'ملف Excel (.xlsx)'), fi)),
    [{ label: 'استيراد', class: 'primary', onClick: async () => {
      if (!fi.files[0]) { toast('اختر الملف', true); return false; }
      return POST('/api/admin/users/import', await uploadBody(fi.files[0]));
    } }, { label: 'إلغاء' }]);
    if (!r) return;
    await modal('نتيجة الاستيراد', el('div', null,
      el('p', null, `جديد: ${r.created} — محدّث: ${r.updated} — أخطاء: ${r.errors.length}`),
      el('div', { class: 'alert info' }, 'نزّل قائمة اليوزرات حتى توزّعها على الموظفين. ',
        el('button', { class: 'primary', onclick: () => download(`usernames-${today()}.csv`, r.accounts_csv) }, 'تحميل قائمة اليوزرات')),
      r.errors.length ? el('ul', { class: 'small' }, r.errors.slice(0, 50).map(x => el('li', null, x))) : null));
    S.meta = await GET('/api/meta'); render();
  }

  put(root,
    el('form', { class: 'card row', onsubmit: e => { e.preventDefault(); apply(); } }, qIn, rSel, dSel,
      el('button', { class: 'primary', type: 'submit' }, 'بحث'),
      el('button', { type: 'button', onclick: () => edit(null) }, 'إضافة مستخدم'),
      el('button', { type: 'button', class: 'primary', onclick: importExcel }, 'إضافة من Excel')),
    el('div', { class: 'card table-wrap', style: 'padding:0' }, el('table', null,
      el('thead', null, el('tr', null, ['الاسم', 'اليوزر', 'المسمى الوظيفي', 'الدور / الفريق', 'القسم / الشعبة', 'الطابق', 'التكتات', 'الحالة', ''].map((h, i) => el('th', { class: i === 6 ? 'num' : '' }, h)))),
      el('tbody', null, d.items.map(u => el('tr', null,
        el('td', null, u.full_name), el('td', { class: 'ltr' }, u.username), el('td', { class: 'small' }, u.job_title || '—'),
        el('td', { class: 'small' }, ROLE_AR[u.role], u.team_name ? el('div', { class: 'muted' }, u.team_name) : null),
        el('td', { class: 'small' }, u.department_name || '—', el('div', { class: 'muted' }, u.division_name || '')),
        el('td', null, u.floor || '—'),
        el('td', { class: 'num' }, u.ticket_count ? el('a', { href: `#/employee/${encodeURIComponent(u.username)}` }, u.ticket_count) : 0),
        el('td', { class: 'small' }, !u.active ? el('span', { class: 'badge s-cancelled' }, 'معطّل')
          : !u.must_change_password ? 'فعّال'
            : (u.role !== 'admin' && d.default_password_days > 0 && Date.now() - new Date(u.password_set_at || u.created_at) > d.default_password_days * 86400000)
              ? el('span', { class: 'badge s-reopened', title: 'ما غيّر الباسورد الأولي بالوقت المحدد — صفّر الباسورد حتى يكدر يدخل' }, 'انتهى الباسورد الأولي')
              : el('span', { class: 'muted' }, 'لم يدخل بعد')),
        el('td', { class: 'nowrap' }, el('button', { onclick: () => edit(u) }, 'تعديل'), ' ', el('button', { onclick: () => reset(u) }, 'تصفير الباسورد'))))))),
    pager(d.total, page, size, apply, 'مستخدم'));
}

/* ------------------------------------------------------------------ structure */
async function viewStructure({ root }) {
  S.meta = await GET('/api/meta');
  const subs = (await GET('/api/admin/subcategories')).items;
  const reload = async () => { S.meta = null; render(); };
  const ask = async (title, label, val = '') => {
    const i = el('input', { value: val });
    return modal(title, el('div', { class: 'field' }, el('label', null, label), i),
      [{ label: 'حفظ', class: 'primary', onClick: async () => (i.value.trim() ? i.value.trim() : (toast('اكتب الاسم', true), false)) }, { label: 'إلغاء' }]);
  };
  const doit = async (fn) => { await run(null, fn); reload(); };

  const depts = el('div', { class: 'card' }, el('div', { class: 'spread' }, el('h2', null, 'الأقسام والشعب'),
    el('button', { class: 'primary', onclick: async () => { const n = await ask('قسم جديد', 'اسم القسم'); if (n) doit(() => POST('/api/admin/departments', { name: n })); } }, 'إضافة قسم')),
  S.meta.departments.length ? S.meta.departments.map(dp => el('div', { style: 'border-top:1px solid var(--line);padding:.6rem 0' },
    el('div', { class: 'spread' }, el('strong', null, dp.name), el('div', { class: 'row' },
      el('button', { onclick: async () => { const n = await ask('شعبة جديدة', `اسم الشعبة في ${dp.name}`); if (n) doit(() => POST('/api/admin/divisions', { department_id: dp.id, name: n })); } }, 'إضافة شعبة'),
      el('button', { onclick: async () => { const n = await ask('تعديل القسم', 'الاسم', dp.name); if (n) doit(() => PUT(`/api/admin/departments/${dp.id}`, { name: n })); } }, 'تعديل'),
      el('button', { class: 'danger', onclick: () => doit(() => DEL(`/api/admin/departments/${dp.id}`)) }, 'حذف'))),
    el('div', { class: 'row', style: 'margin-top:.4rem' }, dp.divisions.length ? dp.divisions.map(v => el('span', { class: 'attach' }, v.name,
      el('a', { href: '#', title: 'تعديل', onclick: async e => { e.preventDefault(); const n = await ask('تعديل الشعبة', 'الاسم', v.name); if (n) doit(() => PUT(`/api/admin/divisions/${v.id}`, { name: n })); } }, 'تعديل'),
      el('a', { href: '#', title: 'حذف', style: 'color:var(--danger)', onclick: e => { e.preventDefault(); doit(() => DEL(`/api/admin/divisions/${v.id}`)); } }, 'حذف')))
      : el('span', { class: 'muted small' }, 'لا توجد شعب'))))
    : el('p', { class: 'muted' }, 'لا توجد أقسام. تنضاف تلقائياً عند استيراد الموظفين، أو أضفها يدوياً.'));

  const cats = el('div', { class: 'card' }, el('h2', null, 'تصنيفات المشاكل'),
    el('p', { class: 'muted small' }, 'هاي القوائم اللي يختار منها الموظف. التصنيف المعطّل يختفي من التكتات الجديدة بس يبقى بالإحصاء القديم.'),
    el('div', { class: 'grid g2' }, Object.entries(S.meta.types).map(([k, v]) => el('div', { style: 'border:1px solid var(--line);border-radius:6px;padding:.75rem' },
      el('div', { class: 'spread' }, el('strong', null, v),
        el('button', { onclick: async () => { const n = await ask('تصنيف جديد', `تصنيف ضمن ${v}`); if (n) doit(() => POST('/api/admin/subcategories', { type: k, name: n })); } }, 'إضافة')),
      subs.filter(s => s.type === k).map(s => el('div', { class: 'spread small', style: 'padding:.25rem 0' },
        el('span', { class: s.active ? '' : 'muted' }, s.name, s.active ? '' : ' (معطّل)'),
        el('span', null,
          el('a', { href: '#', onclick: async e => { e.preventDefault(); const n = await ask('تعديل التصنيف', 'الاسم', s.name); if (n) doit(() => PUT(`/api/admin/subcategories/${s.id}`, { name: n })); } }, 'تعديل'), ' · ',
          el('a', { href: '#', onclick: e => { e.preventDefault(); doit(() => PUT(`/api/admin/subcategories/${s.id}`, { active: !s.active })); } }, s.active ? 'تعطيل' : 'تفعيل'))))))));
  const teamsData = (await GET('/api/admin/teams')).items;
  const teamsCard = el('div', { class: 'card' }, el('div', { class: 'spread' }, el('h2', null, 'الفرق'),
    el('button', { class: 'primary', onclick: async () => { const n = await ask('فريق جديد', 'اسم الفريق'); if (n) doit(() => POST('/api/admin/teams', { name: n })); } }, 'إضافة فريق')),
  el('p', { class: 'muted small' }, 'التكت الجديد يروح تلقائياً للفريق المستلِم، ومنه يكدرون يحوّلونه لباقي الفرق. ضيف الموظفين للفريق من المستخدمين ← تعديل ← الدور: هيلب ديسك ← الفريق.'),
  el('table', null, el('thead', null, el('tr', null, ['الفريق', 'الموظفين', 'التكتات', ''].map((h, i) => el('th', { class: i === 1 || i === 2 ? 'num' : '' }, h)))),
    el('tbody', null, teamsData.map(tm => el('tr', null,
      el('td', null, tm.name, tm.is_default ? el('span', { class: 'badge s-new', style: 'margin-right:.5rem' }, 'يستلم التكتات الجديدة') : null),
      el('td', { class: 'num' }, tm.members), el('td', { class: 'num' }, tm.tickets),
      el('td', { class: 'nowrap' },
        el('button', { onclick: async () => { const n = await ask('تعديل الفريق', 'الاسم', tm.name); if (n) doit(() => PUT(`/api/admin/teams/${tm.id}`, { name: n })); } }, 'تعديل'), ' ',
        tm.is_default ? null : el('button', { onclick: () => doit(() => PUT(`/api/admin/teams/${tm.id}`, { is_default: true })) }, 'اجعله المستلِم'), ' ',
        tm.is_default ? null : el('button', { class: 'danger', onclick: () => doit(() => DEL(`/api/admin/teams/${tm.id}`)) }, 'حذف')))))));
  put(root, teamsCard, depts, cats);
}

/* ------------------------------------------------------------------ settings */
async function viewSettings({ root }) {
  const s = await GET('/api/admin/settings');
  const F = [
    ['reopen_accept_hours', 'مهلة قبول التكت المعاد فتحه (ساعات)', 'التكت المعاد فتحه يرجع لنفس الموظف اللي حلّه. إذا ما قبله خلال هالمهلة (إجازة، غياب) يرجع للطابور العام ويوصل إشعار للأدمن.'],
    ['auto_close_days', 'الإغلاق التلقائي بعد الحل (أيام)', 'إذا الموظف ما أكد الحل ولا أعاد الفتح، يتسكر التكت تلقائياً.'],
    ['reopen_window_days', 'مدة السماح بإعادة فتح تكت مغلق (أيام)', 'بعدها لازم يفتح تكت جديد.'],
    ['new_escalate_minutes', 'تنبيه الأدمن إذا تكت جديد ما انقبل (دقائق)', 'إشعار واحد للأدمن لكل تكت.'],
    ['default_password_days', 'صلاحية الباسورد الأولي (أيام)', 'إذا الموظف ما غيّر الباسورد الأولي خلال هالمدة، الحساب ما يدخل لحد ما الأدمن يصفّره. ضع 0 لإيقاف هذا الشرط. حسابات الأدمن مستثناة.'],
  ];
  const inputs = {};
  const ips = el('textarea', { dir: 'ltr', style: 'min-height:70px', placeholder: '10.1.20.0/24' }, s.admin_allowed_ips || '');
  const btn = el('button', { class: 'primary', type: 'submit' }, 'حفظ');
  put(root, el('form', { class: 'card', style: 'max-width:700px', onsubmit: async e => {
    e.preventDefault();
    await run(btn, async () => {
      await PUT('/api/admin/settings', { ...Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, Number(i.value)])), admin_allowed_ips: ips.value });
      toast('تم الحفظ');
    });
  } }, F.map(([k, l, h]) => el('div', { class: 'field' }, el('label', null, l),
    inputs[k] = el('input', { type: 'number', min: k === 'default_password_days' ? 0 : 1, value: s[k], style: 'max-width:160px' }), el('div', { class: 'muted small' }, h))),
  el('div', { class: 'field' }, el('label', null, 'دخول الأدمن مسموح فقط من (اختياري)'), ips,
    el('div', { class: 'muted small' }, 'اكتب IP كامل (10.1.20.5) أو بداية شبكة (10.1.20.) أو CIDR (10.1.20.0/24)، وافصل بينهم بفاصلة أو سطر جديد. فارغ = من أي جهاز. ',
      'الدخول من نفس جهاز السيرفر (localhost) مسموح دائماً. جهازك الحالي: ', el('span', { class: 'code' }, s.your_ip))), btn));
}

/* ------------------------------------------------------------------ profile */
async function viewProfile({ root }) {
  const u = S.user;
  const phone = el('input', { value: u.phone || '', dir: 'ltr' });
  const b = el('button', { class: 'primary', type: 'submit' }, 'حفظ');
  const row = (k, v, cls) => [el('dt', null, k), el('dd', cls ? { class: cls } : null, v || '—')];
  put(root, el('div', { class: 'grid g2' },
    el('form', { class: 'card', onsubmit: async e => {
      e.preventDefault();
      await run(b, async () => { const r = await PUT('/api/me', { phone: phone.value }); S.user = r.user; toast('تم الحفظ'); });
    } }, el('h2', null, 'معلوماتي'),
    el('dl', { class: 'kv', style: 'margin-bottom:1rem' }, row('الاسم', u.full_name), row('اليوزر', u.username, 'ltr'),
      row('المسمى الوظيفي', u.job_title), row('القسم', u.department_name), row('الشعبة', u.division_name),
      row('الطابق', u.floor), row('الغرفة', u.room), u.team_name ? row('الفريق', u.team_name) : null),
    el('p', { class: 'muted small' }, 'الطابق والغرفة والقسم يحددهم الأدمن. إذا تغيّر مكانك بلّغه.'),
    el('div', { class: 'field' }, el('label', null, 'الهاتف / الداخلي'), phone), b),
    el('div', { class: 'card' }, el('h2', null, 'تغيير الباسورد'), passwordForm(() => render()))));
}

/* ------------------------------------------------------------------ boot */
(async () => {
  try {
    const r = await fetch('/api/me', { credentials: 'same-origin' });
    if (r.ok) S.user = (await r.json()).user;
  } catch { /* offline */ }
  render();
})();
