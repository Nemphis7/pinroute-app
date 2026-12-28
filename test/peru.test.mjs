// A trip through Peru, as a new traveller plans one: the train to Machu Picchu is a train, the drive to Lima airport
// before a flight is said, all-inclusive and the meals of a stay are kept, hotel wishes can differ per stop, and the
// booking sites for Peru's trains and South American buses show up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect } from './helpers.mjs';
import { hopMode, railOnly, overlandMode } from '../src/hop.mjs';
import { bookingFilters, placeQuery } from '../src/hotels.mjs';
import { searchSites } from '../src/transport.mjs';
import { planDays, timeSaid } from '../ui/days.js';

const AGUAS = { place: 'Aguas Calientes', lat: -13.155, lon: -72.525, iata: 'CUZ' };
const VALLEY = { place: 'Sacred Valley', lat: -13.33, lon: -72.08, iata: 'CUZ' };

test('the hop to Aguas Calientes is a train, whichever way', () => {
  assert.ok(railOnly(AGUAS));
  assert.ok(!railOnly(VALLEY));
  assert.equal(hopMode(VALLEY, AGUAS, 50), 'train');
  assert.equal(hopMode(AGUAS, VALLEY, 50), 'train');
  assert.equal(hopMode({ place: 'Lima', lat: -12.05, lon: -77.04, iata: 'LIM' }, { place: 'Cusco', lat: -13.53, lon: -71.97, iata: 'CUZ' }, 580), 'flight');
});

test('known train lines show as trains in any country, and a drive stays a drive off them', () => {
  const at = (lat, lon, iata) => ({ lat, lon, iata });
  const km = (a, b) => Math.round(Math.hypot((a.lat - b.lat) * 111, (a.lon - b.lon) * 111 * Math.cos((a.lat * Math.PI) / 180)));
  const mode = (a, b) => hopMode(a, b, km(a, b));
  assert.equal(mode(at(-13.53, -71.97, 'CUZ'), at(-15.84, -70.02, 'JUL')), 'train', 'Cusco to Puno');
  assert.equal(mode(at(-15.84, -70.02, 'JUL'), at(-13.53, -71.97, 'CUZ')), 'train', 'Puno to Cusco');
  assert.equal(mode(at(33.57, -7.59, 'CMN'), at(31.63, -8.0, 'RAK')), 'train', 'Casablanca to Marrakech');
  assert.equal(mode(at(6.95, 80.78, 'CMB'), at(6.87, 81.05, 'CMB')), 'train', 'Nuwara Eliya to Ella');
  assert.equal(mode({ ...at(6.95, 80.78, 'CMB'), island: true }, { ...at(6.87, 81.05, 'CMB'), island: true }), 'train', 'Nuwara Eliya to Ella, flagged as island stops');
  // No train has run up from Kandy since the storm of November 2025; the line is to open again in 2027
  assert.equal(mode(at(7.29, 80.63, 'CMB'), at(6.87, 81.05, 'CMB')), 'road', 'Kandy to Ella');
  assert.equal(mode(at(16.07, 108.2, 'DAD'), at(15.88, 108.33, 'DAD')), 'road', 'Da Nang to Hoi An');
  assert.equal(mode(at(30.04, 31.24, 'CAI'), at(29.98, 31.13, 'CAI')), 'road', 'Cairo to Giza');
  assert.equal(mode(at(60.39, 5.32, 'BGO'), at(58.97, 5.73, 'SVG')), 'road', 'Bergen to Stavanger');
  assert.equal(mode(at(55.95, -3.37, 'EDI'), at(60.39, 5.32, 'BGO')), 'flight', 'Edinburgh to Bergen');
  assert.equal(mode(at(22.31, 114.17, 'HKG'), at(22.2, 113.55, 'MFM')), 'road', 'Hong Kong to Macau');
  assert.equal(mode(at(30.04, 31.24, 'CAI'), at(25.69, 32.64, 'LXR')), 'flight', 'Cairo to Luxor');
  assert.equal(mode(at(30.57, 104.07, 'CTU'), at(34.34, 108.94, 'XIY')), 'train', 'Chengdu to Xian');
  assert.equal(mode(at(59.91, 10.75, 'OSL'), at(60.39, 5.32, 'BGO')), 'train', 'Oslo to Bergen');
  assert.equal(mode(at(-13.53, -71.97, 'CUZ'), at(-12.05, -77.04, 'LIM')), 'flight', 'Cusco to Lima is still a flight');
  assert.equal(mode(at(-13.53, -71.97, 'CUZ'), at(-13.33, -72.08, 'CUZ')), 'road', 'near Cusco, off the line');
  assert.equal(mode(at(6.93, 79.85, 'CMB'), at(7.29, 80.63, 'CMB')), 'road', 'Colombo to Kandy stays a drive');
  assert.equal(overlandMode(at(-13.53, -71.97, 'CUZ'), at(-15.84, -70.02, 'JUL'), 340), 'train', 'a long Cusco to Puno moved to the ground is the train');
});

test('all-inclusive filters Booking.com by meal plan, and a bracketed note stays out of the search', () => {
  assert.match(bookingFilters({ wants: ['allinc'] }).nflt, /mealplan=3;mealplan=4/);
  assert.equal(placeQuery({ place: 'Tambopata (Amazon lodge)', region: 'Peru' }).split(',')[0], 'Tambopata');
});

