// Daily backups of the database: one copy a day in <DATA_DIR>/backups, the last BACKUP_DAYS kept (default 7, 0 turns
// all backups off). They guard against a bad change or a broken file; they sit on the same volume, so they don't help if
// the volume is lost. For that, when a bucket is set (BACKUP_S3_*, see README) each day's copy is also gzipped and
// uploaded to it over https and the last BACKUP_OFFSITE_DAYS kept (default 14). A person's deleted data leaves the
// backups as they age out.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { copyTo, dataDir, setMeta } from './store.mjs';
import { s3FromEnv } from './s3.mjs';

const NAME = /^pinroute-(\d{4}-\d{2}-\d{2})\.db$/;
export const keepDays = (env = process.env) => {
  const n = Number(String(env.BACKUP_DAYS ?? '').trim() || 7);   // set but left empty counts as not set
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 7;
};

export const offsiteDays = (env = process.env) => {
  const n = Number(env.BACKUP_OFFSITE_DAYS ?? 14);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 14;
};
export const offsiteOn = (env = process.env) => !!s3FromEnv(env) && keepDays(env) > 0;
const OBJ = /^pinroute-\d{4}-\d{2}-\d{2}\.db\.gz$/;

const tripCount = (file) => { try { const d = new DatabaseSync(file, { readOnly: true }); try { return d.prepare('SELECT COUNT(*) n FROM trips').get().n; } finally { d.close(); } } catch { return null; } };

// Makes sure today's copy is in the bucket (uploading the local file, gzipped), then removes every copy older than `keep`
// days. Only the last three always stay: after weeks without uploads, the first new copy must not cost all the old ones.
// A copy that cannot be read is not uploaded, and neither is a database with no trips while the bucket holds copies, so
// a fresh empty service after losing the volume can't push the good copies out.
export async function backupOffsite({ client, file, keep = 14, now = new Date() }) {
  const day = now.toISOString().slice(0, 10), key = `pinroute-${day}.db.gz`;
  const have = (await client.list('pinroute-')).filter((k) => OBJ.test(k));
  let made = null, skipped = null;
  if (!have.includes(key)) {
    const trips = tripCount(file);
    if (trips === null) skipped = 'unreadable';
    else if (!trips && have.length) skipped = 'empty';
    else { await client.put(key, gzipSync(readFileSync(file))); made = key; have.push(key); }
  }
  const cutoff = new Date(now.getTime() - (keep - 1) * 864e5).toISOString().slice(0, 10);
  const removed = skipped ? [] : have.sort().slice(0, -Math.min(3, keep)).filter((k) => k.slice(9, 19) < cutoff);   // nothing is deleted while the database looks lost
  for (const k of removed) await client.del(k);
  return { made, removed, skipped };
}

// The newest local daily copy: { day, bytes }, or null when there is none or the folder can't be read
export function lastBackup(dir = join(dataDir(), 'backups')) {
  try {
    const f = readdirSync(dir).filter((n) => NAME.test(n)).sort().at(-1);
    return f ? { day: NAME.exec(f)[1], bytes: statSync(join(dir, f)).size } : null;
  } catch { return null; }
}

// Remembers the outcome of the last upload attempt for the private stats page (a day and a word, nothing else)
const noteOffsite = (outcome) => { try { setMeta('offsite', `${new Date().toISOString().slice(0, 10)}|${outcome}`); } catch { /* not worth failing for */ } };

// Takes today's copy unless it exists, then removes the oldest beyond `keep`. Returns what it did, for the log and tests.
export function backupNow({ dir = join(dataDir(), 'backups'), keep = keepDays(), now = new Date() } = {}) {
  if (!keep) return { made: null, removed: [] };
  mkdirSync(dir, { recursive: true });
  const day = now.toISOString().slice(0, 10);
  const file = join(dir, `pinroute-${day}.db`);
  let made = null;
  if (!existsSync(file)) {
    const part = `${file}.part`;                    // a copy cut off half way never looks like a backup
    rmSync(part, { force: true });
    copyTo(part);
    renameSync(part, file);
    made = file;
  }
  const root = dirname(dir);
  for (const f of readdirSync(root)) {      // the old database kept by a restore goes with the other backups
    if (/^pinroute\.db\.before-restore-/.test(f) && Date.now() - statSync(join(root, f)).mtimeMs > keep * 864e5) rmSync(join(root, f), { force: true });
  }
  const all = readdirSync(dir).filter((f) => NAME.test(f)).sort();
  const removed = all.slice(0, Math.max(0, all.length - keep));
  for (const f of removed) rmSync(join(dir, f), { force: true });
  return { made, removed };
}

// On the server: a first copy a minute after start, then a check every six hours (one copy a day at most)
export function scheduleBackups({ env = process.env, log = console } = {}) {
  if (!keepDays(env)) return null;
  if (Object.keys(env).some((k) => k.startsWith('BACKUP_S3_') && env[k]) && !s3FromEnv(env)) log.error('BACKUP_S3_* is set but incomplete or not an https address: no off-volume backups.');
  const run = async () => {
    try {
      const r = backupNow({ keep: keepDays(env) });
      if (r.made) log.log(`Backup saved (${r.made.split('/').pop()}); ${r.removed.length} old one${r.removed.length === 1 ? '' : 's'} removed.`);
    } catch (e) { log.error('Backup failed:', e.message); return; }
    const client = s3FromEnv(env);
    if (!client) return;
    try {
      const day = new Date().toISOString().slice(0, 10);
      const o = await backupOffsite({ client, file: join(dataDir(), 'backups', `pinroute-${day}.db`), keep: offsiteDays(env) });
      noteOffsite(o.skipped ? 'skipped' : o.made ? 'saved' : 'there');
      if (o.skipped === 'empty') log.error('Off-volume backup skipped: the database has no trips but the bucket has copies. Restore (README) or remove old copies.');
      if (o.skipped === 'unreadable') log.error(`Off-volume backup skipped: today's copy on the volume (pinroute-${day}.db) cannot be read. The copies in the bucket stay.`);
      if (o.made) log.log(`Off-volume backup saved (${o.made}); ${o.removed.length} old one${o.removed.length === 1 ? '' : 's'} removed.`);
    } catch (e) { noteOffsite('failed'); log.error('Off-volume backup failed:', e.message); }
  };
  const first = setTimeout(run, 60_000);
  const every = setInterval(run, 6 * 3600_000);
  first.unref(); every.unref();
  return { stop: () => { clearTimeout(first); clearInterval(every); } };
}
