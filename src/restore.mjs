// Restoring a database from the off-volume backups: used by scripts/restore-backup.mjs and, for one deploy, by the
// server when RESTORE_FROM is set (a backup name such as pinroute-2026-11-30.db.gz, or "latest").
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { dataDir } from './store.mjs';
import { s3FromEnv } from './s3.mjs';

// Downloads one backup (the newest if `name` is empty or "latest") to `out` and checks it is a whole database. A copy that is
// broken, or did not fit on the disk, is not left there.
export async function fetchBackup(client, name, out) {
  const keys = (await client.list('pinroute-')).filter((k) => /^pinroute-\d{4}-\d{2}-\d{2}\.db\.gz$/.test(k));
  const key = !name || name === 'latest' ? keys.at(-1) : name;
  if (!key || !keys.includes(key)) throw new Error(`No such backup: ${key || '(none)'}`);
  const copy = gunzipSync(await client.get(key));
  let db = null;
  try {
    writeFileSync(out, copy);
    db = new DatabaseSync(out, { readOnly: true });
    const ok = db.prepare('PRAGMA integrity_check').get().integrity_check;
    if (ok !== 'ok') throw new Error(`${key} failed the integrity check: ${ok}`);
    const { trips } = db.prepare('SELECT COUNT(*) trips FROM trips').get();
    db.close();
    return { key, trips };
  } catch (e) { db?.close(); rmSync(out, { force: true }); throw e; }
}

// Before the store opens: puts the backup in place as pinroute.db, keeping the old file beside it (with its recent
// writes folded in, or beside it too when it can't be read). Runs once for what RESTORE_FROM asks for: a marker in the data folder has a line for every restore,
// with the copy put in place and what was asked for, so a later start with the same RESTORE_FROM never rolls the database
// back again ("latest" is another copy every day) and does not need the bucket. The marker stays: a roll back to the deploy
// that had RESTORE_FROM brings the setting back too. A number behind it ("latest 2") asks for the same once more.
export async function restoreAtStart(env = process.env, log = console) {
  const dir = dataDir(), tmp = join(dir, 'pinroute.restore.tmp'), live = join(dir, 'pinroute.db'), marker = join(dir, 'restored-from');
  const asked = (env.RESTORE_FROM || '').trim().replace(/\s+/g, ' ');
  if (!asked) { try { rmSync(tmp, { force: true }); } catch { /* a broken data folder: opening the database says so */ } return false; }   // a copy left by a restore that was cut off
  const [, name, again] = /^(.*?)(?: (\d+))?$/.exec(asked);
  // A marker with no database beside it answers nothing. A line written before the wish was kept holds the copy alone. It
  // answers "latest" too: read as a new wish, a RESTORE_FROM=latest that was left set would put a daily copy over everything
  // saved since.
  const done = (existsSync(marker) && existsSync(live) ? readFileSync(marker, 'utf8').trim().split('\n') : [])
    .map((l) => l.split(' ')).map(([key, ...by]) => ({ key, by: by.join(' ') || 'latest' }));
  const already = (key) => {
    let n = 2; while (done.some((d) => d.by === `${name} ${n}`)) n++;
    log.log(`Already restored ${key}, so the database stays as it is; remove RESTORE_FROM. To restore again, set RESTORE_FROM=${name} ${n}.`);
    return false;
  };
  const was = done.findLast((d) => d.by === asked || d.key === asked);
  if (was) return already(was.key);
  const client = s3FromEnv(env);
  if (!client) throw new Error('RESTORE_FROM is set but the BACKUP_S3_* settings are missing or invalid.');
  mkdirSync(dir, { recursive: true });
  const r = await fetchBackup(client, name, tmp), note = () => appendFileSync(marker, `\n${r.key} ${asked}`);
  if (!again && done.some((d) => d.key === r.key)) {   // asked for by its other name, but this very copy was put in place before
    rmSync(tmp, { force: true });
    note();
    return already(r.key);
  }
  const wal = `${live}-wal`, size = (f) => (existsSync(f) ? statSync(f).size : 0);
  if (existsSync(live) || size(wal)) {
    let old = null;
    // An empty file is not opened: SQLite deletes a -wal it finds beside one
    if (size(live)) try { old = new DatabaseSync(live); old.exec('PRAGMA wal_checkpoint(TRUNCATE)'); old.close(); old = null; } catch (e) { log.log(`The old database cannot be read (${e.message}). It is kept as it is, together with its -wal file if there is one.`); }
    let kept = `${live}.before-restore-${new Date().toISOString().replace(/[-:]|\.\d{3}/g, '')}`;
    for (let i = 1; existsSync(kept); i++) kept = `${kept.replace(/-\d+$/, '')}-${i}`;
    if (existsSync(live)) renameSync(live, kept);
    if (size(wal)) renameSync(wal, `${kept}-wal`);                                                            // changes not folded in: a repair needs them
    old?.close();                                                                                            // only now: before, SQLite would write them into a file it can't read, and delete them
    const now = new Date();
    for (const f of [kept, `${kept}-wal`]) if (existsSync(f)) utimesSync(f, now, now);                          // the days it is kept count from today, not from its last change
  }
  for (const f of ['-wal', '-shm']) rmSync(live + f, { force: true });
  renameSync(tmp, live);
  note();
  log.log(`Restored ${r.key} (${r.trips} trips). The old database is kept as pinroute.db.before-restore-*; remove RESTORE_FROM now.`);
  return true;
}
