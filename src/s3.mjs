// A very small S3 client (Signature V4 over fetch) for the off-volume backups: put, get, list and delete one bucket.
// Works with Railway Buckets and any S3-compatible store. HTTPS only (plain http is allowed for localhost, for tests).
import { createHash, createHmac } from 'node:crypto';

const sha = (d) => createHash('sha256').update(d).digest('hex');
const hmac = (k, d) => createHmac('sha256', k).update(d).digest();
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const encPath = (k) => '/' + k.split('/').map(enc).join('/');

// Reads BACKUP_S3_ENDPOINT, _BUCKET, _ACCESS_KEY_ID, _SECRET_ACCESS_KEY, _REGION (default auto), _PATH_STYLE (1 for path style)
export function s3FromEnv(env = process.env) {
  const endpoint = env.BACKUP_S3_ENDPOINT, bucket = env.BACKUP_S3_BUCKET;
  const accessKeyId = env.BACKUP_S3_ACCESS_KEY_ID, secretAccessKey = env.BACKUP_S3_SECRET_ACCESS_KEY;
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  try { return s3Client({ endpoint, bucket, accessKeyId, secretAccessKey, region: env.BACKUP_S3_REGION || 'auto', pathStyle: env.BACKUP_S3_PATH_STYLE === '1' }); }
  catch { return null; }                                 // a bad address must never take the server down
}

export function s3Client({ endpoint, bucket, accessKeyId, secretAccessKey, region = 'auto', pathStyle = false }) {
  const base = new URL(endpoint);
  const local = ['localhost', '127.0.0.1'].includes(base.hostname);
  if (base.protocol !== 'https:' && !local) throw new Error('The backup store must be an https:// address.');
  const host = pathStyle || local ? base.host : `${bucket}.${base.host}`;
  const prefix = pathStyle || local ? '/' + enc(bucket) : '';

  async function call(method, key, { query = '', body = Buffer.alloc(0) } = {}) {
    const path = prefix + (key ? encPath(key) : '/');
    const amz = new Date().toISOString().replace(/[-:]|\.\d{3}/g, ''), day = amz.slice(0, 8);
    const payload = sha(body);
    const headers = { host, 'x-amz-content-sha256': payload, 'x-amz-date': amz };
    const names = Object.keys(headers).sort();
    const canonical = [method, path, query, names.map((n) => `${n}:${headers[n]}\n`).join(''), names.join(';'), payload].join('\n');
    const scope = `${day}/${region}/s3/aws4_request`;
    const sts = ['AWS4-HMAC-SHA256', amz, scope, sha(canonical)].join('\n');
    const kSign = hmac(hmac(hmac(hmac('AWS4' + secretAccessKey, day), region), 's3'), 'aws4_request');
    const auth = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${hmac(kSign, sts).toString('hex')}`;
    const res = await fetch(`${base.protocol}//${host}${path}${query ? '?' + query : ''}`, {
      method, headers: { ...headers, authorization: auth }, body: method === 'PUT' ? body : undefined, signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) {
      const code = /<Code>([A-Za-z]+)<\/Code>/.exec(await res.text().catch(() => ''))?.[1];   // e.g. SignatureDoesNotMatch; no secrets in it
      throw new Error(`Backup store said ${res.status}${code ? ` (${code})` : ''} for ${method} ${key || 'list'}`);
    }
    return res;
  }

  return {
    put: async (key, body) => { await (await call('PUT', key, { body })).arrayBuffer(); },
    get: async (key) => Buffer.from(await (await call('GET', key)).arrayBuffer()),
    del: async (key) => { await (await call('DELETE', key)).arrayBuffer(); },
    async list(pfx = '') {
      const xml = await (await call('GET', '', { query: `list-type=2&prefix=${enc(pfx)}` })).text();
      return [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1].replace(/&amp;/g, '&')).sort();
    },
  };
}
