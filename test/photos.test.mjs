// Real photos for any place (src/photos.mjs): found at a stand-in for Wikipedia, Commons and Wikidata, only when openly
// licensed and only for the right place; remembered; and the picture is passed on only for places already found.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { makePhotos, namesPlace, photoKey } from '../src/photos.mjs';

const IMG = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/';
const page = (title, index, { file, lat, lon, item = 'Q1', disambiguation } = {}) => ({ pageid: index + 1, title, index, ...(file ? { pageimage: file } : {}),
  ...(lat != null ? { coordinates: [{ lat, lon }] } : {}), pageprops: { wikibase_item: item, ...(disambiguation ? { disambiguation: '' } : {}) } });
const FILES = {
  'Wat_Pho.jpg': { lic: 'CC BY-SA 4.0', by: '<a href="//x">Mali</a>' },
  'Krabi_beach.jpg': { lic: 'CC BY 2.0', by: 'Tom' },
  'Paid.jpg': { lic: 'CC BY-NC 2.0', by: 'Nina' },
  'Bangkok_skyline.jpg': { lic: 'CC0', by: 'Lek' },
  'Great_Ocean_Road_sign.jpg': { lic: 'CC0', by: 'Lek' }, 'Bay_landsat_7.jpg': { lic: 'CC0', by: 'Lek' }, 'Signal_Hill.jpg': { lic: 'CC0', by: 'Lek' }, 'Hollywood_sign_(848).jpg': { lic: 'CC0', by: 'Lek' }, 'Sentinel_Dome.jpg': { lic: 'CC0', by: 'Lek' },
};
// What the stand-in knows: Wikipedia's search and titles, Commons' file details, Wikidata's picture
function world({ busy = () => false } = {}) {
  const calls = [];
  const json = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', ...headers } });
  const fetchImpl = async (url) => {
    const u = new URL(url), q = Object.fromEntries(u.searchParams);
    calls.push(url);
    if (busy()) return new Response('too many', { status: 429, headers: { 'retry-after': '120' } });
    if (u.hostname === 'upload.wikimedia.org' || u.hostname === 'thumb.wikimedia.org') return new Response(Buffer.alloc(900, 7), { status: 200, headers: { 'content-type': 'image/jpeg' } });
    if (u.hostname === 'www.wikidata.org') return json({ claims: q.entity === 'Q-bkk' || q.entity === 'Q7' ? {} : {}, ...(q.entity === 'Q1861' ? { claims: { P18: [{ mainsnak: { datavalue: { value: 'Bangkok skyline.jpg' } } }] } } : {}) });
    if (u.hostname === 'commons.wikimedia.org') {
      const file = q.titles.replace(/^File:/, '').replace(/ /g, '_'), f = FILES[file];
      return json({ query: { pages: [f ? { title: q.titles, imageinfo: [{ thumburl: `${IMG}${file}/500px-${file}`, url: `${IMG}${file}`, extmetadata: { LicenseShortName: { value: f.lic }, Artist: { value: f.by } } }] } : { title: q.titles, missing: true }] } });
    }
    if (q.titles) {
      const known = { 'Wat Pho': page('Wat Pho', 0, { file: 'Wat_Pho.jpg', lat: 13.746, lon: 100.493 }), 'Railay Beach': page('Railay Beach', 0, { file: 'Krabi_beach.jpg', lat: 8.01, lon: 98.84 }) };
      return json({ query: { pages: [known[q.titles] || { title: q.titles, missing: true }] } });
    }
    const found = {
      'Wat Pho': [page('Traditional Thai massage', 1, { file: 'Krabi_beach.jpg' }), page('Wat Pho', 2, { file: 'Wat_Pho.jpg', lat: 13.746, lon: 100.493 }), page('Wat Arun', 3, { file: 'Krabi_beach.jpg', lat: 13.744, lon: 100.489 })],
      Bangkok: [page('Bangkok', 1, { file: 'Bangkok_montage.jpg', lat: 13.75, lon: 100.5, item: 'Q1861' }), page('Suvarnabhumi Airport', 2, { file: 'Krabi_beach.jpg', lat: 13.69, lon: 100.75 })],
      Springfield: [page('Springfield', 1, { file: 'Krabi_beach.jpg', lat: 39.8, lon: -89.6 })],
      'Secret Bar Bangkok': [page('Secret Bar', 1, { file: 'Paid.jpg', lat: 13.75, lon: 100.5 })],
      'Bangkok Kitchen': [page('Bangkok', 1, { file: 'Krabi_beach.jpg', lat: 13.75, lon: 100.5 })],
      'Ubud Monkey Forest': [page('Ubud', 1, { file: 'Krabi_beach.jpg', lat: -8.5, lon: 115.26 }), page('Ubud Monkey Forest', 2, { file: 'Wat_Pho.jpg', lat: -8.52, lon: 115.26 })],
      Taichung: [page('Taichung International Airport', 1, { file: 'Krabi_beach.jpg', lat: 24.26, lon: 120.62 })],
      'Great Ocean Road': [page('Great Ocean Road', 1, { file: 'Great_Ocean_Road_sign.jpg', lat: -38.68, lon: 143.39 })],
      'Blue Bay': [page('Blue Bay', 1, { file: 'Bay_landsat_7.jpg', lat: -20.44, lon: 57.71 })],
      'Signal Hill': [page('Signal Hill', 1, { file: 'Signal_Hill.jpg', lat: -33.92, lon: 18.4 })],
      'Hollywood Sign': [page('Hollywood Sign', 1, { file: 'Hollywood_sign_(848).jpg', lat: 34.13, lon: -118.32 })],
      'Sentinel Dome': [page('Sentinel Dome', 1, { file: 'Sentinel_Dome.jpg', lat: 37.72, lon: -119.58 })],
      'Mons Klint': [page('Møns Klint', 1, { file: 'Krabi_beach.jpg', lat: 54.963, lon: 12.55 })],
      Mercury: [page('Mercury', 1, { file: 'Krabi_beach.jpg', lat: 13.75, lon: 100.5, disambiguation: true })],
    };
    return json({ query: { pages: found[q.gsrsearch] || [] } });
  };
  const kept = new Map();
  const store = { getShared: (k) => kept.get(k) || null, putShared: (k, data) => kept.set(k, { data, updated: new Date().toISOString() }) };
  return { calls, kept, photos: makePhotos({ store, env: { PLACE_PHOTOS_GAP_MS: '0' }, fetchImpl }), fetchImpl, store };
}

