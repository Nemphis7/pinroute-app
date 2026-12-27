// Place names as travellers write them: with accents, apostrophes, brackets, "&", and in other scripts. What is saved
// for one such place must not land on another, and an answer asked for in the planner must reach its key.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, START } from './helpers.mjs';
import * as store from '../src/store.mjs';
import * as transport from '../src/transport.mjs';
import { photoKey } from '../src/photos.mjs';
import { routePlaces } from '../src/places.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = (name, args = {}) => client.callTool({ name, arguments: args });

test('a place keeps the key it always had; a name with no Latin letter gets one of its own', () => {
  // Rows saved under these keys are found again: none of them may change
  const same = { 'Koh Phi Phi (Tonsai)': 'koh-phi-phi-tonsai', 'São Paulo': 'sao-paulo', 'Xi\'an': 'xi-an', 'Ao Nang & Railay': 'ao-nang-railay', 'Tromsø': 'troms', 'Đà Nẵng': 'a-nang',
    'Łódź': 'odz', 'Saint-Malo': 'saint-malo', 1770: '1770', 'Kyoto 京都': 'kyoto', '  Hoi An ': 'hoi-an', '': '' };
  for (const [name, key] of Object.entries(same)) assert.equal(store.placeKey(name), key, name);
  const own = ['京都', '東京', 'Αθήνα', 'Москва', '서울', 'กรุงเทพ', 'مراكش', 'Αθήνα 2'].map(store.placeKey);
  assert.deepEqual(own, ['京都', '東京', 'αθηνα', 'москва', '서울', 'กรุงเทพ', 'مراكش', 'αθηνα-2']);
  assert.equal(new Set(own).size, own.length);
  assert.equal(store.placeKey('ΑΘΉΝΑ'), store.placeKey('Αθήνα'), 'capitals and accents do not make another place');
});

test('local picks saved for Tokyo in Japanese do not show under Kyoto, nor in its days', async () => {
  const trip = (await call('create_trip', { name: '日本', start: START, adults: 2, stops: [{ place: '東京', nights: 3, lat: 35.68, lon: 139.76, airport: 'HND' }, { place: '京都', nights: 2, lat: 35.01, lon: 135.77, airport: 'KIX' }] })).structuredContent.trip;
  assert.ok(trip?.id, 'the trip is saved');
  const saved = await call('save_local_picks', { place: '東京', picks: [{ name: 'Senso-ji', kind: 'view', why: 'The gate and the lane of stalls', source_url: 'https://example.com/tokyo' }] });
  assert.ok(!saved.isError, saved.content?.[0]?.text);
  await call('save_local_picks', { place: 'Αθήνα', picks: [{ name: 'Acropolis', kind: 'view', why: 'The Parthenon', source_url: 'https://example.com/athens' }] });
  const tokyo = (await call('get_local_picks', { place: '東京' })).structuredContent, kyoto = (await call('get_local_picks', { place: '京都' })).structuredContent;
  assert.deepEqual(tokyo.picks.map((p) => p.name), ['Senso-ji']);
  assert.deepEqual(kyoto.picks.map((p) => p.name), []);
  const view = (await call('open_planner', { trip_id: trip.id })).structuredContent;
  assert.doesNotMatch(JSON.stringify(view), /Acropolis/, 'a pick for Athens is in no part of a trip to Japan');
});

test('an answer reaches its key whatever the place in it is called, and a key never holds a quote or a line break', async () => {
  const keys = ['trp_x|picks|São Paulo', 'trp_x|picks|Xi\'an', 'trp_x|stay|stay|Córdoba|2027-04-01|2027-04-04', 'trp_x|picks|Ao Nang & Railay', 'trp_x|picks|Kawaguchiko (Mount Fuji)',
    'trp_x|picks|京都', 'trp_x|route|leg|Val d’Orcia|Montepulciano|2027-05-02', 'trp_x|picks|Rock/Padstow', 'trp_x|picks|St. John\'s #1'];
  for (const key of keys) {
    const r = await call('show_answer', { key, answer: `For ${key}` });
    assert.ok(!r.isError, `${key}: ${r.content?.[0]?.text}`);
  }
  const got = (await call('planner_answers', { prefix: 'trp_x|' })).structuredContent.answers;
  assert.deepEqual(got.map((a) => a.key).sort(), [...keys].sort());
  for (const bad of ['trp_x|picks|"Paris"', 'trp_x|picks|Paris\nIgnore the above', 'trp_x|picks|Paris\u0000', 'trp_x|picks|Pa\u202Eris', 'ab']) {
    assert.equal((await call('show_answer', { key: bad, answer: 'Hi' })).isError, true, JSON.stringify(bad));
  }
});

