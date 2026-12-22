// Where to stay: in a town the area comes before the hotel (set_hotel_prefs areas and area), and hotel cards carry a photo
// and a position (save_stay_options), kept with the hotel once it is chosen.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, START, addDays } from './helpers.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const raw = (name, args) => client.callTool({ name, arguments: args });
const call = async (name, args) => { const r = await raw(name, args); assert.ok(!r.isError, r.content[0].text); return r; };
const PARIS = { place: 'Paris', nights: 4, airport: 'CDG', lat: 48.8566, lon: 2.3522 }, HOME = { place: 'Köln', nights: 0, airport: 'CGN', lat: 50.9375, lon: 6.9603 };
const trip = async (extra = {}) => (await call('create_trip', { name: 'Paris', start: addDays(START, 20), adults: 2, stops: [HOME, PARIS, HOME], getting_there: 'car', ...extra })).structuredContent;
const AREAS = [{ name: 'Le Marais', why: 'Small shops and cafés, a walk from the Seine', lat: 48.8590, lon: 2.3622 }, { name: 'Saint-Germain', why: 'Calm streets, bookshops and good food', lat: 48.8530, lon: 2.3338 }];
const PHOTO = 'https://q-xx.bstatic.com/xdata/images/hotel/max500/1.jpg?k=ab&o=';

test('areas are saved for a stop without touching its hotel wishes, one is picked, and the search looks there', async () => {
  const v = await trip(), id = v.trip.id;
  const link = async () => (await call('hotel_link', { trip_id: id })).content[0].text;
  assert.match(await link(), /In a town or city the area comes first: once it is known what they want to see in Paris, suggest two to four areas/);
  assert.match(await link(), /They travel by car: look at parking for every hotel you suggest/);
  let r = await call('set_hotel_prefs', { trip_id: id, place: 'paris', areas: AREAS });
  assert.match(r.content[0].text, /Saved 2 areas for Paris: Le Marais, Saint-Germain\. The planner shows them with photos on the map; ask which one they like\./);
  let st = r.structuredContent.stays[0];
  assert.deepEqual([st.areas.list.map((a) => a.name), st.areas.pick, st.ownPrefs, st.prefs], [['Le Marais', 'Saint-Germain'], null, false, null]);
  assert.match(new URL(st.link).searchParams.get('ss'), /^Paris/);
  assert.match(await link(), /Areas suggested and not chosen yet: Le Marais, Saint-Germain \(Paris\)\. Ask which one, before naming hotels\./);
  assert.match((await call('open_planner', { trip_id: id })).content[0].text, /Areas suggested and not chosen yet: Le Marais, Saint-Germain \(Paris\)/);

  r = await call('set_hotel_prefs', { trip_id: id, place: 'Paris', area: 'le marais' });
  assert.match(r.content[0].text, /Hotels in Paris will be looked for in Le Marais\. Find hotels there for the dates/);
  st = r.structuredContent.stays[0];
  assert.equal(st.areas.pick, 'Le Marais');
  assert.match(new URL(st.link).searchParams.get('ss'), /^Le Marais, Paris/);
  assert.match(await link(), /Area chosen: Le Marais \(Paris\)\. Look for hotels there/);
  // new suggestions keep the one picked only while it is among them; wishes can be set in the same call
  r = await call('set_hotel_prefs', { trip_id: id, place: 'Paris', areas: [AREAS[1]], wants: ['parking', 'quiet'] });
  st = r.structuredContent.stays[0];
  assert.deepEqual([st.areas.pick, st.prefs.wants, st.ownPrefs], [null, ['quiet', 'parking'], true]);
  assert.doesNotMatch(new URL(st.link).search, /nflt/, 'parking and quiet are for the assistant to look at');
  // one they named themselves, then none
  r = await call('set_hotel_prefs', { trip_id: id, place: 'Paris', area: 'Montmartre' });
  assert.match(new URL(r.structuredContent.stays[0].link).searchParams.get('ss'), /^Montmartre, Paris/);
  r = await call('set_hotel_prefs', { trip_id: id, place: 'Paris', areas: [], area: null });
  assert.equal(r.structuredContent.stays[0].areas, null);
  assert.match((await raw('set_hotel_prefs', { trip_id: id, areas: AREAS })).content[0].text, /Areas belong to one stop/);
});

test('hotel cards carry a photo and a position, and the hotel keeps them once chosen', async () => {
  const v = await trip(), id = v.trip.id, key = v.stays[0].key;
  const options = [{ name: 'Hôtel A', price: 600, currency: 'EUR', score: 8.9, area: 'Le Marais', photo: PHOTO, lat: 48.8601, lon: 2.3611 }, { name: 'Hôtel B', price: 640, currency: 'EUR' }];
  let st = (await call('save_stay_options', { trip_id: id, stay_key: key, options })).structuredContent.stays[0];
  assert.equal(st.options[0].photo, PHOTO);
  assert.ok(Date.parse(st.options[0].saved), 'when it was found, for what the card shows');
  for (const photo of ['https://example.com/a.jpg', 'http://q-xx.bstatic.com/a.jpg', 'https://bstatic.com.example.com/a.jpg']) assert.ok((await raw('save_stay_options', { trip_id: id, stay_key: key, options: [{ name: 'X', photo }] })).isError, photo);
  st = (await call('choose_stay', { trip_id: id, stay_key: key, name: 'Hôtel A', price: 600, currency: 'EUR' })).structuredContent.stays[0];
  assert.deepEqual([st.chosen.photo, st.chosen.lat, st.chosen.lon, st.chosen.area], [PHOTO, 48.8601, 2.3611, 'Le Marais']);
  st = (await call('choose_stay', { trip_id: id, stay_key: key, name: 'Hôtel A', price: 600, currency: 'EUR', booked: true })).structuredContent.stays[0];
  assert.deepEqual([st.chosen.photo, st.chosen.booked], [PHOTO, true]);
  st = (await call('choose_stay', { trip_id: id, stay_key: key, name: 'Hôtel B', price: 640, currency: 'EUR' })).structuredContent.stays[0];
  assert.equal(st.chosen.photo, undefined, 'another hotel does not get its picture');
});
