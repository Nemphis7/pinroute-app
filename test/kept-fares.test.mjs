// The fares kept in a new trip (code review, 26 Dec 2026): in which order they come, how many are kept, which day they
// land, and what a draft hands on to the trips made beside it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, START } from './helpers.mjs';

let srv, client, store;
const raw = (name, args = {}) => client.callTool({ name, arguments: args });
const call = async (name, args) => { const r = await raw(name, args); assert.ok(!r.isError, r.content?.[0]?.text); return Object.assign(r, { text: r.content[0].text }); };
before(async () => { srv = await startServer(); client = await connect(srv.url); store = await import('../src/store.mjs'); });
after(async () => { await client?.close(); srv?.server.close(); });

const OUT = addDays(START, 20), BACK = addDays(OUT, 10);
const draft = (more = {}) => call('plan_new_trip', { reset: true, country: 'Thailand', free_from: addDays(OUT, -5), free_until: addDays(BACK, 15), min_nights: 9, max_nights: 12, adults: 2, home_airports: ['FRA'], ...more });
const fare = (more = {}) => ({ from: 'FRA', to: 'BKK', depart: OUT, return: BACK, price: 1400, currency: 'EUR', airline: 'Thai Airways', adults: 2, source: 'Kiwi.com', ...more });
const save = (deals, country = 'Thailand') => call('save_flight_deals', { country, deals });
const cards = async (id = '764') => (await call('plan_new_trip')).structuredContent.deals[id] || [];

test('fares in several currencies are ordered by what they cost in euros, in the list, on the cards and by month', async () => {
  await draft({ home_airports: ['LHR'] });
  const r = await save([fare(), fare({ price: 1500, currency: 'USD', source: 'Expedia' }), fare({ price: 1250, currency: 'GBP', source: 'lastminute.com' })]);
  assert.match(r.text, /US\$750 pp[^]*€700 pp[^]*£625 pp/, '£625 a person is about €747, the dearest of the three');
  const sc = (await call('plan_new_trip')).structuredContent;
  assert.deepEqual(sc.deals['764'].map((x) => x.currency), ['USD', 'EUR', 'GBP']);
  assert.deepEqual(Object.values(sc.monthly['764']).map((x) => x.currency), ['USD']);
  // A cheap fare in yen is a big number: it still reaches the planner, in front of more euro fares than it has cards for
  await draft({ home_airports: ['NRT'] });
  await save([...Array.from({ length: 14 }, (_, i) => fare({ from: 'NRT', depart: addDays(OUT, i % 5), return: addDays(BACK, i), price: 1400 + i * 10 })), fare({ from: 'NRT', price: 90000, currency: 'JPY', airline: 'ZIPAIR' })]);
  assert.equal((await cards())[0].currency, 'JPY', '¥45,000 a person is about €258');
});

test('a booked flight added as a new trip takes children and budget from the draft only when the draft is about that country', async () => {
  const family = { adults: 2, children: [3, 7], budget: 6000, budget_currency: 'EUR' };
  const flight = { out: { from: 'FRA', to: 'LIS', date: START, departs: '07:10', arrives: '09:15', number: 'TP 571' }, back: { from: 'LIS', to: 'FRA', date: addDays(START, 3), departs: '18:00', number: 'TP 576' }, adults: 1 };
  await draft({ country: 'Japan', ...family });
  await call('save_flight_deals', { country: 'Japan', deals: [fare({ to: 'NRT' })] });
  const jp = (await call('start_trip_from_flight', { deal_id: (await cards('392'))[0].id })).structuredContent.trip;
  assert.deepEqual([jp.children, jp.budget], [[3, 7], 6000], 'the family\'s own trip');
  const work = (await call('add_booked_flight', flight)).structuredContent;
  assert.deepEqual([work.trip.adults, work.trip.children || [], work.trip.budget ?? null], [1, [], null], 'a work trip beside it');
  assert.match((await call('hotel_link', { trip_id: work.trip.id })).text, /group_adults=1&no_rooms=1&group_children=0/);
  await draft({ country: 'Portugal', ...family });
  const pt = (await call('add_booked_flight', { ...flight, adults: 2 })).structuredContent.trip;
  assert.deepEqual([pt.children, pt.budget], [[3, 7], 6000], 'the trip the draft is about still gets both');
});

