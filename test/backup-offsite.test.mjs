// Off-volume backups: upload, keep the last N, skip when today's is there, and restore from the bucket.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync, gzipSync } from 'node:zlib';
import { restoreAtStart } from '../src/restore.mjs';
import { existsSync, readdirSync, mkdirSync, rmSync } from 'node:fs';
import { backupNow, backupOffsite, offsiteDays, offsiteOn, scheduleBackups } from '../src/backup.mjs';
import { s3Client, s3FromEnv } from '../src/s3.mjs';

const objects = new Map(), signed = [];
let srv, endpoint;
before(async () => {
  srv = http.createServer((req, res) => {
    signed.push(/^AWS4-HMAC-SHA256 Credential=AK\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/.test(req.headers.authorization || ''));
    const u = new URL(req.url, 'http://x'), key = decodeURIComponent(u.pathname.replace(/^\/bkt\/?/, ''));
    const chunks = []; req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (req.method === 'PUT') { objects.set(key, Buffer.concat(chunks)); return res.end(); }
      if (req.method === 'DELETE') { objects.delete(key); res.statusCode = 204; return res.end(); }
      if (key) return objects.has(key) ? res.end(objects.get(key)) : (res.statusCode = 404, res.end());
      const p = u.searchParams.get('prefix') || '';
      res.end(`<ListBucketResult>${[...objects.keys()].filter((k) => k.startsWith(p)).map((k) => `<Contents><Key>${k}</Key></Contents>`).join('')}</ListBucketResult>`);
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  endpoint = `http://127.0.0.1:${srv.address().port}`;
});
after(() => srv.close());

const client = () => s3Client({ endpoint, bucket: 'bkt', accessKeyId: 'AK', secretAccessKey: 'SK' });
const BUCKET = () => ({ BACKUP_S3_ENDPOINT: endpoint, BACKUP_S3_BUCKET: 'bkt', BACKUP_S3_ACCESS_KEY_ID: 'AK', BACKUP_S3_SECRET_ACCESS_KEY: 'SK' });

test('off-volume: today\'s copy is uploaded gzipped once, and only the last N are kept', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pinroute-off-')), file = join(dir, 'x.db');
  const d = new DatabaseSync(file); d.exec("CREATE TABLE trips (id TEXT); INSERT INTO trips VALUES ('a')"); d.close();
  for (const old of ['01', '02', '03']) objects.set(`pinroute-2026-11-${old}.db.gz`, Buffer.from('old'));
  const now = new Date('2026-11-04T10:00:00Z');
  const r = await backupOffsite({ client: client(), file, keep: 3, now });
  assert.equal(r.made, 'pinroute-2026-11-04.db.gz');
  assert.deepEqual(r.removed, ['pinroute-2026-11-01.db.gz'], 'older than the days kept, by date');
  assert.ok(gunzipSync(objects.get('pinroute-2026-11-04.db.gz')).equals(readFileSync(file)), 'the very file');
  assert.equal((await backupOffsite({ client: client(), file, keep: 3, now })).made, null, 'not uploaded twice');
  assert.deepEqual(await client().list('pinroute-'), ['pinroute-2026-11-02.db.gz', 'pinroute-2026-11-03.db.gz', 'pinroute-2026-11-04.db.gz']);
  assert.ok(signed.every(Boolean), 'every request is signed');
});

test('off-volume: needs all four settings, https (except localhost), and honours the day counts', () => {
  assert.equal(s3FromEnv({}), null);
  assert.equal(offsiteOn({ BACKUP_S3_ENDPOINT: 'https://e', BACKUP_S3_BUCKET: 'b' }), false);
  assert.equal(offsiteOn({ BACKUP_S3_ENDPOINT: 'https://e', BACKUP_S3_BUCKET: 'b', BACKUP_S3_ACCESS_KEY_ID: 'a', BACKUP_S3_SECRET_ACCESS_KEY: 's' }), true);
  assert.equal(offsiteOn({ BACKUP_DAYS: '0', BACKUP_S3_ENDPOINT: 'https://e', BACKUP_S3_BUCKET: 'b', BACKUP_S3_ACCESS_KEY_ID: 'a', BACKUP_S3_SECRET_ACCESS_KEY: 's' }), false);
  assert.equal(offsiteOn({ BACKUP_DAYS: '', BACKUP_S3_ENDPOINT: 'https://e', BACKUP_S3_BUCKET: 'b', BACKUP_S3_ACCESS_KEY_ID: 'a', BACKUP_S3_SECRET_ACCESS_KEY: 's' }), true, 'left empty is not off');
  assert.throws(() => s3Client({ endpoint: 'http://example.com', bucket: 'b', accessKeyId: 'a', secretAccessKey: 's' }), /https/);
  assert.equal(offsiteDays({}), 14);
  assert.equal(offsiteDays({ BACKUP_OFFSITE_DAYS: '30' }), 30);
  assert.equal(offsiteDays({ BACKUP_OFFSITE_DAYS: '0' }), 14);
  assert.equal(s3FromEnv({ BACKUP_S3_ENDPOINT: 't3.storageapi.dev', BACKUP_S3_BUCKET: 'b', BACKUP_S3_ACCESS_KEY_ID: 'a', BACKUP_S3_SECRET_ACCESS_KEY: 's' }), null, 'a bad address is ignored, not thrown');
});

test('restore script: lists, downloads the newest and checks the database', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pinroute-rs-')), src = join(dir, 'src.db');
  const db = new DatabaseSync(src);
  db.exec("CREATE TABLE trips (id TEXT); INSERT INTO trips VALUES ('a'), ('b');"); db.close();
  await backupOffsite({ client: client(), file: src, keep: 3, now: new Date('2026-11-09T10:00:00Z') });
  const env = { ...process.env, BACKUP_S3_ENDPOINT: endpoint, BACKUP_S3_BUCKET: 'bkt', BACKUP_S3_ACCESS_KEY_ID: 'AK', BACKUP_S3_SECRET_ACCESS_KEY: 'SK' };
  const run = async (...a) => (await promisify(execFile)('node', ['--disable-warning=ExperimentalWarning', 'scripts/restore-backup.mjs', ...a], { env, encoding: 'utf8' })).stdout;   // async: the fake bucket runs in this process
  assert.match(await run('list'), /pinroute-2026-11-09\.db\.gz/);
  const out = join(dir, 'out.db');
  assert.match(await run('get', '', out), /Restored pinroute-2026-11-09\.db\.gz .*integrity ok, 2 trips/);
});

