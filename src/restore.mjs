// Restoring a database from the off-volume backups: used by scripts/restore-backup.mjs and, for one deploy, by the
// server when RESTORE_FROM is set (a backup name such as pinroute-2026-11-30.db.gz, or "latest").
import { existsSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { dataDir } from './store.mjs';
import { s3FromEnv } from './s3.mjs';

// Downloads one backup (the newest if `name` is empty or "latest") to `out` and checks it is a whole database.
export async function fetchBackup(client, name, out) {
  const keys = (await client.list('pinroute-')).filter((k) => /^pinroute-\d{4}-\d{2}-\d{2}\.db\.gz$/.test(k));
  const key = !name || name === 'latest' ? keys.at(-1) : name;
  if (!key || !keys.includes(key)) throw new Error(`No such backup: ${key || '(none)'}`);
  writeFileSync(out, gunzipSync(await client.get(key)));
  const db = new DatabaseSync(out, { readOnly: true });
  try {
    const ok = db.prepare('PRAGMA integrity_check').get().integrity_check;
    if (ok !== 'ok') throw new Error(`${key} failed the integrity check: ${ok}`);
    return { key, trips: db.prepare('SELECT COUNT(*) n FROM trips').get().n };
  } finally { db.close(); }
}

// Before the store opens: puts the backup in place as pinroute.db, keeping the old file beside it.
export async function restoreAtStart(env = process.env, log = console) {
  const client = s3FromEnv(env);
  if (!client) throw new Error('RESTORE_FROM is set but the BACKUP_S3_* settings are missing or invalid.');
  const dir = dataDir(), tmp = join(dir, 'pinroute.restore.tmp'), live = join(dir, 'pinroute.db');
  const r = await fetchBackup(client, env.RESTORE_FROM, tmp);
  if (existsSync(live)) renameSync(live, `${live}.before-restore-${new Date().toISOString().slice(0, 10)}`);
  for (const f of ['-wal', '-shm']) rmSync(live + f, { force: true });
  renameSync(tmp, live);
  log.log(`Restored ${r.key} (${r.trips} trips). Remove RESTORE_FROM now.`);
}
