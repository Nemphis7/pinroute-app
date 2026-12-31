// A trip whose dates or places change: the reply says a busy national holiday the trip now runs into, and a season
// the traveller asked for that it no longer catches, once, when it becomes true (seasonNote in src/season.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect } from './helpers.mjs';
import { seasonNote } from '../src/season.mjs';

const TODAY = '2027-01-10';
const TOKYO = { place: 'Tokyo', iata: 'HND', region: 'Japan', lat: 35.68, lon: 139.76 };
const KYOTO = { place: 'Kyoto', iata: 'KIX', region: 'Japan', lat: 35.01, lon: 135.77 };
const SEOUL = { place: 'Seoul', iata: 'ICN', region: 'South Korea', lat: 37.57, lon: 126.98 };
const japan = (start, more = {}) => ({ id: 'trp_x', name: 'Japan', start, adults: 2, stops: [{ ...TOKYO, nights: 4 }, { ...KYOTO, nights: 4 }], ...more });

test('dates moved into Golden Week: named with its days, the stays in it and why, and not again while the trip stays in it', () => {
  const note = seasonNote(japan('2027-04-12'), japan('2027-04-26'), TODAY);
  assert.equal(note, ' The trip now runs into a busy time: Golden Week, 29 Apr – 5 May, during the stay in Tokyo and Kyoto (Japan’s busiest holiday: trains, hotels and sights are full and dearer). Say it once, so the traveller can book early or move the dates.');
  assert.equal(seasonNote(japan('2027-04-26'), japan('2027-04-27'), TODAY), '', 'a day later it is still Golden Week: nothing new');
  assert.equal(seasonNote(japan('2027-04-26'), japan('2027-04-12'), TODAY), '', 'moved out of it: nothing to say');
  // Only the stay that is in it is named
  assert.match(seasonNote(japan('2027-04-12'), japan('2027-04-22'), TODAY), /Golden Week, 29 Apr – 5 May, during the stay in Kyoto \(/);
});

test('a season the traveller asked for that the new dates no longer catch', () => {
  const wish = { wishes: 'We want to see the cherry blossoms' };
  const note = seasonNote(japan('2027-03-28', wish), japan('2027-04-14', wish), TODAY);
  assert.equal(note, ' The trip no longer catches what the traveller asked for: the cherry blossom (about 22 Mar – 10 Apr; the stay in Tokyo and Kyoto is 2027-04-14 to 2027-04-22). Say so before anything is booked for these dates.');
  assert.equal(seasonNote(japan('2027-03-28', wish), japan('2027-04-01', wish), TODAY), '', 'still in the blossom');
  assert.equal(seasonNote(japan('2027-04-14', wish), japan('2027-04-16', wish), TODAY), '', 'it missed the blossom before the change too');
  assert.equal(seasonNote(japan('2027-03-28'), japan('2027-04-14'), TODAY), '', 'nothing asked for, nothing missed');
  assert.match(seasonNote(japan('2027-03-28', { interests: ['sakura', 'ramen'] }), japan('2027-04-14', { interests: ['sakura', 'ramen'] }), TODAY), /no longer catches what the traveller asked for: the cherry blossom/, 'read from what they want to do, too');
  // Both at once: out of the blossom and into Golden Week
  const both = seasonNote(japan('2027-03-28', wish), japan('2027-04-26', wish), TODAY);
  assert.match(both, /^ The trip now runs into a busy time: Golden Week.* The trip no longer catches what the traveller asked for: the cherry blossom/);
});

test('a holiday counts for the country the stop is in, not for the one its airport is in; Wales is no whale', () => {
  const trip = (start, stop, more = {}) => ({ id: 'trp_x', name: 'x', start, adults: 2, stops: [{ ...stop, nights: 5 }], ...more });
  const berchtesgaden = { place: 'Berchtesgaden', iata: 'SZG', region: 'Austria', lat: 47.63, lon: 13.0 };
  const note = seasonNote(trip('2027-11-02', berchtesgaden), trip('2027-12-22', berchtesgaden), TODAY);
  assert.match(note, /shops in Germany shut/); assert.doesNotMatch(note, /Austria/);
  const cape = { place: 'Cape Town', iata: 'CPT', region: 'South Africa', lat: -33.92, lon: 18.42 };
  const wales = { wishes: 'We are a family from Wales' }, whales = { wishes: 'We want to see whales' };
  assert.equal(seasonNote(trip('2027-09-02', cape, wales), trip('2027-04-02', cape, wales), TODAY), '');
  assert.match(seasonNote(trip('2027-09-02', cape, whales), trip('2027-04-02', cape, whales), TODAY), /no longer catches what the traveller asked for: the whale season/);
});

test('the first dates of a trip that had none: every busy time is new, and a missed wish is said as these dates', () => {
  const undated = japan('2027-01-01', { undated: true, wishes: 'cherry blossom' });
  const note = seasonNote(undated, japan('2027-04-28', { wishes: 'cherry blossom' }), TODAY);
  assert.match(note, /The trip now runs into a busy time: Golden Week/);
  assert.match(note, / These dates miss what the traveller asked for: the cherry blossom \(about 22 Mar – 10 Apr; the stay in Tokyo and Kyoto is 2027-04-28 to 2027-05-06\)\./);
  assert.match(seasonNote(null, japan('2027-04-28'), TODAY), /Golden Week/);
  assert.equal(seasonNote(japan('2027-04-12'), { ...japan('2027-04-28'), undated: true }, TODAY), '', 'a trip without dates has no days to weigh');
});

test('each country by its own nights: a stop only passed through and the days elsewhere do not count', () => {
  const trip = (start, ...stops) => ({ id: 'trp_y', name: 'Korea and Japan', start, adults: 2, stops: stops.map(([s, nights]) => ({ ...s, nights })) });
  // From 18 April, five nights in Seoul, four in Tokyo: Tokyo is 23 to 27 April. Four more nights in Seoul push Tokyo into it
  assert.match(seasonNote(trip('2027-04-18', [SEOUL, 5], [TOKYO, 4]), trip('2027-04-18', [SEOUL, 9], [TOKYO, 4]), TODAY), /Golden Week, 29 Apr – 5 May, during the stay in Tokyo \(/);
  // Tokyo first, then Seoul over those days: Japan's holiday is not Korea's
  assert.equal(seasonNote(trip('2027-04-18', [TOKYO, 4], [SEOUL, 5]), trip('2027-04-20', [TOKYO, 4], [SEOUL, 9]), TODAY), '');
  assert.equal(seasonNote(trip('2027-04-10', [SEOUL, 4], [TOKYO, 3]), trip('2027-04-26', [SEOUL, 9], [TOKYO, 0]), TODAY), '', 'Tokyo with no nights is passed through');
  // A place added to the route on the same dates counts like a change of dates
  assert.match(seasonNote(trip('2027-04-28', [SEOUL, 6]), trip('2027-04-28', [SEOUL, 3], [TOKYO, 3]), TODAY), /Golden Week.*during the stay in Tokyo/);
});

test('a season asked for counts by its name, whichever country on the route shows it', () => {
  const wish = { wishes: 'cherry blossom' };
  const trip = (start, more = wish) => ({ id: 'trp_k', name: 'Seoul and Tokyo', start, adults: 2, stops: [{ ...SEOUL, nights: 4 }, { ...TOKYO, nights: 6 }], ...more });
  // From 4 April both catch it. A week later Seoul still does (to 12 April) and Tokyo no longer: the trip still catches it
  assert.equal(seasonNote(trip('2027-04-04'), trip('2027-04-11'), TODAY), '');
  // Two weeks later neither does: said once, with the first country's days
  assert.equal(seasonNote(trip('2027-04-04'), trip('2027-04-18'), TODAY),
    ' The trip no longer catches what the traveller asked for: the cherry blossom (about 28 Mar – 12 Apr; the stay in Seoul is 2027-04-18 to 2027-04-22). Say so before anything is booked for these dates.');
});

test('on a trip under way, a holiday that is already over is not something to book early for', () => {
  const long = (start) => ({ id: 'trp_n', name: 'Winter in Japan', start, adults: 2, stops: [{ ...TOKYO, nights: 4 }, { ...KYOTO, nights: 16 }] });
  // 30 December to 19 January, and today is 10 January: New Year (to 4 January) is behind them
  assert.equal(seasonNote(long('2027-01-06'), long('2026-12-30'), '2027-01-10'), '');
  // The same change made before the trip: New Year is still ahead
  assert.match(seasonNote(long('2027-01-06'), long('2026-12-30'), '2026-12-01'), /New Year, 28 Dec – 4 Jan, during the stay in Tokyo and Kyoto/);
  // Under way on its last day: only the stay that is still in it
  assert.match(seasonNote(long('2027-01-06'), long('2026-12-30'), '2027-01-04'), /New Year, 28 Dec – 4 Jan, during the stay in Kyoto \(/);
});

test('over New Year, in Thailand by its own places, and silent for a trip that has passed or a country with no such times', () => {
  assert.match(seasonNote(japan('2027-12-08'), japan('2027-12-26'), TODAY), /New Year, 28 Dec – 4 Jan, during the stay in Tokyo and Kyoto \(many sights, shops and restaurants in Japan close and trains are full\)/);
  const thai = (start) => ({ id: 'trp_t', name: 'Thailand', start, adults: 2, stops: [{ place: 'Bangkok', placeId: 'bangkok', iata: 'BKK', nights: 3 }, { place: 'Koh Lanta', placeId: 'koh-lanta', iata: 'KBV', nights: 5 }] });
  assert.match(seasonNote(thai('2027-03-20'), thai('2027-04-08'), TODAY), /Songkran, 12 Apr – 16 Apr, during the stay in Koh Lanta \(trains, buses and flights inside Thailand sell out over Thai New Year\)/);
  assert.equal(seasonNote(japan('2027-04-12'), japan('2027-04-26'), '2027-06-01'), '', 'the trip is over');
  const lisbon = (start) => ({ id: 'trp_p', name: 'Lisbon', start, adults: 2, stops: [{ place: 'Lisbon', iata: 'LIS', region: 'Portugal', nights: 4 }] });
  assert.equal(seasonNote(lisbon('2027-04-12'), lisbon('2027-04-28'), TODAY), '');
  assert.equal(seasonNote(japan('2027-04-12'), { ...japan('2027-04-26'), stops: [{ place: 'Somewhere', nights: 4 }] }, TODAY), '', 'a stop with no country known');
});

// ---- through the server: every way a trip's dates move
let srv, client;
const Y = new Date().getUTCFullYear() + 1;      // next year: its spring is always still ahead
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); if (r.isError) throw new Error(r.content[0].text); return { text: r.content[0].text, view: r.structuredContent }; };
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client?.close(); srv?.server.close(); });
const STOPS = [{ place: 'Tokyo', nights: 4, airport: 'HND', lat: 35.68, lon: 139.76 }, { place: 'Kyoto', nights: 4, airport: 'KIX', lat: 35.01, lon: 135.77 }];

