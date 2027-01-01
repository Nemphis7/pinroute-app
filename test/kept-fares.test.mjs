// The fares kept in a new trip (code review, 26 Dec 2026): in which order they come, how many are kept, which day they
// land, and what a draft hands on to the trips made beside it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, START } from './helpers.mjs';
import * as store from '../src/store.mjs';

let srv, client;
const raw = (name, args = {}) => client.callTool({ name, arguments: args });
const call = async (name, args) => { const r = await raw(name, args); assert.ok(!r.isError, r.content?.[0]?.text); return Object.assign(r, { text: r.content[0].text }); };
before(async () => { srv = await startServer(); client = await connect(srv.url); });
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
  // To a place on no list of countries it is named by its city, and takes nothing either, unless the draft's area has that airport
  const hk = { ...flight, out: { from: 'FRA', to: 'HKG', date: START, departs: '13:00', arrives: '07:00', number: 'CX 288' }, back: { from: 'HKG', to: 'FRA', date: addDays(START, 6), departs: '23:55', number: 'CX 289' } };
  await draft({ country: 'China', ...family });
  const far = (await call('add_booked_flight', hk)).structuredContent.trip;
  assert.deepEqual([far.name.split(' · ')[0], far.country, far.children || [], far.budget ?? null], ['Hong Kong', null, [], null]);
  await draft({ country: 'China', ...family, focus: [{ country: 'China', area: 'Hong Kong', airports: ['HKG'] }] });
  const own = (await call('add_booked_flight', { ...hk, adults: 2 })).structuredContent.trip;
  assert.deepEqual([own.country, own.children, own.budget], ['China', [3, 7], 6000]);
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
  // A dear fare from an airline's own site, which the traveller found themselves: kept, last in the list, and a trip can start from it
  assert.match((await many('Japan', 1, { price: 8000, source: 'Lufthansa', airline: 'Lufthansa' })).text, /Saved 1 fare for Japan/);
  assert.deepEqual([kept()['392'].length, kept()['392'].at(-1).source, kept()['392'][0].price], [61, 'Lufthansa', 901]);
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
  store.updateDraft(store.LOCAL, (cur) => ({ ...cur, compare: ['070'], deals: { ...cur.deals, '070': [row(1, 30)] } }));
  await call('save_new_trip_draft', { interests: ['nature'] });
  assert.deepEqual(Object.keys(kept()).sort(), ['392', '070', ...ids.slice(0, 10)].sort(), 'and before them the ones the draft is about');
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
  // Said again, or for longer: the end nobody gave follows again, and is never the reason for a refusal
  const now = async (more) => { const r = await call('save_new_trip_draft', more), d = r.structuredContent.draft; return [d.from, d.until, r.structuredContent.warnings.filter((w) => /shorter than/.test(w)).length]; };
  await free({ free_from: T(45) });
  assert.deepEqual(await now({ free_from: T(54) }), [T(54), T(66), 0]);
  assert.deepEqual(await now({ min_nights: 14, max_nights: 21 }), [T(54), T(75), 0]);
  assert.deepEqual(await now({ free_until: T(80) }), [T(54), T(80), 0]);
  assert.deepEqual(await now({ min_nights: 9, max_nights: 12 }), [T(54), T(80), 0], 'both are the traveller\'s own by now');
  await free({ free_until: T(90) });
  assert.deepEqual(await now({ free_until: T(77) }), [T(65), T(77), 0], 'before the first day worked out for the later end');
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

test('a fare has to fly somewhere, and to the country it is saved for; one across a border, or the traveller\'s own way there, is taken', async () => {
  await draft({ country: 'Japan' });
  const no = async (country, more) => { const r = await raw('save_flight_deals', { country, deals: [fare(more)] }); assert.ok(r.isError, JSON.stringify(more)); return r.content[0].text; };
  assert.match(await no('Japan', { to: 'NRT', back_from: 'ZZZ' }), /^Unknown airport code ZZZ in ZZZ → FRA\./);
  assert.equal(await no('Japan', { to: 'fra' }), 'A flight from FRA to FRA goes nowhere.');
  assert.equal(await no('Japan', { to: 'NRT', back_from: 'FRA' }), 'A flight from FRA to FRA goes nowhere.');
  assert.equal(await no('Japan', {}), 'A fare lands at Bangkok (BKK), in Thailand, not in Japan. Save it for Thailand, or one that lands in Japan. If the traveller goes on to Japan from there, first give the draft a focus for Japan with BKK among its airports (save_new_trip_draft).');
  assert.deepEqual(store.getDraft(store.LOCAL).deals, {}, 'nothing was saved');
  await save([fare({ back_from: 'NRT' })], 'Japan');                            // into Bangkok, home from Tokyo
  await save([fare({ to: 'TRS', from: 'BER' })], 'Slovenia');                   // Trieste, just over the border
  await save([fare({ to: 'RUN', from: 'CDG' })], 'France');                     // Réunion is no country on the list
  await call('save_new_trip_draft', { focus: [{ country: 'Japan', area: 'Okinawa by way of Singapore', airports: ['SIN', 'OKA'] }] });
  await save([fare({ to: 'SIN' })], 'Japan');                                   // the area's airports as the traveller set them
  // A trip that lands there already, saved before this was checked, can still change its flights
  const [x] = (await save([fare({ to: 'PEK' })], 'China')).structuredContent.deals, { trip } = (await call('start_trip_from_flight', { deal_id: x.id })).structuredContent;
  store.putTrip(store.LOCAL, { ...store.getTrip(store.LOCAL, trip.id), country: '392' });
  await save([fare({ to: 'PEK', source: 'Expedia' })], 'Japan');
});

