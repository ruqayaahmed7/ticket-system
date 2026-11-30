'use strict';
// Safe online backup (works while the server is running).
// Usage: npm run backup            -> data/backups/helpdesk-YYYY-MM-DD_HH-MM.db
//        BACKUP_DIR=D:\bk npm run backup
const path = require('path');
const fs = require('fs');
const { db, DATA_DIR } = require('./db');

const dir = process.env.BACKUP_DIR || path.join(DATA_DIR, 'backups');
fs.mkdirSync(dir, { recursive: true });
const d = new Date();
const p = n => String(n).padStart(2, '0');
const file = path.join(dir, `helpdesk-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}.db`);
db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
console.log('Database backup written to', file);
console.log('Also copy the uploads folder:', path.join(DATA_DIR, 'uploads'));
