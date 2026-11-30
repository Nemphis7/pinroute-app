// Daily backups of the database: one copy a day in <DATA_DIR>/backups, the last BACKUP_DAYS kept (default 7, 0 turns
// them off). They guard against a bad change or a broken file; they sit on the same volume, so they don't help if the
// volume is lost. For that, when a bucket is set (BACKUP_S3_*, see README) each day's copy is also gzipped and uploaded
// to it over https and the last BACKUP_OFFSITE_DAYS kept (default 14). A person's deleted data leaves the backups as
// they age out.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { copyTo, dataDir } from './store.mjs';
import { s3FromEnv } from './s3.mjs';

const NAME = /^pinroute-(\d{4}-\d{2}-\d{2})\.db$/;
export const keepDays = (env = process.env) => {
  const n = Number(env.BACKUP_DAYS ?? 7);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 7;
};

export const offsiteDays = (env = process.env) => {
  const n = Number(env.BACKUP_OFFSITE_DAYS ?? 14);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 14;
};
export const offsiteOn = (env = process.env) => !!s3FromEnv(env) && keepDays(env) > 0;
const OBJ = /^pinroute-\d{4}-\d{2}-\d{2}\.db\.gz$/;

// Makes sure today's copy is in the bucket (uploading the local file, gzipped), then removes the oldest beyond `keep`.
export async function backupOffsite({ client, file, keep = 14, now = new Date() }) {
  const key = `pinroute-${now.toISOString().slice(0, 10)}.db.gz`;
  const have = (await client.list('pinroute-')).filter((k) => OBJ.test(k));
  let made = null;
  if (!have.includes(key)) { await client.put(key, gzipSync(readFileSync(file))); made = key; have.push(key); have.sort(); }
  const removed = have.slice(0, Math.max(0, have.length - keep));
  for (const k of removed) await client.del(k);
  return { made, removed };
}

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
  const all = readdirSync(dir).filter((f) => NAME.test(f)).sort();
  const removed = all.slice(0, Math.max(0, all.length - keep));
  for (const f of removed) rmSync(join(dir, f), { force: true });
  return { made, removed };
}

// On the server: a first copy a minute after start, then a check every six hours (one copy a day at most)
export function scheduleBackups({ env = process.env, log = console } = {}) {
  if (!keepDays(env)) return null;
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
      if (o.made) log.log(`Off-volume backup saved (${o.made}); ${o.removed.length} old one${o.removed.length === 1 ? '' : 's'} removed.`);
    } catch (e) { log.error('Off-volume backup failed:', e.message); }
  };
  const first = setTimeout(run, 60_000);
  const every = setInterval(run, 6 * 3600_000);
  first.unref(); every.unref();
  return { stop: () => { clearTimeout(first); clearInterval(every); } };
}
