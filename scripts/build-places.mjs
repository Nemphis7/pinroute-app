// Builds src/data/places.json and the place photos from scripts/place-seeds.json: coordinates from each place's Wikipedia
// page, and one openly licensed photo (CC BY, CC BY-SA, CC0 or public domain) from Wikimedia Commons, with the photographer
// and licence kept in src/data/photos.json so the card can credit them. Slow on purpose and resumable: every answer is
// cached in .cache/places/, so a rerun only asks for what is missing. Run: node scripts/build-places.mjs [JP IT ...]
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { cleanCredit } from '../src/credit.mjs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// The seeds: scripts/place-seeds.json (the first five countries) and one file per region in scripts/seeds/
const seeds = JSON.parse(readFileSync(join(root, 'scripts/place-seeds.json'), 'utf8'));
const seedDir = join(root, 'scripts/seeds');
if (existsSync(seedDir)) for (const f of readdirSync(seedDir).filter((n) => n.endsWith('.json')).sort()) Object.assign(seeds, JSON.parse(readFileSync(join(seedDir, f), 'utf8')));
// Top-up seeds in scripts/seeds-extra/*.json are added to a country's list, after the places it already has
const extraDir = join(root, 'scripts/seeds-extra');
if (existsSync(extraDir)) for (const f of readdirSync(extraDir).filter((n) => n.endsWith('.json')).sort()) for (const [cc, rows] of Object.entries(JSON.parse(readFileSync(join(extraDir, f), 'utf8')))) seeds[cc] = (seeds[cc] || []).concat(rows);
const placesFile = join(root, 'src/data/places.json');
const photosFile = join(root, 'src/data/photos.json');
const photoDir = join(root, 'src/data/photos');
const cacheDir = join(root, '.cache/places');
mkdirSync(photoDir, { recursive: true }); mkdirSync(cacheDir, { recursive: true });
const UA = 'PinroutePhotoFetch/1.0 (open-licence place photos for a travel planner)';
const GAP = 1600;
// Places whose Commons lead image is a collage, map or satellite shot: they keep the postcard
const noPhoto = new Set(existsSync(join(root, 'scripts/no-photo.json')) ? JSON.parse(readFileSync(join(root, 'scripts/no-photo.json'), 'utf8')) : []);
const only = process.argv.slice(2).map((s) => s.toUpperCase());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let last = 0;

