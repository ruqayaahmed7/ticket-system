'use strict';
const crypto = require('crypto');
const { q, now, getSetting } = require('./db');

const SESSION_HOURS = 12;
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pw, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(pw, stored) {
  const [alg, salt, hash] = String(stored).split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const test = crypto.scryptSync(pw, salt, 64);
  const ref = Buffer.from(hash, 'hex');
  return ref.length === test.length && crypto.timingSafeEqual(ref, test);
}

// Readable temporary password (no 0/O/1/l confusion)
function randomPassword(len = 10) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(len);
  let s = '';
  for (let i = 0; i < len; i++) s += chars[bytes[i] % chars.length];
  return s;
}

function validatePassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return 'الباسورد لازم يكون 8 أحرف على الأقل';
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'الباسورد لازم يحتوي حروف وأرقام';
  return null;
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  q.run('INSERT INTO sessions(token, user_id, expires_at) VALUES (?, ?, ?)',
    token, userId, Date.now() + SESSION_HOURS * 3600 * 1000);
  return token;
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const PUBLIC_USER_FIELDS = `u.id, u.username, u.full_name, u.role, u.department_id, u.division_id,
  u.floor, u.room, u.phone, u.job_title, u.team_id, u.active, u.must_change_password,
  d.name AS department_name, v.name AS division_name, tm.name AS team_name`;

function loadUser(id) {
  return q.get(`SELECT ${PUBLIC_USER_FIELDS} FROM users u
    LEFT JOIN departments d ON d.id = u.department_id
    LEFT JOIN divisions v ON v.id = u.division_id
    LEFT JOIN teams tm ON tm.id = u.team_id WHERE u.id = ?`, id);
}

// Attaches req.user if the session cookie is valid.
function sessionMiddleware(req, res, next) {
  const token = parseCookies(req.headers.cookie).sid;
  if (token) {
    const s = q.get('SELECT * FROM sessions WHERE token = ?', token);
    if (s && s.expires_at > Date.now()) {
      const u = loadUser(s.user_id);
      if (u && u.active) {
        req.user = u;
        req.sessionToken = token;
      }
    } else if (s) {
      q.run('DELETE FROM sessions WHERE token = ?', token);
    }
  }
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'سجّل الدخول أولاً' });
  if (req.user.role === 'admin' && !adminIpAllowed(req.ip)) {
    return res.status(403).json({ error: 'حساب الأدمن يدخل فقط من الأجهزة المسموحة.' });
  }
  // Until the temporary password is changed, only these endpoints are allowed.
  if (req.user.must_change_password &&
      !['/api/me', '/api/change-password', '/api/logout'].includes(req.originalUrl.split('?')[0])) {
    return res.status(403).json({ error: 'لازم تغيّر الباسورد أولاً', must_change_password: true });
  }
  next();
}

const requireRole = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return res.status(403).json({ error: 'ما عندك صلاحية' });
  }
  next();
};

// ---- admin IP allow-list: exact IP, prefix ("10.1.20.") or CIDR ("10.1.20.0/24"). Loopback is always allowed.
const normIp = ip => String(ip || '').replace(/^::ffff:/, '');
const ipToInt = ip => ip.split('.').reduce((a, o) => (a << 8) + (Number(o) & 255), 0) >>> 0;
function ipMatches(ip, rule) {
  if (!rule) return false;
  if (rule.includes('/')) {
    const [base, bits] = rule.split('/');
    const n = Number(bits);
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip) || !(n >= 0 && n <= 32)) return false;
    const mask = n === 0 ? 0 : (~0 << (32 - n)) >>> 0;
    return (ipToInt(ip) & mask) === (ipToInt(base) & mask);
  }
  return rule.endsWith('.') ? ip.startsWith(rule) : ip === rule;
}
function parseIpRules(text) {
  return String(text || '').split(/[\s,،]+/).map(x => x.trim()).filter(Boolean);
}
function adminIpAllowed(ip) {
  ip = normIp(ip);
  if (ip === '127.0.0.1' || ip === '::1') return true;
  const rules = parseIpRules(getSetting('admin_allowed_ips'));
  return !rules.length || rules.some(r => ipMatches(ip, r));
}
// Initial / reset password that was never changed expires after N days (admins exempt so they can't lock themselves out).
function initialPasswordExpired(u) {
  const days = Number(getSetting('default_password_days'));
  if (!u.must_change_password || u.role === 'admin' || !(days > 0)) return false;
  const since = new Date(u.password_set_at || u.created_at);
  return Date.now() - since > days * 86400000;
}

function login(username, password, ip) {
  const u = q.get('SELECT * FROM users WHERE username = ?', String(username || '').trim());
  if (!u || !u.active) return { error: 'اسم المستخدم أو الباسورد غلط' };
  if (u.locked_until && new Date(u.locked_until) > new Date()) {
    return { error: 'الحساب مقفول مؤقتاً بسبب محاولات خاطئة، حاول بعد 15 دقيقة' };
  }
  if (!verifyPassword(String(password || ''), u.password_hash)) {
    const failed = u.failed_logins + 1;
    const lock = failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60000).toISOString() : null;
    q.run('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?',
      lock ? 0 : failed, lock, u.id);
    return { error: 'اسم المستخدم أو الباسورد غلط' };
  }
  q.run('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ?', u.id);
  if (initialPasswordExpired(u)) {
    return { error: 'انتهت صلاحية الباسورد الأولي لأنه ما تغيّر بالوقت المحدد. راجع الأدمن حتى يصفّره.' };
  }
  if (u.role === 'admin' && !adminIpAllowed(ip)) {
    return { error: 'حساب الأدمن يدخل فقط من الأجهزة المسموحة.' };
  }
  return { token: createSession(u.id), user: loadUser(u.id) };
}

function cleanupSessions() {
  q.run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
}

module.exports = {
  hashPassword, verifyPassword, randomPassword, validatePassword,
  createSession, sessionMiddleware, requireAuth, requireRole, login, loadUser,
  cleanupSessions, SESSION_HOURS, now, adminIpAllowed, parseIpRules, ipMatches, normIp, initialPasswordExpired,
};
