// What a traveller saved or booked stays saved when something else is saved next to it: the hotel of another visit to
// the same place, a change made while a hotel's or a ride's link was being made, the options for a leg whose key changed,
// and a trip's list of activities, which has an end like every other list.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { startServer, connect, START, addDays } from './helpers.mjs';
import * as store from '../src/store.mjs';
import { _forget as forgetLinks } from '../src/providers/travelpayouts.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args = {}, c = client) => { const r = await c.callTool({ name, arguments: args }); return { ...r, sc: r.structuredContent, text: r.content?.map((x) => x.text).join('\n') || '' }; };
const ok = async (...a) => { const r = await call(...a); assert.ok(!r.isError, r.text); return r; };
const saved = (id) => store.getTrip(store.LOCAL, id);
const day = (n) => addDays(START, n);

// Lisbon 2 nights, Porto 3, Lisbon 2. Each stop as "Lisbon 0: Hotel One" (0: days after the first day it started with)
const portugal = async () => { const r = await ok('create_trip', { name: 'Portugal', start: START, adults: 2, home_airport: 'FRA', stops: [{ place: 'Lisbon', nights: 2 }, { place: 'Porto', nights: 3 }, { place: 'Lisbon', nights: 2 }] }); return { id: r.sc.trip.id, stays: r.sc.stays }; };
const lines = (r) => r.sc.stays.map((s) => `${s.place} ${Math.round((Date.parse(s.checkin) - Date.parse(START)) / 864e5)}: ${s.chosen ? s.chosen.name : s.stale ? `waits: ${s.stale.name}` : '-'}`);
const book = (id, key, name, price) => ok('choose_stay', { trip_id: id, stay_key: key, name, price, currency: 'EUR', booked: true, note: `ref ${name}` });

test('a hotel for one visit leaves the booked hotel of the other visit to the same place alone', async () => {
  const { id, stays: [first, , last] } = await portugal();
  await book(id, last.key, 'Two', 400);
  // One more night in Porto: the second visit to Lisbon moves a day, and its booked hotel waits on the old dates
  assert.deepEqual(lines(await ok('set_nights', { trip_id: id, stop: 1, nights: 4 })), ['Lisbon 0: -', 'Porto 2: -', 'Lisbon 6: waits: Two']);
  const r = await ok('choose_stay', { trip_id: id, stay_key: first.key, name: 'New', price: 310, currency: 'EUR' });
  assert.deepEqual(lines(r), ['Lisbon 0: New', 'Porto 2: -', 'Lisbon 6: waits: Two']);
  const kept = saved(id).stays[last.key];
  assert.deepEqual([kept.name, kept.booked, kept.note, kept.price], ['Two', true, 'ref Two', 400]);
  // The stop's own hotel on old dates still gives way when a new one is chosen for it
  const own = await ok('choose_stay', { trip_id: id, stay_key: r.sc.stays[2].key, name: 'Other', price: 380, currency: 'EUR' });
  assert.deepEqual(lines(own), ['Lisbon 0: New', 'Porto 2: -', 'Lisbon 6: Other']);
  assert.deepEqual(Object.keys(saved(id).stays).sort(), [first.key, own.sc.stays[2].key].sort());
});

