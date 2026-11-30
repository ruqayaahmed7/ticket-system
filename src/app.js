'use strict';
const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { q, tx, now, getSetting, UPLOAD_DIR, DEFAULT_PASSWORD, defaultTeamId } = require('./db');
const { usernameFromName } = require('./translit');
const auth = require('./auth');
const T = require('./tickets');
const { parseCSV, toCSV } = require('./csv');
const { readXlsx } = require('./xlsx');

// Excel headers may be English or Arabic — map both to internal field names.
const HEADER_ALIASES = {
  username: ['username', 'user', 'user name', 'اليوزر', 'اليوزر نيم', 'اسم المستخدم', 'المستخدم'],
  full_name: ['full_name', 'full name', 'name', 'الاسم', 'الاسم الكامل', 'اسم الموظف', 'الموظف', 'الاسم الثلاثي', 'الاسم الرباعي'],
  department: ['department', 'القسم'],
  division: ['division', 'الشعبة', 'الوحدة'],
  floor: ['floor', 'الطابق'],
  room: ['room', 'الغرفة'],
  phone: ['phone', 'mobile', 'الهاتف', 'الموبايل', 'رقم الهاتف', 'الداخلي'],
  role: ['role', 'الدور', 'الصلاحية'],
  team: ['team', 'الفريق', 'الفريق التقني'],
  job_title: ['job_title', 'job title', 'title', 'position', 'المسمى الوظيفي', 'المسمى', 'العنوان الوظيفي', 'الوظيفة'],
  asset_tag: ['asset_tag', 'asset tag', 'tag', 'رقم الجهاز'],
  type: ['type', 'النوع', 'نوع الجهاز'],
  model: ['model', 'الموديل'],
  serial: ['serial', 'السيريال', 'الرقم التسلسلي'],
  notes: ['notes', 'ملاحظات'],
};
const ALIAS_MAP = Object.fromEntries(Object.entries(HEADER_ALIASES).flatMap(([k, list]) => list.map(a => [a, k])));
const ROLE_ALIASES = { 'موظف': 'employee', 'هيلب ديسك': 'agent', 'دعم فني': 'agent', 'أدمن': 'admin', 'ادمن': 'admin' };
const TYPE_ALIASES = { 'حاسبة': 'pc', 'طابعة': 'printer', 'سكانر': 'scanner', 'شبكة': 'network', 'أخرى': 'other' };

// Accepts { xlsx: base64 } or { csv: text } and returns row objects keyed by internal names.
function uploadedRows(body) {
  let objects;
  if (body.xlsx) {
    let rows;
    try {
      rows = readXlsx(Buffer.from(String(body.xlsx).replace(/^data:[^,]*,/, ''), 'base64'));
    } catch (e) { throw new HttpError(400, e.message || 'ما كدرت أقرا ملف Excel'); }
    if (rows.length < 2) throw new HttpError(400, 'الملف فارغ أو بدون عناوين أعمدة');
    const header = rows[0].map(h => String(h).trim().toLowerCase());
    objects = rows.slice(1).map(r => Object.fromEntries(header.map((h, i) => [h, (r[i] || '').trim()])));
  } else {
    objects = parseCSV(body.csv);
  }
  return objects.map(o => {
    const out = {};
    for (const [k, v] of Object.entries(o)) out[ALIAS_MAP[k.trim().toLowerCase()] || k] = v;
    if (out.role) out.role = ROLE_ALIASES[out.role.trim()] || out.role;
    if (out.type) out.type = TYPE_ALIASES[out.type.trim()] || out.type.toLowerCase();
    return out;
  });
}

const { HttpError } = T;
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback');
app.use(express.json({ limit: '12mb' }));

// Security headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'");
  next();
});

// CSRF: state-changing API calls must carry a custom header (cannot be sent cross-site without CORS)
app.use('/api', (req, res, next) => {
  if (!['GET', 'HEAD'].includes(req.method) && req.get('X-Requested-With') !== 'helpdesk') {
    return res.status(403).json({ error: 'طلب غير صالح' });
  }
  next();
});
app.use(auth.sessionMiddleware);

const wrap = fn => (req, res, next) => {
  try {
    const out = fn(req, res);
    if (out !== undefined && !res.headersSent) res.json(out);
  } catch (e) { next(e); }
};
const nul = v => (v === undefined || v === '' ? null : v);
const str = (v, max = 200) => {
  const s = String(v ?? '').trim().slice(0, max);
  return s || null;
};
const int = v => (v === undefined || v === null || v === '' || isNaN(Number(v)) ? null : Number(v));

// Date range helper (?from=YYYY-MM-DD&to=YYYY-MM-DD, inclusive, server local time)
function range(req) {
  const valid = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
  const from = valid(req.query.from) ? new Date(req.query.from + 'T00:00:00') : new Date('2000-01-01T00:00:00');
  const to = valid(req.query.to) ? new Date(req.query.to + 'T00:00:00') : new Date('2999-01-01T00:00:00');
  to.setDate(to.getDate() + 1);
  return [from.toISOString(), to.toISOString()];
}

/* ------------------------------------------------------------------ auth */
const loginAttempts = new Map(); // per-IP throttle
app.post('/api/login', wrap((req, res) => {
  const ip = req.ip;
  const rec = loginAttempts.get(ip) || { n: 0, t: Date.now() };
  if (Date.now() - rec.t > 60000) { rec.n = 0; rec.t = Date.now(); }
  rec.n++; loginAttempts.set(ip, rec);
  if (rec.n > 20) throw new HttpError(429, 'محاولات كثيرة، انتظر دقيقة');

  const r = auth.login(req.body.username, req.body.password, req.ip);
  if (r.error) throw new HttpError(401, r.error);
  const secure = process.env.COOKIE_SECURE === '1' ? '; Secure' : '';
  res.setHeader('Set-Cookie',
    `sid=${r.token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${auth.SESSION_HOURS * 3600}${secure}`);
  return { user: r.user };
}));

app.post('/api/logout', wrap((req, res) => {
  if (req.sessionToken) q.run('DELETE FROM sessions WHERE token = ?', req.sessionToken);
  res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
  return { ok: true };
}));

app.use('/api', (req, res, next) => (req.path === '/login' ? next() : auth.requireAuth(req, res, next)));

app.get('/api/me', wrap(req => ({ user: req.user })));

app.post('/api/change-password', wrap(req => {
  const { current, password } = req.body;
  const u = q.get('SELECT password_hash FROM users WHERE id = ?', req.user.id);
  if (!auth.verifyPassword(String(current || ''), u.password_hash)) throw new HttpError(400, 'الباسورد الحالي غلط');
  const err = auth.validatePassword(password);
  if (err) throw new HttpError(400, err);
  if (password === current) throw new HttpError(400, 'اختر باسورد مختلف عن الحالي');
  q.run('UPDATE users SET password_hash = ?, must_change_password = 0, password_set_at = ? WHERE id = ?',
    auth.hashPassword(password), now(), req.user.id);
  q.run('DELETE FROM sessions WHERE user_id = ? AND token != ?', req.user.id, req.sessionToken);
  return { ok: true };
}));

