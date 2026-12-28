// What a spring trip to Japan showed before launch: the country named in the traveller's words, Haneda searched with
// Narita, fares weighed by the season wished for, their bags and their hours, an exact-date search that keeps the
// calendar, trains between Japanese cities, a last leg that fits the flight home, and Japan's sights on the map.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, START } from './helpers.mjs';
import { findDest, fareNotes, catchesWish, dealScore, valuePP, tripEvents, EVENTS, destById } from '../src/discover.mjs';
import { hopMode, railArea } from '../src/hop.mjs';
import { legs } from '../src/trips.mjs';
import { km, cityAirports } from '../src/geo.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args = {}) => client.callTool({ name, arguments: args });

const P = (place, lat, lon, iata, extra = {}) => ({ place, lat, lon, iata, ...extra });
const TOKYO = P('Tokyo', 35.681, 139.767, 'HND'), KYOTO = P('Kyoto', 35.012, 135.768, 'KIX'), HAKONE = P('Hakone', 35.232, 139.107, 'HND');
const OSAKA = P('Osaka', 34.694, 135.502, 'KIX'), SAPPORO = P('Sapporo', 43.062, 141.354, 'CTS'), NAHA = P('Okinawa', 26.212, 127.681, 'OKA', { island: true });
const hop = (a, b) => hopMode(a, b, km(a, b));

test('a hop on a fast rail network is a train, up to about 800 km', () => {
  assert.equal(hop(TOKYO, OSAKA), 'train', 'Tokyo to Osaka is the Shinkansen, not a flight');
  assert.equal(hop(HAKONE, KYOTO), 'train');
  assert.equal(hop(TOKYO, SAPPORO), 'flight', 'farther than a day\'s train');
  assert.equal(hop(TOKYO, NAHA), 'flight', 'an island far away');
  assert.equal(hop(P('Hiroshima', 34.385, 132.455, 'HIJ'), P('Miyajima', 34.296, 132.32, 'HIJ', { island: true })), 'ferry');
  assert.equal(hop(P('Paris', 48.85, 2.35, 'CDG'), P('London', 51.5, -0.12, 'LHR')), 'train');
  assert.equal(hop(P('Rome', 41.9, 12.5, 'FCO'), P('Milan', 45.46, 9.19, 'MXP')), 'train');
  assert.equal(hop(P('London', 51.5, -0.12, 'LHR'), P('Dublin', 53.35, -6.26, 'DUB')), 'flight', 'Ireland is across the sea');
  assert.equal(hop(P('Rome', 41.9, 12.5, 'FCO'), P('Tunis', 36.8, 10.18, 'TUN')), 'flight');
  assert.equal(hop(P('Bangkok', 13.75, 100.5, 'BKK'), P('Chiang Mai', 18.79, 98.98, 'CNX')), 'flight', 'Thailand as before');
  assert.equal(hop(P('Busan', 35.1, 129.04, 'PUS'), P('Fukuoka', 33.59, 130.4, 'FUK')) === 'train', false, 'two networks never join');
  assert.equal(railArea(TOKYO), 'jp');
  assert.equal(railArea(NAHA), null);
});

test('a train or drive to the airport city on the morning of the flight home is flagged', () => {
  const trip = { start: START, home: 'FRA', stops: [{ ...TOKYO, nights: 5 }, { ...KYOTO, nights: 6 }, { ...P('Tokyo', 35.681, 139.767, 'NRT'), nights: 0 }] };
  const l = legs(trip);
  const last = l.find((x) => x.kind === 'ground' && x.toName === 'Tokyo');
  assert.deepEqual([last.mode, last.tight], ['train', true]);
  assert.equal(l.filter((x) => x.tight).length, 1);
  const near = legs({ ...trip, stops: [{ ...TOKYO, nights: 5 }, { ...P('Kamakura', 35.319, 139.547, 'HND'), nights: 6 }, { ...P('Tokyo', 35.681, 139.767, 'NRT'), nights: 0 }] });
  assert.ok(!near.some((x) => x.tight), 'an hour away is fine');
});

