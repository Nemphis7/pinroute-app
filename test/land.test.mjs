// The country a stop is in: where it stands, not where its nearest airport is.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { airport, countryCodes, countryName, curatedPlaces } from '../src/geo.mjs';
import { startServer, connect, START, addDays } from './helpers.mjs';
import { landOf, nationOf, landCode, overWater, pieceOf } from '../src/land.mjs';
import { placeQuery } from '../src/hotels.mjs';
import { accessNote } from '../src/app.mjs';

const at = (place, lat, lon, iata) => ({ place, lat, lon, iata });

test('a stop across the border from its airport is in its own country', () => {
  const want = {
    France: [at('Annecy', 45.8992, 6.1294, 'GVA'), at('Chamonix', 45.923, 6.869, 'GVA'), at('Colmar', 48.079, 7.358, 'BSL')],
    Switzerland: [at('Basel', 47.56, 7.588, 'BSL'), at('Lugano', 46.004, 8.951, 'MXP')],
    Germany: [at('Garmisch-Partenkirchen', 47.492, 11.095, 'INN'), at('Berchtesgaden', 47.631, 13.004, 'SZG')],
    Montenegro: [at('Kotor', 42.425, 18.771, 'DBV')], 'Bosnia and Herzegovina': [at('Mostar', 43.343, 17.808, 'DBV')], Albania: [at('Saranda', 39.875, 20.005, 'CFU')],
    Slovakia: [at('Bratislava', 48.148, 17.107, 'VIE')], Kosovo: [at('Prizren', 42.21, 20.74, 'SKP')], Andorra: [at('Andorra la Vella', 42.506, 1.521, 'BCN')],
    Botswana: [at('Kasane', -17.81, 25.15, 'VFA')], Mexico: [at('Ensenada', 31.866, -116.6, 'SAN')], Malaysia: [at('Johor Bahru', 1.4655, 103.7578, 'SIN')], Jordan: [at('Aqaba', 29.532, 35.006, 'ETM')], Bolivia: [at('Copacabana', -16.166, -69.086, 'JUL')],
  };
  for (const [country, stops] of Object.entries(want)) for (const s of stops) assert.equal(landOf(s), country, s.place);
});

test('islands, enclaves and lands the map draws another way keep the country the airport list gives them', () => {
  const want = {
    Greece: [at('Symi', 36.616, 27.837, 'RHO'), at('Kastellorizo', 36.15, 29.59, 'KZS'), at('Patmos', 37.31, 26.547, 'KGS')],
    Spain: [at('Ceuta', 35.889, -5.32, 'AGP'), at('Melilla', 35.292, -2.938, 'MLN')], Morocco: [at('Fnideq', 35.849, -5.357, 'TTU')],
    'French Guiana': [at('Saint-Laurent-du-Maroni', 5.5, -54.03, 'CAY')], Guadeloupe: [at('Les Saintes', 15.87, -61.58, 'PTP')], Laos: [at('Savannakhet', 16.55, 104.75, 'ZVK')], Colombia: [at('Leticia', -4.2, -69.94, 'LET')],
    Finland: [at('Rovaniemi', 66.5, 25.73, 'RVN'), at('Inari', 68.906, 27.03, 'IVL')], Norway: [at('Kirkenes', 69.727, 30.045, 'KKN')], Iceland: [at('Akureyri', 65.68, -18.09, 'AEY')], Russia: [at('Anadyr', 64.73, 177.5, 'DYR')],
  };
  for (const [country, stops] of Object.entries(want)) for (const s of stops) assert.equal(landOf(s), country, s.place);
  assert.equal(landOf({ place: 'Krabi', placeId: 'krabi', region: 'Krabi', lat: 8.06, lon: 98.92, iata: 'KBV' }), 'Thailand');
  assert.equal(landOf({ place: 'Lyon', iata: 'LYS' }), 'France', 'without a position, its airport says it');
  assert.equal(landOf(at('Somewhere at sea', 0, -30, null)), null);
});