test('a trip moved by a week or more keeps each hotel with its own visit, in the planner and in the budget', async () => {
  for (const shift of [-7, 7, 21]) {
    const said = `moved ${shift} days`, at = (n) => n + shift;
    // Both booked: a new hotel for the first visit replaces the first one only, also after "Choose another hotel"
    const a = await portugal();
    await book(a.id, a.stays[0].key, 'One', 300); await book(a.id, a.stays[2].key, 'Two', 400);
    let r = await ok('update_trip', { trip_id: a.id, start: day(shift) });
    assert.deepEqual(lines(r), [`Lisbon ${at(0)}: waits: One`, `Porto ${at(2)}: -`, `Lisbon ${at(5)}: waits: Two`], said);
    const key = r.sc.stays[0].key;
    r = await ok('choose_stay', { trip_id: a.id, stay_key: key, name: 'New', price: 310, currency: 'EUR' });
    assert.deepEqual(lines(r), [`Lisbon ${at(0)}: New`, `Porto ${at(2)}: -`, `Lisbon ${at(5)}: waits: Two`], said);
    assert.deepEqual(lines(await ok('clear_stay', { trip_id: a.id, stay_key: key })), [`Lisbon ${at(0)}: -`, `Porto ${at(2)}: -`, `Lisbon ${at(5)}: waits: Two`], said);
    await ok('choose_stay', { trip_id: a.id, stay_key: key, name: 'Newer', price: 320, currency: 'EUR' });
    assert.deepEqual(Object.values(saved(a.id).stays).map((s) => s.name).sort(), ['Newer', 'Two'], said);
    // Only the second one booked, and saved again for its new dates: it is there once
    const b = await portugal();
    await book(b.id, b.stays[2].key, 'Two', 400);
    r = await ok('update_trip', { trip_id: b.id, start: day(shift) });
    assert.deepEqual(lines(r), [`Lisbon ${at(0)}: -`, `Porto ${at(2)}: -`, `Lisbon ${at(5)}: waits: Two`], said);
    r = await book(b.id, r.sc.stays[2].key, 'Two', 400);
    assert.deepEqual(lines(r), [`Lisbon ${at(0)}: -`, `Porto ${at(2)}: -`, `Lisbon ${at(5)}: Two`], said);
    assert.equal(Object.keys(saved(b.id).stays).length, 1, said);
    // Only the first one booked: a new one for it leaves nothing behind on the second visit
    const c = await portugal();
    await book(c.id, c.stays[0].key, 'One', 300);
    r = await ok('update_trip', { trip_id: c.id, start: day(shift) });
    r = await ok('choose_stay', { trip_id: c.id, stay_key: r.sc.stays[0].key, name: 'New', price: 310, currency: 'EUR' });
    assert.deepEqual(lines(r), [`Lisbon ${at(0)}: New`, `Porto ${at(2)}: -`, `Lisbon ${at(5)}: -`], said);
  }
});

test('a trip moved by the very days between two visits, so one hotel\'s dates are the other visit\'s now, still shows both', async () => {
  for (const [shift, first, last, waits] of [[-5, 'waits: Two', 'One', 'Two'], [5, 'Two', 'waits: One', 'One']]) {
    const { id, stays } = await portugal();
    await book(id, stays[0].key, 'One', 300); await book(id, stays[2].key, 'Two', 400);
    const r = await ok('update_trip', { trip_id: id, start: day(shift) });
    assert.deepEqual(lines(r), [`Lisbon ${shift}: ${first}`, `Porto ${shift + 2}: -`, `Lisbon ${shift + 5}: ${last}`]);
    assert.equal(r.sc.budget.totals[0].hotels, 700);
    assert.match(r.text, new RegExp(`need a new pick: ${waits} in Lisbon`));
  }
});

test('a stop without nights at the place is no visit: it needs no hotel', async () => {
  const r = await ok('create_trip', { name: 'Lands in Lisbon', start: START, adults: 2, home_airport: 'FRA', stops: [{ place: 'Lisbon', nights: 0 }, { place: 'Porto', nights: 2 }, { place: 'Lisbon', nights: 2 }, { place: 'Faro', nights: 2 }, { place: 'Lisbon', nights: 2 }] });
  const id = r.sc.trip.id, [, one, , two] = r.sc.stays;
  await book(id, one.key, 'One', 300); await book(id, two.key, 'Two', 400);
  assert.deepEqual(lines(await ok('update_trip', { trip_id: id, start: day(-7) })), ['Porto -7: -', 'Lisbon -5: waits: One', 'Faro -3: -', 'Lisbon -1: waits: Two']);
});