app.put('/api/me', wrap(req => {
  // Floor and room are fixed by the admin; the employee can only update the phone.
  q.run('UPDATE users SET phone = ? WHERE id = ?', str(req.body.phone, 30), req.user.id);
  return { user: auth.loadUser(req.user.id) };
}));

/* ------------------------------------------------------------------ meta */
app.get('/api/meta', wrap(req => {
  const departments = q.all('SELECT * FROM departments ORDER BY name');
  const divisions = q.all('SELECT * FROM divisions ORDER BY name');
  const out = {
    types: T.TYPES, priorities: T.PRIORITIES, statuses: T.STATUSES,
    subcategories: q.all('SELECT * FROM subcategories WHERE active = 1 ORDER BY type, id'),
    departments: departments.map(d => ({ ...d, divisions: divisions.filter(v => v.department_id === d.id) })),
  };
  if (req.user.role !== 'employee') {
    out.teams = q.all('SELECT id, code, name, is_default FROM teams ORDER BY is_default DESC, id');
  }
  if (req.user.role === 'admin') {
    // Only admins see the list of staff accounts.
    out.agents = q.all(`SELECT id, full_name, username, role, team_id FROM users
      WHERE role IN ('agent','admin') AND active = 1 ORDER BY full_name`);
  }
  return out;
}));

/* ------------------------------------------------------------------ notifications */
app.get('/api/notifications', wrap(req => ({
  unread: q.get('SELECT COUNT(*) c FROM notifications WHERE user_id = ? AND is_read = 0', req.user.id).c,
  items: q.all(`SELECT n.*, t.number FROM notifications n LEFT JOIN tickets t ON t.id = n.ticket_id
    WHERE n.user_id = ? ORDER BY n.id DESC LIMIT 30`, req.user.id),
})));
app.post('/api/notifications/read', wrap(req => {
  q.run('UPDATE notifications SET is_read = 1 WHERE user_id = ?', req.user.id);
  return { ok: true };
}));

/* ------------------------------------------------------------------ assets (employee side) */
app.get('/api/assets/mine', wrap(req => ({
  items: q.all('SELECT id, asset_tag, type, model FROM assets WHERE user_id = ? AND active = 1 ORDER BY type', req.user.id),
})));
app.get('/api/assets/lookup', wrap(req => {
  const a = q.get('SELECT id, asset_tag, type, model FROM assets WHERE asset_tag = ? AND active = 1',
    String(req.query.tag || '').trim());
  return { asset: a || null };
}));

/* ------------------------------------------------------------------ tickets */
const TICKET_SELECT = `SELECT t.*, r.username AS requester_username, r.full_name AS requester_name, r.phone AS requester_phone,
  ag.full_name AS agent_name, fa.full_name AS first_agent_name, d.name AS department_name, v.name AS division_name,
  s.name AS subcategory_name, a.asset_tag, a.model AS asset_model, tm.name AS team_name, r.job_title AS requester_job_title
  FROM tickets t
  LEFT JOIN teams tm ON tm.id = t.team_id
  JOIN users r ON r.id = t.requester_id
  LEFT JOIN users ag ON ag.id = t.assigned_to
  LEFT JOIN users fa ON fa.id = t.first_agent_id
  LEFT JOIN departments d ON d.id = t.department_id
  LEFT JOIN divisions v ON v.id = t.division_id
  LEFT JOIN subcategories s ON s.id = t.subcategory_id
  LEFT JOIN assets a ON a.id = t.asset_id`;

function ticketFilters(req) {
  const u = req.user;
  const where = [], params = [];
  let scope = req.query.scope || (u.role === 'employee' ? 'requested' : 'queue');
  if (u.role === 'employee') scope = 'requested';

  if (scope === 'requested') { where.push('t.requester_id = ?'); params.push(u.id); }
  else if (scope === 'queue') {
    // Agents: unassigned tickets of their own team + reopened tickets reserved for them. Admin: every team.
    if (u.role === 'admin') {
      where.push(`t.status IN ('new','reopened') AND (t.assigned_to IS NULL OR t.assigned_to = ?)`);
      params.push(u.id);
    } else {
      where.push(`t.status IN ('new','reopened') AND ((t.assigned_to IS NULL AND t.team_id = ?) OR t.assigned_to = ?)`);
      params.push(u.team_id, u.id);
    }
  } else if (scope === 'mine') { where.push('t.assigned_to = ?'); params.push(u.id); }
  else if (scope === 'agent' && u.role === 'admin') { where.push('t.assigned_to = ?'); params.push(int(req.query.agent_id)); }
  else if (scope === 'team') {
    // Team folder: agents only their own team, admin any team
    where.push('t.team_id = ?');
    params.push(u.role === 'admin' ? int(req.query.team_id) : u.team_id);
  }
  // scope === 'all': staff can browse everything
  if (scope === 'all' && req.query.team_id) { where.push('t.team_id = ?'); params.push(int(req.query.team_id)); }

  const st = req.query.status;
  if (st === 'open') { where.push(`t.status IN (${T.OPEN_STATUSES.map(() => '?').join(',')})`); params.push(...T.OPEN_STATUSES); }
  else if (st === 'done') { where.push(`t.status IN ('resolved','closed','cancelled')`); }
  else if (st && T.STATUSES[st]) { where.push('t.status = ?'); params.push(st); }
  if (req.query.type && T.TYPES[req.query.type]) { where.push('t.type = ?'); params.push(req.query.type); }
  if (req.query.priority && T.PRIORITIES[req.query.priority]) { where.push('t.priority = ?'); params.push(req.query.priority); }
  if (req.query.requester) { where.push('r.username = ?'); params.push(String(req.query.requester)); }
  if (req.query.asset_id) { where.push('t.asset_id = ?'); params.push(int(req.query.asset_id)); }
  if (req.query.department_id) { where.push('t.department_id = ?'); params.push(int(req.query.department_id)); }
  if (req.query.from || req.query.to) {
    const [f, to] = range(req); where.push('t.created_at >= ? AND t.created_at < ?'); params.push(f, to);
  }
  if (req.query.q) {
    const like = `%${String(req.query.q).trim()}%`;
    where.push('(t.number LIKE ? OR t.title LIKE ? OR r.username LIKE ? OR r.full_name LIKE ? OR a.asset_tag LIKE ?)');
    params.push(like, like, like, like, like);
  }
  const order = scope === 'queue'
    ? `CASE t.priority WHEN 'critical' THEN 0 WHEN 'urgent' THEN 1 ELSE 2 END, CASE t.status WHEN 'reopened' THEN 0 ELSE 1 END, t.created_at`
    : 't.updated_at DESC';
  return { where: where.length ? 'WHERE ' + where.join(' AND ') : '', params, order };
}

app.get('/api/tickets', wrap(req => {
  const { where, params, order } = ticketFilters(req);
  const size = Math.min(int(req.query.size) || 25, 200);
  const page = Math.max(int(req.query.page) || 1, 1);
  const total = q.get(`SELECT COUNT(*) c FROM tickets t JOIN users r ON r.id = t.requester_id
    LEFT JOIN assets a ON a.id = t.asset_id ${where}`, ...params).c;
  const items = q.all(`${TICKET_SELECT} ${where} ORDER BY ${order} LIMIT ? OFFSET ?`,
    ...params, size, (page - 1) * size);
  return { total, page, size, items };
}));

