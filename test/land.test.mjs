// The country a stop is in: where it stands, not where its nearest airport is.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { airport } from '../src/geo.mjs';
import { startServer, connect, START } from './helpers.mjs';
import { landOf, nationOf, landCode, overWater } from '../src/land.mjs';
import { placeQuery } from '../src/hotels.mjs';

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

test('right at a border no country is claimed, and the roads still have one to go by', () => {
  const falls = at('Niagara Falls', 43.09, -79.08, 'BUF');
  assert.deepEqual([landOf(falls), nationOf(falls), landCode(falls), placeQuery(falls)], [null, 'United States', 'US', 'Niagara Falls']);
  assert.equal(landOf(at('Niagara Falls', 43.09, -79.08, 'YYZ')), 'Canada', 'its airport on the same side settles it');
  assert.equal(landOf(at('Menton', 43.774, 7.497, 'NCE')), null);
  assert.equal(landOf(at('Shenzhen', 22.54, 114.06, 'SZX')), 'China', 'the airport of that very town settles it too');
});

test('water between a stop and its airport: an island across from it, not one the airport is on, nor one with a bridge', () => {
  const isle = (place, lat, lon, code) => overWater({ place, lat, lon, island: true }, airport(code));
  for (const x of [['Capri', 40.5507, 14.2426, 'NAP'], ['Hvar', 43.1729, 16.4411, 'SPU'], ['Koh Phi Phi', 7.7407, 98.7784, 'HKT'], ['Koh Phangan', 9.7319, 100.0136, 'USM'], ['Boracay', 11.96, 121.925, 'MPH'],
    ['Isla Mujeres', 21.2311, -86.731, 'CUN'], ['Maafushi', 3.94, 73.49, 'MLE'], ['Ometepe', 11.54, -85.698, 'MGA'], ['Formentera', 38.7, 1.43, 'IBZ'], ['Magnetic Island', -19.13, 146.84, 'TSV'], ['Burano', 45.4853, 12.4167, 'VCE']]) assert.equal(isle(...x), true, x[0]);
  for (const x of [['Grand Baie', -20.0135, 57.5796, 'MRU'], ['Karlovasi', 37.79, 26.7, 'SMI'], ['Chania', 35.51, 24.02, 'CHQ'], ['Lefkada', 38.8333, 20.7069, 'PVK'], ['Phuket', 7.88, 98.39, 'KBV'], ['Portree', 57.4125, -6.196, 'INV'],
    ['General Luna', 9.78, 126.16, 'IAO'], ['Venice', 45.4408, 12.3155, 'VCE'], ['Suva', -18.1416, 178.4419, 'NAN']]) assert.equal(isle(...x), false, x[0]);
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