test('a draft keeps at most 150 fares a country and the 12 countries changed last, however many sources are named', async () => {
  await draft({ country: 'Japan', free_from: addDays(START, 1), free_until: addDays(START, 330), wishes: 'Snow and temples' });
  let n = 0;
  const many = (country, count, more) => save(Array.from({ length: count }, () => { n++; return fare({ to: 'NRT', depart: addDays(START, n), return: addDays(START, n + 10), price: 900 + n, source: `Agency ${n}`, ...more }); }), country);
  for (let i = 0; i < 5; i++) await many('Japan', 40);
  const kept = () => store.getDraft(store.LOCAL).deals;
  assert.equal(kept()['392'].length, 60, 'two hundred sources are one place: its 60 cheapest');
  const dear = await many('Japan', 2, { price: 5000, source: 'Kiwi.com' });
  assert.match(dear.text, /Saved 2 fares/, 'a known site keeps its 15 cheapest besides');
  assert.match((await many('Japan', 1, { price: 5000 })).text, /No fares saved for Japan\.\n1 of the fares sent is not kept: for each country the draft keeps the 60 cheapest fares/);
  // A draft saved before this, much larger: the answer is cut at once, the draft when it is next saved, and nothing else in it changes
  const at = (d) => new Date(Date.now() - d * 864e5).toISOString();
  const row = (i, d) => ({ ...kept()['392'][0], id: `dl_old${i}`, depart: addDays(START, i), return: addDays(START, i + 9), source: `Agency ${i}`, price: 9000 - i, at: at(d) });
  const sites = ['Kiwi.com', 'Expedia', 'eDreams', 'lastminute.com', 'Aviasales'], old = Array.from({ length: 400 }, (_, i) => ({ ...row(i, 1), ...(i < 100 && { source: sites[i % 5] }) }));
  const ids = ['004', '008', '012', '024', '032', '036', '040', '050', '051', '056', '064', '068', '070'];
  store.updateDraft(store.LOCAL, (cur) => ({ ...cur, deals: { 392: old, ...Object.fromEntries(ids.map((id, i) => [id, [row(1, i + 2)]])) } }));
  const sent = (await call('plan_new_trip')).structuredContent.deals;
  assert.ok(sent['392'].length <= 150, `${sent['392'].length} fares in one answer`);
  assert.equal(kept()['392'].length, 400, 'only looked at: nothing is written');
  await call('save_new_trip_draft', { interests: ['food'] });
  assert.ok(kept()['392'].length <= 150);
  for (const s of sites) assert.equal(kept()['392'].filter((x) => x.source === s).length, 15, `${s}: its 15 cheapest`);
  assert.equal(kept()['392'][0].price, Math.min(...old.map((x) => x.price)), 'the cheapest first');
  assert.deepEqual(Object.keys(kept()).sort(), ['392', ...ids.slice(0, 11)].sort(), 'the 12 changed last');
  assert.equal(store.getDraft(store.LOCAL).wishes, 'Snow and temples');
});

test('a fare whose flight out says "(+1)" lands the next day, also when the landing day is not given on its own', async () => {
  await draft();
  const out = 'TG 921, 14:45 FRA → 06:30 BKK (+1)';
  const r = await save([fare({ out }), fare({ out, arrive: OUT, source: 'Expedia', price: 1500 }), fare({ out: 'TG 921, 09:10 FRA → 23:50 BKK', source: 'eDreams', price: 1600 })]);
  assert.deepEqual(r.structuredContent.deals.map((x) => x.arrive), [addDays(OUT, 1), OUT, OUT], 'the day given wins, and a line without the mark lands the day it leaves');
  const { trip, stays } = (await call('start_trip_from_flight', { deal_id: r.structuredContent.deals[0].id })).structuredContent;
  assert.deepEqual([trip.start, trip.end, stays[0].checkin], [addDays(OUT, 1), BACK, addDays(OUT, 1)], 'the first hotel night is not the one in the air');
});