app.get('/api/tickets/counts', wrap(req => {
  const u = req.user;
  if (u.role === 'employee') {
    return { open: q.get(`SELECT COUNT(*) c FROM tickets WHERE requester_id = ? AND status IN ('new','accepted','in_progress','waiting_user','reopened')`, u.id).c,
      action: q.get(`SELECT COUNT(*) c FROM tickets WHERE requester_id = ? AND status IN ('resolved','waiting_user')`, u.id).c };
  }
  return {
    queue: u.role === 'admin'
      ? q.get(`SELECT COUNT(*) c FROM tickets WHERE status IN ('new','reopened') AND (assigned_to IS NULL OR assigned_to = ?)`, u.id).c
      : q.get(`SELECT COUNT(*) c FROM tickets WHERE status IN ('new','reopened')
          AND ((assigned_to IS NULL AND team_id = ?) OR assigned_to = ?)`, u.team_id, u.id).c,
    mine_open: q.get(`SELECT COUNT(*) c FROM tickets WHERE assigned_to = ? AND status IN ('accepted','in_progress','waiting_user','reopened')`, u.id).c,
  };
}));

app.post('/api/tickets', wrap(req => {
  const id = T.createTicket(req.user, req.body);
  return { id };
}));

app.get('/api/tickets/:id', wrap(req => {
  const t = q.get(`${TICKET_SELECT} WHERE t.id = ?`, int(req.params.id));
  if (!t) throw new HttpError(404, 'التكت غير موجود');
  if (!T.canView(req.user, t)) throw new HttpError(403, 'ما عندك صلاحية');
  const events = q.all(`SELECT e.*, u.full_name AS user_name, u.role AS user_role FROM ticket_events e
    LEFT JOIN users u ON u.id = e.user_id WHERE e.ticket_id = ? ORDER BY e.id`, t.id);
  const attachments = q.all('SELECT id, original_name, mime, size, created_at FROM attachments WHERE ticket_id = ?', t.id);
  const out = { ticket: t, events, attachments };
  if (req.user.role !== 'employee') {
    // History helps the agent spot repeat problems for this employee / device.
    out.history = {
      requester_by_type: q.all(`SELECT type, COUNT(*) c FROM tickets WHERE requester_id = ? AND status != 'cancelled'
        GROUP BY type ORDER BY c DESC`, t.requester_id),
      requester_recent: q.all(`SELECT id, number, title, type, status, created_at FROM tickets
        WHERE requester_id = ? AND id != ? ORDER BY id DESC LIMIT 5`, t.requester_id, t.id),
      asset_count: t.asset_id ? q.get(`SELECT COUNT(*) c FROM tickets WHERE asset_id = ? AND status != 'cancelled'`, t.asset_id).c : null,
    };
  }
  return out;
}));

const ACTIONS = ['accept', 'start', 'wait_user', 'resolve', 'release', 'assign', 'confirm', 'reopen', 'cancel', 'comment', 'transfer'];
app.post(`/api/tickets/:id/:action(${ACTIONS.join('|')})`, wrap(req => {
  T.act(req.user, int(req.params.id), req.params.action, req.body);
  return { ok: true };
}));

