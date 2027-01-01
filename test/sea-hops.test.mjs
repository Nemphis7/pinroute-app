// Two stops with the sea between them are a ferry apart, not a drive, also when nobody marked either as an island: a
// stop named after its airport's city never is. Bridges, tunnels and ferries the road runs onto stay drives.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect } from './helpers.mjs';
import { drivable, hopMode, overlandMode } from '../src/hop.mjs';
import { km, resolvePlace } from '../src/geo.mjs';
import { searchSites } from '../src/transport.mjs';
import { byLand } from '../src/trips.mjs';

const P = {
  Wellington: [-41.29, 174.78, 'WLG'], Nelson: [-41.27, 173.28, 'NSN'], Picton: [-41.29, 174.0, 'BHE'], Auckland: [-36.85, 174.76, 'AKL'], Christchurch: [-43.53, 172.64, 'CHC'],
  Barcelona: [41.39, 2.17, 'BCN'], Palma: [39.57, 2.65, 'PMI'], Mahon: [39.89, 4.26, 'MAH'], Alicante: [38.35, -0.48, 'ALC'], Ibiza: [38.91, 1.43, 'IBZ'],
  'Las Palmas': [28.12, -15.43, 'LPA'], 'Santa Cruz de Tenerife': [28.47, -16.25, 'TFN'], Corralejo: [28.74, -13.87, 'FUE'],
  Nice: [43.7, 7.27, 'NCE'], Bastia: [42.7, 9.45, 'BIA'], Olbia: [40.92, 9.5, 'OLB'], Catania: [37.5, 15.09, 'CTA'], Valletta: [35.9, 14.51, 'MLA'],
  Dublin: [53.35, -6.26, 'DUB'], Liverpool: [53.41, -2.98, 'LPL'], Belfast: [54.6, -5.93, 'BFS'], Glasgow: [55.86, -4.25, 'GLA'], London: [51.51, -0.13, 'LHR'], Bruges: [51.21, 3.22, 'BRU'],
  Rhodes: [36.44, 28.22, 'RHO'], Lindos: [36.09, 28.09, 'RHO'], Kos: [36.89, 27.29, 'KGS'], Bodrum: [37.03, 27.43, 'BJV'],
  Helsinki: [60.17, 24.94, 'HEL'], Turku: [60.45, 22.27, 'TKU'], Tallinn: [59.44, 24.75, 'TLL'], Tartu: [58.38, 26.72, 'TAY'], Stockholm: [59.33, 18.07, 'ARN'], Umea: [63.83, 20.26, 'UME'], Vaasa: [63.1, 21.62, 'VAA'], Lulea: [65.58, 22.15, 'LLA'], Rovaniemi: [66.5, 25.73, 'RVN'],
  Athens: [37.98, 23.73, 'ATH'], Mykonos: [37.435, 25.348, 'JMK'], 'Mykonos Town': [37.445, 25.328, 'JMK'], Naxos: [37.1, 25.38, 'JNX'], Paros: [37.08, 25.15, 'PAS'], Santorini: [36.4, 25.48, 'JTR'], Oia: [36.461, 25.376, 'JTR'],
  Corfu: [39.6, 19.91, 'CFU'], Lefkimmi: [39.42, 20.07, 'CFU'], Paleokastritsa: [39.67, 19.71, 'CFU'], Sarande: [39.87, 20.0, null], Ksamil: [39.77, 20.0, null], Fiskardo: [38.46, 20.58, 'EFL'], Skala: [38.07, 20.8, 'EFL'], Vathy: [38.365, 20.72, null],
  'Rach Gia': [10.0, 105.08, 'VKG'], 'Phu Quoc': [10.17, 103.99, 'PQC'], 'An Thoi': [10.02, 104.01, 'PQC'], Cozumel: [20.52, -86.93, 'CZM'], Cancun: [21.16, -86.85, 'CUN'], 'Playa del Carmen': [20.63, -87.08, 'CUN'],
  'Alona Beach': [9.549, 123.774, 'TAG'], Tagbilaran: [9.65, 123.85, 'TAG'], Loboc: [9.64, 124.03, 'TAG'], Vasto: [42.11, 14.71, 'PSR'], Pescara: [42.46, 14.21, 'PSR'], 'Caleta de Fuste': [28.4, -13.86, 'FUE'], 'Puerto Lajas': [28.54, -13.838, 'FUE'],
  Guryongpo: [35.99, 129.56, 'KPO'], Ronne: [55.1, 14.7, 'RNN'], 'Horseshoe Bay': [49.374, -123.273, 'YVR'], Whistler: [50.12, -122.95, 'YVR'], Victoria: [48.43, -123.37, 'YYJ'], Vancouver: [49.28, -123.12, 'YVR'],
  'Buenos Aires': [-34.6, -58.38, 'EZE'], 'La Plata': [-34.92, -57.95, 'EZE'], Colonia: [-34.46, -57.84, 'MVD'], Montevideo: [-34.9, -56.16, 'MVD'], 'Fray Bentos': [-33.13, -58.3, null],
  Rome: [41.9, 12.5, 'FCO'], Bari: [41.12, 16.87, 'BRI'], Durres: [41.32, 19.45, 'TIA'], Tirana: [41.33, 19.82, 'TIA'], Dubrovnik: [42.65, 18.09, 'DBV'], Kotor: [42.42, 18.77, 'TIV'], Split: [43.51, 16.44, 'SPU'], Ancona: [43.62, 13.51, 'AOI'], Trieste: [45.65, 13.77, 'TRS'], Zadar: [44.12, 15.23, 'ZAD'],
  Aarhus: [56.16, 10.2, 'AAR'], Aalborg: [57.05, 9.92, 'AAL'], Kristiansand: [58.15, 8.0, 'KRS'], Gothenburg: [57.71, 11.97, 'GOT'], Copenhagen: [55.68, 12.57, 'CPH'], Malmo: [55.6, 13.0, 'MMX'],
  Bodo: [67.28, 14.4, 'BOO'], Reine: [67.93, 13.09, 'LKN'], Svolvaer: [68.23, 14.57, 'SVJ'], Narvik: [68.44, 17.43, 'EVE'],
  Busan: [35.18, 129.07, 'PUS'], Fukuoka: [33.59, 130.4, 'FUK'], 'La Paz': [24.14, -110.31, 'LAP'], 'Los Mochis': [25.79, -108.99, 'LMM'], 'Punta Cana': [18.58, -68.4, 'PUJ'], 'San Juan': [18.46, -66.1, 'SJU'],
  'Cebu City': [10.32, 123.89, 'CEB'], Moalboal: [9.95, 123.4, 'CEB'], Dumaguete: [9.31, 123.31, 'DGT'], Bacolod: [10.67, 122.95, 'BCD'], 'San Carlos': [10.49, 123.42, null], Iloilo: [10.7, 122.56, 'ILO'], Kalibo: [11.7, 122.37, 'KLO'],
  Tangier: [35.76, -5.83, 'TNG'], Faro: [37.02, -7.93, 'FAO'], Granada: [37.18, -3.6, 'GRX'], Tetouan: [35.57, -5.37, 'TTU'], Ceuta: [35.89, -5.31, 'TTU'], Tarifa: [36.01, -5.6, 'GIB'],
  Phuket: [7.88, 98.39, 'HKT'], Krabi: [8.09, 98.91, 'KBV'], 'Puerto Montt': [-41.47, -72.94, 'PMC'], Castro: [-42.47, -73.76, 'MHC'], Kuressaare: [58.25, 22.49, 'URE'], Parnu: [58.38, 24.5, 'EPU'],
  Banyuwangi: [-8.21, 114.37, 'BWX'], Ubud: [-8.51, 115.26, 'DPS'], Mataram: [-8.58, 116.1, 'LOP'],
  Havana: [23.13, -82.38, 'HAV'], 'Key West': [24.56, -81.78, 'EYW'], Miami: [25.76, -80.19, 'MIA'], Larnaca: [34.92, 33.63, 'LCA'], Beirut: [33.89, 35.5, 'BEY'],
};
const stop = (name, more = {}) => { const [lat, lon, iata] = P[name]; return { place: name, lat, lon, iata, island: false, ...more }; };
const mode = (x, y, f = hopMode) => { const a = stop(x), b = stop(y), d = km(a, b), there = f(a, b, d); assert.equal(f(b, a, d), there, `${y} back to ${x}`); return there; };
const all = (pairs, want, f = hopMode) => { for (const [x, y] of pairs) assert.equal(mode(x, y, f), want, `${x} to ${y}`); };