test('a place on one of the own lists is never put across the border, by its own airport or by one over there', () => {
  const wrong = countryCodes().flatMap((cc) => curatedPlaces(cc).map((p) => ({ p, own: countryName(cc), land: landOf({ place: p.name, lat: p.lat, lon: p.lon, iata: p.iata, region: countryName(cc) }) })))
    .filter((x) => x.land && x.land !== x.own).map((x) => `${x.p.name}: ${x.land}, not ${x.own}`);
  assert.deepEqual(wrong, []);
  const want = {
    Estonia: [at('Narva', 59.3772, 28.1903, 'TLL')], Croatia: [at('Dubrovnik', 42.65, 18.094, 'TIV')], Slovenia: [at('Piran', 45.528, 13.568, 'TRS')], Laos: [at('Huay Xai', 20.276, 100.41, 'CEI')], Paraguay: [at('Ciudad del Este', -25.51, -54.61, 'IGU'), at('Itaipu Dam', -25.41, -54.59, 'AGT')],
    // both sides have it, under one name or two: the airport says which
    Brazil: [at('Iguazu Falls', -25.6953, -54.4367, 'IGU')], Argentina: [at('Iguazu Falls', -25.6953, -54.4367, 'IGR')], Israel: [at('Dead Sea', 31.5, 35.48, 'TLV')], Jordan: [at('Dead Sea', 31.5, 35.48, 'AMM')], Vietnam: [at('Ban Gioc', 22.8544, 106.7237, 'HAN')],
    // across the river from Huay Xai, nearer to Langkawi, and where three countries meet
    Thailand: [at('Chiang Khong', 20.26, 100.4, 'CEI'), at('Koh Lipe', 6.49, 99.3, 'LGK'), at('Golden Triangle', 20.3556, 100.0814, 'CEI'), at('Golden Triangle', 20.3556, 100.0814, 'THL')],
    // on both sides, and only one of them lists it
    Bolivia: [at('Lake Titicaca', -15.82, -69.33, 'LPB')], Peru: [at('Lake Titicaca', -15.82, -69.33, 'JUL')], Albania: [at('Lake Skadar', 42.18, 19.31, 'TIA')], Montenegro: [at('Lake Skadar', 42.2, 19.3, 'TGD')],
    'Czech Republic': [at('Krkono\u0161e', 50.74, 15.74, 'PRG'), at('Krkono\u0161e', 50.74, 15.74, 'WRO')], Zambia: [at('Kalambo Falls', -8.6, 31.25, 'SUT')],
    // a pin that lay across the border until the end of 2026: trips saved with it stay where they were
    'South Africa': [at('Drakensberg', -29.2, 29.3, 'DUR')], Kenya: [at('Mount Elgon', 1.12, 34.53, 'EDL')], Uganda: [at('Mount Elgon', 1.12, 34.53, 'EBB')],
  };
  for (const [country, stops] of Object.entries(want)) for (const s of stops) assert.equal(landOf(s), country, `${s.place} by ${s.iata}`);
});

test('a town reached by an airport abroad: the town of another airport, or on the one coast it is on', () => {
  const want = {
    China: [at('Shenzhen', 22.54, 114.06, 'HKG'), at('Zhuhai', 22.27, 113.57, 'HKG')], Macau: [at('Macau', 22.198, 113.544, 'HKG'), at('Macau', 22.198, 113.544, 'MFM')], 'Hong Kong': [at('Hong Kong', 22.3, 114.17, 'HKG')],
    Spain: [at('Tarifa', 36.014, -5.606, 'GIB'), at('Tarifa', 36.014, -5.606, 'TNG'), at('La L\u00ednea', 36.168, -5.348, 'GIB')], Gibraltar: [at('Gibraltar', 36.14, -5.35, 'GIB')], Turkey: [at('Ayvalik', 39.319, 26.693, 'MJT')],
    Greece: [at('Kastellorizo', 36.15, 29.59, 'RHO')], Martinique: [at("Les Anses-d'Arlet", 14.49, -61.08, 'FDF')], 'San Marino': [at('San Marino', 43.936, 12.447, 'RMI')], Ukraine: [at('Lviv', 49.84, 24.03, 'RZE')], Finland: [at('Ecker\u00f6', 60.22, 19.55, 'MHQ')],
  };
  for (const [country, stops] of Object.entries(want)) for (const s of stops) assert.equal(landOf(s), country, `${s.place} by ${s.iata}`);
  const none = at('Ramallah', 31.9, 35.2, 'TLV');
  assert.deepEqual([landOf(none), nationOf(none)], [null, 'Israel'], 'no country is made up, the roads go by the airport');
  assert.equal(landOf({ place: 'Ningaloo Reef', lat: -22.7, lon: 113.67, region: 'Australia' }), 'Australia', 'off every coast and with no airport: the country saved with it');
});