test('one end of the free days said: the other follows from it, not from the window nobody gave', async () => {
  const today = new Date().toISOString().slice(0, 10), T = (n) => addDays(today, n);
  const free = async (more) => { const r = await call('plan_new_trip', { reset: true, country: 'Japan', ...more }); return [r.structuredContent.draft.from, r.structuredContent.draft.until, r.structuredContent.warnings.filter((w) => /shorter than/.test(w)).length]; };
  assert.deepEqual(await free({ free_from: T(45) }), [T(45), T(57), 0], 'the longest trip, 12 nights');
  assert.deepEqual(await free({ free_from: T(45), min_nights: 14, max_nights: 14 }), [T(45), T(59), 0], 'by the nights given in the same call');
  assert.deepEqual(await free({ free_from: T(45), min_nights: 2, max_nights: 3 }), [T(45), T(52), 0], 'a week at least');
  assert.deepEqual(await free({ free_until: T(41) }), [T(29), T(41), 0]);
  assert.deepEqual(await free({ free_until: T(10) }), [T(1), T(10), 0], 'not before tomorrow');
  const soon = await raw('plan_new_trip', { reset: true, country: 'Japan', free_until: T(0) });
  assert.ok(soon.isError);
  assert.equal(soon.content[0].text, `The last day (${T(0)}) leaves no time for a trip: it can start on ${T(1)} at the earliest.`, 'no first day the traveller never gave');
  // Once an end is the traveller's own, a change to the other leaves it alone
  await free({ free_from: T(45), free_until: T(80) });
  const moved = (await call('save_new_trip_draft', { free_until: T(90) })).structuredContent.draft;
  assert.deepEqual([moved.from, moved.until], [T(45), T(90)]);
  assert.deepEqual((({ from, until }) => [from, until])((await call('save_new_trip_draft', { free_from: T(50) })).structuredContent.draft), [T(50), T(90)]);
});

test('a fare whose day out has passed is in no list and starts or moves no trip; it stays in the draft, and free days that have passed say so', async () => {
  await draft({ country: 'Portugal' });
  const r = await save([fare({ to: 'LIS', price: 300 }), fare({ to: 'LIS', price: 420, source: 'Expedia' })], 'Portugal');
  const [old, next] = r.structuredContent.deals, today = new Date().toISOString().slice(0, 10), gone = addDays(today, -9);
  store.updateDraft(store.LOCAL, (cur) => ({ ...cur, from: addDays(today, -20), deals: { 620: cur.deals['620'].map((x) => (x.id === old.id ? { ...x, depart: gone, arrive: gone, return: addDays(today, 3) } : x)) } }));
  const d = await call('plan_new_trip');
  assert.deepEqual(d.structuredContent.deals['620'].map((x) => x.id), [next.id]);
  assert.deepEqual(Object.values(d.structuredContent.monthly['620']).map((x) => x.id), [next.id], 'nor in the months');
  assert.match(d.text, /Best fare for Portugal: €210 pp/);
  assert.doesNotMatch(d.text, /have passed/, 'the last free day is still ahead');
  const { trip } = (await call('create_trip', { name: 'Lisbon', start: START, adults: 2, home_airport: 'FRA', stops: [{ place: 'Lisbon', nights: 4 }] })).structuredContent;
  assert.equal((await call('open_planner')).structuredContent.draft.deals, 1);
  for (const [tool, args] of [['start_trip_from_flight', { deal_id: old.id }], ['set_trip_fare', { trip_id: trip.id, deal_id: old.id }]]) {
    const no = await raw(tool, args);
    assert.ok(no.isError, tool);
    assert.match(no.content[0].text, new RegExp(`^That fare leaves on ${gone}, which has passed\\. Take one for a later day`));
  }
  assert.equal(store.getTrip(store.LOCAL, trip.id).start, START, 'the trip is as it was');
  await call('save_new_trip_draft', { interests: ['food'] });
  assert.equal(store.getDraft(store.LOCAL).deals['620'].length, 2, 'nothing is deleted');
  store.updateDraft(store.LOCAL, (cur) => ({ ...cur, until: addDays(today, -2) }));
  assert.match((await call('plan_new_trip')).text, /free \S+ to \S+ \(these days have passed; ask them when they can travel now\)/);
  assert.match((await call('open_planner')).text, /New-trip draft: free \S+ to \S+ \(these days have passed/);
});