test('a title names a place only when it is that place', () => {
  assert.ok(namesPlace('Wat Pho', 'Wat Pho temple'));
  assert.ok(namesPlace('Sensō-ji', 'Senso-ji'));
  assert.ok(namesPlace('Old Town Square', 'Old Town'));
  assert.ok(!namesPlace('Suvarnabhumi Airport', 'Bangkok'));
  assert.ok(!namesPlace('Wat Arun', 'Wat Pho'));
  assert.ok(!namesPlace('Nan', 'Banana Beach'), 'not letters inside other words');
  assert.ok(namesPlace('Sensoji', 'Senso-ji'));
  assert.ok(namesPlace('Møns Klint', 'Mons Klint'), 'an ø is an o');
  assert.ok(!namesPlace('Sæby', 'Søby') && !namesPlace('Bodø', 'Bod'), 'and never no letter at all');
});

test('a place is found by name where it lies, with the photographer and the licence', async () => {
  const w = world();
  const ph = await w.photos.find({ name: 'Wat Pho', lat: 13.75, lon: 100.49 });
  assert.match(ph.photo, /^wk-[0-9a-f]{16}\.jpg$/);
  assert.equal(ph.thumb, ph.photo.replace('.jpg', '-s.jpg'));
  assert.deepEqual(ph.credit, { by: 'Mali', lic: 'CC BY-SA 4.0', src: 'https://commons.wikimedia.org/wiki/File:Wat_Pho.jpg' });
  const asked = w.calls.length;
  assert.deepEqual(await w.photos.find({ name: 'Wat Pho', lat: 13.75, lon: 100.49 }), ph, 'the same place again');
  assert.equal(w.calls.length, asked, 'is answered from what was kept');
  assert.equal((await w.photos.find({ name: 'Mons Klint', lat: 54.96, lon: 12.55 }))?.credit.by, 'Tom', 'typed without its ø');
});