test('off-volume: an empty database does not push good copies out; failures are logged, not thrown', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pinroute-em-')), file = join(dir, 'empty.db');
  const d = new DatabaseSync(file); d.exec('CREATE TABLE trips (id TEXT)'); d.close();
  const r = await backupOffsite({ client: client(), file, keep: 14, now: new Date('2026-11-20T10:00:00Z') });
  assert.equal(r.skipped, 'empty'); assert.equal(r.made, null); assert.deepEqual(r.removed, [], 'good copies survive');
  const down = s3Client({ endpoint, bucket: 'bkt', accessKeyId: 'AK', secretAccessKey: 'SK' });
  await assert.rejects(backupOffsite({ client: { ...down, list: async () => { throw new Error('Backup store said 500'); } }, file, now: new Date() }), /500/);
});

test('off-volume: after weeks without uploads the last three copies stay, and the old ones are gone once there are three new ones', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pinroute-gap-')), file = join(dir, 'x.db');
  const d = new DatabaseSync(file); d.exec("CREATE TABLE trips (id TEXT); INSERT INTO trips VALUES ('the only one')"); d.close();
  objects.clear();
  for (const old of ['01', '02', '03', '04', '05']) objects.set(`pinroute-2026-11-${old}.db.gz`, Buffer.from('good'));
  const day = async (d, keep = 14) => { await backupOffsite({ client: client(), file, keep, now: new Date(`2026-11-${d}T10:00:00Z`) }); return [...objects.keys()].sort().map((k) => k.slice(17, 19)).join(' '); };
  assert.equal(await day('26'), '04 05 26', 'never below three');
  assert.equal(await day('27'), '05 26 27');
  assert.equal(await day('28'), '26 27 28');
  assert.equal(await day('29'), '26 27 28 29', 'from then on by age alone');
  assert.equal(await day('30', 1), '30', 'fewer than three when fewer are asked for');
});