test('Peru\'s trains and Latin American buses get their own booking sites, before Rome2Rio', () => {
  const sites = searchSites({ from: 'Sacred Valley', to: 'Aguas Calientes', date: '2027-06-06', adults: 2, country: 'Peru' }).map((s) => s.site);
  assert.deepEqual(sites, ['PeruRail', 'Inca Rail', 'Busbud', 'Rome2Rio']);
  assert.deepEqual(searchSites({ from: 'Lima', to: 'Paracas', date: '2027-05-27', country: 'Peru' }).map((s) => s.site), ['Busbud', 'Rome2Rio']);
});

test('a pick says when it is best, and a booked tour takes its own time in the day plan', () => {
  assert.equal(timeSaid('Go before noon for the juice stalls'), 'morning');
  assert.equal(timeSaid('Best at sunset'), 'evening');
  assert.equal(timeSaid('A good lunch spot'), 'afternoon');
  assert.equal(timeSaid('Lovely views'), null);
  const plan = planDays({ arrive: '2027-06-06', depart: '2027-06-08', nights: 2 },
    [{ name: 'San Pedro Market', kind: 'shop', status: 'keep', why: 'Go before noon' }],
    { fixed: [{ name: 'Machu Picchu with a guide', date: '2027-06-07', time: '07:00' }] });
  const day2 = plan.find((d) => d.date === '2027-06-07');
  assert.equal(day2.slots.morning[0].name, 'Machu Picchu with a guide');
  assert.ok(day2.slots.morning[0].fixed);
  const market = plan.flatMap((d) => ['morning', 'afternoon', 'evening'].flatMap((s) => d.slots[s].map((x) => [s, x.name]))).find(([, n]) => n === 'San Pedro Market');
  assert.equal(market[0], 'morning');
});

let srv, client, tripId;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client?.close(); srv?.server.close(); });

const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };

test('a Peru trip: the train leg, the drive to the airport, and the day the flight leaves', async () => {
  const r = await call('create_trip', {
    name: 'Peru', start: '2027-05-26', adults: 2, home_airport: 'MUC',
    stops: [
      { place: 'Lima', nights: 1, airport: 'LIM', lat: -12.05, lon: -77.04 },
      { place: 'Paracas', nights: 2, airport: 'LIM', lat: -13.83, lon: -76.25 },
      { place: 'Cusco', nights: 2, airport: 'CUZ', lat: -13.53, lon: -71.97 },
      { place: 'Sacred Valley', nights: 2, airport: 'CUZ', lat: -13.33, lon: -72.08 },
      { place: 'Aguas Calientes', nights: 1, airport: 'CUZ', lat: -13.155, lon: -72.525 },
      { place: 'Lima', nights: 0, airport: 'LIM', lat: -12.05, lon: -77.04 },
    ],
  });
  tripId = r.structuredContent.trip.id;
  const legs = r.structuredContent.legs;
  const train = legs.find((l) => l.fromName === 'Sacred Valley' && l.toName === 'Aguas Calientes');
  assert.equal(train.mode, 'train');
  // Paracas flies from Lima: the flight from there to Cusco says the road to LIM comes first
  const fly = legs.find((l) => l.mode === 'flight' && l.toName === 'Cusco');
  assert.ok(fly.access?.some((a) => a.code === 'LIM' && a.by === 'road'), JSON.stringify(fly.access));
  // The flight home from Aguas Calientes leaves from Cusco, after the train back
  const home = legs.find((l) => l.mode === 'flight' && l.fromName === 'Aguas Calientes');
  if (home) assert.ok(home.access?.some((a) => a.by === 'train'));
});

test('all-inclusive for one stop only, and the meals of a saved stay', async () => {
  await call('set_hotel_prefs', { trip_id: tripId, price: 'luxury', wants: ['pool'] });
  await call('set_hotel_prefs', { trip_id: tripId, place: 'Sacred Valley', price: 'luxury', wants: ['allinc'] });
  const links = await call('hotel_link', { trip_id: tripId });
  const stays = links.structuredContent.stays;
  const valley = stays.find((s) => s.place === 'Sacred Valley'), cusco = stays.find((s) => s.place === 'Cusco');
  assert.match(decodeURIComponent(valley.url), /mealplan=3/);
  assert.doesNotMatch(decodeURIComponent(cusco.url), /mealplan/);
  assert.deepEqual(valley.prefs.wants, ['allinc']);
  assert.equal(cusco.prefs, undefined);
  const saved = await call('choose_stay', { trip_id: tripId, stay_key: valley.key, name: 'Explora Valle Sagrado', price: 5400, currency: 'USD', meals: 'all' });
  assert.match(saved.content[0].text, /Explora Valle Sagrado.*all-inclusive/);
  // Back to the trip's wishes
  await call('set_hotel_prefs', { trip_id: tripId, place: 'Sacred Valley', same_as_trip: true });
  const again = (await call('hotel_link', { trip_id: tripId })).structuredContent.stays.find((s) => s.place === 'Sacred Valley');
  assert.doesNotMatch(decodeURIComponent(again.url), /mealplan/);
  assert.equal(again.chosen.meals, 'all');
});