test('onto another big island, or off one, is a ferry though neither stop is marked as an island', () => {
  all([['Wellington', 'Nelson'], ['Wellington', 'Picton'], ['Barcelona', 'Palma'], ['Barcelona', 'Mahon'], ['Alicante', 'Ibiza'], ['Ibiza', 'Palma'], ['Las Palmas', 'Santa Cruz de Tenerife'],
    ['Las Palmas', 'Corralejo'], ['Nice', 'Bastia'], ['Bastia', 'Olbia'], ['Catania', 'Valletta'], ['Dublin', 'Liverpool'], ['Belfast', 'Glasgow'], ['Rhodes', 'Kos'], ['Kos', 'Bodrum'],
    ['Cebu City', 'Dumaguete'], ['Moalboal', 'Dumaguete'], ['Cebu City', 'Bacolod'], ['Cebu City', 'Alona Beach'], ['Ubud', 'Mataram'], ['Athens', 'Mykonos'], ['Naxos', 'Paros'], ['Naxos', 'Santorini'],
    ['Corfu', 'Sarande'], ['Corfu', 'Ksamil'], ['Fiskardo', 'Vathy'], ['Rach Gia', 'Phu Quoc'], ['Cancun', 'Cozumel'], ['Playa del Carmen', 'Cozumel'], ['Copenhagen', 'Ronne'], ['Vancouver', 'Victoria']], 'ferry');
});