test('the same name somewhere else, a page that only lists meanings, and a place with no position get no photo', async () => {
  const w = world();
  assert.equal(await w.photos.find({ name: 'Springfield', lat: 44.05, lon: -123.02 }), null);
  assert.equal(await w.photos.find({ name: 'Mercury', lat: 13.75, lon: 100.5 }), null);
  const before = w.calls.length;
  assert.equal(await w.photos.find({ name: 'Wat Pho' }), null);
  assert.equal(w.calls.length, before, 'nothing is looked up without a position or an article');
});

test('a thing in a town does not get the town\'s photo, and the article with its very name comes first', async () => {
  const w = world();
  assert.equal(await w.photos.find({ name: 'Bangkok Kitchen', lat: 13.75, lon: 100.5, hint: 'Bangkok' }), null);
  assert.equal((await w.photos.find({ name: 'Ubud Monkey Forest', lat: -8.52, lon: 115.26, hint: 'Ubud' })).credit.by, 'Mali');
});

test('a road sign, a picture from space and the airport of a town are no photo of the place', async () => {
  const w = world();
  assert.equal(await w.photos.find({ name: 'Great Ocean Road', lat: -38.68, lon: 143.39 }), null);
  assert.equal(await w.photos.find({ name: 'Blue Bay', lat: -20.44, lon: 57.71 }), null);
  assert.equal(await w.photos.find({ name: 'Taichung', lat: 24.15, lon: 120.67 }), null);
  for (const [name, lat, lon] of [['Signal Hill', -33.92, 18.4], ['Sentinel Dome', 37.72, -119.58], ['Hollywood Sign', 34.13, -118.32]])
    assert.equal((await w.photos.find({ name, lat, lon }))?.credit.by, 'Lek', `${name}: only reads like one, or is a sign`);
});

test('a refusal or an error from Wikimedia is never kept as "no photo"', async () => {
  // an error about the question itself (a bad title) is an answer: no photo, and nobody else is held up
  const bad = new Map();
  const one = makePhotos({ store: { getShared: (k) => bad.get(k) || null, putShared: (k, data) => bad.set(k, { data, updated: new Date().toISOString() }) }, env: { PLACE_PHOTOS_GAP_MS: '0' },
    fetchImpl: async () => new Response(JSON.stringify({ error: { code: 'invalidtitle' } }), { status: 200, headers: { 'content-type': 'application/json' } }) });
  assert.equal(await one.find({ name: 'Wat Pho', lat: 13.75, lon: 100.49 }), null);
  assert.equal(bad.size, 1);
  for (const answer of [() => new Response('Forbidden', { status: 403 }), () => new Response(JSON.stringify({ error: { code: 'ratelimited' } }), { status: 200, headers: { 'content-type': 'application/json' } }),
    () => new Response(JSON.stringify({ error: { code: 'cirrussearch-too-busy-error' } }), { status: 200, headers: { 'content-type': 'application/json' } })]) {
    const kept = new Map();
    const store = { getShared: (k) => kept.get(k) || null, putShared: (k, data) => kept.set(k, { data, updated: new Date().toISOString() }) };
    const photos = makePhotos({ store, env: { PLACE_PHOTOS_GAP_MS: '0' }, fetchImpl: async () => answer() });
    assert.equal(await photos.find({ name: 'Wat Pho', lat: 13.75, lon: 100.49 }), undefined, 'not settled');
    assert.equal(kept.size, 0);
  }
});

test('"no photo" is looked for again after a month, and a slow lookup is "later", then kept', async () => {
  const w = world();
  const q = { name: 'Springfield', lat: 44.05, lon: -123.02 };
  assert.equal(await w.photos.find(q), null);
  const row = [...w.kept.values()][0]; row.updated = new Date(Date.now() - 31 * 864e5).toISOString();
  const n = w.calls.length;
  await w.photos.find(q);
  assert.ok(w.calls.length > n, 'asked again');
  // slow: the answer is not there within the time allowed, but is kept once it comes
  let release; const gate = new Promise((r) => { release = r; });
  const slow = makePhotos({ store: w.store, env: { PLACE_PHOTOS_GAP_MS: '0' }, fetchImpl: async (u, o) => { await gate; return w.fetchImpl(u, o); } });
  const wat = { name: 'Wat Pho', lat: 13.75, lon: 100.49 };
  assert.deepEqual(await slow.findAll([wat], 20), [undefined]);
  release();
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(slow.peek(wat)?.photo, 'kept for the next time');
});