test('a hotel saved before visits were kept gets its visit when the trip is next read; a visit added or taken out goes by the nearest day', async () => {
  const { id, stays: [first, , last] } = await portugal();
  await book(id, first.key, 'One', 300); await book(id, last.key, 'Two', 400);
  const t = saved(id);
  for (const s of Object.values(t.stays)) { delete s.visit; delete s.visits; }
  store.putTrip(store.LOCAL, t);
  const r = await ok('update_trip', { trip_id: id, start: day(-7) });
  assert.deepEqual(lines(r), ['Lisbon -7: waits: One', 'Porto -5: -', 'Lisbon -2: waits: Two']);
  // What tells the visits apart is for the server alone: neither a hotel that waits nor a chosen one carries it
  const seen = (await ok('choose_stay', { trip_id: id, stay_key: r.sc.stays[0].key, name: 'New', price: 310, currency: 'EUR' })).sc.stays;
  assert.deepEqual([seen[0].chosen.name, seen[2].stale.name], ['New', 'Two']);
  for (const h of [seen[0].chosen, seen[2].stale]) assert.ok(!('visit' in h) && !('visits' in h), JSON.stringify(h));
  // One visit to Lisbon, booked; the trip then starts in Lisbon too: the hotel stays with the visit nearest its dates
  const one = await ok('create_trip', { name: 'Porto first', start: START, adults: 2, home_airport: 'FRA', stops: [{ place: 'Porto', nights: 3 }, { place: 'Lisbon', nights: 2 }] });
  await book(one.sc.trip.id, one.sc.stays[1].key, 'Two', 400);
  const more = await ok('update_trip', { trip_id: one.sc.trip.id, stops: [{ place: 'Lisbon', nights: 1 }, { place: 'Porto', nights: 3 }, { place: 'Lisbon', nights: 2 }] });
  assert.deepEqual(lines(more), ['Lisbon 0: -', 'Porto 1: -', 'Lisbon 4: waits: Two']);
});

test('two hotels saved in the same moment are both saved', async () => {
  const made = await ok('create_trip', { name: 'Two at once', start: START, adults: 2, home_airport: 'FRA', stops: [{ place: 'Lisbon', nights: 2 }, { place: 'Porto', nights: 3 }] });
  const id = made.sc.trip.id, [a, b] = made.sc.stays;
  const one = (n, name, args) => ({ jsonrpc: '2.0', id: n, method: 'tools/call', params: { name, arguments: args } });
  const r = await fetch(srv.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify([one(1, 'choose_stay', { trip_id: id, stay_key: a.key, name: 'Hotel A', price: 200, currency: 'EUR' }), one(2, 'choose_stay', { trip_id: id, stay_key: b.key, name: 'Hotel B', price: 300, currency: 'EUR' })]) });
  assert.equal(r.status, 200);
  assert.equal((await r.text()).match(/Saved for (Lisbon|Porto)/g)?.length, 2);
  assert.deepEqual(Object.values(saved(id).stays).map((s) => s.name).sort(), ['Hotel A', 'Hotel B']);
});

// A stand-in for the Travelpayouts Links API that answers when told to: `during` saves something, or changes the trip,
// while the link for `first` is being made
async function whileLinkIsMade(first, during, setup) {
  let answer, asked, held = Promise.resolve(), seen = Promise.resolve();
  const slow = createServer((rq, rs) => { let raw = ''; rq.on('data', (c) => { raw += c; }); rq.on('end', async () => {
    asked?.(); await held;
    rs.setHeader('content-type', 'application/json');
    rs.end(JSON.stringify({ result: { links: JSON.parse(raw).links.map((l) => ({ url: l.url, code: 'success', partner_url: `https://tp.st/${encodeURIComponent(l.url).slice(-40)}` })) } }));
  }); });
  await new Promise((r) => slow.listen(0, '127.0.0.1', r));
  const other = await startServer(null, { TRAVELPAYOUTS_MARKER: '1', TRAVELPAYOUTS_TRS: '2', TRAVELPAYOUTS_TOKEN: 't', PARTNER_LINKS: 'expedia', TRANSPORT_PARTNER_LINKS: '12go', TRAVELPAYOUTS_API_URL: `http://127.0.0.1:${slow.address().port}` });
  const c1 = await connect(other.url), c2 = await connect(other.url);
  try {
    const made = await setup(c1);
    forgetLinks();                                                // a link made before is not asked for again
    held = new Promise((r) => { answer = r; }); seen = new Promise((r) => { asked = r; });
    const running = first(made, c1);
    // The link is asked for: the call has read the trip
    assert.equal(await Promise.race([seen, running.then((r) => r.text)]), undefined, 'answered without asking for a link');
    await during(made, c2);
    answer();
    return { made, r: await running };
  } finally { answer?.(); await c1.close(); await c2.close(); other.server.close(); slow.close(); }
}
const EXPEDIA = 'https://www.expedia.com/Lisbon-Hotels-A.h1.Hotel-Information';
const twoStops = (c) => ok('create_trip', { name: 'While it waits', start: START, adults: 2, home_airport: 'FRA', stops: [{ place: 'Lisbon', nights: 2 }, { place: 'Porto', nights: 3 }] }, c);
const hotelA = (made, c, stop = 0) => call('choose_stay', { trip_id: made.sc.trip.id, stay_key: made.sc.stays[stop].key, name: 'Hotel A', price: 200, currency: 'EUR', link: EXPEDIA }, c);