test('two places on one island are a drive apart, up to its edges', () => {
  all([['Mykonos', 'Mykonos Town'], ['Santorini', 'Oia'], ['Corfu', 'Lefkimmi'], ['Corfu', 'Paleokastritsa'], ['Fiskardo', 'Skala'], ['Phu Quoc', 'An Thoi'], ['Alona Beach', 'Tagbilaran'], ['Alona Beach', 'Loboc'],
    ['Caleta de Fuste', 'Puerto Lajas'], ['Corralejo', 'Puerto Lajas'], ['Rhodes', 'Lindos'], ['Cebu City', 'Moalboal'], ['Horseshoe Bay', 'Whistler']], 'road');
});

test('across a sea people cross by boat is a ferry: the Gulf of Finland, the River Plate, the Adriatic and others', () => {
  all([['Helsinki', 'Tallinn'], ['Turku', 'Tallinn'], ['Umea', 'Vaasa'], ['Buenos Aires', 'Colonia'], ['Buenos Aires', 'Montevideo'], ['La Plata', 'Colonia'], ['Bari', 'Dubrovnik'], ['Bari', 'Durres'],
    ['Bari', 'Kotor'], ['Ancona', 'Split'], ['Ancona', 'Zadar'], ['Aalborg', 'Kristiansand'], ['Aarhus', 'Gothenburg'], ['Bodo', 'Reine'], ['Bodo', 'Svolvaer'], ['Busan', 'Fukuoka'], ['La Paz', 'Los Mochis'],
    ['Iloilo', 'Bacolod'], ['Tangier', 'Faro'], ['Granada', 'Tetouan'], ['Ceuta', 'Tarifa']], 'ferry');
});

test('each side of those seas stays a drive, and so does the way round where people take it', () => {
  all([['Buenos Aires', 'La Plata'], ['Colonia', 'Montevideo'], ['Buenos Aires', 'Fray Bentos'], ['Durres', 'Tirana'], ['Split', 'Dubrovnik'], ['Dubrovnik', 'Kotor'], ['Dubrovnik', 'Tirana'],
    ['Trieste', 'Zadar'], ['Lulea', 'Rovaniemi'], ['Reine', 'Svolvaer'], ['Svolvaer', 'Narvik'], ['Tangier', 'Tetouan'], ['Iloilo', 'Kalibo'], ['Bacolod', 'Dumaguete'], ['Bacolod', 'San Carlos'],
    ['Ksamil', 'Sarande'], ['Dublin', 'Belfast'], ['Nelson', 'Picton'], ['Guryongpo', 'Busan']], 'road');
  all([['Vasto', 'Pescara'], ['Vasto', 'Rome'], ['Vasto', 'Bari'], ['Aarhus', 'Aalborg'], ['Tallinn', 'Tartu']], 'train');
});

test('a bridge, a tunnel or a ferry the road runs onto keeps it a drive or a train', () => {
  all([['Phuket', 'Krabi'], ['Puerto Montt', 'Castro'], ['Kuressaare', 'Parnu'], ['Banyuwangi', 'Ubud'], ['Miami', 'Key West']], 'road');
  all([['London', 'Bruges'], ['Copenhagen', 'Malmo']], 'train');
});

