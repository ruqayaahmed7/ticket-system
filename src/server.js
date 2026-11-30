'use strict';
const fs = require('fs');
const path = require('path');
const { q, now, DATA_DIR } = require('./db');
const auth = require('./auth');
const { runJobs } = require('./tickets');
const app = require('./app');

// First run: create the admin account and write its temporary password to a file.
if (!q.get(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`)) {
  const pw = auth.randomPassword(12);
  q.run(`INSERT INTO users(username, full_name, password_hash, role, must_change_password, created_at)
    VALUES ('admin', 'مدير النظام', ?, 'admin', 1, ?)`, auth.hashPassword(pw), now());
  const file = path.join(DATA_DIR, 'INITIAL_ADMIN_PASSWORD.txt');
  fs.writeFileSync(file, `username: admin\npassword: ${pw}\n(سيُطلب تغييره عند أول دخول — احذف هذا الملف بعدها)\n`);
  console.log('==============================================');
  console.log(' Admin account created');
  console.log(' username: admin');
  console.log(` password: ${pw}`);
  console.log(` (also saved to ${file})`);
  console.log('==============================================');
}

const safeJobs = () => {
  try { runJobs(); auth.cleanupSessions(); } catch (e) { console.error('jobs error', e); }
};
safeJobs();
setInterval(safeJobs, 5 * 60 * 1000);

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
app.listen(PORT, HOST, () => console.log(`Helpdesk running on http://${HOST}:${PORT}`));