async function get(url, { json = true } = {}) {
  for (let n = 0; n < 9; n++) {
    const wait = last + GAP - Date.now(); if (wait > 0) await sleep(wait);
    last = Date.now();
    let res;
    try { res = await fetch(url, { headers: { 'User-Agent': UA, 'Api-User-Agent': UA } }); } catch { await sleep(5000); continue; }
    if (res.status === 404) return null;
    if (res.status === 429 || res.status >= 500) { const ra = Number(res.headers.get('retry-after')) || 0; const w = Math.max(ra * 1000, Math.min(120000, 8000 * 2 ** n)); console.log(`  ${res.status}, waiting ${Math.round(w / 1000)}s`); await sleep(w); continue; }
    if (!res.ok) return null;
    if (!json) return Buffer.from(await res.arrayBuffer());
    try { return await res.json(); } catch { await sleep(8000); }
  }
  throw new Error(`gave up on ${url}`);
}
const cached = async (key, fn) => {
  const f = join(cacheDir, `${key.replace(/[^a-zA-Z0-9_.-]+/g, '_')}.json`);
  if (existsSync(f)) return JSON.parse(readFileSync(f, 'utf8'));
  const v = await fn(); writeFileSync(f, JSON.stringify(v ?? null)); return v ?? null;
};
const idOf = (cc, name) => `${cc.toLowerCase()}-${name.toLowerCase().replace(/\s*\(.*\)/, '').replace(/[^a-z0-9]+/g, '-')}`;
const strip = (h) => String(h || '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim();
const FREE = /^(cc[- ]by(-sa)?[- ]\d|cc0|public domain|pd[- ]|cc[- ]by(-sa)?$)/i;

async function photoFor(cc, id, title) {
  const sum = await cached(`sum-${title}`, () => get(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`));
  if (!sum) return { sum: null, photo: null };
  const src = sum.originalimage?.source || sum.thumbnail?.source;
  const m = src && /^https:\/\/(?:upload|thumb)\.wikimedia\.org\/wikipedia\/commons\/(?:thumb\/)?([0-9a-f])\/([0-9a-f]{2})\/([^/?]+)/.exec(src);
  if (!m) return { sum, photo: null };                           // a local (fair-use) file or none: no photo
  const file = decodeURIComponent(m[3]), path = `${m[1]}/${m[2]}/${m[3]}`;
  if (!/\.(jpe?g)$/i.test(file) || /map|flag|logo|locator|coat|seal|diagram|panorama/i.test(file)) return { sum, photo: null };
  const meta = await cached(`meta-${file}`, () => get(`https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=extmetadata&iiextmetadatafilter=LicenseShortName|Artist|Credit|UsageTerms|NonFree&titles=${encodeURIComponent(`File:${file}`)}`));
  const em = Object.values(meta?.query?.pages || {})[0]?.imageinfo?.[0]?.extmetadata;
  const lic = strip(em?.LicenseShortName?.value);
  if (!em || !FREE.test(lic) || /nc|nd/i.test(lic.replace(/^cc[- ]by(-sa)?/i, '')) || em.NonFree?.value === 'true') return { sum, photo: null, why: `licence "${lic}"` };
  // 500 px for the card and 120 px for the pin: standard Wikimedia thumbnail sizes, else the original when it is smaller
  for (const [suffix, w] of [['', 500], ['-s', 120]]) {
    const out = join(photoDir, `${id}${suffix}.jpg`);
    if (existsSync(out)) continue;
    const buf = (await get(`https://upload.wikimedia.org/wikipedia/commons/thumb/${path}/${w}px-${m[3]}`, { json: false })) || (suffix ? null : await get(`https://upload.wikimedia.org/wikipedia/commons/${path}`, { json: false }));
    if (!buf || buf.length < 1000) { if (!suffix) return { sum, photo: null, why: 'download failed' }; continue; }
    writeFileSync(out, buf);
  }
  const author = cleanCredit(strip(em.Artist?.value) || strip(em.Credit?.value));
  return { sum, photo: { f: `${id}.jpg`, s: existsSync(join(photoDir, `${id}-s.jpg`)) ? `${id}-s.jpg` : undefined, by: author, lic, src: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file)}` } };
}

const old = JSON.parse(readFileSync(placesFile, 'utf8'));
const places = existsSync(placesFile) ? old : {};
const photos = existsSync(photosFile) ? JSON.parse(readFileSync(photosFile, 'utf8')) : {};
const save = () => { writeFileSync(placesFile, JSON.stringify(places)); writeFileSync(photosFile, JSON.stringify(photos)); };

for (const cc of Object.keys(seeds)) {
  if (only.length && !only.includes(cc)) continue;
  // The order of places.json is the order they are offered in, the first twelve first: what is built keeps its row and its
  // place (photo and all), a seed taken out goes, and a new one follows at the end, to be moved up by hand
  const wanted = new Set(seeds[cc].map((s) => s[1]));
  const out = (old[cc] || []).filter((r) => wanted.has(r[0])), have = new Set(out.map((r) => r[0]));
  for (const [titles, name, iata, region, island, kind, why, doing, given] of seeds[cc]) {
    const id = idOf(cc, name);
    if (have.has(name)) continue;
    let r = { sum: null, photo: null };
    // Titles are tried in order until one has an openly licensed photo; coordinates come from the first page that has them
    for (const title of noPhoto.has(id) ? [] : [].concat(titles)) {
      let x;
      try { x = await photoFor(cc, id, title); } catch (e) { console.log(`${cc} ${name}: ${e.message}`); continue; }
      if (!r.sum?.coordinates && x.sum) r.sum = x.sum;
      if (x.photo) { r.photo = x.photo; break; }
      r.why = x.why;
    }
    const c = r.sum?.coordinates;
    const lat = given ? given[0] : c?.lat, lon = given ? given[1] : c?.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) { console.log(`${cc} ${name}: no coordinates, skipped`); continue; }
    if (!why || !doing) { console.log(`${cc} ${name}: no text, skipped`); continue; }
    out.push([name, +lat.toFixed(4), +lon.toFixed(4), iata || null, region, island ? 1 : 0, why, doing, kind]);
    if (r.photo) photos[id] = r.photo; else delete photos[id];
    console.log(`${cc} ${name}: ${r.photo ? `photo (${r.photo.lic}, ${r.photo.by})` : `no photo${r.why ? ` - ${r.why}` : ''}`}`);
  }
  places[cc] = out;
  save();
}
save();
console.log('done');