test('off-volume: a local copy that cannot be read is not uploaded, costs no good copy, and the log says so', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pinroute-bad-')), today = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  mkdirSync(join(dir, 'backups'));
  for (const n of [0, 1]) writeFileSync(join(dir, 'backups', `pinroute-${today(n)}.db`), 'SQLite format 3\0' + 'garbage'.repeat(500));   // tomorrow too, should midnight pass meanwhile
  const file = join(dir, 'backups', `pinroute-${today(0)}.db`);
  objects.clear();
  assert.deepEqual(await backupOffsite({ client: client(), file, keep: 1, now: new Date() }), { made: null, removed: [], skipped: 'unreadable' }, 'not even into an empty bucket');
  for (const old of ['01', '02', '03']) objects.set(`pinroute-2026-11-${old}.db.gz`, Buffer.from('good'));
  // the server's own run, a minute after its start
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const prev = process.env.DATA_DIR; process.env.DATA_DIR = dir;
  try {
    const said = [], say = (...a) => said.push(a.join(' ')), late = Date.now() + 10_000;
    const run = scheduleBackups({ env: { ...BUCKET(), BACKUP_OFFSITE_DAYS: '1' }, log: { log: say, error: say } });
    t.after(() => run.stop());
    t.mock.timers.tick(60_000);
    while (!said.length && Date.now() < late) await new Promise((r) => setImmediate(r));
    assert.match(said.join(), /^Off-volume backup skipped: today's copy on the volume \(pinroute-\d{4}-\d{2}-\d{2}\.db\) cannot be read\./);
    assert.equal(objects.size, 3, 'the good copies stay');
  } finally { if (prev === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = prev; }
});

test('RESTORE_FROM: keeps the old database with its recent writes, and runs once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pinroute-rf-')), data = join(dir, 'data');
  mkdirSync(data);
  const src = join(dir, 'src.db'); let d = new DatabaseSync(src); d.exec("CREATE TABLE trips (id TEXT); INSERT INTO trips VALUES ('backup')"); d.close();
  await backupOffsite({ client: client(), file: src, keep: 30, now: new Date('2026-11-25T10:00:00Z') });
  const live = join(data, 'pinroute.db'); d = new DatabaseSync(live);
  d.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE trips (id TEXT); INSERT INTO trips VALUES ('a'),('b'),('c')");   // writes still in the WAL
  const env = { DATA_DIR: data, RESTORE_FROM: 'latest', BACKUP_S3_ENDPOINT: endpoint, BACKUP_S3_BUCKET: 'bkt', BACKUP_S3_ACCESS_KEY_ID: 'AK', BACKUP_S3_SECRET_ACCESS_KEY: 'SK' };
  const log = { log() {} };
  const prev = process.env.DATA_DIR; process.env.DATA_DIR = data;
  try {
    assert.equal(await restoreAtStart(env, log), true);
    d.close();
    const kept = readdirSync(data).find((f) => f.startsWith('pinroute.db.before-restore-'));
    assert.equal(new DatabaseSync(join(data, kept)).prepare('SELECT COUNT(*) n FROM trips').get().n, 3, 'old writes kept');
    assert.equal(new DatabaseSync(live).prepare('SELECT id FROM trips').get().id, 'backup');
    assert.equal(await restoreAtStart(env, log), false, 'second start does not roll back again');
    assert.equal(readdirSync(data).filter((f) => /^pinroute\.db\.before-restore-\d+T\d+Z$/.test(f)).length, 1);
    await assert.rejects(restoreAtStart({ ...env, RESTORE_FROM: 'pinroute-1999-01-01.db.gz' }, log), /No such backup/);
    assert.ok(existsSync(live), 'live database untouched by a failed restore');
  } finally { if (prev === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = prev; }
});

// A data folder, a bucket of its own, and the server's start as far as the restore goes
async function restoring(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'pinroute-rl-')), data = join(dir, 'data'), live = join(data, 'pinroute.db');
  mkdirSync(data); objects.clear();
  const make = (file, ids) => { const d = new DatabaseSync(file); d.exec(`CREATE TABLE IF NOT EXISTS trips (id TEXT); DELETE FROM trips; INSERT INTO trips VALUES ${ids.map((i) => `('${i}')`)}`); d.close(); };
  const bucket = (day, ...ids) => { const f = join(dir, `${day}.db`); make(f, ids); objects.set(`pinroute-${day}.db.gz`, gzipSync(readFileSync(f))); };
  const save = (...ids) => make(live, ids);
  const trips = () => { const d = new DatabaseSync(live, { readOnly: true }); try { return d.prepare('SELECT id FROM trips ORDER BY id').all().map((r) => r.id).join(' '); } finally { d.close(); } };
  const said = [], start = (RESTORE_FROM, more) => restoreAtStart({ RESTORE_FROM, ...BUCKET(), ...more }, { log: (l) => said.push(l) });
  const prev = process.env.DATA_DIR; process.env.DATA_DIR = data;
  try { await fn({ bucket, save, trips, start, said, live, data, marker: join(data, 'restored-from') }); } finally { if (prev === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = prev; }
}