test('the same fare saved again keeps its id, at a new price too; another flight of that airline is another fare', async () => {
  await draft();
  const early = 'TG 921, 09:10 FRA → 23:50 BKK', late = 'TG 923, 14:45 FRA → 06:30 BKK (+1)';
  const ids = (r) => r.structuredContent.deals.map((x) => [x.out, x.id]);
  const [a, b] = ids(await save([fare({ out: early }), fare({ out: late, price: 1500 })]));
  const again = ids(await save([fare({ out: late, price: 1300 }), fare({ out: early }), fare({ out: 'TG 925, 11:00 FRA → 23:55 BKK', price: 1600 })]));
  assert.deepEqual(again.slice(0, 2), [b, a], 'cheapest first, each under the id a card still shows');
  assert.ok(![a[1], b[1]].includes(again[2][1]));
  const { trip } = (await call('start_trip_from_flight', { deal_id: b[1] })).structuredContent;
  assert.equal(trip.ticket.price, 1300);
  // Changing a family's flights says for how many the fare is
  const r = await save([fare({ children: 2, price: 2600, source: 'Expedia' })]);
  await call('update_trip', { trip_id: trip.id, children: [6, 9] });
  assert.match((await call('set_trip_fare', { trip_id: trip.id, deal_id: r.structuredContent.deals[0].id })).text, /\(Thai Airways, EUR 2600 for 4\)/);
});

test('a Trip.com link needs two places it knows and a day still ahead; a city\'s own code will do', async () => {
  const link = (more) => raw('flight_link', { from: 'FRA', to: 'BKK', depart: START, ...more });
  assert.match((await link({ to: 'QQQ' })).content[0].text, /^Unknown airport code QQQ in FRA → QQQ\./);
  assert.equal((await link({ to: 'fra' })).content[0].text, 'A flight from FRA to FRA goes nowhere.');
  assert.equal((await link({ depart: '2020-01-01' })).content[0].text, 'The flight leaves on 2020-01-01, which has passed.');
  for (const more of [{ to: 'QQQ' }, { to: 'fra' }, { depart: '2020-01-01' }]) assert.ok((await link(more)).isError);
  assert.match((await link({ from: 'LON', to: 'nyc' })).structuredContent.url, /dcity=lon&acity=nyc/);
  assert.match((await link({ to: 'PNH' })).structuredContent.url, /acity=pnh/, 'Phnom Penh, though its airport is KTI now');
  for (const to of ['BAK', 'SIA', 'ULN', 'TSE', 'FRU', 'MLH']) assert.match((await link({ to })).structuredContent.url, new RegExp(`acity=${to.toLowerCase()}`));
});

test('a draft saved before a field existed still opens, with its own dates', async () => {
  await draft();
  store.updateDraft(store.LOCAL, () => ({ way: 'when', step: 'flights', from: START, until: addDays(START, 20), minNights: 7, maxNights: 10, adults: 2, country: '392', deals: { 392: [{ ...fare({ to: 'NRT' }), id: 'dl_old', country: '392' }] } }));
  const d = await call('plan_new_trip');
  assert.deepEqual([d.structuredContent.draft.homes, d.structuredContent.draft.from, d.structuredContent.draft.datesSet], [[], START, true]);
  assert.match(d.text, /free \d{4}.*Best fare for Japan: €700 pp/s);
  assert.equal((await call('open_planner')).structuredContent.draft.deals, 1);
  // Its dates stay the traveller's when something else is saved: one end moved leaves the other where it was
  await call('save_new_trip_draft', { interests: ['food'] });
  const { from, until, datesSet } = (await call('save_new_trip_draft', { free_until: addDays(START, 30) })).structuredContent.draft;
  assert.deepEqual([from, until, datesSet], [START, addDays(START, 30), true]);
});

