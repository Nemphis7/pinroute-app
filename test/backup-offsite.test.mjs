// Off-volume backups: upload, keep the last N, skip when today's is there, and restore from the bucket.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';
import { backupOffsite, offsiteDays, offsiteOn } from '../src/backup.mjs';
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

test('off-volume: today\'s copy is uploaded gzipped once, and only the last N are kept', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pinroute-off-')), file = join(dir, 'x.db');
  writeFileSync(file, 'database bytes');
  for (const d of ['01', '02', '03']) objects.set(`pinroute-2026-11-${d}.db.gz`, Buffer.from('old'));
  const now = new Date('2026-11-04T10:00:00Z');
  const r = await backupOffsite({ client: client(), file, keep: 3, now });
  assert.equal(r.made, 'pinroute-2026-11-04.db.gz');
  assert.deepEqual(r.removed, ['pinroute-2026-11-01.db.gz'], 'older than the days kept, by date');
  assert.equal(gunzipSync(objects.get('pinroute-2026-11-04.db.gz')).toString(), 'database bytes');
  assert.equal((await backupOffsite({ client: client(), file, keep: 3, now })).made, null, 'not uploaded twice');
  assert.deepEqual(await client().list('pinroute-'), ['pinroute-2026-11-02.db.gz', 'pinroute-2026-11-03.db.gz', 'pinroute-2026-11-04.db.gz']);
  assert.ok(signed.every(Boolean), 'every request is signed');
});

test('off-volume: needs all four settings, https (except localhost), and honours the day counts', () => {
  assert.equal(s3FromEnv({}), null);
  assert.equal(offsiteOn({ BACKUP_S3_ENDPOINT: 'https://e', BACKUP_S3_BUCKET: 'b' }), false);
  assert.equal(offsiteOn({ BACKUP_S3_ENDPOINT: 'https://e', BACKUP_S3_BUCKET: 'b', BACKUP_S3_ACCESS_KEY_ID: 'a', BACKUP_S3_SECRET_ACCESS_KEY: 's' }), true);
  assert.equal(offsiteOn({ BACKUP_DAYS: '0', BACKUP_S3_ENDPOINT: 'https://e', BACKUP_S3_BUCKET: 'b', BACKUP_S3_ACCESS_KEY_ID: 'a', BACKUP_S3_SECRET_ACCESS_KEY: 's' }), false);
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
  assert.equal(r.skipped, 'empty'); assert.equal(r.made, null);
  const down = s3Client({ endpoint, bucket: 'bkt', accessKeyId: 'AK', secretAccessKey: 'SK' });
  await assert.rejects(backupOffsite({ client: { ...down, list: async () => { throw new Error('Backup store said 500'); } }, file, now: new Date() }), /500/);
});
