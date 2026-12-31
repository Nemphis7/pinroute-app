// The curated places with cards: every sample country has them, ids are unique, places Got a Plan knew before stay, and
// the island flags give the right legs (Venice and Phuket are on the mainland side of the bridge or the road).
import { test } from 'node:test';
import { existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { curatedPlaces, airport, km } from '../src/geo.mjs';
import { hopMode } from '../src/hop.mjs';
import { countryAt } from '../src/landway.mjs';

// A hop as the planner works it out
const hops = (s) => s.slice(0, -1).map((a, i) => { const b = s[i + 1], d = km(a, b); return { mode: hopMode({ ...a, iata: a.airport }, { ...b, iata: b.airport }, d) }; });
const stop = (p) => ({ place: p.name, lat: p.lat, lon: p.lon, airport: p.iata, island: p.island });
const PLACES = JSON.parse(readFileSync(new URL('../src/data/places.json', import.meta.url), 'utf8'));
const PHOTOS = JSON.parse(readFileSync(new URL('../src/data/photos.json', import.meta.url), 'utf8'));
const COUNTRIES = Object.keys(PLACES);
const by = (cc, name) => curatedPlaces(cc).find((p) => p.name === name);

test('each country has places with a why and things to do, and unique ids', () => {
  for (const cc of COUNTRIES) {
    const list = curatedPlaces(cc), cards = list.filter((p) => p.why);
    assert.ok(cards.length >= 10, `${cc} has ${cards.length} cards`);
    assert.equal(new Set(list.map((p) => p.id)).size, list.length, `${cc} ids are unique`);
    for (const p of cards) { assert.ok(p.do.length >= 2, `${p.name} has things to do`); assert.ok(Number.isFinite(p.lat) && Number.isFinite(p.lon)); }
  }
});

test('Thailand keeps every place it had before', () => {
  assert.ok(curatedPlaces('TH').length >= 33);
  assert.ok(by('TH', 'Koh Samui').why);
});

test('Venice and Phuket are not islands to the legs', () => {
  assert.equal(by('IT', 'Venice').island, false);
  assert.equal(by('TH', 'Phuket').island, false);
  for (const [cc, a, b] of [['IT', 'Venice', 'Florence'], ['IT', 'Venice', 'Milan'], ['IT', 'Venice', 'Rome'], ['TH', 'Phuket', 'Khao Sok'], ['TH', 'Phuket', 'Ao Nang']]) {
    const mode = hops([stop(by(cc, a)), stop(by(cc, b))])[0].mode;
    assert.notEqual(mode, 'ferry', `${a} to ${b}`);
  }
  assert.equal(hops([stop(by('TH', 'Phuket')), stop(by('TH', 'Koh Phi Phi'))])[0].mode, 'ferry');
});

test('each photo has its file, a small one for the pin, and a credit', () => {
  let withPhoto = 0;
  for (const cc of COUNTRIES) for (const p of curatedPlaces(cc)) {
    if (!p.photo) continue;
    withPhoto += 1;
    assert.ok(existsSync(new URL(`../src/data/photos/${p.photo}`, import.meta.url)), `${p.name}: ${p.photo} exists`);
    if (p.thumb) assert.ok(existsSync(new URL(`../src/data/photos/${p.thumb}`, import.meta.url)), `${p.name}: ${p.thumb} exists`);
    assert.ok(p.credit?.by && p.credit?.lic, `${p.name} credits the photographer`);
    assert.match(p.credit.lic, /^(CC BY|CC0|Public domain|PD)/i, `${p.name}: an open licence`);
    assert.doesNotMatch(p.credit.lic, /\bN[CD]\b/i);
  }
  assert.ok(withPhoto >= 1000, `${withPhoto} places have a photo`);
});

test('the photos are served from the app, and only those', async () => {
  const { startServer } = await import('./helpers.mjs');
  const srv = await startServer();
  try {
    const ok = await fetch(`${srv.base}/places/jp-tokyo.jpg`);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('content-type'), 'image/jpeg');
    assert.match(ok.headers.get('cache-control'), /max-age/);
    assert.equal((await fetch(`${srv.base}/places/jp-yakushima.jpg`)).status, 404, 'a stored photo left out for its unclear credit is not served');
    for (const bad of ['..%2Fpackage.json', 'jp-tokyo.png', 'nothing.jpg', 'JP-TOKYO.jpg']) assert.equal((await fetch(`${srv.base}/places/${bad}`)).status, 404, bad);
  } finally { srv.server.close(); }
});

test('the map\'s places carry their photo addresses and credit', async () => {
  const { startServer, connect, THAILAND_TRIP } = await import('./helpers.mjs');
  const srv = await startServer(null, { PUBLIC_URL: 'https://gotaplan.test' });
  const client = await connect(srv.url);
  try {
    const trip = (await client.callTool({ name: 'create_trip', arguments: THAILAND_TRIP })).structuredContent.trip;
    const { places } = (await client.callTool({ name: 'route_map', arguments: { trip_id: trip.id } })).structuredContent;
    const samui = places.find((p) => p.name === 'Koh Samui');
    assert.equal(samui.photo, 'https://gotaplan.test/places/th-koh-samui.jpg');
    assert.match(samui.thumb, /\/places\/th-koh-samui-s\.jpg$/);
    assert.ok(samui.credit.by && samui.credit.lic);
    assert.ok(places.some((p) => p.kind === 'sight'), 'sights are marked');
  } finally { await client.close(); srv.server.close(); }
});

