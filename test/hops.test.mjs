// How people really get from one place to the next, checked against about 1,700 hops between listed places of the most visited
// countries: test/fixtures/hops.json. They were looked up one by one in December 2026, country by country (railway and ferry
// operators, park pages, Rome2Rio). A row is [country, from, to, the way most travellers go, other ways many take, minutes by
// car where known]. Got a Plan can't get them all right by rule; what counts here is that a change to the rule never makes
// more of them wrong. Names are those of src/data/places.json: rename a place there, and its rows here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { airport, curatedPlaces, km, resolvePlace } from '../src/geo.mjs';
import { CHANGES, NONSTOP, couldFly, hopMode, worthFlying } from '../src/hop.mjs';
import { landWay } from '../src/landway.mjs';
import { NO_STATION, TRAIN_GOES_ROUND } from '../src/norail.mjs';
import { driveMinutes, travelOf } from '../src/roads.mjs';
import { legs } from '../src/trips.mjs';

const HOPS = JSON.parse(readFileSync(new URL('./fixtures/hops.json', import.meta.url), 'utf8'));
const LISTS = new Map();
function place(cc, name) {
  if (!LISTS.has(cc)) LISTS.set(cc, new Map(curatedPlaces(cc).map((p) => [p.name, p])));
  const p = LISTS.get(cc).get(name);
  assert.ok(p, `${name} (${cc}) is not in src/data/places.json: was it renamed?`);
  return p;
}
const stop = (p) => ({ ...resolvePlace(p.name, p.iata, { lat: p.lat, lon: p.lon, island: p.island }), nights: 2 });
const leg = (a, b, more = {}) => legs({ start: '2027-06-01', home: null, adults: 2, children: [], stops: [stop(a), stop(b)], ...more }).find((l) => l.kind !== 'out' && l.kind !== 'home');

test('between listed places Got a Plan goes the way people go', () => {
  const wrong = [];
  let first = 0;
  for (const [cc, from, to, way, also] of HOPS) {
    const { mode } = leg(place(cc, from), place(cc, to));
    if (mode === way) first++; else if (!also.includes(mode)) wrong.push(`${cc} ${from} to ${to}: ${mode}, really ${way}`);
  }
  assert.ok(HOPS.length > 1600);
  assert.ok(first / HOPS.length >= 0.94, `${first} of ${HOPS.length} the way most people go`);
  assert.ok(wrong.length <= 22, `${wrong.length} go a way hardly anyone does:\n${wrong.join('\n')}`);
});

test('the drives among them take about as long as they really do', () => {
  const off = HOPS.filter((h) => h[5]).map(([cc, from, to, , , real]) => {
    const l = leg(place(cc, from), place(cc, to), { around: 'car' });
    return l.minutes ? Math.abs(l.minutes / real - 1) : null;
  }).filter((x) => x != null).sort((x, y) => x - y);
  assert.ok(off.length > 800, `${off.length} drives`);
  assert.ok(off[off.length >> 1] <= 0.2, `middle error ${off[off.length >> 1]}`);
  assert.ok(off.filter((x) => x <= 1 / 3).length / off.length >= 0.8, 'four of five within a third');
});

test('the places without a station, and the hops the train makes the long way round, are listed under those names', () => {
  for (const [cc, names] of Object.entries(NO_STATION)) for (const n of names) assert.equal(travelOf(place(cc, n)).noTrain, true, n);
  TRAIN_GOES_ROUND.forEach(([cc, a, b], i) => { for (const n of [a, b]) assert.ok(travelOf(place(cc, n)).round.includes(i), n); });
});

const at = (lat, lon, iata = null) => ({ lat, lon, iata, island: false });
const way = (a, b, ...rest) => landWay(a, b, ...rest) / km(a, b);

test('the road goes round what no road crosses: the Southern Alps, Iceland\'s highlands, the Grand Canyon', () => {
  const franz = at(-43.39, 170.18), tekapo = at(-44.0, 170.48), queenstown = at(-45.03, 168.66), vik = at(63.42, -19.0), akureyri = at(65.68, -18.09), south = at(36.06, -112.14), north = at(36.2, -112.05);
  assert.ok(way(franz, tekapo, [], 7) > 2.5, 'Franz Josef to Lake Tekapo: down to the Haast Pass and back');
  assert.ok(way(vik, akureyri, [], 7) > 1.3, 'Vik to Akureyri: round the highlands');
  assert.ok(way(south, north, [], 40) > 5, 'one rim of the Grand Canyon to the other');
  assert.ok(way(queenstown, at(-44.7, 169.13), [], 7) < 1.6, 'Queenstown to Wanaka is on one side of the Alps');
  assert.ok(way(vik, at(64.13, -21.9), [], 7) < 1.5, 'Vik to Reykjavik runs along the coast');
});

