// The starting routes: every route in src/data/routes.json is checked against the app's own place and travel logic, and
// fitted to trips of different lengths, airports and months.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROUTES, MAX_NIGHTS_PER_STOP, routesFor, fitRoute, startingRoutes, hops } from '../src/routes.mjs';
import { destById } from '../src/discover.mjs';
import { airport, countryOf, km } from '../src/geo.mjs';

const SCENES = ['city', 'nature', 'beach', 'island'];
const SKIES = ['golden', 'tropic', 'dusk', 'morning'];

test('every country with routes is one the app knows, with two or three different routes', () => {
  for (const [id, list] of Object.entries(ROUTES)) {
    const d = destById(id);
    assert.ok(d, `${id} is a country in destinations.json`);
    assert.ok(list.length >= 2 && list.length <= 3, `${d.name} has 2 or 3 routes`);
    assert.equal(new Set(list.map((r) => r.id)).size, list.length, `${d.name}: route ids differ`);
    assert.equal(new Set(list.map((r) => r.name)).size, list.length, `${d.name}: route names differ`);
  }
});

test('stops sit in their country, with an airport that has scheduled flights, in an order that does not double back', () => {
  for (const [id, list] of Object.entries(ROUTES)) {
    const d = destById(id);
    for (const r of routesFor(id)) {
      const where = `${d.name} / ${r.name}`;
      assert.ok(SCENES.includes(r.scene) && SKIES.includes(r.sky), `${where}: picture kind and sky`);
      assert.ok(r.why.length > 20 && r.why.length < 260, `${where}: a line on why`);
      assert.ok(r.stops.length >= 3 && r.stops.length <= 8, `${where}: 3 to 8 stops`);
      for (const s of r.stops) {
        assert.ok(Number.isFinite(s.lat) && Number.isFinite(s.lon) && s.w > 0, `${where}: ${s.place} has a position and a weight`);
        if (s.iata) {
          const a = airport(s.iata);
          assert.ok(a, `${where}: ${s.place} airport ${s.iata} exists`);
          assert.equal(countryOf(s.iata), d.cc, `${where}: ${s.place} airport is in ${d.name}`);
          assert.ok(km(s, a) <= 330, `${where}: ${s.place} is ${km(s, a)} km from ${s.iata}`);
        }
        assert.ok(km(s, { lat: d.lat, lon: d.lon }) < 2500, `${where}: ${s.place} is in the country`);
      }
      // The order is not a zigzag: its length is at most 1.6 times the best order with the same first and last stop
      const len = (o) => o.slice(1).reduce((n, s, i) => n + km(o[i], s), 0);
      const mid = r.stops.slice(1, -1);
      const perms = (a) => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p])));
      const best = Math.min(...perms(mid).map((p) => len([r.stops[0], ...p, r.stops.at(-1)])));
      assert.ok(len(r.stops) <= best * 1.6 + 30, `${where}: stop order is ${len(r.stops)} km, the best is ${best}`);
    }
  }
});

test('legs between stops come out as the app works them out: no flight under 250 km, ferries only to islands', () => {
  for (const id of Object.keys(ROUTES)) for (const r of routesFor(id)) {
    const out = r.stops.map((s) => ({ place: s.place, airport: s.iata, lat: s.lat, lon: s.lon, island: s.island }));
    for (const h of hops(out)) {
      if (h.mode === 'flight') assert.ok(h.km >= 250, `${r.name}: ${h.from} → ${h.to} is ${h.km} km by air`);
      if (h.mode === 'ferry') assert.ok(r.stops.some((s) => s.island && (s.place === h.from || s.place === h.to)), `${r.name}: ferry ${h.from} → ${h.to} touches an island`);
      assert.ok(h.km < 1500, `${r.name}: ${h.from} → ${h.to} is ${h.km} km`);
    }
  }
});

