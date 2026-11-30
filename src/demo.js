'use strict';
// Test data: 4 employees + their devices. Password for all: Helpdesk2026 (no forced change, for quick testing).
//   npm run demo           -> add test employees
//   npm run demo:remove    -> remove them (or deactivate if they already have tickets)
const { q, tx, now } = require('./db');
const auth = require('./auth');

const PASSWORD = 'Helpdesk2026';
const USERS = [
  { username: 'test.ahmed', job: 'محاسب', full_name: 'أحمد كاظم (تجريبي)', dept: 'قسم الحسابات', div: 'شعبة الرواتب', floor: '2', room: '204', phone: '07701111111' },
  { username: 'test.zahraa', job: 'مدققة حسابات', full_name: 'زهراء عباس (تجريبي)', dept: 'قسم الحسابات', div: 'شعبة التدقيق', floor: '2', room: '210', phone: '07702222222' },
  { username: 'test.mustafa', job: 'موظف موارد بشرية', full_name: 'مصطفى جاسم (تجريبي)', dept: 'قسم الموارد البشرية', div: 'شعبة الأفراد', floor: '3', room: '301', phone: '07703333333' },
  { username: 'test.fatima', job: 'مستشارة قانونية', full_name: 'فاطمة حسين (تجريبي)', dept: 'قسم الشؤون القانونية', div: 'شعبة العقود', floor: '4', room: '402', phone: '07704444444' },
];
const ASSETS = [
  ['TEST-PC-01', 'pc', 'HP ProDesk 400 G7', 'test.ahmed'],
  ['TEST-PC-02', 'pc', 'Dell OptiPlex 3080', 'test.zahraa'],
  ['TEST-PC-03', 'pc', 'HP ProDesk 400 G7', 'test.mustafa'],
  ['TEST-PC-04', 'pc', 'Lenovo ThinkCentre M70', 'test.fatima'],
  ['TEST-PR-01', 'printer', 'HP LaserJet M404', 'test.ahmed'],
  ['TEST-SC-01', 'scanner', 'Canon DR-C225', 'test.mustafa'],
];

function deptDiv(dept, div) {
  q.run('INSERT OR IGNORE INTO departments(name) VALUES (?)', dept);
  const d = q.get('SELECT id FROM departments WHERE name = ?', dept).id;
  q.run('INSERT OR IGNORE INTO divisions(department_id, name) VALUES (?, ?)', d, div);
  return [d, q.get('SELECT id FROM divisions WHERE department_id = ? AND name = ?', d, div).id];
}

if (process.argv[2] === 'remove') {
  tx(() => {
    for (const u of USERS) {
      const row = q.get('SELECT id FROM users WHERE username = ?', u.username);
      if (!row) continue;
      const used = q.get('SELECT COUNT(*) c FROM tickets WHERE requester_id = ? OR assigned_to = ?', row.id, row.id).c;
      if (used) {
        q.run('UPDATE users SET active = 0 WHERE id = ?', row.id);
        q.run('UPDATE assets SET active = 0 WHERE user_id = ?', row.id);
        console.log(`deactivated ${u.username} (has tickets, kept for history)`);
      } else {
        q.run('DELETE FROM assets WHERE user_id = ?', row.id);
        q.run('DELETE FROM notifications WHERE user_id = ?', row.id);
        q.run('DELETE FROM users WHERE id = ?', row.id);
        console.log(`removed ${u.username}`);
      }
    }
  });
} else {
  const hash = auth.hashPassword(PASSWORD);
  tx(() => {
    for (const u of USERS) {
      if (q.get('SELECT id FROM users WHERE username = ?', u.username)) { console.log(`exists: ${u.username}`); continue; }
      const [d, v] = deptDiv(u.dept, u.div);
      q.run(`INSERT INTO users(username, full_name, job_title, password_hash, role, department_id, division_id, floor, room, phone,
        must_change_password, created_at) VALUES (?, ?, ?, ?, 'employee', ?, ?, ?, ?, ?, 0, ?)`,
      u.username, u.full_name, u.job, hash, d, v, u.floor, u.room, u.phone, now());
      console.log(`added ${u.username}`);
    }
    for (const [tag, type, model, username] of ASSETS) {
      const u = q.get('SELECT id, department_id, floor FROM users WHERE username = ?', username);
      q.run(`INSERT OR IGNORE INTO assets(asset_tag, type, model, user_id, department_id, floor, active, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?)`, tag, type, model, u.id, u.department_id, u.floor, now());
    }
  });
  console.log(`\nTest password for all: ${PASSWORD}`);
}