test('an airport or a town on an island with a bridge is on the mainland: Incheon, Xiamen, Provincetown, Hong Kong', () => {
  const city = { ICN: [37.57, 126.98], XMN: [26.07, 119.3], HKG: [22.4, 114.1] };
  for (const [code, [lat, lon]] of Object.entries(city)) { const a = airport(code); assert.ok(landWay(at(a.lat, a.lon), at(lat, lon)), code); }
  assert.ok(way(at(42.06, -70.19), at(42.36, -71.06), [], 3) > 1.5, 'Provincetown to Boston goes round Cape Cod Bay');
  assert.equal(leg(place('KR', 'Incheon'), place('KR', 'Ulleungdo')).mode, 'ferry', 'over land to the port: no flight from Incheon to Daegu');
});

test('over land they fly where that saves time, door to door', () => {
  const near = { near: 1, far: 0.7, air: 30, cc: 'XX', hub: 1 }, slow = { ...near, near: 1.6, far: 1.4 }, remote = { ...slow, air: 150 };
  const mode = (dist, a, b = a) => hopMode({ ...at(10, 10, 'AAA'), travel: a }, { ...at(10, 10, 'BBB'), travel: b }, dist);
  assert.deepEqual([mode(215, near), mode(215, slow)], ['road', 'flight'], 'a motorway is driven, a winding road is not');
  assert.equal(mode(215, slow, remote), 'road', 'an airport hours away saves nothing');
  assert.equal(mode(400, near, near), 'road'); assert.equal(mode(550, near, near), 'flight', 'a drive of six hours or more: any time saved is enough');
  assert.deepEqual([mode(215, slow, { ...slow, hub: 0.3 }), mode(215, { ...slow, hub: 0.3 })], ['flight', 'road'], 'two small airports have hardly a flight between them without a change');
  assert.equal(mode(95, { ...slow, near: 9 }), 'road', 'nobody flies under 100 km');
  // What stays on the road though a flight takes no longer is told to the traveller
  const a = { ...at(10, 10, 'AAA'), travel: near }, b = { ...at(10, 10, 'BBB'), travel: near };
  assert.deepEqual([240, 260, 300].map((d) => [couldFly(a, b, d), worthFlying(a, b, d)]), [[false, false], [true, false], [true, true]]);
});

test('a flight between two stops is one people can book: planes between small airports count, and big ones without any', () => {
  for (const pair of [...NONSTOP, ...CHANGES]) assert.ok(/^[A-Z]{6}$/.test(pair) && pair.slice(0, 3) < pair.slice(3) && airport(pair.slice(0, 3)) && airport(pair.slice(3)), pair);
  assert.equal(new Set([...NONSTOP, ...CHANGES]).size, NONSTOP.length + CHANGES.length, 'no pair twice');
  const ways = (rows) => rows.map(([cc, a, b, c = cc]) => `${a} to ${b}: ${leg(place(cc, a), place(c, b)).mode}`), all = (mode, rows) => assert.deepEqual(ways(rows), rows.map(([, a, b]) => `${a} to ${b}: ${mode}`));
  all('flight', [['PE', 'Arequipa', 'Cusco'], ['PE', 'Cusco', 'Puerto Maldonado'], ['BO', 'La Paz', 'Uyuni'], ['TH', 'Chiang Mai', 'Luang Prabang', 'LA'], ['PE', 'Cusco', 'La Paz', 'BO']]);
  all('road', [['MX', 'Tulum', 'Palenque'], ['VN', 'Hue', 'Quy Nhon'], ['MA', 'Marrakesh', 'Merzouga'], ['HR', 'Dubrovnik', 'Rovinj'], ['HR', 'Split', 'Tirana', 'AL']]);
});