test('the season wished for, a busy holiday, no bag and a long journey count in a fare', () => {
  const jp = findDest('Japan');
  const base = { from: 'FRA', to: 'HND', price: 1600, adults: 2, currency: 'EUR', km: 9300 };
  const blossom = { ...base, depart: '2027-03-28', return: '2027-04-10' }, late = { ...base, depart: '2027-04-20', return: '2027-05-04' };
  const wish = 'Japan in spring for the cherry blossoms';
  assert.equal(catchesWish(jp, blossom, wish), true);
  assert.equal(catchesWish(jp, late, wish), false);
  assert.equal(catchesWish(jp, late, 'Japan in spring'), null, 'nothing wished that a date can catch');
  assert.deepEqual(fareNotes(jp, blossom, wish), [['ok', 'Cherry blossom time']]);
  const notes = fareNotes(jp, { ...late, bags: 0, hours: 24 }, wish).map(([, t]) => t);
  assert.match(notes[0], /^Misses the cherry blossom/);
  assert.ok(notes.some((t) => /^Golden Week/.test(t)));
  assert.ok(notes.includes('No checked bag included'));
  assert.ok(notes.some((t) => /^Up to 24 h one way/.test(t)));
  assert.equal(valuePP({ ...blossom, bags: 0 }), 860, 'a missing bag costs about €60');
  assert.ok(dealScore(jp, late) > dealScore(jp, { ...late, depart: '2027-04-14', return: '2027-04-27' }), 'Golden Week counts against a fare');
});

test('Tokyo searches Haneda with Narita, and a city\'s big airports go together', async () => {
  assert.deepEqual(cityAirports('NRT').map((a) => a.code), ['HND']);
  await call('plan_new_trip', { reset: true });
  const r = await call('save_new_trip_draft', { country: 'Japan' });
  const codes = r.structuredContent.arrivals[findDest('Japan').id].map((a) => a.code);
  assert.deepEqual(codes.slice(0, 2), ['NRT', 'HND']);
});

test('a trip from words keeps the country they name, also with way "prompt" given again', async () => {
  const words = 'Japan in spring for the cherry blossoms';
  const d = (await call('plan_new_trip', { reset: true, way: 'prompt', wishes: words, country: 'Japan' })).structuredContent.draft;
  assert.deepEqual([d.way, d.step, d.country], ['where', 'season', findDest('Japan').id]);
  const both = (await call('plan_new_trip', { reset: true, way: 'prompt', wishes: words, country: 'Japan', free_from: addDays(START, 30), free_until: addDays(START, 50), min_nights: 12, max_nights: 14 })).structuredContent.draft;
  assert.deepEqual([both.way, both.step, both.compare], ['where', 'flights', [findDest('Japan').id]]);
});

test('a search for exact dates keeps the calendar\'s other fares; bags and hours are kept and said', async () => {
  const day = (n) => addDays(START, 30 + n);
  const fare = (n, price) => ({ from: 'FRA', to: 'HND', depart: day(n), return: day(n + 13), price, currency: 'EUR', airline: 'Lufthansa', source: 'Kiwi.com' });
  await call('save_flight_deals', { country: 'Japan', deals: [fare(0, 1500), fare(1, 1400), fare(2, 1600)] });
  const r = await call('save_flight_deals', { country: 'Japan', deals: [{ ...fare(1, 1350), bags: 0, hours: 22 }] });
  assert.match(r.content[0].text, /No checked bag included; Up to 22 h one way/);
  const kept = (await call('plan_new_trip', {})).structuredContent.deals[findDest('Japan').id].filter((x) => x.source === 'Kiwi.com');
  assert.deepEqual(kept.map((x) => [x.depart, x.price]).sort(), [[day(0), 1500], [day(1), 1350], [day(2), 1600]], 'only the same dates are replaced');
  assert.deepEqual([kept.find((x) => x.price === 1350).bags, kept.find((x) => x.price === 1350).hours], [0, 22]);
});