test('update_trip and set_nights say it in the reply and give the planner the same words; a change that moves nothing says nothing', async () => {
  const id = (await call('create_trip', { name: 'Japan in spring', start: `${Y}-03-28`, adults: 2, home_airport: 'FRA', wishes: 'cherry blossom', stops: STOPS })).view.trip.id;
  const later = await call('update_trip', { trip_id: id, start: `${Y}-04-14` });
  assert.match(later.text, new RegExp(` The trip no longer catches what the traveller asked for: the cherry blossom \\(about 22 Mar – 10 Apr; the stay in Tokyo and Kyoto is ${Y}-04-14 to ${Y}-04-22\\)\\. Say so before anything is booked for these dates\\.`));
  assert.match(later.view.season, /^The trip no longer catches what the traveller asked for: the cherry blossom/);
  assert.doesNotMatch(later.text, /busy time/);
  const renamed = await call('update_trip', { trip_id: id, name: 'Japan, later' });
  assert.doesNotMatch(renamed.text, /cherry blossom|busy time/);
  assert.equal(renamed.view.season, undefined);
  // A week more in Kyoto: the stay now reaches 29 April
  const longer = await call('set_nights', { trip_id: id, stop: 1, nights: 11 });
  assert.match(longer.text, / The trip now runs into a busy time: Golden Week, 29 Apr – 5 May, during the stay in Kyoto \(Japan’s busiest holiday: trains, hotels and sights are full and dearer\)\. Say it once, so the traveller can book early or move the dates\./);
  assert.match(longer.view.season, /^The trip now runs into a busy time: Golden Week/);
  const more = await call('set_nights', { trip_id: id, stop: 1, nights: 12 });
  assert.doesNotMatch(more.text, /busy time/, 'said once');
  assert.equal(more.view.season, undefined);
  // A place added on the same dates is weighed too
  const seoul = (await call('create_trip', { name: 'Seoul', start: `${Y}-04-28`, adults: 2, home_airport: 'FRA', stops: [{ place: 'Seoul', nights: 6, airport: 'ICN', lat: 37.57, lon: 126.98 }] })).view.trip.id;
  const added = await call('update_trip', { trip_id: seoul, stops: [{ place: 'Seoul', nights: 3, airport: 'ICN', lat: 37.57, lon: 126.98 }, { place: 'Tokyo', nights: 3, airport: 'HND', lat: 35.68, lon: 139.76 }] });
  assert.match(added.text, /busy time: Golden Week, 29 Apr – 5 May, during the stay in Tokyo/);
});