test('to an island by plane, or by boat where the airport is hours away', () => {
  assert.deepEqual([modeOf('KH', 'Siem Reap', 'Koh Rong'), modeOf('PH', 'Pagudpud', 'Batanes'), modeOf('VN', 'Ho Chi Minh City', 'Con Dao'), modeOf('CR', 'San José', 'Drake Bay')], ['flight', 'flight', 'flight', 'flight']);
  assert.deepEqual([modeOf('VN', 'Vung Tau', 'Con Dao'), modeOf('CR', 'Manuel Antonio', 'Drake Bay')], ['ferry', 'ferry']);
  // An airport hours away still beats the road and the boat where those take most of a day
  assert.deepEqual([modeOf('CR', 'Monteverde', 'Corcovado'), modeOf('TH', 'Ao Nang', 'Koh Kood')], ['flight', 'flight']);
  assert.equal(modeOf('CR', 'Drake Bay', 'Osa Peninsula'), 'road', 'two towns on one peninsula');
  assert.equal(modeOf('PE', 'Lima', 'Ballestas Islands'), 'road', 'a boat tour from Paracas, not an island people travel to');
});

test('Hainan is an island with a fast railway of its own, and people fly there', () => {
  const haikou = stop({ name: 'Haikou', iata: 'HAK', lat: 20.02, lon: 110.35 }), way = (a, b) => leg(a, b).mode;
  assert.deepEqual([way(haikou, place('CN', 'Sanya')), way(haikou, place('CN', 'Guilin')), modeOf('CN', 'Guangzhou', 'Sanya')], ['train', 'flight', 'flight']);
});

test('Java by train: Borobudur to Mount Bromo by Yogyakarta, but over the hills from Semarang to Yogyakarta by road', () => {
  assert.deepEqual([modeOf('ID', 'Borobudur', 'Mount Bromo'), modeOf('ID', 'Jakarta', 'Semarang'), modeOf('ID', 'Semarang', 'Yogyakarta')], ['train', 'train', 'road']);
});

test('a trip saved with an airport the lists no longer use goes the way people go: Pokhara by its closed airport, Da Lat by Cam Ranh', () => {
  const saved = (cc, a, b, iata) => legs({ start: '2027-06-01', home: null, adults: 2, children: [], stops: [stop(place(cc, a)), { ...stop(place(cc, b)), iata }] }).find((l) => l.kind !== 'out' && l.kind !== 'home');
  const pokhara = saved('NP', 'Kathmandu', 'Pokhara', 'PKR'), dalat = saved('VN', 'Hue', 'Da Lat', 'CXR');
  assert.deepEqual([pokhara.mode, pokhara.to, dalat.mode, dalat.to], ['flight', 'PKR', 'flight', 'CXR'], 'each keeps the airport its picks are stored under');
});

test('nobody is sent by road over a border people do not drive across', () => {
  const at2 = (name, iata, lat, lon) => ({ place: name, iata, lat, lon, island: false, nights: 2 });
  const way = (a, b) => legs({ start: '2027-06-01', home: null, adults: 2, children: [], stops: [a, b] }).find((l) => l.kind !== 'out' && l.kind !== 'home').mode;
  assert.equal(way(at2('Yerevan', 'EVN', 40.18, 44.51), at2('Baku', 'GYD', 40.41, 49.87)), 'flight', 'by Tbilisi, with a change of planes');
  assert.equal(way(at2('Chiang Mai', 'CNX', 18.79, 98.99), at2('Inle Lake', 'HEH', 20.55, 96.92)), 'flight');
  assert.equal(way(at2('Split', 'SPU', 43.51, 16.44), at2('Tirana', 'TIA', 41.33, 19.82)), 'road', 'open borders all the way');
});

test('what a stop says about its roads: an island of its own, a mountain valley, an airport far away', () => {
  assert.equal(travelOf({ place: 'Somewhere' }), null);
  const paris = travelOf(at(48.86, 2.35, 'CDG')), paracas = travelOf(at(-13.83, -76.25, 'LIM'));
  assert.ok(paris.near < paracas.near && paris.far < paracas.far && paris.air < 60 && paracas.air > 180);
  assert.deepEqual([paris.cc, paracas.cc], ['FR', 'PE']);
  assert.equal(paracas.air, driveMinutes(km(at(-13.83, -76.25), { lat: -12.02, lon: -77.11 }), at(-13.83, -76.25), { lat: -12.02, lon: -77.11 }));
});