test('a short "too many requests" is tried once more', async () => {
  let first = true;
  const w = world();
  const photos = makePhotos({ store: w.store, env: { PLACE_PHOTOS_GAP_MS: '0' }, fetchImpl: async (u, o) => { if (first) { first = false; return new Response('', { status: 429, headers: { 'retry-after': '1' } }); } return w.fetchImpl(u, o); } });
  assert.ok((await photos.find({ name: 'Wat Pho', lat: 13.75, lon: 100.49 })).photo);
});

test('a photo that may not be reused is not shown', async () => {
  const w = world();
  assert.equal(await w.photos.find({ name: 'Secret Bar', lat: 13.75, lon: 100.5, hint: 'Bangkok' }), null);
});

test('a collage as the lead picture gives way to the place\'s picture at Wikidata', async () => {
  const w = world();
  const ph = await w.photos.find({ name: 'Bangkok', lat: 13.75, lon: 100.5 });
  assert.equal(ph.credit.src, 'https://commons.wikimedia.org/wiki/File:Bangkok_skyline.jpg');
  assert.equal(ph.credit.lic, 'CC0');
});

test('the article the AI named is used when it exists and lies there; an invented or far one is not', async () => {
  const w = world();
  const ok = await w.photos.find({ name: 'Sunset at the beach', lat: 8.0, lon: 98.8, wiki: 'Railay Beach' });
  assert.equal(ok.credit.by, 'Tom');
  assert.equal(await w.photos.find({ name: 'A beach bar', lat: 8.0, lon: 98.8, wiki: 'No Such Article 123' }), null, 'an invented article shows nothing');
  assert.equal(await w.photos.find({ name: 'A beach bar', lat: 52.5, lon: 13.4, wiki: 'Railay Beach' }), null, 'an article about a place 9,000 km away is not this place');
  assert.equal((await w.photos.find({ name: 'Reclining Buddha', wiki: 'Wat Pho' })).credit.by, 'Mali', 'with no position the named article is taken');
});

test('"too many requests" is not remembered as "no photo", and lookups pause', async () => {
  let busy = true;
  const w = world({ busy: () => busy });
  assert.equal(await w.photos.find({ name: 'Wat Pho', lat: 13.75, lon: 100.49 }), undefined);
  assert.equal(w.kept.size, 0);
  busy = false;
  const calls = w.calls.length;
  assert.equal(await w.photos.find({ name: 'Wat Pho', lat: 13.75, lon: 100.49 }), undefined, 'still quiet');
  assert.equal(w.calls.length, calls);
  const later = makePhotos({ store: w.store, env: { PLACE_PHOTOS_GAP_MS: '0' }, fetchImpl: w.fetchImpl });
  assert.ok(await later.find({ name: 'Wat Pho', lat: 13.75, lon: 100.49 }), 'found once Wikimedia answers again');
});

test('the picture is passed on only for a place already found, and only from Wikimedia', async () => {
  const w = world();
  const ph = await w.photos.find({ name: 'Wat Pho', lat: 13.75, lon: 100.49 });
  const big = await w.photos.image(ph.photo), small = await w.photos.image(ph.thumb);
  assert.equal(big.length, 900); assert.equal(small.length, 900);
  assert.ok(w.calls.some((u) => u.includes('/120px-Wat_Pho.jpg')), 'the small copy for a pin');
  assert.equal(await w.photos.image('wk-0123456789abcdef.jpg'), null);
  assert.equal(await w.photos.image('../secret.jpg'), null);
  // a kept address that is not Wikimedia's is never fetched
  const key = photoKey({ name: 'Evil', lat: 1, lon: 1 });
  w.store.putShared(`photo|${key}`, { u: 'https://evil.example/x.jpg', s: 'https://evil.example/x.jpg', by: 'x', lic: 'CC0', src: 'x' });
  const n = w.calls.length;
  assert.equal(await w.photos.image(`wk-${key}.jpg`), null);
  assert.equal(w.calls.length, n);
});