test('a route option that puts a stay into the holiday', async () => {
  const SEOUL_STOP = { place: 'Seoul', airport: 'ICN', lat: 37.57, lon: 126.98 }, TOKYO_STOP = { place: 'Tokyo', airport: 'HND', lat: 35.68, lon: 139.76 };
  const id = (await call('create_trip', { name: 'Tokyo and Seoul', start: `${Y}-04-24`, adults: 2, home_airport: 'FRA', stops: [{ ...TOKYO_STOP, nights: 4 }, { ...SEOUL_STOP, nights: 5 }] })).view.trip.id;   // Tokyo to 28 April
  const offered = await call('suggest_routes', { trip_id: id, options: [
    { name: 'Tokyo first', stops: [{ ...TOKYO_STOP, nights: 4 }, { ...SEOUL_STOP, nights: 5 }] },
    { name: 'Seoul first', stops: [{ ...SEOUL_STOP, nights: 5 }, { ...TOKYO_STOP, nights: 4 }] }] });
  assert.doesNotMatch(offered.text, /busy time/, 'nothing has moved yet');
  const chosen = await call('choose_route', { trip_id: id, option: 'B' });
  assert.match(chosen.text, / The trip now runs into a busy time: Golden Week, 29 Apr – 5 May, during the stay in Tokyo \(/);
  assert.match(chosen.view.season, /^The trip now runs into a busy time: Golden Week/);
  assert.doesNotMatch((await call('choose_route', { trip_id: id, option: 'B' })).text, /busy time/, 'said once');
});

test('the first day of a trip that had no dates', async () => {
  await call('plan_new_trip', { reset: true, country: 'Japan', adults: 2, min_nights: 5, max_nights: 5, wishes: 'Tokyo for the cherry blossom' });
  const made = await call('start_trip_without_flights', {});
  assert.equal(made.view.trip.undated, true);
  assert.doesNotMatch(made.text, /busy time|These dates miss/);
  const dated = await call('update_trip', { trip_id: made.view.trip.id, start: `${Y}-04-30` });
  assert.match(dated.text, /The trip now runs into a busy time: Golden Week/);
  assert.match(dated.text, / These dates miss what the traveller asked for: the cherry blossom \(about 22 Mar – 10 Apr; /);
});

test('another fare and booked flights that move the trip', async () => {
  await call('plan_new_trip', { reset: true, country: 'Thailand', adults: 2, home_airports: ['FRA'], free_from: `${Y}-03-01`, free_until: `${Y}-04-30` });
  const fare = { from: 'FRA', to: 'BKK', depart: `${Y}-03-18`, arrive: `${Y}-03-19`, return: `${Y}-04-02`, price: 1500, currency: 'EUR', adults: 2, airline: 'Thai Airways', source: 'Kiwi.com' };
  await call('save_flight_deals', { country: 'Thailand', deals: [fare, { ...fare, depart: `${Y}-04-04`, arrive: `${Y}-04-05`, return: `${Y}-04-19`, price: 1300 }] });
  const deals = (await call('plan_new_trip', {})).view.deals['764'];
  const made = await call('start_trip_from_flight', { deal_id: deals.find((x) => x.price === 1500).id });
  assert.doesNotMatch(made.text, /busy time/);
  const moved = await call('set_trip_fare', { trip_id: made.view.trip.id, deal_id: deals.find((x) => x.price === 1300).id });
  assert.match(moved.text, / The trip now runs into a busy time: Songkran, 12 Apr – 16 Apr, during the stay in Bangkok \(trains, buses and flights inside Thailand sell out over Thai New Year\)\./);
  assert.match(moved.view.season, /^The trip now runs into a busy time: Songkran/);
  // Flights the traveller booked themselves, for other days
  const own = (await call('create_trip', { name: 'Japan, booked', start: `${Y}-04-10`, adults: 2, home_airport: 'FRA', stops: STOPS })).view.trip.id;
  const booked = await call('add_booked_flight', { trip_id: own,
    out: { from: 'FRA', to: 'HND', date: `${Y}-04-24`, arrive_date: `${Y}-04-25`, airline: 'ANA', flight_number: 'NH204', depart_time: '11:35', arrive_time: '07:20' },
    back: { from: 'KIX', to: 'FRA', date: `${Y}-05-03`, airline: 'Lufthansa', flight_number: 'LH741', depart_time: '10:10', arrive_time: '16:00' } });
  assert.match(booked.text, / The trip now runs into a busy time: Golden Week, 29 Apr – 5 May, during the stay in Tokyo and Kyoto/);
});
