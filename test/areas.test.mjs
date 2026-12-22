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
  assert.doesNotMatch(await link(), /area to stay in comes next/, 'first what they want to see');
  await call('save_local_picks', { place: 'Paris', picks: [{ name: 'Louvre', kind: 'activity', why: 'Art.', source_url: 'https://example.com/a', status: 'keep' }] });
  assert.match(await link(), /They said what they want to see in Paris, so the area to stay in comes next: suggest two to four/);
  assert.match(await link(), /They travel by car: look at parking for every hotel you suggest/);
  let r = await call('set_hotel_prefs', { trip_id: id, place: 'paris', areas: AREAS });
  assert.match(r.content[0].text, /Saved 2 areas for Paris: Le Marais, Saint-Germain\. The planner shows them with photos on the map; ask which one they like\./);
  let st = r.structuredContent.stays[0];
  assert.deepEqual([st.areas.list.map((a) => a.name), st.areas.pick, st.ownPrefs, st.prefs], [['Le Marais', 'Saint-Germain'], null, false, null]);
  assert.match(new URL(st.link).searchParams.get('ss'), /^Paris/);
  assert.match(await link(), /Areas suggested and not chosen yet: Le Marais, Saint-Germain \(Paris\)\. Ask which one before naming hotels, unless they leave it to you\./);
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
  assert.match(r.content[0].text, /will look for a quiet place.*Saved 1 area for Paris: Saint-Germain\./, 'both are said');
  assert.doesNotMatch(new URL(st.link).search, /nflt/, 'parking and quiet are for the assistant to look at');
  // one they named themselves, then none
  r = await call('set_hotel_prefs', { trip_id: id, place: 'Paris', area: 'Montmartre' });
  assert.match(new URL(r.structuredContent.stays[0].link).searchParams.get('ss'), /^Montmartre, Paris/);
  // [] ends the question: there is nothing to choose between
  r = await call('set_hotel_prefs', { trip_id: id, place: 'Paris', areas: [], area: null });
  assert.deepEqual([r.structuredContent.stays[0].areas.list, r.structuredContent.stays[0].areas.pick], [[], null]);
  assert.doesNotMatch(await link(), /[Aa]rea/);
  assert.ok((await raw('set_hotel_prefs', { trip_id: id, place: 'Paris', area: '   ' })).isError);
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

test('a place visited twice still hears about its areas when the first visit has its hotel', async () => {
  const id = (await call('create_trip', { name: 'France', start: addDays(START, 20), adults: 2, stops: [PARIS, { place: 'Lyon', nights: 2, airport: 'LYS', lat: 45.76, lon: 4.84 }, PARIS] })).structuredContent.trip.id;
  const v = (await call('set_hotel_prefs', { trip_id: id, place: 'Paris', areas: AREAS })).structuredContent;
  await call('choose_stay', { trip_id: id, stay_key: v.stays[0].key, name: 'Hôtel A', booked: true });
  assert.match((await call('hotel_link', { trip_id: id })).content[0].text, /Areas suggested and not chosen yet: Le Marais, Saint-Germain \(Paris\)/);
});

test('a place with the name of something every object has is a place like any other', async () => {
  const id = (await call('create_trip', { name: 'Odd', start: addDays(START, 20), adults: 2, stops: [PARIS, { place: 'constructor', nights: 2, lat: 45.76, lon: 4.84 }, { place: '__proto__', nights: 2, lat: 45.7, lon: 4.8 }] })).structuredContent.trip.id;
  await call('set_hotel_prefs', { trip_id: id, place: 'Paris', areas: AREAS });
  for (const place of ['constructor', '__proto__']) await call('set_hotel_prefs', { trip_id: id, place, areas: [AREAS[0]], area: 'Le Marais' });
  const v = (await call('open_planner', { trip_id: id })).structuredContent;
  assert.deepEqual(v.stays.map((s) => [s.areas.list.length, s.areas.pick, s.ownPrefs]), [[2, null, false], [1, 'Le Marais', false], [1, 'Le Marais', false]]);
  await call('hotel_link', { trip_id: id });
});

test('without dates an area is kept, and nobody is sent to look for hotels', async () => {
  await call('plan_new_trip', { reset: true, country: 'Italy', adults: 2, focus: [{ country: 'Italy', area: 'Rome', airports: ['FCO'] }], min_nights: 5, max_nights: 5 });
  const id = (await call('start_trip_without_flights', {})).structuredContent.trip.id;
  const r = await call('set_hotel_prefs', { trip_id: id, place: 'Rome', areas: AREAS, area: 'Le Marais' });
  assert.match(r.content[0].text, /They can be found once the trip has dates\./);
  assert.doesNotMatch((await call('open_planner', { trip_id: id })).content[0].text, /Look for hotels there/);
});
