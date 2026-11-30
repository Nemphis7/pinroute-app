// Restoring a database from the off-volume backups: used by scripts/restore-backup.mjs and, for one deploy, by the
// server when RESTORE_FROM is set (a backup name such as pinroute-2026-11-30.db.gz, or "latest").
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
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

// Before the store opens: puts the backup in place as pinroute.db, keeping the old file beside it (with its recent
// writes folded in). Runs once per backup name: a marker in the data folder stops a restart with RESTORE_FROM still
// set from rolling the database back again.
export async function restoreAtStart(env = process.env, log = console) {
  const client = s3FromEnv(env);
  if (!client) throw new Error('RESTORE_FROM is set but the BACKUP_S3_* settings are missing or invalid.');
  const dir = dataDir(), tmp = join(dir, 'pinroute.restore.tmp'), live = join(dir, 'pinroute.db'), marker = join(dir, 'restored-from');
  const r = await fetchBackup(client, env.RESTORE_FROM, tmp);
  if (existsSync(marker) && readFileSync(marker, 'utf8').trim() === r.key) {
    rmSync(tmp, { force: true });
    log.log(`Already restored ${r.key}; remove RESTORE_FROM.`);
    return false;
  }
  if (existsSync(live)) {
    try { const old = new DatabaseSync(live); old.exec('PRAGMA wal_checkpoint(TRUNCATE)'); old.close(); } catch { /* not a database: kept as it is */ }
    let kept = `${live}.before-restore-${new Date().toISOString().replace(/[-:]|\.\d{3}/g, '')}`;
    for (let i = 1; existsSync(kept); i++) kept = `${kept.replace(/-\d+$/, '')}-${i}`;
    renameSync(live, kept);
  }
  for (const f of ['-wal', '-shm']) rmSync(live + f, { force: true });
  renameSync(tmp, live);
  writeFileSync(marker, r.key);
  log.log(`Restored ${r.key} (${r.trips} trips). The old database is kept as pinroute.db.before-restore-*; remove RESTORE_FROM now.`);
  return true;
}