test('what is saved while a hotel\'s partner link is being made is not written over by the hotel', async () => {
  const { made, r } = await whileLinkIsMade(hotelA,
    (m, c) => ok('mark_leg', { trip_id: m.sc.trip.id, leg_key: m.sc.legs.find((l) => l.kind === 'out').key, booked: true, note: 'TP571 REF XYZ', price: 420, currency: 'EUR' }, c), twoStops);
  assert.ok(!r.isError, r.text);
  const t = saved(made.sc.trip.id), out = made.sc.legs.find((l) => l.kind === 'out');
  assert.deepEqual(Object.values(t.stays).map((s) => [s.name, /^https:\/\/tp\.st\//.test(s.plink)]), [['Hotel A', true]]);
  assert.equal(t.marks?.[out.key]?.booked, true, 'the flight marked booked meanwhile is still booked');
  assert.equal(t.marks[out.key].note, 'TP571 REF XYZ');
});

test('a hotel looked up for two stays priced for two when a third joins while its link is made', async () => {
  const { made } = await whileLinkIsMade(hotelA, (m, c) => ok('update_trip', { trip_id: m.sc.trip.id, adults: 3 }, c), twoStops);
  const t = saved(made.sc.trip.id);
  assert.deepEqual([t.adults, Object.values(t.stays).map((s) => s.heads)], [3, [2]]);
});

test('a hotel whose stay moved, or whose trip was deleted, while its link was made is not saved on it', async () => {
  const moved = await whileLinkIsMade((m, c) => hotelA(m, c, 1), (m, c) => ok('set_nights', { trip_id: m.sc.trip.id, stop: 0, nights: 4 }, c), twoStops);
  assert.equal(moved.r.isError, true);
  assert.match(moved.r.text, new RegExp(`no longer has the stay stay\\|Porto\\|${day(2)}.*Its stays are: stay\\|Lisbon\\|${day(0)}\\|${day(4)}, stay\\|Porto\\|${day(4)}\\|${day(7)}`));
  const t = saved(moved.made.sc.trip.id);
  assert.deepEqual([t.stops[0].nights, Object.keys(t.stays || {})], [4, []], 'the night added meanwhile stands');
  const gone = await whileLinkIsMade(hotelA, (m, c) => ok('delete_trip', { trip_id: m.sc.trip.id }, c), twoStops);
  assert.match(gone.r.text, /No trip with id/);
  assert.equal(saved(gone.made.sc.trip.id), null, 'a deleted trip does not come back');
});

test('a ride taken off, or moved to another day, while its booking link is made does not come back on the old one', async () => {
  // The ferry chosen for Koh Phi Phi → Koh Lanta, a night added before it, then "Keep this ride" on the new day
  const islands = async (c) => {
    const made = await ok('create_trip', { name: 'Islands', start: START, adults: 2, home_airport: 'FRA', stops: [{ place: 'Bangkok', nights: 1 }, { place: 'Koh Phi Phi', nights: 3 }, { place: 'Koh Lanta', nights: 3 }, { place: 'Bangkok', nights: 0 }] }, c);
    const trip_id = made.sc.trip.id, hop = (r) => r.sc.legs.find((l) => l.fromName === 'Koh Phi Phi' && l.toName === 'Koh Lanta').key, old = hop(made);
    await ok('save_transport_options', { trip_id, leg_key: old, options: [{ mode: 'ferry', operator: 'Opal', depart: '09:00', price: 20, currency: 'EUR' }] }, c);
    await ok('choose_transport', { trip_id, leg_key: old, option: 0 }, c);
    return { trip_id, old, now: hop(await ok('set_nights', { trip_id, stop: 1, nights: 4 }, c)) };
  };
  const keep = (m, c) => call('choose_transport', { trip_id: m.trip_id, leg_key: m.now, same_ride: true }, c);
  const off = await whileLinkIsMade(keep, (m, c) => ok('clear_flight', { trip_id: m.trip_id, leg_key: m.old }, c), islands);
  assert.equal(off.r.isError, true, off.r.text);
  assert.deepEqual(Object.keys(saved(off.made.trip_id).choices || {}), []);
  const again = await whileLinkIsMade(keep, (m, c) => ok('set_nights', { trip_id: m.trip_id, stop: 1, nights: 5 }, c), islands);
  assert.equal(again.r.isError, true, again.r.text);
  assert.deepEqual(Object.keys(saved(again.made.trip_id).choices || {}), [again.made.old], 'still the ride chosen for the first day');
  const fine = await whileLinkIsMade(keep, (m, c) => ok('update_trip', { trip_id: m.trip_id, name: 'Our islands' }, c), islands);
  assert.ok(!fine.r.isError, fine.r.text);
  assert.deepEqual([saved(fine.made.trip_id).name, Object.keys(saved(fine.made.trip_id).choices)], ['Our islands', [fine.made.now]]);
});

const TRAIN = [{ mode: 'train', operator: 'SJ', depart: '08:00', arrive: '19:00', price: 90, currency: 'EUR' }];
const sweden = () => ok('create_trip', { name: 'Sweden by train', start: START, adults: 2, home_airport: 'HAM', stops: [{ place: 'Stockholm', nights: 3, airport: 'ARN', lat: 59.33, lon: 18.07 }, { place: 'Gothenburg', nights: 2, airport: 'GOT', lat: 57.71, lon: 11.97 }] });

test('the flight from home made a train, with its options in the same call: the options are saved for the leg as it is now', async () => {
  const made = await sweden(), id = made.sc.trip.id, out = made.sc.legs[0];
  assert.match(out.key, /^out\|HAM\|ARN\|/);
  // A price without its currency is refused before anything is changed, so the same call put right works
  const { currency, ...bare } = TRAIN[0];
  const no = await call('save_transport_options', { trip_id: id, leg_key: out.key, overland: true, options: [bare] });
  assert.equal(no.isError, true);
  assert.match(no.text, /currency/);
  assert.equal(saved(id).modes, undefined, 'still a flight');
  const r = await ok('save_transport_options', { trip_id: id, leg_key: out.key, overland: true, options: TRAIN });
  assert.match(r.text, /Saved 1 way to get from Hamburg to Stockholm/);
  assert.match(r.sc.legs[0].key, /^leg\|HAM\|ARN\|/, 'a ground leg has a ground leg\'s key');
  assert.deepEqual(r.sc.legs[0].rides.map((o) => [o.mode, o.operator]), [['train', 'SJ']]);
});

test('a leg said to go overland once more keeps the ride chosen for it', async () => {
  const id = (await sweden()).sc.trip.id;
  const [out] = (await ok('save_transport_options', { trip_id: id, leg_key: `out|HAM|ARN|${START}`, overland: true, options: TRAIN })).sc.legs;
  await ok('choose_transport', { trip_id: id, leg_key: out.key, option: 0 });
  const r = await ok('save_transport_options', { trip_id: id, leg_key: out.key, overland: true });
  assert.match(r.sc.legs[0].chosen.summary, /SJ/);
  assert.equal(r.sc.legs[0].rides.length, 1);
  // Made a flight again, the train goes
  const back = await ok('save_transport_options', { trip_id: id, leg_key: out.key, overland: false });
  assert.deepEqual([back.sc.legs[0].mode, back.sc.legs[0].chosen, saved(id).choices], ['flight', null, {}]);
});

test('options sent with overland go to the hop they are for, also where several hops join the same two airports', async () => {
  const rides = (r) => r.sc.legs.filter((l) => l.kind !== 'out' && l.kind !== 'home').map((l) => `${l.fromName} → ${l.toName}: ${(l.rides || []).map((o) => o.operator).join(', ') || '-'}`);
  // Three stops around one airport: both hops between them are leg|KBV|KBV on their own day
  const isles = await ok('create_trip', { name: 'Around Krabi', start: START, adults: 2, home_airport: 'FRA', stops: [{ place: 'Koh Phi Phi', nights: 3 }, { place: 'Koh Lanta', nights: 3 }, { place: 'Ao Nang', nights: 2 }] });
  const hops = isles.sc.legs.filter((l) => /^leg\|KBV\|KBV\|/.test(l.key));
  assert.equal(hops.length, 2);
  await ok('save_transport_options', { trip_id: isles.sc.trip.id, leg_key: hops[0].key, options: [{ mode: 'ferry', operator: 'First' }] });
  const both = await ok('save_transport_options', { trip_id: isles.sc.trip.id, leg_key: hops[1].key, overland: true, options: [{ mode: 'minivan', operator: 'Second' }] });
  assert.match(both.text, /from Koh Lanta to Ao Nang/);
  assert.deepEqual(rides(both), ['Koh Phi Phi → Koh Lanta: First', 'Koh Lanta → Ao Nang: Second']);
  // The same flight twice on one trip: the night train is for the second one
  const twice = await ok('create_trip', { name: 'North twice', start: START, adults: 2, home_airport: 'FRA', stops: [{ place: 'Bangkok', nights: 2 }, { place: 'Chiang Mai', nights: 3 }, { place: 'Bangkok', nights: 2 }, { place: 'Chiang Mai', nights: 2 }] });
  const north = twice.sc.legs.filter((l) => /^leg\|BKK\|CNX\|/.test(l.key));
  assert.equal(north.length, 2);
  const r = await ok('save_transport_options', { trip_id: twice.sc.trip.id, leg_key: north[1].key, overland: true, options: [{ mode: 'train', operator: 'Night train' }] });
  assert.deepEqual(rides(r), ['Bangkok → Chiang Mai: -', 'Chiang Mai → Bangkok: -', 'Bangkok → Chiang Mai: Night train']);
});

test('a trip keeps up to 100 activities; one already saved can still be changed, and the answer says which are out of sight', async () => {
  const made = await ok('create_trip', { name: 'Many plans', start: START, adults: 2, stops: [{ place: 'Lisbon', nights: 4 }] });
  const id = made.sc.trip.id, tours = (place, n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${place}|tour ${i}`, { place, name: `Tour ${i}`, date: null, time: null, price: null, currency: null, link: null, booked: false, confirmation: null, note: null, at: START }]));
  store.putTrip(store.LOCAL, { ...saved(id), activities: tours('Lisbon', 99) });
  await ok('save_activity', { trip_id: id, place: 'Lisbon', name: 'Fado night' });
  const over = await call('save_activity', { trip_id: id, place: 'Lisbon', name: 'One too many' });
  assert.equal(over.isError, true);
  assert.match(over.text, /has 100 activities saved, and a trip keeps up to 100\. Remove one that is no longer planned with clear_activity, then save this one\.$/);
  await ok('save_activity', { trip_id: id, place: 'Lisbon', name: 'Tour 7', booked: true, confirmation: 'T-7' });
  assert.equal(Object.keys(saved(id).activities).length, 100);
  await ok('clear_activity', { trip_id: id, place: 'Lisbon', name: 'Tour 8' });
  await ok('save_activity', { trip_id: id, place: 'Lisbon', name: 'One too many' });
  // A trip saved with more before there was a limit, most of them at a place the route no longer visits
  store.putTrip(store.LOCAL, { ...saved(id), activities: { ...tours('Porto', 110), ...tours('Lisbon', 2), 'Porto|tour 0': { ...tours('Porto', 1)['Porto|tour 0'], booked: true } } });
  const more = await call('save_activity', { trip_id: id, place: 'Lisbon', name: 'Fado night' });
  assert.match(more.text, /has 112 activities saved, and a trip keeps up to 100\. Remove 13 that are no longer planned.*no longer on the route, so the planner doesn't show them: Tour 0 \(Porto, booked\), Tour 1 \(Porto\), .*Tour 7 \(Porto\) and 102 more\.$/);
});