test('every place\'s airport is one the app knows, and near the place', () => {
  for (const cc of COUNTRIES) for (const p of curatedPlaces(cc)) {
    if (!p.iata) continue;
    const a = airport(p.iata);
    assert.ok(a, `${p.name}: airport ${p.iata} is known`);
    assert.ok(km(p, a) < 450, `${p.name} is ${Math.round(km(p, a))} km from ${p.iata}`);
  }
});

// Airports whose flights stopped, with no other near enough to take their place: these places keep the one they had
const NO_FLIGHTS_NOW = ['KSD', 'LPP', 'POR', 'TBJ', 'LUD', 'NDU', 'CYO', 'ESM', 'LTX', 'GBB', 'CJL', 'TCB', 'SNW', 'ZIG', 'ENO', 'AGT'];
test('every place\'s airport has flights today', () => {
  const flown = new Map(JSON.parse(readFileSync(new URL('../src/data/airports.json', import.meta.url), 'utf8')).a.map((r) => [r[0], !!r[7]]));
  for (const cc of COUNTRIES) for (const p of curatedPlaces(cc)) if (p.iata && !NO_FLIGHTS_NOW.includes(p.iata)) assert.ok(flown.get(p.iata), `${p.name} (${cc}): nobody flies to ${p.iata} any more`);
});

test('every place lies in its own country, at most 30 km over the border', () => {
  const RING = [[0, 0], [0.27, 0], [-0.27, 0], [0, 0.27], [0, -0.27], [0.19, 0.19], [0.19, -0.19], [-0.19, 0.19], [-0.19, -0.19]];
  for (const [cc, rows] of Object.entries(PLACES)) for (const [name, lat, lon] of rows) {
    const around = RING.map(([y, x]) => countryAt({ lat: lat + y, lon: lon + x / Math.max(0.2, Math.cos((lat * Math.PI) / 180)) })).filter(Boolean);
    assert.ok(!around.length || around.includes(cc), `${name} (${cc}) at ${lat}, ${lon} is in ${[...new Set(around)].join(', ')}`);
  }
});

test('the places named first have three things to do each, and every text is short enough for its card', () => {
  const TWO_STILL = ['ET', 'UG', 'RW', 'GH', 'SN'];      // some of theirs have two
  for (const [cc, rows] of Object.entries(PLACES)) rows.forEach(([name, , , , region, island, why, todo, kind], i) => {
    const id = `${name} (${cc})`;
    assert.ok(region && [0, 1].includes(island) && ['c', 's'].includes(kind), id);
    assert.ok(why.length >= 20 && why.length <= 150, `${id}: ${why.length} characters`);
    assert.ok(todo.length === 3 || (todo.length === 2 && (i >= 12 || TWO_STILL.includes(cc))), `${id}: ${todo.length} things to do`);
    for (const t of todo) assert.ok(t.length >= 8 && t.length <= 80, `${id}: "${t}"`);
  });
});

test('the planner may load photos from the app\'s own https address, hotel photos from Booking.com\'s image host and the map from the tile server, and only those', async () => {
  const { startServer, connect } = await import('./helpers.mjs');
  for (const [env, want] of [[{ PUBLIC_URL: 'https://gotaplan.test' }, ['https://gotaplan.test']], [{ PUBLIC_URL: 'http://localhost:3000' }, []]]) {
    const srv = await startServer(null, { MAP_TILES: 'on', ...env }), client = await connect(srv.url);
    try {
      const res = await client.readResource({ uri: 'ui://pinroute/planner' });
      assert.deepEqual(res.contents[0]._meta?.ui?.csp?.resourceDomains ?? [], [...want, 'https://*.bstatic.com', 'https://tiles.openfreemap.org']);   // the real map's tiles come after the photos
      assert.equal(res.contents[0]._meta['openai/widgetDomain'], want[0], 'ChatGPT is told the app\'s own site, and only when there is a public https one');
    } finally { await client.close(); srv.server.close(); }
  }
});

test('over plain http the map\'s places carry no photo addresses, so the planner shows postcards', async () => {
  const { startServer, connect, THAILAND_TRIP } = await import('./helpers.mjs');
  const srv = await startServer(null, { PUBLIC_URL: 'http://localhost:3000' }), client = await connect(srv.url);
  try {
    const trip = (await client.callTool({ name: 'create_trip', arguments: THAILAND_TRIP })).structuredContent.trip;
    const { places } = (await client.callTool({ name: 'route_map', arguments: { trip_id: trip.id } })).structuredContent;
    assert.ok(places.length > 10 && places.every((p) => !p.photo && !p.thumb));
  } finally { await client.close(); srv.server.close(); }
});

test('the photo folder holds exactly the photos listed, each small, with a short credit', () => {
  const dir = new URL('../src/data/photos/', import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith('.jpg'));
  const listed = new Set(Object.values(PHOTOS).flatMap((x) => [x.f, x.s].filter(Boolean)));
  for (const f of files) {
    assert.ok(listed.has(f), `${f} is listed in photos.json`);
    assert.ok(statSync(new URL(f, dir)).size < 200 * 1024, `${f} is under 200 KB`);
  }
  for (const [id, x] of Object.entries(PHOTOS)) {
    assert.ok(files.includes(x.f), `${id}: ${x.f} exists`);
    assert.ok(x.by.length <= 61 && !/feel free|machine-readable|unknown author|may re-use|please/i.test(x.by) && !/https?:/.test(x.by), `${id}: credit "${x.by}"`);
  }
});