test('islands left by plane, and hops long enough to fly, stay flights; overland, the long ones go by ferry', () => {
  all([['Havana', 'Key West'], ['Larnaca', 'Beirut'], ['Rome', 'Durres'], ['Punta Cana', 'San Juan'], ['Auckland', 'Christchurch'], ['Stockholm', 'Helsinki'], ['Dublin', 'London']], 'flight');
  assert.equal(hopMode(stop('Havana', { iata: null }), stop('Key West'), 170), 'ferry', 'no airport known at one end: nothing to fly from');
  all([['Auckland', 'Christchurch'], ['Stockholm', 'Helsinki'], ['Dublin', 'London'], ['Barcelona', 'Palma']], 'ferry', overlandMode);
  all([['London', 'Bruges'], ['Copenhagen', 'Malmo']], 'train', overlandMode);
  all([['Phuket', 'Krabi'], ['Trieste', 'Zadar']], 'road', overlandMode);
});

test('two stops on one island marked as islands are a drive apart: Rhodes Town and Lindos', () => {
  const a = stop('Rhodes', { island: true }), b = stop('Lindos', { island: true });
  assert.equal(hopMode(a, b, km(a, b)), 'road');
  assert.equal(hopMode(a, stop('Kos', { island: true }), 99), 'ferry');
});

test('by car, one big island is one land, also where the straight line crosses a bay; a place no road reaches is still flown to', () => {
  const car = (a, b) => drivable(a, b, km(a, b), hopMode(a, b, km(a, b)), byLand);
  assert.equal(hopMode(stop('Auckland'), stop('Wellington'), 494), 'flight');
  assert.equal(car(stop('Auckland'), stop('Wellington')), true);
  assert.equal(car(stop('Auckland'), stop('Christchurch')), false, 'Cook Strait is in the way');
  const kk = { place: 'Kota Kinabalu', lat: 5.98, lon: 116.07, iata: 'BKI' };
  assert.equal(car(kk, { place: 'Miri', lat: 4.4, lon: 113.99, iata: 'MYY' }), true);
  assert.equal(car(kk, { place: 'Gunung Mulu', lat: 4.05, lon: 114.81, iata: 'MZV' }), false);
});

test('a stop resolved from its airport alone counts too: Mykonos with JMK, and a town typed next to its island', () => {
  const at = (name, code) => resolvePlace(name, code), hop = (a, b) => hopMode(a, b, km(a, b));
  assert.equal(hop(at('Athens', 'ATH'), at('Mykonos', 'JMK')), 'ferry');
  assert.equal(hop(at('Bacolod', 'BCD'), at('Dumaguete', 'DGT')), 'road');
  assert.equal(hop(at('Santorini', 'JTR'), stop('Oia')), 'road');
  assert.equal(hop(at('Naples', 'NAP'), at('Palermo', 'PMO')), 'flight', 'as from the list, which knows Palermo is on an island');
  assert.equal(hop({ iata: 'NAP', lat: 40.85, lon: 14.27 }, { iata: 'PMO', lat: 38.12, lon: 13.36 }), 'train', 'the train crosses to Sicily');
});

test('a ferry leg in South America is not sent to a bus site', () => {
  const sites = (m) => searchSites({ from: 'Buenos Aires', to: 'Colonia', date: '2027-03-04', country: 'Argentina', toCountry: 'Uruguay', mode: m }).map((x) => x.site);
  assert.deepEqual(sites('ferry'), ['Rome2Rio']);
  assert.deepEqual(sites('road'), ['Busbud', 'Rome2Rio']);
});

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client?.close(); srv?.server.close(); });
const make = async (names, more = {}) => {
  const r = await client.callTool({ name: 'create_trip', arguments: { name: names.join(' '), start: '2027-02-06', adults: 2, ...more,
    stops: names.map((n) => (P[n] ? { place: n, nights: 3, airport: P[n][2], lat: P[n][0], lon: P[n][1] } : n)) } });
  assert.ok(!r.isError, r.content?.[0]?.text);
  return r.structuredContent.legs;
};

test('through the server: a trip across Cook Strait has a ferry leg, and by car the ferry takes the car', async () => {
  const [strait] = await make(['Wellington', 'Nelson']);
  assert.equal(strait.mode, 'ferry'); assert.ok(!strait.selfDrive && !strait.drivable && strait.minutes == null, 'no drive time over the sea');
  const byCar = await make(['Auckland', 'Wellington', 'Nelson', 'Christchurch'], { self_drive: true });
  assert.deepEqual(byCar.map((l) => l.mode), ['road', 'ferry', 'road']);
  assert.ok(byCar[1].withCar && byCar[0].selfDrive && byCar[2].selfDrive);
});

test('through the server: Athens to Mykonos given with its airport alone is a ferry', async () => {
  const [leg] = await make([{ place: 'Athens', nights: 2, airport: 'ATH' }, { place: 'Mykonos', nights: 3, airport: 'JMK' }]);
  assert.equal(leg.mode, 'ferry');
});
