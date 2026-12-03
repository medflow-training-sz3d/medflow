'use strict';
// Usage: MEDFLOW_BACKUP_KEY=... node restore.js backups/<file>[.enc]   (stop the server first)
const fs = require('fs'), crypto = require('crypto'), path = require('path');
const f = process.argv[2]; if (!f) { console.error('give a backup file'); process.exit(1); }
const DATA = process.env.MEDFLOW_DATA || path.join(__dirname, 'data'); let buf = fs.readFileSync(f);
if (f.endsWith('.enc')) { const k = crypto.scryptSync(process.env.MEDFLOW_BACKUP_KEY || '', 'medflow-backup', 32), d = crypto.createDecipheriv('aes-256-gcm', k, buf.subarray(0, 12)); d.setAuthTag(buf.subarray(12, 28)); buf = Buffer.concat([d.update(buf.subarray(28)), d.final()]); }
for (const x of ['', '-wal', '-shm']) fs.rmSync(path.join(DATA, 'medflow.db' + x), { force: true });
fs.writeFileSync(path.join(DATA, 'medflow.db'), buf, { mode: 0o600 }); console.log('Restored. Start the server again.');