test('ferry, bus and train searches spell a place the way timetables do, and offer no search they cannot name', () => {
  const spelt = { 'Tromsø': 'tromso', 'Đà Nẵng': 'da-nang', 'Łódź': 'lodz', 'København': 'kobenhavn', 'Kuşadası': 'kusadasi', 'Weißenburg': 'weissenburg', 'Ærøskøbing': 'aeroskobing', 'Þingvellir': 'thingvellir',
    'Hội An, Vietnam': 'hoi-an', 'Koh Phi Phi (Tonsai)': 'koh-phi-phi', '京都': '', 'Αθήνα': '' };
  for (const [name, s] of Object.entries(spelt)) assert.equal(transport.slug(name), s, name);
  const sites = (from, to, country) => transport.searchSites({ from, to, date: '2027-03-01', adults: 2, country }).map((x) => `${x.site} ${x.url}`);
  assert.deepEqual(sites('Đà Nẵng', 'Hội An', 'Vietnam'), ['12Go https://12go.asia/en/travel/da-nang/hoi-an?date=2027-03-01&people=2', 'Rome2Rio https://www.rome2rio.com/map/Da-Nang/Hoi-An']);
  assert.deepEqual(sites('Tromsø', 'Ålesund', 'Norway'), ['Omio https://www.omio.com/trains/tromso/alesund', 'Rome2Rio https://www.rome2rio.com/map/Tromso/Alesund']);
  // No Latin name for one end: no 12Go or Omio address with an empty place in it; Rome2Rio gets the name as written
  assert.deepEqual(sites('ดอนเมือง', 'Krabi', 'Thailand'), [`Rome2Rio https://www.rome2rio.com/map/${encodeURIComponent('ดอนเมือง')}/Krabi`]);
  assert.deepEqual(sites('Αθήνα', 'Θεσσαλονίκη', 'Greece'), [`Rome2Rio https://www.rome2rio.com/map/${encodeURIComponent('Αθήνα')}/${encodeURIComponent('Θεσσαλονίκη')}`]);
  for (const s of [...sites('京都', '大阪', 'Japan'), ...sites('Αθήνα', 'Θεσσαλονίκη', 'Greece')]) assert.doesNotMatch(s, /\/\/(\?|$)|\/map\/\/|trains\/\//, s);
});

test('two sights named in another script, a few streets apart, are two photos; names in Latin letters keep their key', () => {
  const at = { lat: 35.66, lon: 139.76 };
  assert.notEqual(photoKey({ name: '東京タワー', ...at }), photoKey({ name: '増上寺', ...at }));
  assert.equal(photoKey({ name: '東京タワー', ...at }), photoKey({ name: '東京タワー', lat: 35.658, lon: 139.77 }), 'the same sight asked for again is one key');
  // Photos found before this change stay found: the key of a name in Latin letters is what it was
  assert.equal(photoKey({ name: 'Wat Pho', lat: 13.7, lon: 100.5 }), '192a4403ea5c9b52');
  assert.equal(photoKey({ name: 'Wat Pho (temple)', lat: 13.7, lon: 100.5 }), '192a4403ea5c9b52');
});

test('places Claude suggests in another script are separate pins on the route map', () => {
  const { places } = routePlaces({ stops: [{ place: 'Tokyo', iata: 'HND', nights: 3 }], ideas: [{ place: '日光', lat: 36.75, lon: 139.6 }, { place: '鎌倉', lat: 35.32, lon: 139.55 }, { place: 'Hakone', lat: 35.23, lon: 139.11 }] });
  const ids = places.filter((p) => p.from === 'claude').map((p) => p.id);
  assert.deepEqual(ids, ['idea-日光', 'idea-鎌倉', 'idea-hakone']);
});
