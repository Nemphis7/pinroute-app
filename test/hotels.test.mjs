// Hotels per stop: Booking.com links for each stop's dates, partner links when set up, and the stay the traveller picked.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, THAILAND_TRIP, START, addDays } from './helpers.mjs';
import { searchUrl, partnerUrl, tagHotelLink, keepRaw, redateLink, stays, placeQuery, linksOn, bookingFilters, prefsAsk, cleanPrefs } from '../src/hotels.mjs';

let srv, client, trip;
const call = async (name, args) => client.callTool({ name, arguments: args });
before(async () => {
  srv = await startServer();
  client = await connect(srv.url);
  trip = (await call('create_trip', THAILAND_TRIP)).structuredContent;
});
after(async () => { await client.close(); srv.server.close(); });

test('a Booking.com search for a place and dates, plain or through a partner link', () => {
  const url = searchUrl({ place: 'Khao Sok, Thailand', checkin: '2027-01-02', checkout: '2027-01-04', adults: 2 });
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, 'https://www.booking.com/searchresults.html');
  assert.deepEqual([u.searchParams.get('ss'), u.searchParams.get('checkin'), u.searchParams.get('checkout'), u.searchParams.get('group_adults'), u.searchParams.get('no_rooms')],
    ['Khao Sok, Thailand', '2027-01-02', '2027-01-04', '2', '1']);
  assert.equal(partnerUrl(url, {}), url);
  assert.equal(linksOn({}), false);
  assert.match(partnerUrl(url, { BOOKING_AID: '1234567' }), /&aid=1234567&label=pinroute$/);
  const cj = partnerUrl(url, { BOOKING_LINK_TEMPLATE: 'https://www.anrdoezrs.net/click-111-222?url={url}' });
  assert.equal(cj, `https://www.anrdoezrs.net/click-111-222?url=${encodeURIComponent(url)}`);
  assert.equal(linksOn({ BOOKING_LINK_TEMPLATE: 'http://insecure/{url}' }), false, 'only https templates count');
  assert.equal(linksOn({ BOOKING_AID: 'abc' }), false, 'an aid is a number');
  assert.equal(placeQuery({ place: 'Khao Lak', placeId: 'khao-lak', region: 'Andaman' }), 'Khao Lak, Thailand');
  assert.equal(placeQuery({ place: 'Hoi An', iata: 'DAD', region: 'Vietnam' }), 'Hoi An, Vietnam');
});

test('a trip lists one stay per stop with nights, dated and linked', () => {
  assert.equal(trip.stays.length, 7, 'the last Bangkok stop has 0 nights');
  const [bkk, sok] = trip.stays;
  assert.deepEqual([bkk.place, bkk.checkin, bkk.checkout, bkk.nights], ['Bangkok', START, addDays(START, 1), 1]);
  assert.deepEqual([sok.place, sok.checkin, sok.checkout], ['Khao Sok', addDays(START, 1), addDays(START, 2)]);
  assert.equal(new URL(sok.link).searchParams.get('ss'), 'Khao Sok, Thailand');
  assert.equal(new URL(sok.link).searchParams.get('group_adults'), '2');
  assert.equal(trip.hotels.partnerLinks, false);
});