test('RESTORE_FROM=latest left set: the next day\'s copy is not put over what was saved since, and the bucket is not needed', () => restoring(async ({ bucket, save, trips, start, said, live }) => {
  bucket('2026-12-01', 'first');
  assert.equal(await start('latest'), true);
  assert.equal(trips(), 'first');
  bucket('2026-12-02', 'first', 'second'); save('first', 'second', 'third');   // a day later: that day's copy, then more is saved
  const asked = signed.length;
  assert.equal(await start('latest'), false, 'a deploy starts the server again');
  assert.equal(await start(' latest ', { BACKUP_S3_BUCKET: '' }), false, 'with the bucket switched off too');
  assert.equal(trips(), 'first second third');
  assert.equal(signed.length, asked, 'the bucket is not asked');
  // With the database gone there is nothing to protect
  rmSync(live);
  assert.equal(await start('latest'), true);
  assert.equal(await start('latest'), false);
  assert.match(said.at(-1), /^Already restored pinroute-2026-12-02/, 'the copy that is in place now');
}));

// Rolling back to the deploy that restored brings its settings back with it
test('RESTORE_FROM works once for good, after starts without it and other restores too; a number behind it asks again', () => restoring(async ({ bucket, save, trips, start, said }) => {
  bucket('2026-12-01', 'first');
  assert.equal(await start('latest'), true);
  bucket('2026-12-02', 'first', 'second'); save('first', 'second', 'third');
  assert.equal(await start(' '), false, 'taken out, as the log asks');
  assert.equal(await start('latest'), false, 'and back again');
  assert.equal(trips(), 'first second third');
  assert.equal(said.at(-1), 'Already restored pinroute-2026-12-01.db.gz, so the database stays as it is; remove RESTORE_FROM. To restore again, set RESTORE_FROM=latest 2.');
  assert.equal(await start('latest 2'), true, 'what the log says works');
  assert.equal(trips(), 'first second');
  save('fourth');
  for (const asked of ['latest 2', ' latest  2 ', 'latest', 'pinroute-2026-12-01.db.gz', 'pinroute-2026-12-02.db.gz']) assert.equal(await start(asked, { BACKUP_S3_BUCKET: '' }), false, asked);
  assert.equal(trips(), 'fourth');
  assert.match(said.at(-1), /^Already restored pinroute-2026-12-02\.db\.gz, .* set RESTORE_FROM=pinroute-2026-12-02\.db\.gz 2\.$/);
  await start('latest 2'); assert.match(said.at(-1), /set RESTORE_FROM=latest 3\.$/);
  assert.equal(await start('pinroute-2026-12-01.db.gz 2'), true, 'the same copy by its name');
  assert.equal(trips(), 'first');
}));

test('RESTORE_FROM=latest while the newest copy is one restored by its name is the same wish, and stays answered', () => restoring(async ({ bucket, save, trips, start }) => {
  bucket('2026-12-01', 'first');
  assert.equal(await start('pinroute-2026-12-01.db.gz'), true);
  save('later');
  assert.equal(await start('latest'), false);
  bucket('2026-12-02', 'second');
  assert.equal(await start('latest'), false);
  assert.equal(trips(), 'later');
}));

test('a restore marker that holds only the copy, as they used to, still counts; another copy by name is a new wish', () => restoring(async ({ bucket, save, trips, start, marker }) => {
  bucket('2026-12-01', 'first'); bucket('2026-12-02', 'second'); save('today');
  writeFileSync(marker, 'pinroute-2026-12-01.db.gz');
  assert.equal(await start('latest'), false);
  assert.equal(await start('pinroute-2026-12-01.db.gz', { BACKUP_S3_BUCKET: '' }), false, 'and needs no bucket');
  assert.equal(trips(), 'today');
  assert.equal(await start('pinroute-2026-12-02.db.gz'), true);
  assert.equal(trips(), 'second');
  // "latest" while that copy is the newest is the same copy, and stays answered when the bucket gets a newer one
  save('later');
  assert.equal(await start('latest'), false);
  bucket('2026-12-03', 'third');
  assert.equal(await start('latest'), false);
  assert.equal(trips(), 'later');
}));

