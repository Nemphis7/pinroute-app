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
// writes folded in). Runs once for what RESTORE_FROM asks for: a marker in the data folder holds the copy put in place
// and what was asked for, so a later start with the same RESTORE_FROM never rolls the database back again ("latest" is
// another copy every day) and does not need the bucket. A start without RESTORE_FROM takes the marker away: from then on
// the same can be asked for again.
export async function restoreAtStart(env = process.env, log = console) {
  const dir = dataDir(), tmp = join(dir, 'pinroute.restore.tmp'), live = join(dir, 'pinroute.db'), marker = join(dir, 'restored-from');
  const asked = (env.RESTORE_FROM || '').trim();
  if (!asked) { try { rmSync(marker, { force: true }); } catch { /* a broken data folder: opening the database says so */ } return false; }
  const done = existsSync(marker) && existsSync(live);   // a marker with no database beside it answers nothing
  // A marker written before the wish was kept holds the copy alone. It answers "latest" too: read as a new wish, a
  // RESTORE_FROM=latest that was left set would put a daily copy over everything saved since.
  const [key, by = 'latest'] = done ? readFileSync(marker, 'utf8').trim().split(' ') : [];
  const already = () => { log.log(`Already restored ${key}, so the database stays as it is; remove RESTORE_FROM. To restore again, start once without it first.`); return false; };
  if (done && (asked === by || asked === key)) return already();
  const client = s3FromEnv(env);
  if (!client) throw new Error('RESTORE_FROM is set but the BACKUP_S3_* settings are missing or invalid.');
  const r = await fetchBackup(client, asked, tmp);
  if (r.key === key) {   // asked for by its other name, but this very copy was put in place before
    rmSync(tmp, { force: true });
    writeFileSync(marker, `${key} ${asked}`);
    return already();
  }
  if (existsSync(live)) {
    try { const old = new DatabaseSync(live); old.exec('PRAGMA wal_checkpoint(TRUNCATE)'); old.close(); } catch { /* not a database: kept as it is */ }
    let kept = `${live}.before-restore-${new Date().toISOString().replace(/[-:]|\.\d{3}/g, '')}`;
    for (let i = 1; existsSync(kept); i++) kept = `${kept.replace(/-\d+$/, '')}-${i}`;
    renameSync(live, kept);
  }
  for (const f of ['-wal', '-shm']) rmSync(live + f, { force: true });
  renameSync(tmp, live);
  writeFileSync(marker, `${r.key} ${asked}`);
  log.log(`Restored ${r.key} (${r.trips} trips). The old database is kept as pinroute.db.before-restore-*; remove RESTORE_FROM now.`);
  return true;
}