test('a route fitted to a trip uses exactly its nights, starts and ends at the traveller\'s airports, at any length and from either end', () => {
  const starts = { 392: [['HND', 'HND'], ['KIX', 'KIX'], ['HND', 'KIX']], 380: [['FCO', 'FCO'], ['MXP', 'VCE']], 300: [['ATH', 'ATH']], 604: [['LIM', 'LIM']], 764: [['BKK', 'BKK'], ['BKK', 'HKT']] };
  for (const [id, pairs] of Object.entries(starts)) for (const [arrive, depart] of pairs) for (const nights of [5, 7, 10, 14, 21, 28]) for (const month of [1, 7]) {
    const got = startingRoutes(id, { nights, arrive, depart, month });
    if (nights >= 10) assert.ok(got.length >= 1, `${id} ${arrive}-${depart} ${nights}n has a route`);      // a week cannot hold every key stop of every route
    for (const r of got) {
      const where = `${id} ${r.name} ${arrive}-${depart} ${nights}n`;
      assert.equal(r.stops.reduce((n, s) => n + s.nights, 0), nights, `${where}: nights add up`);
      assert.ok(r.stops.every((s) => s.nights >= 1 && s.nights <= MAX_NIGHTS_PER_STOP), `${where}: every stop has a night, none more than ${MAX_NIGHTS_PER_STOP}`);
      assert.equal(r.stops[0].airport, arrive, `${where}: starts at the arrival airport`);
      assert.equal(r.stops.at(-1).airport, depart, `${where}: ends at the departure airport`);
      assert.equal(new Set(r.stops.map((s) => s.place)).size >= r.stops.length - 1, true, `${where}: no place twice but the airport city`);
      assert.ok(r.stops.length <= Math.max(3, nights / 2 + 1), `${where}: not hurried`);
    }
  }
});

test('a trip of four nights or fewer is one base and gets no starting routes', () => {
  assert.deepEqual(startingRoutes('392', { nights: 4, arrive: 'HND', depart: 'HND', month: 4 }), []);
});

test('a stop that is poor in the trip\'s month is left out and the route says so; a key stop that is poor drops the route', () => {
  const r = routesFor('764')[0];
  const rough = fitRoute(r, { nights: 14, arrive: 'BKK', depart: 'BKK', month: 7 });
  assert.ok(!rough.stops.some((s) => s.place === 'Koh Phi Phi'), 'no Koh Phi Phi in July');
  assert.match(rough.notes.join(' '), /Koh Phi Phi left out/);
  assert.ok(fitRoute(r, { nights: 14, arrive: 'BKK', depart: 'BKK', month: 1 }).stops.some((s) => s.place === 'Koh Phi Phi'));
  assert.equal(fitRoute(r, { nights: 14, arrive: 'BKK', depart: 'BKK', month: 10 }), null, 'Ao Nang is a key stop and poor in October');
  assert.equal(fitRoute(routesFor('604')[1], { nights: 14, arrive: 'LIM', depart: 'LIM', month: 1 }), null, 'Colca Canyon is key and poor in January');
});

test('a route whose good stops fall below two that month is not offered at all', () => {
  const cyclades = routesFor('300')[0];
  assert.equal(fitRoute(cyclades, { nights: 10, arrive: 'ATH', depart: 'ATH', month: 1 }), null, 'the islands are poor in January and Athens alone is not the route');
  assert.ok(startingRoutes('300', { nights: 10, arrive: 'ATH', depart: 'ATH', month: 1 }).length >= 1, 'the mainland routes still are');
});

test('a fit that loses a key stop is not offered under the route\'s name', () => {
  const peru = routesFor('604')[0];
  assert.equal(fitRoute(peru, { nights: 5, arrive: 'LIM', depart: 'LIM', month: 7 }), null, 'five nights cannot hold the Sacred Valley and Machu Picchu with two nights in Lima');
  for (const r of startingRoutes('604', { nights: 10, arrive: 'LIM', depart: 'LIM', month: 7 })) {
    if (r.name.includes('Machu Picchu')) assert.ok(r.stops.some((s) => s.place === 'Aguas Calientes'));
    if (r.name.includes('Amazon')) assert.ok(r.stops.some((s) => s.place === 'Puerto Maldonado'));
  }
});

test('the airport city that joins a route on an island is an island stop, so the sea is crossed by boat or plane', () => {
  for (const nights of [10, 14]) for (const [id, code] of [['300', 'JTR'], ['380', 'PMO'], ['380', 'CTA']]) for (const r of startingRoutes(id, { nights, arrive: code, depart: code, month: 7 })) {
    const gateway = r.stops[0];
    if (gateway.airport !== code) continue;
    assert.ok(gateway.island, `${r.name} from ${code}: ${gateway.place} is an island`);
    const h = hops(r.stops)[0], next = r.stops[1];
    assert.notEqual(h.mode, 'train', `${r.name} from ${code}: ${h.from} → ${h.to} is by train`);
    if (!next.island) assert.ok(h.mode === 'flight' || h.mode === 'ferry', `${r.name} from ${code}: ${h.from} → ${h.to} is by ${h.mode}`);
    assert.ok(!r.stops.some((s) => /Island$/.test(s.place) && r.stops.some((o) => o !== s && o.place === s.place.replace(/ Island$/, ''))), 'no stop named twice');
  }
});

