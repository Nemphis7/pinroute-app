// Daily backups of the database: one copy a day in <DATA_DIR>/backups, the last BACKUP_DAYS kept (default 7, 0 turns
// them off). They guard against a bad change or a broken file; they sit on the same volume, so Railway's own volume
// backups are what guard against losing the volume itself. A person's deleted data leaves the backups as they age out.
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { copyTo, dataDir } from './store.mjs';

const NAME = /^pinroute-(\d{4}-\d{2}-\d{2})\.db$/;
export const keepDays = (env = process.env) => {
  const n = Number(env.BACKUP_DAYS ?? 7);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 7;
};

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
  const run = () => {
    try {
      const r = backupNow({ keep: keepDays(env) });
      if (r.made) log.log(`Backup saved (${r.made.split('/').pop()}); ${r.removed.length} old one${r.removed.length === 1 ? '' : 's'} removed.`);
    } catch (e) { log.error('Backup failed:', e.message); }
  };
  const first = setTimeout(run, 60_000);
  const every = setInterval(run, 6 * 3600_000);
  first.unref(); every.unref();
  return { stop: () => { clearTimeout(first); clearInterval(every); } };
}
