// Route truth, for every region: the trips in route-fixtures.mjs are put through the same code Claude's tools use
// (resolvePlace, legs, searchSites) and each leg must be travelled the way it really is, offer the site that sells it
// there, and carry the right countries in its header. A fault found on a journey test becomes a trip here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolvePlace, findAirports } from '../src/geo.mjs';
import { legs, schedule } from '../src/trips.mjs';
import { searchSites, countryOf, legHeader } from '../src/transport.mjs';
import { whoText } from '../src/app.mjs';
import { ROUTES } from './route-fixtures.mjs';

const START = '2027-06-01';
const build = (r) => ({
  start: START, home: r.home, adults: r.adults || 2, children: r.children || [],
  stops: r.stops.map(({ place, lat, lon, hint, nights, island }) => ({ ...resolvePlace(place, hint, { lat, lon, island }), nights })),
});
// A leg as the ground-leg tool sees it: with its countries
const withCountries = (trip, l) => { const rows = schedule(trip); return { ...l, country: countryOf(rows[l.after]) || countryOf(rows[l.after + 1]), toCountry: countryOf(rows[l.after + 1]) }; };

test('each trip has the legs its route needs', () => {
  for (const r of ROUTES) assert.equal(legs(build(r)).length, r.legs.length, `${r.id}: ${legs(build(r)).map((l) => `${l.fromName}>${l.toName}`).join(', ')}`);
});

for (const r of ROUTES) {
  test(`${r.id}: modes, booking sites and headers`, () => {
    const trip = build(r);
    legs(trip).forEach((l, i) => {
      const [mode, site, header, flag] = r.legs[i];
      const what = `${r.id} leg ${i + 1} ${l.fromName} → ${l.toName}`;
      assert.equal(l.mode, mode, `${what}: mode`);
      assert.equal(!!l.canFly, flag === 'flown', `${what}: could also be flown`);
      if (l.mode === 'flight') return;
      const g = withCountries(trip, l);
      const sites = searchSites({ from: l.fromName, to: l.toName, date: l.date, adults: trip.adults, country: g.country, toCountry: g.toCountry, mode: l.mode });
      assert.equal(sites[0].site, site, `${what}: first site, got ${sites.map((s) => s.site)}`);
      assert.equal(sites.at(-1).site, 'Rome2Rio', `${what}: Rome2Rio last`);
      assert.equal(legHeader(g), header, `${what}: header`);
    });
  });
}

test('a ferry is never offered a trains site, and a train leg is never sold by a ferry site', () => {
  for (const r of ROUTES) {
    const trip = build(r);
    for (const l of legs(trip).filter((x) => x.mode === 'ferry' || x.mode === 'train')) {
      const g = withCountries(trip, l), names = searchSites({ from: l.fromName, to: l.toName, date: l.date, adults: 2, country: g.country, toCountry: g.toCountry, mode: l.mode }).map((s) => s.site);
      if (l.mode === 'ferry') assert.ok(!names.includes('Omio'), `${r.id}: ${l.fromName} → ${l.toName} ${names}`);
      else assert.ok(!names.includes('Ferryhopper'), `${r.id}: ${l.fromName} → ${l.toName} ${names}`);
    }
  }
});

test('a ground leg a flight makes in about the same time is marked, so Claude offers the flight as well; a flight never is', () => {
  const all = ROUTES.flatMap((r) => legs(build(r)));
  assert.deepEqual(all.filter((l) => l.canFly).map((l) => `${l.fromName} ${l.toName}`), ['Zagreb Split', 'Marrakech Fes', 'Oslo Bergen', 'Tallinn Riga', 'Riga Vilnius']);
  assert.ok(all.filter((l) => l.mode === 'flight').every((l) => !l.canFly && !l.overland));
  // Flown at the traveller's wish, and back on the road
  const trip = build(ROUTES.find((r) => r.id === 'adriatic-ten-days')), split = (modes) => legs({ ...trip, modes }).find((l) => l.toName === 'Split'), route = 'leg|ZAG|SPU';
  assert.deepEqual([split({}).mode, split({ [route]: 'fly' }).mode, split({ [route]: 'fly' }).kind], ['road', 'flight', 'flight']);
  assert.deepEqual([split({ [route]: true }).mode, split({ [route]: true }).overland], ['road', true]);
});

test('stops are found by the spellings travellers use', () => {
  const code = (q) => findAirports(q, 1, { byCode: false })[0]?.code;
  assert.equal(code('Marrakech'), 'RAK');
  assert.equal(code('Marrakesh'), 'RAK');
  assert.equal(code('Fes'), 'FEZ');
  assert.equal(code('Fez'), 'FEZ');
  assert.equal(code('Tangier'), 'TNG');
  assert.equal(code('Tangiers'), 'TNG');
  assert.equal(code('Seville'), 'SVQ');
  assert.equal(code('Sevilla'), 'SVQ');
  assert.equal(code('Cologne'), code('Köln'));
  assert.equal(findAirports('Kotor', 1, { byCode: false }).length, 0, 'Kotor has no airport: Claude gives the nearest');
});

test('families keep their children in the words that go to Claude', () => {
  for (const r of ROUTES.filter((x) => x.children?.length)) assert.match(whoText(r.adults || 2, r.children), /child/);
  assert.equal(whoText(2, [3, 7]), '2 adults and 2 children (3, 7)');
});

test('an island hop is a flight or a ferry, never one Claude is told to offer both ways', () => {
  const trip = (a, b) => ({ start: START, home: null, stops: [{ ...resolvePlace(a[0], a[1], { lat: a[2], lon: a[3], island: a[4] }), nights: 2 }, { ...resolvePlace(b[0], b[1], { lat: b[2], lon: b[3], island: b[4] }), nights: 2 }] });
  const hop = (a, b) => legs(trip(a, b))[0];
  for (const l of [hop(['Palma', 'PMI', 39.57, 2.65, true], ['Valencia', 'VLC', 39.47, -0.38]), hop(['Koh Samui', 'USM', 9.55, 100.06, true], ['Phuket', 'HKT', 7.88, 98.39, true])]) assert.ok(['flight', 'ferry'].includes(l.mode) && !l.canFly, `${l.fromName} → ${l.toName}`);
});