test('a trip from a fare home from another city spends the last night there, and the map offers Japan\'s sights', async () => {
  const jp = findDest('Japan').id;
  const r = await call('save_flight_deals', { country: 'Japan', deals: [{ from: 'FRA', to: 'NRT', back_from: 'KIX', depart: addDays(START, 40), return: addDays(START, 54), price: 1800, currency: 'EUR', airline: 'ANA', source: 'Kiwi.com' }] });
  const deal = r.structuredContent.deals[0];
  const t = (await call('start_trip_from_flight', { deal_id: deal.id })).structuredContent;
  assert.deepEqual(t.stops.map((x) => [x.place, x.nights]), [['Tokyo', 13], ['Osaka', 1]], 'the last night is where the flight home leaves');
  assert.ok(!t.legs.some((l) => l.tight));
  const moved = await call('update_trip', { trip_id: t.trip.id, stops: [{ place: 'Tokyo', nights: 6, airport: 'NRT', lat: 35.681, lon: 139.767 }, { place: 'Kyoto', nights: 8, airport: 'KIX', lat: 35.012, lon: 135.768 }, { place: 'Tokyo', nights: 0, airport: 'NRT', lat: 35.681, lon: 139.767 }] });
  assert.equal(moved.structuredContent.legs.find((l) => l.kind === 'ground').mode, 'train');
  assert.match(moved.content[0].text, /Watch out: Kyoto → Tokyo .* the same day the flight home leaves/);
  const map = await call('route_map', { trip_id: t.trip.id });
  const names = map.structuredContent.places.map((p) => p.name);
  for (const n of ['Kyoto', 'Nara', 'Hakone', 'Takayama', 'Hiroshima']) assert.ok(names.includes(n), `${n} is on the map`);
  assert.equal(String(jp), String(t.trip.countryId));
});

