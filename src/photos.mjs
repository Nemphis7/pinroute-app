// A real photo for any place: the lead picture of the place's Wikipedia article (or its Wikidata picture), only when it
// is openly licensed, with the photographer's credit. Looked up once on demand and remembered for everyone (nothing
// personal is kept: a name, a rough position, the picture's address and credit). The picture itself is passed on from
// this server's own address, so the planner needs no other image host. The place is found by the article the AI named
// when it has one (checked: the article must exist and lie where the place is), else by name and position.
import { createHash } from 'node:crypto';
import { cleanCredit } from './credit.mjs';
import { makeCache } from './cache.mjs';
import * as db from './store.mjs';

const FREE = /^(cc[- ]by(-sa)?[- ]\d|cc0|public domain|pd[- ]|cc[- ]by(-sa)?$)/i;
// A lead picture that is a map, a flag, a coat of arms or several pictures in one is no photo of the place
const NOT_A_PHOTO = /map|flag|logo|locator|coat|seal|diagram|montage|collage|infobox|banner/i;
const DAY = 864e5;
const strip = (h) => String(h || '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim();
const plain = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s*\(.*?\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
const SMALL = new Set(['the', 'of', 'de', 'la', 'le', 'el', 'del', 'di', 'da', 'do', 'and', 'in', 'at', 'on']);
const words = (s) => plain(s).split(' ').filter((w) => w && !SMALL.has(w));
const rad = (d) => (d * Math.PI) / 180;
const km = (a, b) => {
  const x = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(x));
};
const located = (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon);

// The same place asked for again is the same key: its name, its position to a tenth of a degree, the article named
export function photoKey({ name, lat, lon, wiki }) {
  const at = located({ lat, lon }) ? `${lat.toFixed(1)},${lon.toFixed(1)}` : '';
  return createHash('sha1').update(`${plain(name)}|${at}|${plain(wiki)}`).digest('hex').slice(0, 16);
}

// An article's title names the place when one's words are all among the other's ("Wat Pho" and "Wat Pho temple";
// never "Bangkok" and "Suvarnabhumi Airport")
export function namesPlace(title, name) {
  const a = words(title), b = words(name);
  if (!a.length || !b.length) return false;
  const joined = (list, other) => list.every((w) => other.includes(w)) || other.join('').includes(list.join(''));
  return joined(a, b) || joined(b, a);
}

export function makePhotos({ store, env = process.env, fetchImpl = fetch, now = () => Date.now(), contact = '' } = {}) {
  // Wikimedia asks every app to say who it is and where it can be reached: the app's own public address
  const UA = `GotAPlanPhotos/1.0 (${contact || 'open-licence place photos for a travel planner'})`;
  const wiki = env.WIKIPEDIA_API_URL || 'https://en.wikipedia.org/w/api.php';
  const commons = env.COMMONS_API_URL || 'https://commons.wikimedia.org/w/api.php';
  const wikidata = env.WIKIDATA_API_URL || 'https://www.wikidata.org/w/api.php';
  // Where Wikimedia serves its pictures from; no other address is ever fetched
  const hosts = (env.WIKIMEDIA_IMAGE_URLS || 'https://upload.wikimedia.org/,https://thumb.wikimedia.org/').split(',');
  const theirs = (u) => typeof u === 'string' && hosts.some((h) => u.startsWith(h));
  const on = env.PLACE_PHOTOS !== 'off';
  const bytes = makeCache(240);                    // the pictures passed on lately, so a map of pins is not fetched twice
  const running = new Map();                       // one lookup per place at a time
  const gap = Number(env.PLACE_PHOTOS_GAP_MS ?? 400);   // between two calls to Wikimedia
  let lastCall = 0;
  let quietUntil = 0;                              // after "too many requests": no lookups for a while
  let active = 0; const waiting = [];
  const slot = async () => { if (active >= 2) await new Promise((r) => waiting.push(r)); active += 1; };
  const done = () => { active -= 1; waiting.shift()?.(); };

  // One question to a Wikimedia API. null: no answer there. Throws 'busy' when asked to slow down or it cannot be reached
  async function ask(base, params) {
    if (now() < quietUntil) throw new Error('busy');
    const url = `${base}?${new URLSearchParams({ format: 'json', formatversion: '2', origin: '*', ...params })}`;
    const call = async () => {
      // never in a burst: Wikimedia answers "too many requests" to calls that come too close together
      const wait = Math.max(0, lastCall + gap - now()); lastCall = now() + wait;
      if (wait) await new Promise((r) => { setTimeout(r, wait); });
      try { return await fetchImpl(url, { headers: { 'User-Agent': UA, 'Api-User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(7000) }); } catch { throw new Error('busy'); }
    };
    let res = await call();
    const again = Number(res.headers.get('retry-after')) || 0;
    if (res.status === 429 && again <= 10) { await new Promise((r) => { setTimeout(r, Math.max(1, again) * 1000 * (gap ? 1 : 0)); }); res = await call(); }
    if (res.status === 429 || res.status >= 500) { quietUntil = now() + Math.min(600, Math.max(60, Number(res.headers.get('retry-after')) || 0)) * 1000; throw new Error('busy'); }
    if (!res.ok) return null;
    try { return await res.json(); } catch { throw new Error('busy'); }
  }

  // The file's licence, author and a 500 px copy; null when it may not be shown or is no photo
  async function fileInfo(file) {
    if (!file || !/\.jpe?g$/i.test(file) || NOT_A_PHOTO.test(file)) return null;
    const d = await ask(commons, { action: 'query', prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '500', iiextmetadatafilter: 'LicenseShortName|Artist|Credit|NonFree', titles: `File:${file}` });
    const ii = d?.query?.pages?.[0]?.imageinfo?.[0], em = ii?.extmetadata;
    const lic = strip(em?.LicenseShortName?.value);
    if (!em || !FREE.test(lic) || /nc|nd/i.test(lic.replace(/^cc[- ]by(-sa)?/i, '')) || em.NonFree?.value === 'true') return null;
    const u = ii.thumburl || ii.url;
    if (!theirs(u)) return null;
    return { u, s: u.includes('/500px-') ? u.replace('/500px-', '/120px-') : u, by: cleanCredit(strip(em.Artist?.value) || strip(em.Credit?.value)), lic,
      src: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file.replace(/ /g, '_'))}` };
  }

  // The picture kept for a thing at Wikidata, for an article whose own lead picture is a collage or missing
  async function wikidataFile(item) {
    if (!/^Q\d+$/.test(item || '')) return null;
    const d = await ask(wikidata, { action: 'wbgetclaims', entity: item, property: 'P18' });
    const v = d?.claims?.P18?.[0]?.mainsnak?.datavalue?.value;
    return typeof v === 'string' ? v : null;
  }

  const pageProps = { prop: 'pageimages|coordinates|pageprops', piprop: 'name', pilicense: 'free', pilimit: 'max', colimit: 'max', ppprop: 'wikibase_item|disambiguation', redirects: '1' };
  const usable = (p) => p && !p.missing && !p.invalid && !('disambiguation' in (p.pageprops || {}));
  const far = (p, at, reach) => { const c = p.coordinates?.[0]; return c && located(at) ? km(at, c) > reach : null; };   // null: cannot tell
  async function photoOfPage(p) {
    return (await fileInfo(p.pageimage)) || (await fileInfo(await wikidataFile(p.pageprops?.wikibase_item)));
  }

  async function lookup({ name, lat, lon, wiki: title, hint }) {
    const at = { lat, lon };
    // The article the AI named: it must exist, and when both have a position they must agree
    if (title) {
      const d = await ask(wiki, { action: 'query', titles: title, ...pageProps });
      const p = d?.query?.pages?.[0];
      if (usable(p) && far(p, at, 150) !== true) { const ph = await photoOfPage(p); if (ph) return ph; }
    }
    // By name: only with a position to check the article against, so a name shared with another place is not shown
    if (!located(at)) return null;
    const d = await ask(wiki, { action: 'query', generator: 'search', gsrsearch: hint && !plain(name).includes(plain(hint)) ? `${name} ${hint}` : name, gsrlimit: '6', gsrnamespace: '0', ...pageProps });
    const pages = (d?.query?.pages || []).filter((p) => usable(p) && far(p, at, 80) === false && namesPlace(p.title, name)).sort((a, b) => a.index - b.index);
    for (const p of pages.slice(0, 2)) { const ph = await photoOfPage(p); if (ph) return ph; }
    return null;
  }

  const fileOf = (key, small) => `wk-${key}${small ? '-s' : ''}.jpg`;
  const shown = (key, e) => ({ photo: fileOf(key), thumb: fileOf(key, true), credit: { by: e.by, lic: e.lic, src: e.src } });
  const kept = (key) => {
    const r = store.getShared(`photo|${key}`);
    if (!r) return undefined;
    if (r.data.none) return now() - Date.parse(r.updated) < 30 * DAY ? null : undefined;   // looked for again after a month
    return r.data;
  };

  // The photo for a place: { photo, thumb, credit } with file names for /places/, or null when there is none (or none yet)
  async function find(q) {
    if (!on || !q?.name) return null;
    const key = photoKey(q), have = kept(key);
    if (have !== undefined) return have ? shown(key, have) : null;
    if (!running.has(key)) {
      running.set(key, (async () => {
        await slot();
        try { const e = await lookup(q); store.putShared(`photo|${key}`, e || { none: 1 }); return e; }
        catch { return null; }                       // busy: not remembered, asked again another time
        finally { done(); running.delete(key); }
      })());
    }
    const e = await running.get(key);
    return e ? shown(key, e) : null;
  }

  // Several places at once, in their order; what is not found within the time allowed is null now and kept for next time
  async function findAll(list, ms = 12000) {
    const late = new Promise((r) => { setTimeout(r, ms, null).unref?.(); });
    return Promise.all(list.map((q) => Promise.race([find(q), late])));
  }

  // The picture for a file name find() gave out; null for any other name
  async function image(file) {
    const m = /^wk-([0-9a-f]{16})(-s)?\.jpg$/.exec(file || '');
    const e = m && on ? kept(m[1]) : null;
    if (!e) return null;
    const hit = bytes.get(file);
    if (hit) return hit;
    // The small copy first for a pin, then the card's; each from the address given, then from Wikimedia's other image host
    const other = (u) => (u.includes('//thumb.wikimedia.org/') ? u.replace('//thumb.wikimedia.org/', '//upload.wikimedia.org/') : u.replace('//upload.wikimedia.org/', '//thumb.wikimedia.org/'));
    const from = (m[2] && e.s !== e.u ? [e.s, e.u] : [e.u]).flatMap((u) => [u, other(u)]).filter((u, i, a) => a.indexOf(u) === i);
    for (const u of from) {
      if (!theirs(u)) continue;
      try {
        const res = await fetchImpl(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(10000) });
        if (!res.ok || !/^image\/jpeg/.test(res.headers.get('content-type') || '')) continue;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length < 500 || buf.length > 3e6) continue;
        bytes.set(file, buf, DAY);
        return buf;
      } catch { /* the next address, or none */ }
    }
    return null;
  }

  return { find, findAll, image, on };
}

// One lookup per running server (and so one pace towards Wikimedia), whoever asks
const made = new WeakMap();
export function photosFor(env, contact = '') {
  if (!made.has(env)) made.set(env, makePhotos({ store: db, env, contact }));
  return made.get(env);
}