test('a town right at a border is on its own side, whatever its airport or the drawn line say', () => {
  const want = {
    Germany: [at('Konstanz', 47.6603, 9.1758, 'ZRH'), at('G\u00f6rlitz', 51.155, 14.987, 'WRO')], Switzerland: [at('Kreuzlingen', 47.65, 9.178, 'ZRH')], Italy: [at('Gorizia', 45.941, 13.622, 'LJU')], Thailand: [at('Mukdahan', 16.543, 104.724, 'ZVK')],
    Suriname: [at('Albina', 5.5, -54.055, 'PBM')], 'United States': [at('Brownsville', 25.901, -97.497, 'BRO'), at('Calais', 45.189, -67.278, 'YSJ')], France: [at('Calais', 50.95, 1.85, 'BRU')], Mexico: [at('Matamoros', 25.88, -97.504, 'MAM')],
  };
  for (const [country, stops] of Object.entries(want)) for (const s of stops) assert.equal(landOf(s), country, `${s.place} by ${s.iata}`);
});

test('right at a border no country is claimed, and the roads still have one to go by', () => {
  const falls = at('Niagara Falls', 43.09, -79.08, 'BUF');
  assert.deepEqual([landOf(falls), nationOf(falls), landCode(falls), placeQuery(falls)], [null, 'United States', 'US', 'Niagara Falls']);
  assert.equal(landOf(at('Niagara Falls', 43.09, -79.08, 'YYZ')), 'Canada', 'its airport on the same side settles it');
  assert.equal(landOf(at('Menton', 43.774, 7.497, 'NCE')), null);
  assert.equal(landOf(at('Shenzhen', 22.54, 114.06, 'SZX')), 'China', 'the airport of that very town settles it too');
});

test('the last and first ferry are only looked up for a flight still to choose', () => {
  const leg = (more) => ({ key: 'x', mode: 'flight', date: '2027-05-01', access: [{ side: 'to', by: 'ferry', place: 'Koh Phi Phi', city: 'Phuket', code: 'HKT', km: 66 }], ...more });
  const note = (more, today = '2027-04-01') => accessNote({ trip: {}, legs: [leg(more)] }, today), ask = /Look up the last and first ferry/;
  assert.match(note({}), /Phuket airport \(HKT\) → Koh Phi Phi by .*Look up the last and first ferry of the day/);
  for (const n of [note({ chosen: { summary: 'TG 921' } }), note({ booked: true }), note({}, '2027-05-02')]) { assert.match(n, /Koh Phi Phi/); assert.doesNotMatch(n, ask); }
});

test('water between a stop and its airport: an island across from it, not one the airport is on, nor one with a bridge', () => {
  const isle = (place, lat, lon, code) => overWater({ place, lat, lon, island: true }, airport(code));
  for (const x of [['Capri', 40.5507, 14.2426, 'NAP'], ['Hvar', 43.1729, 16.4411, 'SPU'], ['Koh Phi Phi', 7.7407, 98.7784, 'HKT'], ['Koh Phangan', 9.7319, 100.0136, 'USM'], ['Boracay', 11.96, 121.925, 'MPH'],
    ['Isla Mujeres', 21.2311, -86.731, 'CUN'], ['Maafushi', 3.94, 73.49, 'MLE'], ['Ometepe', 11.54, -85.698, 'MGA'], ['Formentera', 38.7, 1.43, 'IBZ'], ['Magnetic Island', -19.13, 146.84, 'TSV'], ['Burano', 45.4853, 12.4167, 'VCE']]) assert.equal(isle(...x), true, x[0]);
  for (const x of [['Grand Baie', -20.0135, 57.5796, 'MRU'], ['Karlovasi', 37.79, 26.7, 'SMI'], ['Chania', 35.51, 24.02, 'CHQ'], ['Lefkada', 38.8333, 20.7069, 'PVK'], ['Phuket', 7.88, 98.39, 'KBV'], ['Portree', 57.4125, -6.196, 'INV'],
    ['General Luna', 9.78, 126.16, 'IAO'], ['Venice', 45.4408, 12.3155, 'VCE'], ['Suva', -18.1416, 178.4419, 'NAN']]) assert.equal(isle(...x), false, x[0]);
  // Two islands too small for the map are two when they are far enough apart; one the airport is named after is its own
  for (const x of [['Fuvahmulah', -0.3, 73.42, 'GAN'], ['Little Corn', 12.29, -82.98, 'RNI'], ['Bora Bora', -16.54, -151.74, 'PPT'], ['Ocracoke', 35.11, -75.98, 'ORF'], ['Orcas Island', 48.65, -122.94, 'SEA'], ['Aero', 54.89, 10.41, 'ODE']]) assert.equal(isle(...x), true, x[0]);
  for (const x of [['Exuma', 23.55, -75.95, 'GGT'], ['Lampedusa', 35.5, 12.61, 'LMP'], ['Key Largo', 25.087, -80.447, 'MIA'], ['Galveston', 29.3, -94.8, 'HOU'], ['Charlottetown', 46.238, -63.13, 'YHZ'], ['T\u00f3rshavn', 62.01, -6.77, 'FAE'],
    ['Odense', 55.4, 10.39, 'CPH'], ['Eretria', 38.39, 23.79, 'ATH'], ['Awaji', 34.34, 134.85, 'KIX']]) assert.equal(isle(...x), false, x[0]);
  assert.equal(pieceOf({ lat: -16.5, lon: -151.7 }, 8), null, "Fiji's coast ends at the edge of the map, it does not run on round the world");
  assert.equal(overWater({ place: 'Sorrento', lat: 40.6263, lon: 14.3758 }, airport('NAP')), false, 'on the mainland, nobody said island');
  assert.equal(overWater({ place: 'Messina', lat: 38.19, lon: 15.55 }, airport('REG')), true, 'Sicily and Calabria, whether or not anybody says island');
});

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client?.close(); srv?.server.close(); });
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); if (r.isError) throw new Error(r.content[0].text); return r; };

