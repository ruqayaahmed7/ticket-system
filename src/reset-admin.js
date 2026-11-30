'use strict';
// Emergency admin recovery — run on the server machine itself:  npm run reset-admin
// Gives every admin account a new temporary password, unlocks it, re-activates it,
// and clears the admin IP allow-list. The password must be changed at next login.
const { q, tx, now, DATA_DIR } = require('./db');
const auth = require('./auth');
const fs = require('fs');
const path = require('path');

let admins = q.all(`SELECT id, username FROM users WHERE role = 'admin'`);
const pw = auth.randomPassword(12);
tx(() => {
  if (!admins.length) {
    // No admin left at all (e.g. demoted by mistake): recreate "admin".
    const existing = q.get(`SELECT id FROM users WHERE username = 'admin'`);
    if (existing) q.run(`UPDATE users SET role = 'admin' WHERE id = ?`, existing.id);
    else {
      q.run(`INSERT INTO users(username, full_name, password_hash, role, must_change_password, created_at)
        VALUES ('admin', 'مدير النظام', ?, 'admin', 1, ?)`, auth.hashPassword(pw), now());
    }
    admins = q.all(`SELECT id, username FROM users WHERE role = 'admin'`);
  }
  for (const a of admins) {
    q.run(`UPDATE users SET password_hash = ?, must_change_password = 1, failed_logins = 0, locked_until = NULL,
      active = 1, password_set_at = ? WHERE id = ?`, auth.hashPassword(pw), now(), a.id);
    q.run('DELETE FROM sessions WHERE user_id = ?', a.id);
  }
  q.run(`INSERT INTO settings(key, value) VALUES ('admin_allowed_ips', '')
    ON CONFLICT(key) DO UPDATE SET value = ''`);
});
const file = path.join(DATA_DIR, 'INITIAL_ADMIN_PASSWORD.txt');
fs.writeFileSync(file, `username: ${admins.map(a => a.username).join(' / ')}\npassword: ${pw}\n(سيُطلب تغييره عند أول دخول — احذف هذا الملف بعدها)\n`);
console.log('==============================================');
console.log(' Admin access restored (unlocked, IP restriction cleared)');
console.log(` username: ${admins.map(a => a.username).join(' / ')}`);
console.log(` password: ${pw}`);
console.log(` database: ${path.join(DATA_DIR, 'helpdesk.db')}`);
console.log('==============================================');