test('an old database that cannot be read is kept with the changes in its -wal file, for as many days as a backup from the restore on', () => restoring(async ({ bucket, trips, start, said, live, data }) => {
  bucket('2026-12-01', 'first');
  // Three trips, the last one still in the -wal file, then a damaged first page: what a server stopped by a power cut can leave
  const other = join(data, '..', 'other.db'), d = new DatabaseSync(other);
  d.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE trips (id TEXT); INSERT INTO trips VALUES ('a'),('b'); PRAGMA wal_checkpoint(TRUNCATE); INSERT INTO trips VALUES ('newest')");
  const whole = readFileSync(other), wal = readFileSync(`${other}-wal`), long = new Date(Date.now() - 400 * 864e5);
  d.close();
  writeFileSync(live, Buffer.concat([Buffer.alloc(100, 7), whole.subarray(100)])); writeFileSync(`${live}-wal`, wal);
  for (const f of [live, `${live}-wal`]) utimesSync(f, long, long);                      // nobody saved anything for a year
  assert.equal(await start('latest'), true);
  assert.equal(trips(), 'first');
  assert.match(said[0], /^The old database cannot be read \(file is not a database\)\. It is kept as it is, together with its -wal file/);
  const kept = () => readdirSync(data).filter((f) => f.startsWith('pinroute.db.before-restore-')), [file, log] = kept().map((f) => join(data, f));
  assert.deepEqual([kept().length, log], [2, `${file}-wal`]);
  assert.ok(readFileSync(log).equals(wal), 'untouched');
  backupNow({ dir: join(data, 'backups'), keep: 14 });
  assert.equal(kept().length, 2, 'the next clean-up leaves them');
  const mended = join(data, '..', 'mended.db');                                          // its first page put right: the newest change is there
  writeFileSync(mended, Buffer.concat([whole.subarray(0, 100), readFileSync(file).subarray(100)])); writeFileSync(`${mended}-wal`, readFileSync(log));
  const m = new DatabaseSync(mended); assert.equal(m.prepare('SELECT COUNT(*) n FROM trips').get().n, 3); m.close();
  const past = new Date(Date.now() - 15 * 864e5);
  for (const f of [file, log]) { assert.ok(Date.now() - statSync(f).mtimeMs < 60_000); utimesSync(f, past, past); }
  backupNow({ dir: join(data, 'backups'), keep: 14 });
  assert.deepEqual(kept(), [], 'and after the days a backup is kept both go');
}));

test('changes in a -wal file whose database is empty or gone are kept too', () => restoring(async ({ bucket, trips, start, live, data }) => {
  const wal = Buffer.from('changes that were never folded in');
  for (const [day, make] of [['2026-12-01', () => writeFileSync(live, '')], ['2026-12-02', () => rmSync(live, { force: true })]]) {
    bucket(day, day); make(); writeFileSync(`${live}-wal`, wal);
    assert.equal(await start(`pinroute-${day}.db.gz`), true);
    assert.equal(trips(), day);
    const kept = readdirSync(data).filter((f) => /before-restore-.*-wal$/.test(f));
    assert.equal(kept.length, 1, day); assert.ok(readFileSync(join(data, kept[0])).equals(wal)); rmSync(join(data, kept[0]));
  }
}));

test('a restore that fails leaves no copy behind, and one that was cut off is cleared up; a data folder that is not there yet is made', () => restoring(async ({ bucket, save, trips, start, live, data }) => {
  const tmp = join(data, 'pinroute.restore.tmp');
  save('today');
  for (const bad of [Buffer.from('SQLite format 3\0' + 'garbage'.repeat(500)), Buffer.from('no database at all')]) {
    objects.set('pinroute-2026-12-03.db.gz', gzipSync(bad));
    await assert.rejects(start('latest'));
    assert.deepEqual([existsSync(tmp), trips()], [false, 'today']);
  }
  writeFileSync(tmp, 'half a copy');
  assert.equal(await start(''), false);
  assert.ok(!existsSync(tmp));
  rmSync(data, { recursive: true }); objects.clear(); bucket('2026-12-01', 'first');
  assert.equal(await start('latest'), true);
  assert.equal(trips(), 'first'); assert.ok(existsSync(live));
}));