const ALLOWED_MIME = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp', 'application/pdf': '.pdf' };
const MAX_UPLOAD = 5 * 1024 * 1024;
app.post('/api/tickets/:id/attachments', wrap(req => {
  const t = T.getTicketRaw(int(req.params.id));
  if (!T.canView(req.user, t)) throw new HttpError(403, 'ما عندك صلاحية');
  const mime = String(req.body.mime || '');
  if (!ALLOWED_MIME[mime]) throw new HttpError(400, 'نوع الملف غير مسموح (صور أو PDF فقط)');
  const buf = Buffer.from(String(req.body.data || '').replace(/^data:[^,]*,/, ''), 'base64');
  if (!buf.length) throw new HttpError(400, 'الملف فارغ');
  if (buf.length > MAX_UPLOAD) throw new HttpError(400, 'حجم الملف أكبر من 5 ميغا');
  const count = q.get('SELECT COUNT(*) c FROM attachments WHERE ticket_id = ?', t.id).c;
  if (count >= 10) throw new HttpError(400, 'الحد الأعلى 10 مرفقات للتكت');
  const stored = crypto.randomBytes(16).toString('hex') + ALLOWED_MIME[mime];
  fs.writeFileSync(path.join(UPLOAD_DIR, stored), buf);
  const name = String(req.body.name || 'file').replace(/[\\/\r\n"]/g, '_').slice(0, 120);
  q.run(`INSERT INTO attachments(ticket_id, original_name, stored_name, mime, size, uploaded_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`, t.id, name, stored, mime, buf.length, req.user.id, now());
  return { ok: true };
}));

app.get('/api/attachments/:id', (req, res, next) => {
  try {
    const a = q.get('SELECT * FROM attachments WHERE id = ?', int(req.params.id));
    if (!a) throw new HttpError(404, 'غير موجود');
    if (!T.canView(req.user, T.getTicketRaw(a.ticket_id))) throw new HttpError(403, 'ما عندك صلاحية');
    res.setHeader('Content-Type', a.mime);
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(a.original_name)}`);
    res.sendFile(path.join(UPLOAD_DIR, a.stored_name));
  } catch (e) { next(e); }
});

/* ------------------------------------------------------------------ admin */
const admin = express.Router();
admin.use(auth.requireRole('admin'));
const staff = express.Router();
staff.use(auth.requireRole('admin', 'agent'));

function deptDivByName(deptName, divName) {
  let departmentId = null, divisionId = null;
  if (deptName) {
    q.run('INSERT OR IGNORE INTO departments(name) VALUES (?)', deptName);
    departmentId = q.get('SELECT id FROM departments WHERE name = ?', deptName).id;
    if (divName) {
      q.run('INSERT OR IGNORE INTO divisions(department_id, name) VALUES (?, ?)', departmentId, divName);
      divisionId = q.get('SELECT id FROM divisions WHERE department_id = ? AND name = ?', departmentId, divName).id;
    }
  }
  return { departmentId, divisionId };
}
function checkDeptDiv(departmentId, divisionId) {
  if (departmentId && !q.get('SELECT id FROM departments WHERE id = ?', departmentId)) throw new HttpError(400, 'القسم غير موجود');
  if (divisionId && !q.get('SELECT id FROM divisions WHERE id = ? AND department_id = ?', divisionId, departmentId)) {
    throw new HttpError(400, 'الشعبة لا تتبع هذا القسم');
  }
}
const ROLES = ['employee', 'agent', 'admin'];
const USERNAME_RE = /^[A-Za-z0-9._@-]{2,60}$/;

admin.get('/users', wrap(req => {
  const where = [], params = [];
  if (req.query.q) {
    const like = `%${req.query.q}%`;
    where.push('(u.username LIKE ? OR u.full_name LIKE ? OR u.job_title LIKE ?)'); params.push(like, like, like);
  }
  if (ROLES.includes(req.query.role)) { where.push('u.role = ?'); params.push(req.query.role); }
  if (req.query.department_id) { where.push('u.department_id = ?'); params.push(int(req.query.department_id)); }
  if (req.query.team_id) { where.push('u.team_id = ?'); params.push(int(req.query.team_id)); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const size = Math.min(int(req.query.size) || 50, 500);
  const page = Math.max(int(req.query.page) || 1, 1);
  return {
    total: q.get(`SELECT COUNT(*) c FROM users u ${w}`, ...params).c,
    default_password_days: Number(getSetting('default_password_days')),
    items: q.all(`SELECT u.id, u.username, u.full_name, u.job_title, u.role, u.team_id, u.department_id, u.division_id,
      u.floor, u.room, u.phone, u.active, u.must_change_password, u.created_at, u.password_set_at,
      d.name AS department_name, v.name AS division_name, tm.name AS team_name,
      (SELECT COUNT(*) FROM tickets t WHERE t.requester_id = u.id) AS ticket_count
      FROM users u LEFT JOIN departments d ON d.id = u.department_id LEFT JOIN divisions v ON v.id = u.division_id
      LEFT JOIN teams tm ON tm.id = u.team_id
      ${w} ORDER BY u.full_name LIMIT ? OFFSET ?`, ...params, size, (page - 1) * size),
  };
}));

// Staff (agent) must belong to a team; employees never do.
function teamFor(role, teamId) {
  if (role === 'employee') return null;
  const id = int(teamId);
  if (id && q.get('SELECT id FROM teams WHERE id = ?', id)) return id;
  if (role === 'agent') return defaultTeamId();
  return null; // admin: optional
}
// Generated username, made unique with a number suffix (ali.mohammed, ali.mohammed2, ...)
function uniqueUsername(base, exceptId = 0) {
  let u = base || 'user';
  for (let i = 2; q.get('SELECT id FROM users WHERE username = ? AND id != ?', u, exceptId); i++) u = `${base}${i}`;
  return u;
}

admin.post('/users', wrap(req => {
  const b = req.body;
  const fullName = str(b.full_name, 120);
  if (!fullName) throw new HttpError(400, 'اكتب الاسم الكامل');
  let username = String(b.username || '').trim();
  if (!username) username = uniqueUsername(usernameFromName(fullName));
  if (!USERNAME_RE.test(username)) throw new HttpError(400, 'اليوزر نيم لازم يكون حروف إنكليزية/أرقام بدون فراغات');
  if (q.get('SELECT id FROM users WHERE username = ?', username)) throw new HttpError(400, 'اليوزر نيم موجود مسبقاً');
  const role = ROLES.includes(b.role) ? b.role : 'employee';
  const departmentId = int(b.department_id), divisionId = int(b.division_id);
  checkDeptDiv(departmentId, divisionId);
  q.run(`INSERT INTO users(username, full_name, job_title, password_hash, role, team_id, department_id, division_id, floor, room, phone,
    must_change_password, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
  username, fullName, str(b.job_title, 120), auth.hashPassword(DEFAULT_PASSWORD), role, teamFor(role, b.team_id),
  departmentId, divisionId, str(b.floor, 30), str(b.room, 30), str(b.phone, 30), now());
  return { ok: true, username, temp_password: DEFAULT_PASSWORD };
}));

admin.put('/users/:id', wrap(req => {
  const id = int(req.params.id);
  const u = q.get('SELECT * FROM users WHERE id = ?', id);
  if (!u) throw new HttpError(404, 'المستخدم غير موجود');
  const b = req.body;
  const role = ROLES.includes(b.role) ? b.role : u.role;
  const active = b.active === undefined ? u.active : (b.active ? 1 : 0);
  if (id === req.user.id && (role !== 'admin' || !active)) throw new HttpError(400, 'ما تكدر تشيل صلاحية الأدمن عن نفسك');
  let username = u.username;
  if (b.username !== undefined && String(b.username).trim() !== u.username) {
    username = String(b.username).trim();
    if (!USERNAME_RE.test(username)) throw new HttpError(400, 'اليوزر نيم لازم يكون حروف إنكليزية/أرقام بدون فراغات');
    if (q.get('SELECT id FROM users WHERE username = ? AND id != ?', username, id)) throw new HttpError(400, 'اليوزر نيم مستخدم');
  }
  const departmentId = b.department_id === undefined ? u.department_id : int(b.department_id);
  const divisionId = b.division_id === undefined ? u.division_id : int(b.division_id);
  checkDeptDiv(departmentId, divisionId);
  const keep = (k, max = 30) => (b[k] === undefined ? u[k] : str(b[k], max));
  q.run(`UPDATE users SET username = ?, full_name = ?, job_title = ?, role = ?, team_id = ?, active = ?, department_id = ?,
    division_id = ?, floor = ?, room = ?, phone = ? WHERE id = ?`,
  username, str(b.full_name, 120) || u.full_name, keep('job_title', 120), role,
  teamFor(role, b.team_id === undefined ? u.team_id : b.team_id), active, departmentId, divisionId,
  keep('floor'), keep('room'), keep('phone'), id);
  if (!active) q.run('DELETE FROM sessions WHERE user_id = ?', id);
  return { ok: true };
}));

// Reset to the default password; the user must change it at next login.
admin.post('/users/:id/reset-password', wrap(req => {
  const u = q.get('SELECT id, username FROM users WHERE id = ?', int(req.params.id));
  if (!u) throw new HttpError(404, 'المستخدم غير موجود');
  q.run(`UPDATE users SET password_hash = ?, must_change_password = 1, failed_logins = 0, locked_until = NULL,
    password_set_at = ? WHERE id = ?`, auth.hashPassword(DEFAULT_PASSWORD), now(), u.id);
  q.run('DELETE FROM sessions WHERE user_id = ?', u.id);
  return { username: u.username, temp_password: DEFAULT_PASSWORD };
}));

/*
 * Excel import. Columns (Arabic or English headers): اسم الموظف, المسمى الوظيفي, القسم, الشعبة, الطابق
 * (+ optional الغرفة, الهاتف, اليوزر, الدور). Username is generated from the Arabic name (first.third)
 * unless an username column is given. Everyone gets the default password and must change it on first login.
 * Re-importing the same file updates existing people (matched by username, or by name + department) instead of duplicating.
 */
admin.post('/users/import', wrap(req => {
  const rows = uploadedRows(req.body);
  if (!rows.length) throw new HttpError(400, 'الملف فارغ أو بدون عناوين أعمدة');
  if (!('full_name' in rows[0])) throw new HttpError(400, 'لازم الملف يحتوي عمود "اسم الموظف"');
  const result = { created: 0, updated: 0, errors: [], accounts: [] };
  const hash = auth.hashPassword(DEFAULT_PASSWORD);
  tx(() => {
    rows.forEach((r, i) => {
      const line = i + 2;
      const fullName = str(r.full_name, 120);
      if (!fullName) { if (Object.values(r).some(Boolean)) result.errors.push(`سطر ${line}: اسم الموظف فارغ`); return; }
      const { departmentId, divisionId } = deptDivByName(str(r.department, 120), str(r.division, 120));
      let existing = null;
      let username = String(r.username || '').trim();
      if (username) {
        if (!USERNAME_RE.test(username)) { result.errors.push(`سطر ${line}: يوزر نيم غير صالح "${username}"`); return; }
        existing = q.get('SELECT id, username FROM users WHERE username = ?', username);
      } else {
        existing = q.get('SELECT id, username FROM users WHERE full_name = ? AND department_id IS ?', fullName, departmentId);
      }
      let role = ROLES.includes((r.role || '').toLowerCase()) ? r.role.toLowerCase() : 'employee';
      // "الفريق" column: helpdesk / SOC / NOC members become agents of that team automatically.
      let teamId = null;
      if (r.team) {
        const tm = q.get('SELECT id FROM teams WHERE lower(name) = lower(?) OR lower(code) = lower(?)', r.team.trim(), r.team.trim());
        if (!tm) { result.errors.push(`سطر ${line}: الفريق "${r.team}" غير موجود (الموجود: ${q.all('SELECT name FROM teams').map(x => x.name).join('، ')})`); return; }
        teamId = tm.id;
        if (role === 'employee') role = 'agent';
      }
      if (existing) {
        if (teamId) q.run(`UPDATE users SET team_id = ?, role = CASE WHEN role = 'admin' THEN role ELSE 'agent' END WHERE id = ?`, teamId, existing.id);
        q.run(`UPDATE users SET full_name = ?, job_title = COALESCE(?, job_title), department_id = COALESCE(?, department_id),
          division_id = COALESCE(?, division_id), floor = COALESCE(?, floor), room = COALESCE(?, room), phone = COALESCE(?, phone)
          WHERE id = ?`, fullName, str(r.job_title, 120), departmentId, divisionId, str(r.floor, 30), str(r.room, 30),
        str(r.phone, 30), existing.id);
        result.updated++;
        result.accounts.push({ username: existing.username, full_name: fullName, team: r.team || '', status: 'محدّث' });
        return;
      }
      if (!username) {
        const base = usernameFromName(fullName);
        if (!base) { result.errors.push(`سطر ${line}: ما كدرت أطلع يوزر من الاسم "${fullName}"`); return; }
        username = uniqueUsername(base);
      }
      q.run(`INSERT INTO users(username, full_name, job_title, password_hash, role, team_id, department_id, division_id,
        floor, room, phone, must_change_password, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      username, fullName, str(r.job_title, 120), hash, role, teamId || teamFor(role, null), departmentId, divisionId,
      str(r.floor, 30), str(r.room, 30), str(r.phone, 30), now());
      result.created++;
      result.accounts.push({ username, full_name: fullName, team: r.team || '', status: 'جديد' });
    });
  });
  result.default_password = DEFAULT_PASSWORD;
  // List of usernames for distribution (everyone's first password is the default one).
  result.accounts_csv = toCSV(result.accounts.map(a => ({ ...a, password: a.status === 'جديد' ? DEFAULT_PASSWORD : '' })), [
    { key: 'full_name', label: 'اسم الموظف' }, { key: 'username', label: 'اليوزر' }, { key: 'team', label: 'الفريق' },
    { key: 'password', label: 'الباسورد الأولي' }, { key: 'status', label: 'الحالة' }]);
  delete result.accounts;
  return result;
}));

// Teams (helpdesk, SOC, NOC, ...): the default team receives every new ticket.
admin.get('/teams', wrap(() => ({
  items: q.all(`SELECT tm.*, (SELECT COUNT(*) FROM users u WHERE u.team_id = tm.id AND u.active = 1) AS members,
    (SELECT COUNT(*) FROM tickets t WHERE t.team_id = tm.id) AS tickets FROM teams tm ORDER BY tm.is_default DESC, tm.id`),
})));
admin.post('/teams', wrap(req => {
  const name = str(req.body.name, 60);
  if (!name) throw new HttpError(400, 'اكتب اسم الفريق');
  if (q.get('SELECT id FROM teams WHERE name = ?', name)) throw new HttpError(400, 'الفريق موجود');
  const code = 't' + Date.now().toString(36);
  return { id: q.run('INSERT INTO teams(code, name, is_default) VALUES (?, ?, 0)', code, name).lastInsertRowid };
}));
admin.put('/teams/:id', wrap(req => {
  const t = q.get('SELECT * FROM teams WHERE id = ?', int(req.params.id));
  if (!t) throw new HttpError(404, 'غير موجود');
  tx(() => {
    if (req.body.name) q.run('UPDATE teams SET name = ? WHERE id = ?', str(req.body.name, 60), t.id);
    if (req.body.is_default) {
      q.run('UPDATE teams SET is_default = 0');
      q.run('UPDATE teams SET is_default = 1 WHERE id = ?', t.id);
    }
  });
  return { ok: true };
}));
admin.delete('/teams/:id', wrap(req => {
  const t = q.get('SELECT * FROM teams WHERE id = ?', int(req.params.id));
  if (!t) throw new HttpError(404, 'غير موجود');
  if (t.is_default) throw new HttpError(400, 'هذا الفريق يستلم التكتات الجديدة، ما يصير ينحذف');
  const used = q.get(`SELECT (SELECT COUNT(*) FROM users WHERE team_id = ?) + (SELECT COUNT(*) FROM tickets WHERE team_id = ?) AS c`, t.id, t.id).c;
  if (used) throw new HttpError(400, 'الفريق بيه موظفين أو تكتات، ما يصير ينحذف');
  q.run('DELETE FROM teams WHERE id = ?', t.id);
  return { ok: true };
}));

// Departments / divisions
admin.post('/departments', wrap(req => {
  const name = str(req.body.name, 120);
  if (!name) throw new HttpError(400, 'اكتب اسم القسم');
  if (q.get('SELECT id FROM departments WHERE name = ?', name)) throw new HttpError(400, 'القسم موجود');
  return { id: q.run('INSERT INTO departments(name) VALUES (?)', name).lastInsertRowid };
}));
admin.put('/departments/:id', wrap(req => {
  const name = str(req.body.name, 120);
  if (!name) throw new HttpError(400, 'اكتب اسم القسم');
  q.run('UPDATE departments SET name = ? WHERE id = ?', name, int(req.params.id));
  return { ok: true };
}));
admin.delete('/departments/:id', wrap(req => {
  const id = int(req.params.id);
  const used = q.get(`SELECT (SELECT COUNT(*) FROM users WHERE department_id = ?) + (SELECT COUNT(*) FROM tickets WHERE department_id = ?)
    + (SELECT COUNT(*) FROM divisions WHERE department_id = ?) + (SELECT COUNT(*) FROM assets WHERE department_id = ?) AS c`, id, id, id, id).c;
  if (used) throw new HttpError(400, 'القسم مستخدم (موظفين/شعب/تكتات)، ما يصير يتحذف');
  q.run('DELETE FROM departments WHERE id = ?', id);
  return { ok: true };
}));
admin.post('/divisions', wrap(req => {
  const name = str(req.body.name, 120), departmentId = int(req.body.department_id);
  if (!name || !departmentId) throw new HttpError(400, 'اكتب اسم الشعبة واختر القسم');
  checkDeptDiv(departmentId, null);
  if (q.get('SELECT id FROM divisions WHERE department_id = ? AND name = ?', departmentId, name)) throw new HttpError(400, 'الشعبة موجودة');
  return { id: q.run('INSERT INTO divisions(department_id, name) VALUES (?, ?)', departmentId, name).lastInsertRowid };
}));
admin.put('/divisions/:id', wrap(req => {
  const name = str(req.body.name, 120);
  if (!name) throw new HttpError(400, 'اكتب اسم الشعبة');
  q.run('UPDATE divisions SET name = ? WHERE id = ?', name, int(req.params.id));
  return { ok: true };
}));
admin.delete('/divisions/:id', wrap(req => {
  const id = int(req.params.id);
  const used = q.get(`SELECT (SELECT COUNT(*) FROM users WHERE division_id = ?) + (SELECT COUNT(*) FROM tickets WHERE division_id = ?) AS c`, id, id).c;
  if (used) throw new HttpError(400, 'الشعبة مستخدمة، ما يصير تنحذف');
  q.run('DELETE FROM divisions WHERE id = ?', id);
  return { ok: true };
}));

// Subcategories
admin.get('/subcategories', wrap(() => ({ items: q.all('SELECT * FROM subcategories ORDER BY type, id') })));
admin.post('/subcategories', wrap(req => {
  const name = str(req.body.name, 100);
  if (!T.TYPES[req.body.type] || !name) throw new HttpError(400, 'اختر النوع واكتب الاسم');
  q.run('INSERT OR IGNORE INTO subcategories(type, name) VALUES (?, ?)', req.body.type, name);
  return { ok: true };
}));
admin.put('/subcategories/:id', wrap(req => {
  const s = q.get('SELECT * FROM subcategories WHERE id = ?', int(req.params.id));
  if (!s) throw new HttpError(404, 'غير موجود');
  q.run('UPDATE subcategories SET name = ?, active = ? WHERE id = ?',
    str(req.body.name, 100) || s.name, req.body.active === undefined ? s.active : (req.body.active ? 1 : 0), s.id);
  return { ok: true };
}));

// Assets
const ASSET_TYPES = ['pc', 'printer', 'scanner', 'network', 'other'];
staff.get('/assets', wrap(req => {
  const where = [], params = [];
  if (req.query.q) {
    const like = `%${req.query.q}%`;
    where.push('(a.asset_tag LIKE ? OR a.model LIKE ? OR a.serial LIKE ? OR u.username LIKE ? OR u.full_name LIKE ?)');
    params.push(like, like, like, like, like);
  }
  if (ASSET_TYPES.includes(req.query.type)) { where.push('a.type = ?'); params.push(req.query.type); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const size = Math.min(int(req.query.size) || 50, 500);
  const page = Math.max(int(req.query.page) || 1, 1);
  return {
    total: q.get(`SELECT COUNT(*) c FROM assets a LEFT JOIN users u ON u.id = a.user_id ${w}`, ...params).c,
    items: q.all(`SELECT a.*, u.username, u.full_name, d.name AS department_name,
      (SELECT COUNT(*) FROM tickets t WHERE t.asset_id = a.id AND t.status != 'cancelled') AS ticket_count
      FROM assets a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN departments d ON d.id = a.department_id
      ${w} ORDER BY a.asset_tag LIMIT ? OFFSET ?`, ...params, size, (page - 1) * size),
  };
}));
function assetFields(b) {
  const tag = str(b.asset_tag, 60);
  if (!tag) throw new HttpError(400, 'اكتب رقم الجهاز (Asset Tag)');
  const type = ASSET_TYPES.includes(b.type) ? b.type : 'other';
  let userId = null;
  if (b.username) {
    const u = q.get('SELECT id FROM users WHERE username = ?', String(b.username).trim());
    if (!u) throw new HttpError(400, `اليوزر ${b.username} غير موجود`);
    userId = u.id;
  } else userId = int(b.user_id);
  const departmentId = int(b.department_id);
  return { tag, type, model: str(b.model, 120), serial: str(b.serial, 120), userId, departmentId,
    floor: str(b.floor, 30), notes: str(b.notes, 500), active: b.active === undefined ? 1 : (b.active ? 1 : 0) };
}
admin.post('/assets', wrap(req => {
  const f = assetFields(req.body);
  if (q.get('SELECT id FROM assets WHERE asset_tag = ?', f.tag)) throw new HttpError(400, 'رقم الجهاز موجود مسبقاً');
  q.run(`INSERT INTO assets(asset_tag, type, model, serial, user_id, department_id, floor, notes, active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, f.tag, f.type, f.model, f.serial, f.userId, f.departmentId, f.floor, f.notes, f.active, now());
  return { ok: true };
}));
admin.put('/assets/:id', wrap(req => {
  const f = assetFields(req.body);
  const dup = q.get('SELECT id FROM assets WHERE asset_tag = ? AND id != ?', f.tag, int(req.params.id));
  if (dup) throw new HttpError(400, 'رقم الجهاز مستخدم لجهاز آخر');
  q.run(`UPDATE assets SET asset_tag = ?, type = ?, model = ?, serial = ?, user_id = ?, department_id = ?, floor = ?, notes = ?, active = ?
    WHERE id = ?`, f.tag, f.type, f.model, f.serial, f.userId, f.departmentId, f.floor, f.notes, f.active, int(req.params.id));
  return { ok: true };
}));
// CSV columns: asset_tag,type,model,serial,username,department,floor,notes
admin.post('/assets/import', wrap(req => {
  const rows = uploadedRows(req.body);
  if (!rows.length || !('asset_tag' in rows[0])) throw new HttpError(400, 'لازم الملف يحتوي عمود asset_tag');
  const result = { created: 0, updated: 0, errors: [] };
  tx(() => {
    rows.forEach((r, i) => {
      try {
        const { departmentId } = deptDivByName(str(r.department, 120), null);
        const f = assetFields({ ...r, department_id: departmentId });
        const ex = q.get('SELECT id FROM assets WHERE asset_tag = ?', f.tag);
        if (ex) {
          q.run(`UPDATE assets SET type = ?, model = COALESCE(?, model), serial = COALESCE(?, serial), user_id = ?,
            department_id = COALESCE(?, department_id), floor = COALESCE(?, floor), notes = COALESCE(?, notes) WHERE id = ?`,
          f.type, f.model, f.serial, f.userId, f.departmentId, f.floor, f.notes, ex.id);
          result.updated++;
        } else {
          q.run(`INSERT INTO assets(asset_tag, type, model, serial, user_id, department_id, floor, notes, active, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`, f.tag, f.type, f.model, f.serial, f.userId, f.departmentId, f.floor, f.notes, now());
          result.created++;
        }
      } catch (e) { result.errors.push(`سطر ${i + 2}: ${e.message}`); }
    });
  });
  return result;
}));

// Settings
const SETTING_KEYS = ['reopen_accept_hours', 'auto_close_days', 'reopen_window_days', 'new_escalate_minutes', 'default_password_days'];
const ZERO_ALLOWED = ['default_password_days']; // 0 = feature off
const saveSetting = (k, v) =>
  q.run('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, String(v));
admin.get('/settings', wrap(req => ({
  ...Object.fromEntries(SETTING_KEYS.map(k => [k, Number(getSetting(k))])),
  admin_allowed_ips: getSetting('admin_allowed_ips') || '',
  your_ip: auth.normIp(req.ip),
})));
admin.put('/settings', wrap(req => {
  for (const k of SETTING_KEYS) {
    if (req.body[k] === undefined) continue;
    const v = Number(req.body[k]);
    const min = ZERO_ALLOWED.includes(k) ? 0 : 1;
    if (!Number.isFinite(v) || v < min || v > 10000) throw new HttpError(400, `قيمة غير صالحة: ${k}`);
    saveSetting(k, v);
  }
  if (req.body.admin_allowed_ips !== undefined) {
    const rules = auth.parseIpRules(req.body.admin_allowed_ips);
    const bad = rules.find(r => !/^(\d{1,3}\.){1,3}(\d{1,3})?(\/\d{1,2})?$|^(\d{1,3}\.){1,3}$/.test(r));
    if (bad) throw new HttpError(400, `صيغة غير صحيحة: ${bad}`);
    // Never let the admin lock themselves out from the machine they are on now.
    const ip = auth.normIp(req.ip);
    const local = ip === '127.0.0.1' || ip === '::1';
    if (rules.length && !local && !rules.some(r => auth.ipMatches(ip, r))) {
      throw new HttpError(400, `القائمة ما تشمل جهازك الحالي (${ip})، فراح تقفل نفسك. أضفه للقائمة أولاً.`);
    }
    saveSetting('admin_allowed_ips', rules.join(', '));
  }
  return { ok: true };
}));

/* ------------------------------------------------------------------ statistics (admin) */
const H = (a, b) => `(julianday(${b}) - julianday(${a})) * 24`;

function statsOverview(f, to) {
  const base = 'FROM tickets WHERE created_at >= ? AND created_at < ?';
  return {
    totals: q.get(`SELECT COUNT(*) AS total,
      SUM(status IN ('new','accepted','in_progress','waiting_user','reopened')) AS open,
      SUM(status = 'new') AS unaccepted,
      SUM(status IN ('resolved','closed')) AS solved,
      SUM(status = 'cancelled') AS cancelled,
      SUM(reopen_count > 0) AS reopened,
      ROUND(AVG(${H('created_at', 'accepted_at')}) * 60, 1) AS avg_response_min,
      ROUND(AVG(CASE WHEN resolved_at IS NOT NULL THEN ${H('created_at', 'resolved_at')} END), 1) AS avg_resolution_h,
      ROUND(AVG(rating), 2) AS avg_rating ${base}`, f, to),
    by_type: q.all(`SELECT type, COUNT(*) AS c ${base} AND status != 'cancelled' GROUP BY type ORDER BY c DESC`, f, to),
    by_priority: q.all(`SELECT priority, COUNT(*) AS c ${base} GROUP BY priority`, f, to),
    by_status: q.all(`SELECT status, COUNT(*) AS c ${base} GROUP BY status`, f, to),
    by_team: q.all(`SELECT tm.name, COUNT(t.id) AS c FROM tickets t JOIN teams tm ON tm.id = t.team_id
      WHERE t.created_at >= ? AND t.created_at < ? AND t.status != 'cancelled' GROUP BY tm.id ORDER BY c DESC`, f, to),
    by_subcategory: q.all(`SELECT t.type, s.name, COUNT(*) AS c FROM tickets t JOIN subcategories s ON s.id = t.subcategory_id
      WHERE t.created_at >= ? AND t.created_at < ? AND t.status != 'cancelled' GROUP BY s.id ORDER BY c DESC LIMIT 15`, f, to),
    daily: q.all(`SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS c ${base} GROUP BY day ORDER BY day`, f, to),
  };
}
function statsAgents(f, to) {
  return q.all(`SELECT u.id, u.username, u.full_name, u.active, u.team_id, (SELECT name FROM teams WHERE id = u.team_id) AS team_name,
      COUNT(t.id) AS handled,
      COALESCE(SUM(t.status IN ('resolved','closed')), 0) AS solved,
      COALESCE(SUM(t.status IN ('accepted','in_progress','waiting_user','reopened')), 0) AS open_now,
      COALESCE(SUM(t.reopen_count > 0), 0) AS reopened,
      ROUND(100.0 * SUM(t.reopen_count > 0) / NULLIF(SUM(t.status IN ('resolved','closed') OR t.reopen_count > 0), 0), 1) AS reopen_rate,
      ROUND(AVG(CASE WHEN t.first_agent_id = u.id THEN ${H('t.created_at', 't.accepted_at')} * 60 END), 1) AS avg_response_min,
      ROUND(AVG(CASE WHEN t.resolved_at IS NOT NULL THEN ${H('t.accepted_at', 't.resolved_at')} END), 1) AS avg_resolution_h,
      ROUND(AVG(t.rating), 2) AS avg_rating
    FROM users u LEFT JOIN tickets t ON t.assigned_to = u.id AND t.status != 'cancelled'
      AND t.created_at >= ? AND t.created_at < ?
    WHERE u.role IN ('agent','admin') GROUP BY u.id ORDER BY handled DESC`, f, to);
}
function statsEmployees(f, to, search, limit = 100) {
  const params = [f, to];
  let extra = '';
  if (search) { extra = 'AND (u.username LIKE ? OR u.full_name LIKE ?)'; params.push(`%${search}%`, `%${search}%`); }
  return q.all(`SELECT u.id, u.username, u.full_name, d.name AS department_name, v.name AS division_name, u.floor,
      COUNT(t.id) AS total,
      SUM(t.type = 'pc') AS pc, SUM(t.type = 'printer') AS printer, SUM(t.type = 'scanner') AS scanner,
      SUM(t.type = 'network') AS network, SUM(t.type NOT IN ('pc','printer','scanner','network')) AS other,
      SUM(t.reopen_count > 0) AS reopened, MAX(t.created_at) AS last_ticket
    FROM tickets t JOIN users u ON u.id = t.requester_id
    LEFT JOIN departments d ON d.id = u.department_id LEFT JOIN divisions v ON v.id = u.division_id
    WHERE t.created_at >= ? AND t.created_at < ? AND t.status != 'cancelled' ${extra}
    GROUP BY u.id ORDER BY total DESC LIMIT ${Number(limit)}`, ...params);
}
function statsAssets(f, to) {
  return q.all(`SELECT a.id, a.asset_tag, a.type, a.model, u.full_name AS holder, u.username AS holder_username,
      COUNT(t.id) AS total, MAX(t.created_at) AS last_ticket
    FROM tickets t JOIN assets a ON a.id = t.asset_id LEFT JOIN users u ON u.id = a.user_id
    WHERE t.created_at >= ? AND t.created_at < ? AND t.status != 'cancelled'
    GROUP BY a.id ORDER BY total DESC LIMIT 100`, f, to);
}
function statsDepartments(f, to) {
  return {
    departments: q.all(`SELECT d.id, COALESCE(d.name, 'بدون قسم') AS name, COUNT(t.id) AS total,
        SUM(t.type = 'pc') AS pc, SUM(t.type = 'printer') AS printer, SUM(t.type = 'scanner') AS scanner
      FROM tickets t LEFT JOIN departments d ON d.id = t.department_id
      WHERE t.created_at >= ? AND t.created_at < ? AND t.status != 'cancelled' GROUP BY d.id ORDER BY total DESC`, f, to),
    floors: q.all(`SELECT COALESCE(floor, 'غير محدد') AS floor, COUNT(*) AS total FROM tickets
      WHERE created_at >= ? AND created_at < ? AND status != 'cancelled' GROUP BY floor ORDER BY total DESC`, f, to),
  };
}

admin.get('/stats/overview', wrap(req => statsOverview(...range(req))));
admin.get('/stats/agents', wrap(req => ({ items: statsAgents(...range(req)) })));
admin.get('/stats/employees', wrap(req => ({ items: statsEmployees(...range(req), req.query.q) })));
admin.get('/stats/assets', wrap(req => ({ items: statsAssets(...range(req)) })));
admin.get('/stats/departments', wrap(req => statsDepartments(...range(req))));

// Full profile of one employee by username
staff.get('/stats/employee/:username', wrap(req => {
  const u = q.get(`SELECT u.id, u.username, u.full_name, u.role, u.job_title, u.floor, u.room, u.phone, d.name AS department_name, v.name AS division_name
    FROM users u LEFT JOIN departments d ON d.id = u.department_id LEFT JOIN divisions v ON v.id = u.division_id
    WHERE u.username = ?`, req.params.username);
  // Helpdesk/SOC/NOC staff accounts are visible to the admin only.
  if (!u || (req.user.role !== 'admin' && u.role !== 'employee')) throw new HttpError(404, 'اليوزر غير موجود');
  const [f, to] = range(req);
  const w = `requester_id = ? AND created_at >= ? AND created_at < ? AND status != 'cancelled'`;
  return {
    user: u,
    total: q.get(`SELECT COUNT(*) c FROM tickets WHERE ${w}`, u.id, f, to).c,
    by_type: q.all(`SELECT type, COUNT(*) c FROM tickets WHERE ${w} GROUP BY type ORDER BY c DESC`, u.id, f, to),
    by_subcategory: q.all(`SELECT t.type, s.name, COUNT(*) c FROM tickets t JOIN subcategories s ON s.id = t.subcategory_id
      WHERE t.requester_id = ? AND t.created_at >= ? AND t.created_at < ? AND t.status != 'cancelled'
      GROUP BY s.id ORDER BY c DESC`, u.id, f, to),
    assets: q.all(`SELECT a.id, a.asset_tag, a.type, a.model,
      (SELECT COUNT(*) FROM tickets t WHERE t.asset_id = a.id AND t.status != 'cancelled') AS total_all_users,
      (SELECT COUNT(*) FROM tickets t WHERE t.asset_id = a.id AND t.requester_id = ? AND t.status != 'cancelled') AS by_this_user
      FROM assets a WHERE a.user_id = ? OR a.id IN (SELECT asset_id FROM tickets WHERE requester_id = ?)`, u.id, u.id, u.id),
    tickets: q.all(`SELECT t.id, t.number, t.title, t.type, t.status, t.priority, t.created_at, t.reopen_count, t.floor, t.room,
      ag.full_name AS agent_name, s.name AS subcategory_name, tm.name AS team_name
      FROM tickets t LEFT JOIN users ag ON ag.id = t.assigned_to
      LEFT JOIN subcategories s ON s.id = t.subcategory_id LEFT JOIN teams tm ON tm.id = t.team_id
      WHERE t.requester_id = ? AND t.created_at >= ? AND t.created_at < ? ORDER BY t.id DESC LIMIT 200`, u.id, f, to),
  };
}));

// CSV export (opens in Excel with Arabic)
admin.get('/export/:kind', (req, res, next) => {
  try {
    const [f, to] = range(req);
    const L = T.TYPES, S = T.STATUSES, P = T.PRIORITIES;
    let rows, cols;
    switch (req.params.kind) {
      case 'employees':
        rows = statsEmployees(f, to, req.query.q, 100000);
        cols = [['username', 'اليوزر'], ['full_name', 'الاسم'], ['department_name', 'القسم'], ['division_name', 'الشعبة'],
          ['floor', 'الطابق'], ['total', 'المجموع'], ['pc', 'حاسبة'], ['printer', 'طابعة'], ['scanner', 'سكانر'],
          ['network', 'شبكة'], ['other', 'أخرى'], ['reopened', 'معاد فتحها']];
        break;
      case 'agents':
        rows = statsAgents(f, to);
        cols = [['username', 'اليوزر'], ['full_name', 'الاسم'], ['team_name', 'الفريق'], ['handled', 'المستلمة'], ['solved', 'المحلولة'],
          ['open_now', 'مفتوحة حالياً'], ['reopened', 'معاد فتحها'], ['reopen_rate', 'نسبة إعادة الفتح %'],
          ['avg_response_min', 'متوسط الاستجابة (دقيقة)'], ['avg_resolution_h', 'متوسط الحل (ساعة)'], ['avg_rating', 'التقييم']];
        break;
      case 'assets':
        rows = statsAssets(f, to).map(r => ({ ...r, type: L[r.type] || r.type }));
        cols = [['asset_tag', 'رقم الجهاز'], ['type', 'النوع'], ['model', 'الموديل'], ['holder', 'المستخدم'],
          ['total', 'عدد الأعطال'], ['last_ticket', 'آخر عطل']];
        break;
      case 'tickets':
        rows = q.all(`${TICKET_SELECT} WHERE t.created_at >= ? AND t.created_at < ? ORDER BY t.id`, f, to)
          .map(r => ({ ...r, type: L[r.type], status: S[r.status], priority: P[r.priority] }));
        cols = [['number', 'رقم التكت'], ['created_at', 'تاريخ الإنشاء'], ['requester_username', 'اليوزر'],
          ['requester_name', 'الموظف'], ['requester_job_title', 'المسمى الوظيفي'], ['department_name', 'القسم'], ['division_name', 'الشعبة'], ['floor', 'الطابق'],
          ['type', 'النوع'], ['subcategory_name', 'التصنيف'], ['title', 'العنوان'], ['status', 'الحالة'], ['team_name', 'الفريق'], ['agent_name', 'الموظف المسؤول'], ['accepted_at', 'وقت القبول'],
          ['resolved_at', 'وقت الحل'], ['closed_at', 'وقت الإغلاق'], ['reopen_count', 'مرات إعادة الفتح'],
          ['resolution', 'الحل'], ['rating', 'التقييم']];
        break;
      default: throw new HttpError(404, 'نوع غير معروف');
    }
    const csv = toCSV(rows, cols.map(([key, label]) => ({ key, label })));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.kind}-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csv);
  } catch (e) { next(e); }
});

app.use('/api/admin', admin);
app.use('/api/staff', staff);

app.use('/api', (req, res) => res.status(404).json({ error: 'غير موجود' }));

/* ------------------------------------------------------------------ static frontend */
app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html', maxAge: '1h' }));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

// Error handler
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'الملف كبير جداً' });
  console.error(new Date().toISOString(), err);
  res.status(500).json({ error: 'خطأ بالسيرفر' });
});

module.exports = app;