test('a trip never ends in a place only a train reaches, nor flies on the day it leaves one', () => {
  for (const code of ['LIM', 'CUZ']) for (const nights of [7, 10, 14, 21]) for (const r of startingRoutes('604', { nights, arrive: 'LIM', depart: code, month: 7 })) {
    assert.notEqual(r.stops.at(-1).place, 'Aguas Calientes', r.name);
    r.stops.slice(0, -1).forEach((s, i) => { if (s.place === 'Aguas Calientes') assert.notEqual(hops(r.stops)[i].mode, 'flight', `${r.name}: flight out of Aguas Calientes`); });
  }
});

test('a week round trip from the main hubs still gets routes', () => {
  for (const [id, code] of [['380', 'FCO'], ['764', 'BKK'], ['300', 'ATH'], ['392', 'HND']]) {
    assert.ok(startingRoutes(id, { nights: 7, arrive: code, depart: code, month: 7 }).length >= 1, `${id} ${code} 7 nights`);
  }
  for (const nights of [7, 10, 14, 21]) assert.ok(startingRoutes('380', { nights, arrive: 'NAP', depart: 'NAP', month: 7 }).length >= 1, `Naples round trip ${nights} nights`);
});

test('every place a route\'s name states is a key stop, so a fit that drops it is not offered under that name', () => {
  for (const id of Object.keys(ROUTES)) for (const r of routesFor(id)) {
    const named = r.stops.filter((s) => r.name.includes(s.place.split(' ')[0]) || r.name.includes(s.place));
    for (const s of named) assert.ok(s.key, `${r.name}: ${s.place} is in the name and should be a key stop`);
  }
  for (const nights of [10, 14, 21]) for (const r of startingRoutes('392', { nights, arrive: 'NRT', depart: 'NRT', month: 7 })) {
    if (r.name === 'Tokyo, Kyoto and Osaka') assert.ok(r.stops.some((s) => s.place === 'Osaka'), 'Osaka is on a route named for it');
  }
});

test('a trip never starts, ends or flies into a place only a train reaches', () => {
  for (const code of ['LIM', 'CUZ']) for (const nights of [9, 10, 14, 21]) for (const r of startingRoutes('604', { nights, arrive: code, depart: code, month: 7 })) {
    assert.notEqual(r.stops[0].place, 'Aguas Calientes', r.name);
    hops(r.stops).forEach((h) => { if (h.to === 'Aguas Calientes') assert.notEqual(h.mode, 'flight', `${r.name}: flight into Aguas Calientes`); });
  }
});

test('eight nights in Peru from Lima in February still gets a route (the trip Constantin started)', () => {
  const got = startingRoutes('604', { nights: 8, arrive: 'LIM', depart: 'LIM', month: 2 });
  assert.ok(got.length >= 1);
  assert.equal(got[0].stops.reduce((n, s) => n + s.nights, 0), 8);
  assert.ok(got[0].stops.some((s) => s.place === 'Cusco') && got[0].stops.some((s) => s.place === 'Aguas Calientes'));
});

test('where a route does not fit in full, a short version says what it leaves out and never keeps the full name', () => {
  const got = startingRoutes('392', { nights: 5, arrive: 'HND', depart: 'HND', month: 7 });
  assert.ok(got.length >= 1);
  for (const r of got) {
    assert.match(r.name, /^Short on time: /);
    assert.match(r.why, /A shorter take on ".*" for 5 nights: .* left out/);
    assert.ok(!r.name.includes(r.why.match(/: ([^:]*) left out\.$/)[1]), 'the name does not carry what is gone');
  }
  assert.deepEqual(startingRoutes('604', { nights: 5, arrive: 'LIM', depart: 'LIM', month: 7 }), [], 'Peru in 5 nights has no honest short version');
});

test('short versions only on short trips, full routes first, and common trips are not squeezed', () => {
  for (const r of startingRoutes('764', { nights: 14, arrive: 'BKK', depart: 'CNX', month: 1 })) assert.ok(!r.name.startsWith('Short on time'), `${r.name} at 14 nights`);
  const six = startingRoutes('380', { nights: 6, arrive: 'FCO', depart: 'FCO', month: 7 });
  const firstShort = six.findIndex((r) => r.name.startsWith('Short on time'));
  if (firstShort >= 0) assert.ok(six.slice(firstShort).every((r) => r.name.startsWith('Short on time')), 'full routes come before short ones');
  const hnd = startingRoutes('392', { nights: 8, arrive: 'HND', depart: 'HND', month: 7 })[0];
  assert.ok(hnd.stops.filter((s) => s.place !== 'Tokyo').every((s) => s.nights >= 2), 'no one-night stop but the airport city on a common trip');
});
