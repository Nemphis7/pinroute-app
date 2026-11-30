// Looks at and downloads the off-volume backups (see "Backups" in the README).
//   node scripts/restore-backup.mjs list
//   node scripts/restore-backup.mjs get [pinroute-YYYY-MM-DD.db.gz] [output file]   (default: newest, ./pinroute-restored.db)
// Reads the same BACKUP_S3_* variables as the server (`railway run node scripts/restore-backup.mjs list`).
// To put a backup into the live service, set RESTORE_FROM for one deploy instead (README).
import { fetchBackup } from '../src/restore.mjs';
import { s3FromEnv } from '../src/s3.mjs';

const [cmd, name, out = 'pinroute-restored.db'] = process.argv.slice(2);
const client = s3FromEnv();
if (!client) { console.error('Set BACKUP_S3_ENDPOINT (https), BACKUP_S3_BUCKET, BACKUP_S3_ACCESS_KEY_ID and BACKUP_S3_SECRET_ACCESS_KEY.'); process.exit(1); }
try {
  if (cmd === 'list') console.log((await client.list('pinroute-')).filter((k) => /\.db\.gz$/.test(k)).join('\n') || 'No backups found.');
  else if (cmd === 'get') { const r = await fetchBackup(client, name, out); console.log(`Restored ${r.key} to ${out} (integrity ok, ${r.trips} trips).`); }
  else { console.error('Usage: restore-backup.mjs list | get [name] [output]'); process.exit(1); }
} catch (e) { console.error(e.message); process.exit(1); }