test('old "no photo" rows are dropped; photos and fresh rows stay', async () => {
  await import('./helpers.mjs');
  const db = await import('../src/store.mjs');
  db.putShared('photo|old-none', { none: 1 }); db.putShared('photo|new-none', { none: 1 }); db.putShared('photo|found', { u: 'x' }); db.putShared('climate|x', { none: 1 });
  const later = new Date(Date.now() + 1000).toISOString();
  assert.equal(db.dropShared('photo|', '2000-01-01T00:00:00.000Z', '{"none":1}'), 0, 'nothing that old');
  assert.equal(db.dropShared('photo|', later, '{"none":1}'), 2);
  assert.ok(db.getShared('photo|found') && db.getShared('climate|x'));
});

test('a picture Wikimedia does not hand out now is "busy", asked for once however many want it', async () => {
  const w = world();
  const ph = await w.photos.find({ name: 'Wat Pho', lat: 13.75, lon: 100.49 });
  let n = 0;
  const busy = makePhotos({ store: w.store, env: { PLACE_PHOTOS_GAP_MS: '0' }, fetchImpl: async () => { n += 1; await new Promise((r) => setTimeout(r, 5)); return new Response('', { status: 429 }); } });
  assert.deepEqual(await Promise.all([busy.image(ph.photo), busy.image(ph.photo), busy.image(ph.photo)]), ['busy', 'busy', 'busy']);
  assert.equal(n, 2, 'both of Wikimedia\'s image hosts once, not three times');
  // a picture far larger than a card's is not passed on
  const big = makePhotos({ store: w.store, env: {}, fetchImpl: async () => new Response(Buffer.alloc(7e5, 1), { status: 200, headers: { 'content-type': 'image/jpeg' } }) });
  assert.equal(await big.image(ph.photo), 'busy');
});

test('PLACE_PHOTOS=off looks nothing up', async () => {
  const w = world();
  const off = makePhotos({ store: w.store, env: { PLACE_PHOTOS: 'off' }, fetchImpl: w.fetchImpl });
  assert.equal(await off.find({ name: 'Wat Pho', lat: 13.75, lon: 100.49 }), null);
  assert.equal(w.calls.length, 0);
});