test('seasons and busy holidays beyond Japan, and ones that run over New Year', () => {
  const fare = (depart, ret) => ({ from: 'FRA', to: 'XXX', price: 900, adults: 2, currency: 'EUR', depart, return: ret });
  const names = (c, a, b) => tripEvents(findDest(c), a, b).map((e) => e.name);
  // a season over New Year is met from either side of it, in any year, and not in summer
  const is = findDest('Iceland'), lights = 'Iceland to see the northern lights';
  for (const [a, b] of [['2027-12-27', '2028-01-03'], ['2028-02-10', '2028-02-17'], ['2027-10-01', '2027-10-08'], ['2027-09-10', '2027-09-16'], ['2028-03-30', '2028-04-06']]) {
    assert.deepEqual(names('Iceland', a, b), ['Northern lights'], `${a} to ${b}`);
    assert.equal(catchesWish(is, fare(a, b), lights), true);
  }
  assert.deepEqual(names('Iceland', '2027-06-10', '2027-06-20'), ['Midnight sun']);
  assert.ok(!names('Iceland', '2027-04-01', '2027-09-14').includes('Northern lights'), 'the whole gap between two winters');
  assert.deepEqual(fareNotes(is, fare('2027-06-10', '2027-06-20'), lights), [['warn', 'Misses the northern lights (about 15 Sep – 31 Mar)']]);
  // Australia (id 036) and Austria (040) are found by their number, and the summer holidays count against a fare
  const au = findDest('Australia');
  assert.deepEqual(names('Australia', '2027-12-22', '2028-01-10'), ['Summer school holidays']);
  assert.deepEqual(names('Australia', '2028-01-20', '2028-02-05'), ['Summer school holidays']);
  assert.deepEqual(names('Australia', '2028-02-01', '2028-02-20'), []);
  assert.match(fareNotes(au, fare('2028-01-02', '2028-01-20'), '')[0][1], /^Summer school holidays: flights/);
  assert.ok(dealScore(au, fare('2028-01-02', '2028-01-20')) > dealScore(au, fare('2028-02-02', '2028-02-20')));
  assert.deepEqual(names('Austria', '2027-12-03', '2027-12-06'), ['Christmas markets']);
  assert.deepEqual(names('Japan', '2027-12-30', '2028-01-08'), ['New Year']);
  assert.deepEqual(fareNotes(findDest('Austria'), fare('2027-06-03', '2027-06-06'), 'Vienna for the Christmas markets'), [['warn', 'Misses the Christmas markets (about 20 Nov – 23 Dec)']]);
  assert.deepEqual(fareNotes(findDest('Netherlands'), fare('2027-04-16', '2027-04-19'), 'tulips!'), [['ok', 'Tulip season']]);
  // the same season half a year apart, and a wish that runs into a country's own holiday
  const nz = findDest('New Zealand'), leaves = 'the autumn colours in Arrowtown';
  assert.equal(catchesWish(nz, fare('2027-04-15', '2027-04-29'), leaves), true);
  assert.equal(catchesWish(nz, fare('2027-10-01', '2027-10-15'), leaves), false, 'October is spring there');
  assert.deepEqual(fareNotes(findDest('Sweden'), fare('2027-06-18', '2027-06-27'), 'Midsummer in Dalarna').map(([k, t]) => [k, t.split(':')[0]]), [['ok', 'Midsummer time'], ['warn', 'Midsummer']]);
  assert.deepEqual(names('United Kingdom', '2027-12-22', '2027-12-28'), ['Christmas'], 'the days no train runs');
  // a word is matched from its start, so other words that contain it don't count
  assert.equal(catchesWish(findDest('Kenya'), fare('2027-08-01', '2027-08-10'), 'a safari with quick immigration'), null);
  assert.equal(catchesWish(findDest('United Kingdom'), fare('2027-08-10', '2027-08-14'), 'nothing that would infringe on our budget'), null);
  assert.equal(catchesWish(findDest('Canada'), fare('2027-10-01', '2027-10-10'), 'waterfall colours'), null);
  assert.equal(catchesWish(findDest('Germany'), fare('2027-12-03', '2027-12-06'), 'Weihnachtsmärkte in Nürnberg'), true);
  // a holiday that is busy and also wished for says both; one city's festival is a wish only
  const th = findDest('Thailand');
  assert.deepEqual(fareNotes(th, fare('2027-04-10', '2027-04-24'), 'Thailand for Songkran').map(([k]) => k), ['ok', 'warn']);
  assert.deepEqual(fareNotes(th, fare('2027-02-10', '2027-02-24'), 'Thailand for Songkran'), [['warn', 'Misses Songkran (about 12 Apr – 16 Apr)']]);
  const de = findDest('Germany'), fest = fare('2027-09-24', '2027-09-27');
  assert.deepEqual(fareNotes(de, fest, 'a weekend at the Oktoberfest'), [['ok', 'Oktoberfest time']]);
  assert.deepEqual(fareNotes(de, fest, ''), [], 'no warning on every fare to Germany');
  assert.deepEqual(fareNotes(findDest('Peru'), fare('2027-07-01', '2027-07-14'), 'Cusco for Inti Raymi'), [['warn', 'Misses Inti Raymi (24 Jun)']]);
  assert.deepEqual(fareNotes(findDest('United States'), fare('2027-11-24', '2027-11-29'), '').map(([, t]) => t.split(':')[0]), ['Thanksgiving week']);
});

test('every season belongs to a country Got a Plan knows, with real days and words that match as typed', () => {
  const md = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
  for (const [id, list] of Object.entries(EVENTS)) {
    const d = destById(String(id).padStart(3, '0'));
    assert.ok(d, `country ${id}`);
    for (const e of list) {
      assert.ok(md.test(e.from) && md.test(e.to) && e.name, `${d.name}: ${e.name}`);
      assert.ok(e.words?.length || e.busy, `${d.name}: ${e.name} is wished for or busy`);
      for (const w of e.words || []) assert.ok(catchesWish(d, { depart: '2027-01-01', return: '2027-12-31' }, `we want ${w}!`), `${d.name}: "${w}"`);
    }
  }
});