test('hotel_link gives one link per stop, for one stop, or for any place and dates', async () => {
  const all = await call('hotel_link', { trip_id: trip.trip.id });
  assert.ok(!all.isError);
  assert.equal(all.structuredContent.stays.length, 7);
  assert.match(all.content[0].text, /^Bangkok, \d{4}-\d{2}-\d{2} to \d{4}-\d{2}-\d{2} \(1 night\): https:\/\/www\.booking\.com\//);
  const one = await call('hotel_link', { trip_id: trip.trip.id, stop: 4, rooms: 2 });
  assert.equal(one.structuredContent.stays.length, 1);
  assert.equal(one.structuredContent.stays[0].place, 'Koh Phi Phi');
  assert.equal(new URL(one.structuredContent.stays[0].url).searchParams.get('no_rooms'), '2');
  assert.match((await call('hotel_link', { trip_id: trip.trip.id, stop: 7 })).content[0].text, /no nights/);
  const free = await call('hotel_link', { place: 'Hoi An, Vietnam', checkin: '2027-03-01', checkout: '2027-03-04' });
  assert.equal(new URL(free.structuredContent.url).searchParams.get('ss'), 'Hoi An, Vietnam');
  assert.match((await call('hotel_link', { place: 'Hoi An', checkin: '2027-03-04', checkout: '2027-03-01' })).content[0].text, /must be after/);
  assert.match((await call('hotel_link', { place: 'Hoi An' })).content[0].text, /Give trip_id/);
  const tools = (await client.listTools()).tools;
  assert.doesNotMatch(tools.find((t) => t.name === 'hotel_link').description, /commission/);
});

test('choose_stay saves a hotel, goes stale when the dates move, and clear_stay removes it', async () => {
  const key = trip.stays[2].key;                                         // Khao Lak, 2 nights
  const bad = await call('choose_stay', { trip_id: trip.trip.id, stay_key: 'stay|Nowhere|2027-01-01|2027-01-02', name: 'x' });
  assert.match(bad.content[0].text, /has no stay/);
  assert.match((await call('choose_stay', { trip_id: trip.trip.id, stay_key: key, name: 'x', price: 10 })).content[0].text, /currency/);
  const r = await call('choose_stay', { trip_id: trip.trip.id, stay_key: key, name: 'Sea Breeze Resort', price: 180, currency: 'eur', source: 'Booking.com', booked: true, note: 'Free cancellation' });
  assert.ok(!r.isError);
  const saved = r.structuredContent.stays[2].chosen;
  assert.deepEqual([saved.name, saved.price, saved.currency, saved.booked, saved.note], ['Sea Breeze Resort', 180, 'EUR', true, 'Free cancellation']);
  // One more night in Bangkok moves Khao Lak a day later: the saved stay shows as stale
  const change = await call('set_nights', { trip_id: trip.trip.id, stop: 0, nights: 2 });
  const moved = change.structuredContent;
  // Claude is told what to pick again, and that the booking for the old dates needs changing with the hotel
  assert.match(change.content[0].text, new RegExp(`need a new pick: Sea Breeze Resort in Khao Lak \\(saved for ${trip.stays[2].checkin} to ${trip.stays[2].checkout}, marked booked\\)`));
  assert.match(change.content[0].text, /changed or cancelled with the airline or hotel/);
  const kl = moved.stays[2];
  assert.equal(kl.chosen, null);
  assert.equal(kl.stale.name, 'Sea Breeze Resort');
  assert.equal(kl.stale.checkin, trip.stays[2].checkin);
  // Choosing again replaces the stale one; clearing removes it
  const again = (await call('choose_stay', { trip_id: trip.trip.id, stay_key: kl.key, name: 'Sea Breeze Resort', price: 180, currency: 'EUR' })).structuredContent;
  assert.equal(again.stays[2].chosen.name, 'Sea Breeze Resort');
  assert.equal(again.stays[2].stale, null);
  const cleared = await call('clear_stay', { trip_id: trip.trip.id, stay_key: kl.key });
  assert.equal(cleared.structuredContent.stays[2].chosen, null);
  assert.equal(cleared.structuredContent.stays[2].stale, null);
  assert.match((await call('clear_stay', { trip_id: trip.trip.id, stay_key: kl.key })).content[0].text, /No hotel is saved/);
});

test('a hotel page saved for old dates moves onto the new ones, whatever the site calls its date fields', () => {
  const was = { checkin: '2027-03-10', checkout: '2027-03-13' }, now = { checkin: '2027-03-13', checkout: '2027-03-17' };
  const q = (link) => Object.fromEntries(new URL(redateLink(link, was, now)).searchParams);
  assert.deepEqual(q('https://www.booking.com/hotel/pt/x.html?checkin=2027-03-10&checkout=2027-03-13&group_adults=2'),
    { checkin: '2027-03-13', checkout: '2027-03-17', group_adults: '2' }, 'a stay moved by exactly its length: the old check-out day becomes the new check-in, not both');
  assert.deepEqual(q('https://www.expedia.com/h123.Hotel-Information?chkin=2027-03-10&chkout=2027-03-13&rm1=a2'), { chkin: '2027-03-13', chkout: '2027-03-17', rm1: 'a2' });
  assert.deepEqual(q('https://www.agoda.com/x/hotel/lisbon-pt.html?checkIn=2027-03-10&los=3&adults=2'), { checkIn: '2027-03-13', los: '4', adults: '2' }, 'a length of stay follows the new nights');
  assert.deepEqual(q('https://www.booking.com/hotel/pt/x.html?checkin_year=2027&checkin_month=3&checkin_monthday=10&checkout_year=2027&checkout_month=03&checkout_monthday=13'),
    { checkin_year: '2027', checkin_month: '3', checkin_monthday: '13', checkout_year: '2027', checkout_month: '03', checkout_monthday: '17' }, 'a split day keeps how it was written where it did not change');
  // nothing to move: the address comes back exactly as saved; other numbers and dates are left alone
  assert.equal(redateLink('https://www.hotel-alfama.pt/rooms', was, now), 'https://www.hotel-alfama.pt/rooms');
  assert.equal(redateLink('https://www.booking.com/hotel/pt/x.html?aid=3&los=7&since=2027-01-01', was, now), 'https://www.booking.com/hotel/pt/x.html?aid=3&los=7&since=2027-01-01');
  assert.equal(redateLink('not a link', was, now), 'not a link');
  // one field named for both days keeps both, each in its place; the rest of the address is kept as it was written
  assert.equal(redateLink('https://x.example/h?date=2027-03-10&date=2027-03-13&q=a%20b&f=1,2;3&flag', was, now), 'https://x.example/h?date=2027-03-13&date=2027-03-17&q=a%20b&f=1,2;3&flag');
  // a date that is not a stay date, such as free cancellation until, is left alone
  assert.equal(redateLink('https://www.booking.com/hotel/pt/x.html?checkin=2027-03-10&cancel_by=2027-03-13', was, now), 'https://www.booking.com/hotel/pt/x.html?checkin=2027-03-13&cancel_by=2027-03-13');
});

test('keeping a hotel for the new dates moves its saved page onto them; another link is saved as given', async () => {
  const t = (await call('create_trip', THAILAND_TRIP)).structuredContent, id = t.trip.id, kl = t.stays[2];
  const page = `https://www.booking.com/hotel/th/sea-breeze.html?checkin=${kl.checkin}&checkout=${kl.checkout}&group_adults=2`;
  await call('choose_stay', { trip_id: id, stay_key: kl.key, name: 'Sea Breeze Resort', link: page });
  const moved = (await call('set_nights', { trip_id: id, stop: 0, nights: 2 })).structuredContent.stays[2];   // Khao Lak a day later
  assert.equal(moved.stale.link, page);
  const r = await call('choose_stay', { trip_id: id, stay_key: moved.key, name: 'Sea Breeze Resort', link: moved.stale.link });
  const u = new URL(r.structuredContent.stays[2].chosen.link);
  assert.deepEqual([u.searchParams.get('checkin'), u.searchParams.get('checkout'), u.searchParams.get('group_adults')], [moved.checkin, moved.checkout, '2']);
  assert.match(r.content[0].text, /Its link now opens on these dates/);
  // a different page for the stop is the traveller's own pick and is saved exactly as given
  const other = `https://www.booking.com/hotel/th/other.html?checkin=${kl.checkin}`;
  const r2 = await call('choose_stay', { trip_id: id, stay_key: moved.key, name: 'Other', link: other });
  assert.equal(r2.structuredContent.stays[2].chosen.link, other);
  assert.doesNotMatch(r2.content[0].text, /opens on these dates/);
});

test('hotel preferences map to Booking.com filters where it has them, and to words for Claude', () => {
  assert.deepEqual(bookingFilters(null), {});
  assert.deepEqual(bookingFilters({ price: 'budget', wants: [] }), { nflt: 'pri=1;pri=2', order: 'price' });
  assert.deepEqual(bookingFilters({ price: 'mid', wants: ['breakfast', 'pool', 'quiet'] }), { nflt: 'class=3;class=4;mealplan=1;hotelfacility=433' });
  assert.deepEqual(bookingFilters({ wants: ['location', 'quiet'] }), {}, 'location and quiet have no filter');
  assert.deepEqual(cleanPrefs({ price: 'cheap', wants: ['pool', 'nonsense', 'clean'] }), { price: null, wants: ['clean', 'pool'] }, 'unknown values drop, wants keep one order');
  assert.equal(cleanPrefs({ wants: [] }), null);
  assert.equal(prefsAsk({ price: 'luxury', wants: ['quiet'] }), 'a luxury place, 4 or 5 stars; a quiet place away from nightlife and road noise');
  const u = new URL(searchUrl({ place: 'Hoi An, Vietnam', checkin: '2027-03-01', checkout: '2027-03-04', prefs: { price: 'luxury', wants: ['clean', 'cancel'] } }));
  assert.equal(u.searchParams.get('nflt'), 'class=4;class=5;review_score=80;fc=2');
  assert.equal(u.searchParams.get('order'), null);
});

test('set_hotel_prefs saves the trip\'s wishes, filters every stop\'s link, and hotel_link passes them on', async () => {
  const id = trip.trip.id;
  const r = await call('set_hotel_prefs', { trip_id: id, price: 'mid', wants: ['breakfast', 'quiet'] });
  assert.ok(!r.isError);
  assert.match(r.content[0].text, /a mid-range price, 3 to 4 stars; breakfast included; a quiet place/);
  assert.deepEqual(r.structuredContent.hotels.prefs, { price: 'mid', wants: ['breakfast', 'quiet'] });
  assert.equal(r.structuredContent.hotels.filters, 'class=3;class=4;mealplan=1');
  for (const st of r.structuredContent.stays) assert.equal(new URL(st.link).searchParams.get('nflt'), 'class=3;class=4;mealplan=1');
  const link = await call('hotel_link', { trip_id: id, stop: 1 });
  assert.match(link.content[0].text, /The traveller wants: a mid-range price.*quiet place/);
  assert.deepEqual(link.structuredContent.prefs, { price: 'mid', wants: ['breakfast', 'quiet'] });
  // Only the field given changes
  const priceOnly = (await call('set_hotel_prefs', { trip_id: id, price: 'budget' })).structuredContent;
  assert.deepEqual(priceOnly.hotels.prefs, { price: 'budget', wants: ['breakfast', 'quiet'] });
  assert.equal(new URL(priceOnly.stays[0].link).searchParams.get('order'), 'price');
  // A search by place takes them too
  const free = await call('hotel_link', { place: 'Hoi An, Vietnam', checkin: '2027-03-01', checkout: '2027-03-04', price: 'luxury', wants: ['pool'] });
  assert.equal(new URL(free.structuredContent.url).searchParams.get('nflt'), 'class=4;class=5;hotelfacility=433');
  assert.match((await call('set_hotel_prefs', { trip_id: id, price: 'cheap' })).content[0].text, /price/i);
  // Cleared: plain links again
  const cleared = (await call('set_hotel_prefs', { trip_id: id, price: null, wants: [] })).structuredContent;
  assert.equal(cleared.hotels.prefs, null);
  assert.equal(new URL(cleared.stays[0].link).searchParams.get('nflt'), null);
  const plain = (await call('hotel_link', { trip_id: id, stop: 1 })).content[0].text;
  assert.doesNotMatch(plain, /The traveller wants:|here the traveller wants/);
  assert.match(plain, /Nothing is saved yet about what the traveller wants from a place to stay in Khao Sok\. /, 'nothing saved: the assistant asks first');
});

test('with a partner template, links and the tool description say so; the status page shows it without the IDs', async () => {
  const p = await startServer(null, { BOOKING_LINK_TEMPLATE: 'https://www.anrdoezrs.net/click-111-222?url={url}' });
  const c = await connect(p.url);
  try {
    const t = (await c.callTool({ name: 'create_trip', arguments: THAILAND_TRIP })).structuredContent;
    assert.match(t.stays[0].link, /^https:\/\/www\.anrdoezrs\.net\/click-111-222\?url=https%3A%2F%2Fwww\.booking\.com%2F/);
    assert.equal(t.hotels.partnerLinks, true);
    assert.match((await c.listTools()).tools.find((x) => x.name === 'hotel_link').description, /may earn a commission/);
    const page = await (await fetch(`${p.base}/status`)).text();
    assert.match(page, /Hotels \(Booking\.com links\): partner links on\./);
    assert.doesNotMatch(page, /111-222/);
    assert.match(await (await fetch(`${p.base}/help`)).text(), /Booking\.com partner ID/);
  } finally { await c.close(); p.server.close(); }
});

test('a chosen Booking.com hotel page carries the partner tag, other sites are left alone', () => {
  const env = { BOOKING_AID: '123456' };
  const tagged = new URL(tagHotelLink('https://www.booking.com/hotel/th/foo.html?checkin=2027-01-01', env));
  assert.equal(tagged.searchParams.get('aid'), '123456');
  assert.equal(tagged.searchParams.get('checkin'), '2027-01-01');
  assert.equal(tagHotelLink('https://hotel.example/book', env), 'https://hotel.example/book');
  assert.equal(tagHotelLink('https://www.booking.com/hotel/th/foo.html', {}), 'https://www.booking.com/hotel/th/foo.html');
});

test('tagging is stable, works with a template, and a tagged link sent back keeps the saved address', () => {
  const raw = 'https://www.booking.com/hotel/th/foo.html?checkin=2027-01-01';
  for (const env of [{ BOOKING_AID: '123456' }, { BOOKING_LINK_TEMPLATE: 'https://www.anrdoezrs.net/click-1-2?url={url}' }]) {
    const tagged = tagHotelLink(raw, env);
    assert.notEqual(tagged, raw);
    assert.equal(tagHotelLink(tagged, env), tagged);
    assert.equal(keepRaw(raw, tagged, env), raw);
    assert.equal(keepRaw([null, raw], tagged, env), raw);
    assert.equal(keepRaw(raw, 'https://other.example/x', env), 'https://other.example/x');
  }
  assert.equal(keepRaw(null, raw, {}), raw);
});

test('save_stay_options keeps up to five options per stop, replaces them, and a picked option keeps its saved address', async () => {
  const t = (await call('create_trip', THAILAND_TRIP)).structuredContent;
  const key = t.stays[0].key;
  const opt = (n) => ({ name: `Hotel ${n}`, link: `https://www.booking.com/hotel/th/h${n}.html`, stars: 4, score: 8.5, price: 100 + n, currency: 'eur', meals: 'breakfast' });
  assert.match((await call('save_stay_options', { trip_id: t.trip.id, stay_key: key, options: [{ name: 'x', price: 1 }] })).content[0].text, /currency/);
  assert.ok((await call('save_stay_options', { trip_id: t.trip.id, stay_key: key, options: [1, 2, 3, 4, 5, 6].map(opt) })).isError, 'six is too many');
  const r = (await call('save_stay_options', { trip_id: t.trip.id, stay_key: key, options: [1, 2, 3].map(opt) })).structuredContent;
  const st = r.stays.find((x) => x.key === key);
  assert.equal(st.options.length, 3);
  assert.equal(st.options[0].currency, 'EUR');
  assert.equal(st.chosen, null, 'saving options does not choose one');
  const again = (await call('save_stay_options', { trip_id: t.trip.id, stay_key: key, options: [opt(9)] })).structuredContent;
  assert.equal(again.stays.find((x) => x.key === key).options.length, 1, 'new options replace the old');
  const picked = (await call('choose_stay', { trip_id: t.trip.id, stay_key: key, name: 'Hotel 9', link: again.stays.find((x) => x.key === key).options[0].link })).structuredContent;
  assert.equal(picked.stays.find((x) => x.key === key).chosen.name, 'Hotel 9');
});

test('options: only booking.com pages, an unknown stop is refused, a tagged pick is stored raw, options go when the dates move', async () => {
  const p = await startServer(null, { BOOKING_AID: '123456' });
  const c = await connect(p.url);
  const cc = (name, args) => c.callTool({ name, arguments: args });
  try {
    const t = (await cc('create_trip', THAILAND_TRIP)).structuredContent;
    const key = t.stays[2].key, id = t.trip.id;
    const o = { name: 'Hotel A', link: 'https://www.booking.com/hotel/th/a.html', price: 100, currency: 'EUR' };
    assert.ok((await cc('save_stay_options', { trip_id: id, stay_key: key, options: [{ ...o, link: 'https://www.expedia.com/h3' }] })).isError, 'other sites are refused');
    assert.match((await cc('save_stay_options', { trip_id: id, stay_key: 'stay|Nowhere|2027-01-01|2027-01-02', options: [o] })).content[0].text, /has no stay/);
    const saved = (await cc('save_stay_options', { trip_id: id, stay_key: key, options: [o] })).structuredContent;
    const shown = saved.stays.find((x) => x.key === key).options[0].link;
    assert.equal(new URL(shown).searchParams.get('aid'), '123456');
    // The planner sends the tagged link back: it is not tagged twice, and still opens as the one tagged link
    const picked = (await cc('choose_stay', { trip_id: id, stay_key: key, name: 'Hotel A', link: shown })).structuredContent;
    assert.equal(picked.stays.find((x) => x.key === key).chosen.link, shown);
    // Moving the dates leaves the old dates' options behind
    const moved = (await cc('set_nights', { trip_id: id, stop: 0, nights: 5 })).structuredContent;
    assert.ok(moved.stays.every((x) => !(x.options || []).length), 'options belong to the dates they were saved for');
    // Kept for the new dates from the tagged link the planner showed: the page is stored raw, on the new dates, and shown tagged again
    const t2 = (await cc('create_trip', THAILAND_TRIP)).structuredContent, k2 = t2.stays[2];
    const page = `https://www.booking.com/hotel/th/a.html?checkin=${k2.checkin}&checkout=${k2.checkout}`;
    await cc('choose_stay', { trip_id: t2.trip.id, stay_key: k2.key, name: 'Hotel A', link: page });
    const st = (await cc('set_nights', { trip_id: t2.trip.id, stop: 0, nights: 2 })).structuredContent.stays[2];
    const kept = (await cc('choose_stay', { trip_id: t2.trip.id, stay_key: st.key, name: 'Hotel A', link: tagHotelLink(st.stale.link, { BOOKING_AID: '123456' }) })).structuredContent.stays[2].chosen;
    const ku = new URL(kept.link);
    assert.deepEqual([ku.searchParams.get('checkin'), ku.searchParams.get('checkout'), ku.searchParams.get('aid')], [st.checkin, st.checkout, '123456'], 'tagged once, on the new dates');
    assert.equal(ku.searchParams.getAll('aid').length, 1);
  } finally { await c.close(); p.server.close(); }
});