test('a trip to an island saved without saying it is one stays a flight: Miami to Nassau', () => {
  const l = leg({ name: 'Miami', iata: 'MIA', lat: 25.76, lon: -80.19 }, { name: 'Nassau', iata: 'NAS', lat: 25.05, lon: -77.35 });
  assert.equal(l.mode, 'flight');
  assert.ok(!l.canFly && !l.overland);
});

const modeOf = (cc, a, b, more) => leg(place(cc, a), place(cc, b), more).mode;
test('where no road follows the coast people take the boat or fly: Chile\'s fjords, the bay of Samaná', () => {
  assert.deepEqual([modeOf('CL', 'Puerto Montt', 'Pumalín Park'), modeOf('CL', 'Puerto Natales', 'Coyhaique')], ['ferry', 'flight']);
  assert.deepEqual([modeOf('DO', 'Samaná', 'Los Haitises'), modeOf('DO', 'Las Terrenas', 'Samaná')], ['ferry', 'road']);
  // The car ferry to Chiloe is part of the road, and so is the free one to Fårö
  assert.deepEqual([modeOf('CL', 'Puerto Varas', 'Castro'), modeOf('SE', 'Visby', 'Fårö')], ['road', 'road']);
});

test('small islands far out are flown to, two of them side by side as well', () => {
  assert.deepEqual([modeOf('TZ', 'Dar es Salaam', 'Mafia Island'), modeOf('TW', 'Taipei', 'Penghu'), modeOf('KE', 'Nairobi', 'Lamu'), modeOf('CO', 'San Andrés', 'Providencia')], ['flight', 'flight', 'flight', 'flight']);
  assert.equal(modeOf('TH', 'Ao Nang', 'Railay'), 'ferry', 'only a boat goes to Railay, three km away');
});

test('trains outside the big networks: Sweden, Kenya, Valparaíso, Taiwan\'s east coast', () => {
  for (const [cc, a, b] of [['SE', 'Stockholm', 'Uppsala'], ['SE', 'Malmo', 'Vaxjo'], ['SE', 'Kiruna', 'Abisko'], ['KE', 'Nairobi', 'Mombasa'], ['KE', 'Nairobi', 'Tsavo East'], ['CL', 'Valparaíso', 'Viña del Mar'], ['TW', 'Taipei', 'Jiufen'], ['TW', 'Taipei', 'Kaohsiung']]) assert.equal(modeOf(cc, a, b), 'train', `${a} to ${b}`);
  assert.equal(modeOf('KE', 'Tsavo East', 'Mombasa'), 'road');
  assert.equal(modeOf('TW', 'Kaohsiung', 'Xiaoliuqiu'), 'ferry', 'the island off the coast has no station');
  assert.equal(modeOf('BE', 'Ypres', 'Ostend'), 'road', 'the train goes the long way round by Kortrijk');
  const hengchun = { name: 'Hengchun', iata: 'KHH', lat: 22.0, lon: 120.75 }, tianxiang = { name: 'Tianxiang', iata: 'HUN', lat: 24.18, lon: 121.49 };
  assert.deepEqual([leg(place('TW', 'Kaohsiung'), hengchun).mode, leg(place('TW', 'Hualien'), tianxiang).mode, leg(place('TW', 'Taipei'), hengchun).mode],
    ['road', 'road', 'train'], 'no train runs down the southern tip or up the gorge; from far off it is the train and a bus at the end');
});

test('over land nobody flies from an airport without a flight inside the country', () => {
  const near = { near: 1, far: 0.7, air: 30, cc: 'XX', hub: 1, abroad: 1 }, none = { ...near, hub: 0 };
  const mode = (a, b) => hopMode({ ...at(10, 10, 'AAA'), travel: a }, { ...at(10, 10, 'BBB'), travel: b }, 600);
  assert.deepEqual([mode(near, near), mode(near, none), mode(none, near)], ['flight', 'road', 'road']);
  assert.equal(mode(near, { ...none, cc: 'YY' }), 'flight', 'one abroad has its flights from there');
  assert.equal(mode(near, { ...none, cc: 'YY', abroad: 0.4 }), 'road', 'over a border too a change of planes costs hours');
  assert.ok(couldFly({ ...at(10, 10, 'AAA'), travel: near }, { ...at(10, 10, 'BBB'), travel: none }, 600) && !worthFlying({ ...at(10, 10, 'AAA'), travel: near }, { ...at(10, 10, 'BBB'), travel: none }, 600));
});