test('the stop, its hotel search and a route sent again all know that Annecy is in France', async () => {
  const stops = [{ place: 'Lyon', airport: 'LYS', nights: 2 }, { place: 'Annecy', lat: 45.8992, lon: 6.1294, airport: 'GVA', nights: 3 }];
  const made = (await call('create_trip', { name: 'Lyon and the lake', start: START, adults: 2, stops })).structuredContent;
  assert.deepEqual(made.stops.map((s) => [s.place, s.region, s.iata]), [['Lyon', 'France', 'LYS'], ['Annecy', 'France', 'GVA']]);
  const link = await call('hotel_link', { trip_id: made.trip.id });
  assert.match(JSON.stringify(link.structuredContent), /ss=Annecy%2C\+France|ss=Annecy%2C%20France/);
  // By name alone, as the assistant sends a route it knows: the stop keeps its place on the map and its airport
  const again = (await call('update_trip', { trip_id: made.trip.id, stops: [{ place: 'Lyon', nights: 2 }, { place: 'Annecy', nights: 4 }] })).structuredContent;
  assert.deepEqual(again.stops.map((s) => [s.place, s.iata, s.lat, s.nights]).at(-1), ['Annecy', 'GVA', 45.8992, 4]);
});

test('a trip named for one country keeps its stops across the border when its route is sent again by name', async () => {
  const country = 'Croatia', stops = [{ place: 'Dubrovnik', airport: 'DBV', nights: 3 }, { place: 'Kotor', airport: 'DBV', lat: 42.424, lon: 18.771, nights: 2 }, { place: 'Mostar', airport: 'DBV', lat: 43.343, lon: 17.808, nights: 2 }, { place: 'Ksamil', airport: 'CFU', lat: 39.767, lon: 20, nights: 1 }];
  await call('plan_new_trip', { country, home_airports: ['FRA'], adults: 2, free_from: START, free_until: addDays(START, 20), min_nights: 7, max_nights: 9 });
  const id = (await call('start_trip_without_flights', { country, name: country, start: START, nights: 8 })).structuredContent.trip.id;
  const spots = (v) => v.stops.map((s) => [s.place, s.iata, s.lat, s.region]);
  const before = spots((await call('update_trip', { trip_id: id, stops })).structuredContent);
  assert.deepEqual(before.map((s) => s[3]), ['Croatia', 'Montenegro', 'Bosnia and Herzegovina', 'Albania']);
  const r = await call('update_trip', { trip_id: id, stops: stops.map(({ place, nights }) => ({ place, nights: nights + 1 })) });
  assert.deepEqual(spots(r.structuredContent), before);
  assert.doesNotMatch(r.content[0].text, /Read by the trip's country/, 'the same Kotor by another airport is no namesake');
});
