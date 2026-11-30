// Restores a Pinroute database from the off-volume backups (see "Backups" in the README).
//   node scripts/restore-backup.mjs list
//   node scripts/restore-backup.mjs get [pinroute-YYYY-MM-DD.db.gz] [output file]   (default: newest, ./pinroute-restored.db)
// Reads the same BACKUP_S3_* variables as the server (`railway run node scripts/restore-backup.mjs list`).
// It only downloads and unzips; putting the file in place is a manual step (README), so nothing is overwritten by accident.
import { writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { s3FromEnv } from '../src/s3.mjs';

const [cmd, name, out = 'pinroute-restored.db'] = process.argv.slice(2);
const client = s3FromEnv();
if (!client) { console.error('Set BACKUP_S3_ENDPOINT, BACKUP_S3_BUCKET, BACKUP_S3_ACCESS_KEY_ID and BACKUP_S3_SECRET_ACCESS_KEY.'); process.exit(1); }
const keys = (await client.list('pinroute-')).filter((k) => /\.db\.gz$/.test(k));
if (cmd === 'list') { console.log(keys.join('\n') || 'No backups found.'); process.exit(0); }
if (cmd !== 'get') { console.error('Usage: restore-backup.mjs list | get [name] [output]'); process.exit(1); }
const key = name || keys.at(-1);
if (!key || !keys.includes(key)) { console.error(`No such backup: ${key || '(none)'}. Run "list".`); process.exit(1); }
writeFileSync(out, gunzipSync(await client.get(key)));
const db = new DatabaseSync(out, { readOnly: true });          // a check that the file is a whole, readable database
const ok = db.prepare('PRAGMA integrity_check').get().integrity_check;
const trips = db.prepare('SELECT COUNT(*) n FROM trips').get().n;
db.close();
if (ok !== 'ok') { console.error(`${key} downloaded to ${out} but failed the integrity check: ${ok}`); process.exit(1); }
console.log(`Restored ${key} to ${out} (integrity ok, ${trips} trips).`);