test('the planner gets photo addresses on this server, and the server passes the pictures on', async () => {
  // Wikipedia, Commons and the image host as one small stand-in server
  const fake = createServer((req, res) => {
    const u = new URL(req.url, 'http://x'), q = Object.fromEntries(u.searchParams);
    if (u.pathname.startsWith('/img/')) { res.writeHead(200, { 'Content-Type': 'image/jpeg', Connection: 'close' }); return res.end(Buffer.alloc(1200, 9)); }
    res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
    const self = `http://127.0.0.1:${fake.address().port}`;
    if (q.prop === 'imageinfo') return res.end(JSON.stringify({ query: { pages: [{ imageinfo: [{ thumburl: `${self}/img/500px-Hoi_An.jpg`, extmetadata: { LicenseShortName: { value: 'CC BY 4.0' }, Artist: { value: 'Linh' } } }] }] } }));
    return res.end(JSON.stringify({ query: { pages: q.gsrsearch === 'Cam Kim' ? [page('Cam Kim', 1, { file: 'Hoi_An.jpg', lat: 15.88, lon: 108.33 })] : [] } }));
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const api = `http://127.0.0.1:${fake.address().port}`;
  const { startServer, connect } = await import('./helpers.mjs');
  const srv = await startServer(null, { PUBLIC_URL: 'https://plan.example', PLACE_PHOTOS: 'on', PLACE_PHOTOS_GAP_MS: '0', WIKIPEDIA_API_URL: `${api}/w`, COMMONS_API_URL: `${api}/c`, WIKIDATA_API_URL: `${api}/d`, WIKIMEDIA_IMAGE_URLS: `${api}/img/` });
  try {
    const client = await connect(srv.url);
    const r = await client.callTool({ name: 'place_photos', arguments: { places: [{ name: 'Cam Kim', lat: 15.88, lon: 108.34 }, { name: 'Nowhere at all', lat: 0, lon: 0 }] } });
    const [hoian, none] = r.structuredContent.photos;
    assert.equal(none, null);
    assert.deepEqual(r.structuredContent.later, []);
    assert.match(hoian.photo, /^https:\/\/plan\.example\/places\/wk-[0-9a-f]{16}\.jpg$/);
    assert.deepEqual(hoian.credit, { by: 'Linh', lic: 'CC BY 4.0', src: 'https://commons.wikimedia.org/wiki/File:Hoi_An.jpg' });
    const img = await fetch(`${srv.base}${new URL(hoian.photo).pathname}`);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/jpeg');
    assert.equal((await img.arrayBuffer()).byteLength, 1200);
    assert.equal((await fetch(`${srv.base}/places/wk-0123456789abcdef.jpg`)).status, 404);
    // a place Got a Plan has its own photo of is answered from that, where it lies, without a lookup
    const own = (await client.callTool({ name: 'place_photos', arguments: { places: [{ name: 'Tokyo', lat: 35.68, lon: 139.77 }, { name: 'Tokyo', lat: 48.1, lon: 11.6 }] } })).structuredContent.photos;
    assert.equal(own[0].photo, 'https://plan.example/places/jp-tokyo.jpg');
    assert.ok(own[0].credit.by);
    assert.equal(own[1], null, 'not for the same name somewhere else');
    // the article named with a place stays with it, for the map and for the picks
    const trip = (await client.callTool({ name: 'create_trip', arguments: { name: 'Vietnam', start: '2030-03-01', adults: 2, stops: [{ place: 'Da Nang', nights: 2 }] } })).structuredContent.trip;
    await client.callTool({ name: 'save_route_ideas', arguments: { trip_id: trip.id, places: [{ place: 'Hoi An', lat: 15.88, lon: 108.33, wiki: 'Hội An' }] } });
    const pins = (await client.callTool({ name: 'route_map', arguments: { trip_id: trip.id } })).structuredContent.places;
    assert.equal(pins.find((p) => p.name === 'Hoi An').wiki, 'Hội An');
    await client.callTool({ name: 'save_local_picks', arguments: { place: 'Da Nang', picks: [{ name: 'Marble Mountains', kind: 'view', why: 'Caves and pagodas.', source_url: 'https://example.org/a', wiki: 'Marble Mountains (Vietnam)' }] } });
    assert.equal((await client.callTool({ name: 'get_local_picks', arguments: { place: 'Da Nang' } })).structuredContent.picks[0].wiki, 'Marble Mountains (Vietnam)');
    await client.close();
  } finally { srv.server.close(); fake.close(); }
});

test('over the day\'s limit nothing new is looked up, but what is kept still shows', async () => {
  const { startServer, connect } = await import('./helpers.mjs');
  let asked = 0;
  const fake = createServer((req, res) => { asked += 1; res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' }); res.end(JSON.stringify({ query: { pages: [] } })); });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const api = `http://127.0.0.1:${fake.address().port}`;
  const srv = await startServer(null, { PUBLIC_URL: 'https://plan.example', PLACE_PHOTOS: 'on', PLACE_PHOTOS_GAP_MS: '0', PHOTO_LIMIT_PER_DAY: '2', WIKIPEDIA_API_URL: `${api}/w`, COMMONS_API_URL: `${api}/c`, WIKIDATA_API_URL: `${api}/d`, WIKIMEDIA_IMAGE_URLS: `${api}/img/` });
  try {
    const client = await connect(srv.url);
    const ask = async (names) => (await client.callTool({ name: 'place_photos', arguments: { places: names.map((name) => ({ name, lat: 1, lon: 1 })) } })).structuredContent;
    await ask(['Limit place one', 'Limit place two']);
    const before = asked;
    const r = await ask(['Limit place three', 'Tokyo']);
    assert.deepEqual(r.photos, [null, null]);
    assert.equal(asked, before, 'nothing more is looked up');
    assert.deepEqual((await ask(['Limit place one'])).later, [], 'what was looked up before is still answered');
    const own = (await client.callTool({ name: 'place_photos', arguments: { places: [{ name: 'Tokyo', lat: 35.68, lon: 139.77 }] } })).structuredContent.photos;
    assert.ok(own[0].photo, 'Got a Plan\'s own photos still show');
    await client.close();
  } finally { srv.server.close(); fake.close(); }
});
