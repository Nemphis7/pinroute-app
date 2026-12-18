// IndexNow: tells Bing, Yandex, Seznam and others (they share what they get) which pages of the site exist, so new and
// changed pages are crawled soon instead of whenever a crawler comes by. ChatGPT's web search draws on Bing's index.
// The key is public by design: the engines check that /<key>.txt on our own host returns it, which proves the pings
// are ours. A ping goes out once, a few seconds after the live server starts, and only when the list of pages changed
// or the last ping is a week old, so a busy day of deploys doesn't send the same pages again and again. Nothing runs in
// between. Off outside production and when the public address isn't https (tests, local runs, test environments).
import { SITE_PAGES } from './pages.mjs';
import { publicUrl } from './auth.mjs';
import { getMeta, setMeta } from './store.mjs';

export const INDEXNOW_KEY = '2896702f8988b2a15fce28c51de5168d';
export const KEY_PATH = `/${INDEXNOW_KEY}.txt`;
const WEEK = 7 * 864e5;

export const indexNowOn = (env = process.env) => env.INDEXNOW !== 'off' && env.RAILWAY_ENVIRONMENT_NAME === 'production' && /^https:\/\//.test(publicUrl(env));

// The pages to tell about now, or null when nothing is due. last: what the previous ping sent ({ at, urls }).
export function due(urls, last, now = Date.now()) {
  if (!last?.urls || now - Date.parse(last.at) >= WEEK) return urls;
  const before = new Set(last.urls);
  const fresh = urls.filter((u) => !before.has(u));
  return fresh.length ? fresh : null;
}

export async function pingIndexNow(env = process.env, { fetchFn = fetch, now = Date.now() } = {}) {
  if (!indexNowOn(env)) return null;
  const base = publicUrl(env), urls = SITE_PAGES(env).map((p) => base + p);
  let last = null;
  try { last = JSON.parse(getMeta('indexnow') || 'null'); } catch { /* an unreadable record counts as none */ }
  const send = due(urls, last, now);
  if (!send) return null;
  const res = await fetchFn('https://api.indexnow.org/indexnow', {
    method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host: new URL(base).host, key: INDEXNOW_KEY, keyLocation: base + KEY_PATH, urlList: send }),
    signal: AbortSignal.timeout(15000),
  });
  // 200 and 202 are taken; anything else is tried again at the next start
  if (res.status !== 200 && res.status !== 202) throw new Error(`IndexNow answered ${res.status}`);
  setMeta('indexnow', JSON.stringify({ at: new Date(now).toISOString(), urls }));
  return send.length;
}