test('fares of Got a Plan\'s own search are out of sight while that search is hidden: in no list and never the best one; a trip made from one keeps it', async () => {
  await draft();
  await call('scan_flight_deals', { country: 'Thailand' });
  const own = await cards();
  assert.ok(own.length > 5 && own.every((x) => x.source === 'Demo data'), 'the search is on and has saved its fares');
  const { trip } = (await call('start_trip_from_flight', { deal_id: own[0].id })).structuredContent;
  await draft(); await call('scan_flight_deals', { country: 'Thailand' });
  // Two of them far cheaper than the trip's own: the day after its start, and from Stuttgart on its days
  const { ticket } = store.getTrip(store.LOCAL, trip.id), cheap = (id, more) => ({ ...own[0], ...ticket, id, price: 200, ...more }), next = (d) => addDays(d, 1);
  store.updateDraft(store.LOCAL, (cur) => ({ ...cur, deals: { 764: [...cur.deals['764'], cheap('dl_day', { depart: next(ticket.depart), arrive: next(ticket.arrive || ticket.depart), return: next(ticket.return) }), cheap('dl_str', { from: 'STR' })] } }));
  const saved = store.getTrip(store.LOCAL, trip.id), moved = store.putTrip(store.LOCAL, { ...saved, id: 'trp_moved', start: addDays(trip.start, -1) }), near = store.putTrip(store.LOCAL, { ...saved, id: 'trp_near', alsoFrom: ['STR'] });
  const hints = async (ask) => { const a = await ask('open_planner', { trip_id: moved.id }), b = await ask('open_planner', { trip_id: near.id }); return [a.structuredContent.cheaper?.id || null, b.structuredContent.cheaperFrom?.id || null]; };
  assert.deepEqual(await hints(call), ['dl_day', 'dl_str'], 'offered while the search is on');
  const off = await startServer(null, { FLIGHT_PROVIDER: '' }), other = await connect(off.url);
  const ask = async (name, args = {}) => { const r = await other.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };
  try {
    const none = await ask('plan_new_trip'), sc = none.structuredContent;
    assert.deepEqual([sc.flights.own, Object.values(sc.deals).flat(), sc.monthly, sc.windows], [false, [], {}, {}]);
    assert.doesNotMatch(none.content[0].text, /Demo data|[Bb]est fare/);
    const saved = await ask('save_flight_deals', { country: 'Thailand', deals: [fare({ price: 9000 })] });
    assert.match(saved.content[0].text, /€4,500 pp/); assert.doesNotMatch(saved.content[0].text, /Demo data/);
    const now = await ask('plan_new_trip');
    assert.deepEqual(Object.values(now.structuredContent.deals).flat().map((x) => x.source), ['Kiwi.com']);
    assert.match(now.content[0].text, /Best fare for Thailand: €4,500 pp/);
    const open = (await ask('open_planner', { trip_id: trip.id })).structuredContent;
    assert.equal(open.trip.choices[Object.keys(trip.choices)[0]].summary, Object.values(trip.choices)[0].summary);
    // No hint on a trip names one, and a fare still known by its id starts and moves no trip
    assert.deepEqual(await hints(ask), [null, null]);
    for (const [name, args] of [['start_trip_from_flight', { deal_id: 'dl_str' }], ['set_trip_fare', { trip_id: trip.id, deal_id: 'dl_str' }]]) {
      const r = await other.callTool({ name, arguments: args });
      assert.ok(r.isError); assert.match(r.content[0].text, /^That fare is no longer offered\. Save a new one with save_flight_deals\.$/);
    }
  } finally { await other.close(); off.server.close(); }
  assert.ok((await cards()).some((x) => x.source === 'Demo data'), 'nothing was deleted');
});

test('the same fare started again within two minutes is the trip made then; another name, other nights in the draft or a later call are a new trip', async () => {
  await draft();
  const id = (await save([fare({ price: 1111 })])).structuredContent.deals[0].id;
  const trips = async () => (await call('list_trips')).structuredContent.trips.length, before = await trips();
  const start = async (args = {}) => { const r = await call('start_trip_from_flight', { deal_id: id, ...args }); return Object.assign(r.structuredContent.trip, { said: r.text }); };
  const first = await start();
  // The answer got lost on its way and the traveller taps again, with what was changed on the trip meanwhile still on it
  await call('update_trip', { trip_id: first.id, name: 'Our Thailand' });
  const again = await start();
  assert.deepEqual([again.id, again.name], [first.id, 'Our Thailand']);
  assert.match(again.said, /made from this fare just now, so this is that trip/);
  assert.equal(await trips(), before + 1);
  // Asked for otherwise it is a new wish: a name, or other nights set in the draft
  const named = await start({ name: 'With the parents' });
  assert.notEqual(named.id, first.id);
  assert.equal((await start({ name: 'With the parents' })).id, named.id);
  await call('plan_new_trip', { min_nights: 8 });
  const nights = await start({ name: 'With the parents' });
  assert.notEqual(nights.id, named.id);
  assert.equal(await trips(), before + 3);
  await save([fare({ price: 999 })]);
  const cheaper = await start({ name: 'With the parents' });
  assert.notEqual(cheaper.id, nights.id, 'the fare saved again at another price');
  // Two minutes on, the same tap is meant
  const now = Date.now;
  try { Date.now = () => now() + 121e3; assert.notEqual((await start({ name: 'With the parents' })).id, cheaper.id); } finally { Date.now = now; }
  // A trip deleted since is made anew
  const last = await start({ name: 'Once more' });
  await call('delete_trip', { trip_id: last.id });
  assert.notEqual((await start({ name: 'Once more' })).id, last.id);
});
