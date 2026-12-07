// Partner links carry their step as the Travelpayouts sub_id, and a tour or hotel page Claude saves from a partner site
// that is switched on becomes a partner link (src/savedlinks.mjs); any other page is left exactly as it was.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, THAILAND_TRIP, START, addDays } from './helpers.mjs';
import { fakeTravelpayouts } from './fake-travelpayouts.mjs';
import * as tp from '../src/providers/travelpayouts.mjs';
import { flightLink } from '../src/providers/travelpayouts.mjs';
import { hotelAlternatives, esimOffers } from '../src/partners.mjs';
import { withPartnerLinks } from '../src/transport.mjs';
import { withBookingLinks } from '../src/providers/activities.mjs';
import { savedPartnerLinks } from '../src/savedlinks.mjs';

let fake;
const BASE = (url) => ({ TRAVELPAYOUTS_API_URL: url, TRAVELPAYOUTS_TOKEN: 'tp-test', TRAVELPAYOUTS_MARKER: '123456', TRAVELPAYOUTS_TRS: '987' });
before(async () => { fake = await fakeTravelpayouts(); });
after(() => fake.close());
beforeEach(() => { tp._forget(); fake.calls.length = 0; });
const quiet = { log: () => {} };
const sent = () => fake.calls.filter((c) => c.path === '/links/v1/create').flatMap((c) => c.body.links);
const labels = () => [...new Set(sent().map((l) => l.sub_id))];

test('the step is the sub_id: tour when asked, pinroute with no step or an unknown one; each step is asked and remembered separately', async () => {
  const env = BASE(fake.url), u = 'https://www.getyourguide.com/s/?q=snorkel';
  await tp.partnerLinks([u], { env, step: 'tour', ...quiet });
  assert.deepEqual(sent().map((l) => l.sub_id), ['tour']);
  fake.calls.length = 0;
  await tp.partnerLinks([u], { env, ...quiet });
  await tp.partnerLinks(['https://www.klook.com/a'], { env, step: 'nonsense', ...quiet });
  assert.deepEqual(sent().map((l) => l.sub_id), ['pinroute', 'pinroute']);
  fake.calls.length = 0;
  await tp.partnerLinks([u], { env, step: 'hotel', ...quiet });
  await tp.partnerLinks([u], { env, step: 'tour', ...quiet });
  assert.equal(fake.calls.filter((c) => c.path === '/links/v1/create').length, 1, 'tour was remembered, hotel was a new request');
  assert.deepEqual(sent().map((l) => l.sub_id), ['hotel']);
  fake.calls.length = 0;
  await tp.partnerLinks([u], { env, step: 'hotel', ...quiet });
  assert.equal(sent().length, 0, 'and the hotel one is remembered too');
  assert.deepEqual(tp.LINK_STEPS, ['flight', 'tour', 'hotel', 'esim', 'ground']);
});

test('every built-in caller labels its step', async () => {
  const env = { ...BASE(fake.url), PARTNER_LINKS: 'expedia,12go' };
  await flightLink({ from: 'FRA', to: 'BKK', depart: '2027-03-01', ret: '2027-03-12', adults: 2 }, { env, ...quiet });
  assert.deepEqual(labels(), ['flight']);
  tp._forget(); fake.calls.length = 0;
  await hotelAlternatives([{ place: 'Hoi An, Vietnam', checkin: '2027-03-01', checkout: '2027-03-03' }], { adults: 2 }, env, quiet);
  assert.deepEqual(labels(), ['hotel']);
  tp._forget(); fake.calls.length = 0;
  await esimOffers(['Japan'], 'Germany', env, quiet);
  assert.deepEqual(labels(), ['esim']);
  tp._forget(); fake.calls.length = 0;
  await withPartnerLinks([{ site: '12Go', what: 'x', url: 'https://12go.asia/en/travel/bangkok/phuket?date=2027-03-01&people=2', sells: true }], { env, ...quiet });
  assert.deepEqual(labels(), ['ground']);
  tp._forget(); fake.calls.length = 0;
  await withBookingLinks([{ title: 'Four island snorkel' }], 'Koh Lanta', { env, ...quiet });
  assert.deepEqual(labels(), ['tour']);
});

test('a saved page on a programme that is on becomes a partner link; one that is off, or on another site, stays as it was', async () => {
  const env = BASE(fake.url);
  let r = await savedPartnerLinks(['https://www.getyourguide.com/koh-lanta-l1/snorkel-t1/', 'https://www.getyourguide.de/koh-lanta-l1/snorkel-t2/'], 'tour', env, quiet);
  assert.deepEqual(r.map((x) => x.partner), ['GetYourGuide', 'GetYourGuide']);
  assert.ok(r.every((x) => x.url.startsWith('https://aviasales.tp.st/')));
  assert.deepEqual(labels(), ['tour']);
  assert.equal(sent().length, 2);

  fake.calls.length = 0;
  const viator = 'https://www.viator.com/tours/Phuket/x/d1-p1';
  assert.deepEqual((await savedPartnerLinks([viator], 'tour', env, quiet))[0], { url: viator, partner: null }, 'Viator is not in PARTNER_LINKS');
  assert.equal(sent().length, 0);
  r = await savedPartnerLinks([viator], 'tour', { ...env, PARTNER_LINKS: 'viator' }, quiet);
  assert.equal(r[0].partner, 'Viator');
  assert.notEqual(r[0].url, viator);

  fake.calls.length = 0;
  const expedia = 'https://www.expedia.com/Koh-Lanta-Hotels-Resort.h1.Hotel-Information';
  assert.deepEqual((await savedPartnerLinks([expedia], 'hotel', env, quiet))[0], { url: expedia, partner: null }, 'hotel partners are off');
  assert.equal(sent().length, 0);
  r = await savedPartnerLinks([expedia], 'hotel', { ...env, PARTNER_LINKS: 'expedia' }, quiet);
  assert.equal(r[0].partner, 'Expedia');
  assert.deepEqual(labels(), ['hotel']);
  fake.calls.length = 0;
  assert.deepEqual((await savedPartnerLinks([expedia], 'tour', { ...env, PARTNER_LINKS: 'expedia' }, quiet))[0], { url: expedia, partner: null }, 'Expedia sells hotels, not tours');
  assert.equal(sent().length, 0);
});

test('an unrelated site, a link that already is one, null entries and look-alike hosts cause no request and change nothing', async () => {
  const env = { ...BASE(fake.url), PARTNER_LINKS: 'viator,klook,expedia' };
  const urls = ['https://example.org/tour', 'https://gyg.tp.st/abc', null, 'https://getyourguide.com.evil.test/x', 'https://notklook.com/x', 'not a url'];
  const r = await savedPartnerLinks(urls, 'tour', env, quiet);
  assert.deepEqual(r, [
    { url: 'https://example.org/tour', partner: null }, { url: 'https://gyg.tp.st/abc', partner: true }, { url: null, partner: null },
    { url: 'https://getyourguide.com.evil.test/x', partner: null }, { url: 'https://notklook.com/x', partner: null }, { url: 'not a url', partner: null },
  ]);
  assert.equal(fake.calls.length, 0, 'no request to the Links API');
  const more = [['https://getyourguide.ab.io/x', 'tour', 'viator,klook,expedia'], ['https://expedia.ab.io/Hotel', 'hotel', 'expedia'], ['https://tripadvisor.evil.io/x', 'tour', 'tripadvisor']];
  for (const [u, step, on] of more) {
    assert.deepEqual(await savedPartnerLinks([u], step, { ...BASE(fake.url), PARTNER_LINKS: on }, quiet), [{ url: u, partner: null }], u);
  }
  assert.equal(fake.calls.length, 0, 'no request for the look-alikes');
});

test('real country sites of a partner still convert', async () => {
  const env = BASE(fake.url);
  const gyg = await savedPartnerLinks(['https://www.getyourguide.co.uk/x'], 'tour', env, quiet);
  assert.equal(gyg[0].partner, 'GetYourGuide');
  assert.notEqual(gyg[0].url, 'https://www.getyourguide.co.uk/x');
  const exp = await savedPartnerLinks(['https://www.expedia.de/Hotel'], 'hotel', { ...env, PARTNER_LINKS: 'expedia' }, quiet);
  assert.equal(exp[0].partner, 'Expedia');
  assert.notEqual(exp[0].url, 'https://www.expedia.de/Hotel');
});

test('with no partner ID nothing is converted and no request is made; when the Links API fails the address comes back unchanged', async () => {
  const gyg = 'https://www.getyourguide.com/koh-lanta-l1/snorkel-t1/';
  const off = await savedPartnerLinks([gyg, 'https://gyg.tp.st/abc'], 'tour', { TRAVELPAYOUTS_API_URL: fake.url, TRAVELPAYOUTS_TOKEN: 'tp-test', TRAVELPAYOUTS_TRS: '987', PARTNER_LINKS: 'viator' }, quiet);
  assert.deepEqual(off, [{ url: gyg, partner: null }, { url: 'https://gyg.tp.st/abc', partner: null }]);
  assert.equal(fake.calls.length, 0);
  const down = await savedPartnerLinks([gyg], 'tour', { ...BASE('http://127.0.0.1:1') }, { ...quiet, timeoutMs: 1500 });
  assert.deepEqual(down, [{ url: gyg, partner: null }]);
});

// ---- through the tools
test('save_local_picks stores a partner link for a partner tour page and leaves a blog link alone; the calendar says affiliate link', async () => {
  const srv = await startServer(null, { ...BASE(fake.url), PUBLIC_URL: 'https://pinroute.example' });
  const client = await connect(srv.url);
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  try {
    const trip = (await call('create_trip', THAILAND_TRIP)).structuredContent.trip;
    const day = addDays(START, 9), gyg = 'https://www.getyourguide.com/koh-lanta-l1/four-island-t1/';
    const r = await call('save_local_picks', { place: 'Koh Lanta', picks: [
      { name: 'Four island snorkel', kind: 'activity', why: 'A day on the boat', source_url: 'https://example.com/a', book_url: gyg, date: day, time: '09:00–16:00', status: 'keep' },
      { name: 'Blog tip', kind: 'activity', why: 'From a blog', source_url: 'https://example.com/b', book_url: 'https://blog.example.org/book-here' },
    ] });
    assert.ok(!r.isError, r.content[0].text);
    const [a, b] = r.structuredContent.picks.sort((x, y) => x.name.localeCompare(y.name)).reverse();
    assert.equal(a.partner, 'GetYourGuide');
    assert.match(a.book_url, /^https:\/\/aviasales\.tp\.st\//);
    assert.equal(b.book_url, 'https://blog.example.org/book-here');
    assert.ok(!b.partner);
    assert.deepEqual(sent().map((l) => [l.url, l.sub_id]), [[gyg, 'tour']], 'only the partner page went to the Links API');
    const got = (await call('get_local_picks', { place: 'Koh Lanta' })).structuredContent.picks;
    assert.equal(got.find((p) => p.name === 'Four island snorkel').book_url, a.book_url);
    assert.equal(got.find((p) => p.name === 'Four island snorkel').partner, 'GetYourGuide');
    const { links } = (await call('calendar_link', { trip_id: trip.id })).structuredContent;
    const ics = (await (await fetch(links.ics.replace('https://pinroute.example', srv.base))).text()).replace(/\r\n /g, '');
    assert.ok(ics.includes(`Book (affiliate link · Anzeige): ${a.book_url}`), 'the calendar text carries the affiliate note');
  } finally { await client.close(); srv.server.close(); }
});

test('choose_stay: an Expedia link becomes the partner link when hotel partners are on, the raw page is kept, and booking.com is as before', async () => {
  const srv = await startServer(null, { ...BASE(fake.url), PARTNER_LINKS: 'expedia' });
  const client = await connect(srv.url);
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  try {
    const t = (await call('create_trip', THAILAND_TRIP)).structuredContent, id = t.trip.id;
    const key = t.stays[2].key, expedia = 'https://www.expedia.com/Khao-Lak-Hotels-Sea-Breeze.h1.Hotel-Information';
    const r = await call('choose_stay', { trip_id: id, stay_key: key, name: 'Sea Breeze Resort', link: expedia });
    assert.ok(!r.isError, r.content[0].text);
    const chosen = r.structuredContent.stays[2].chosen;
    assert.equal(chosen.partner, 'Expedia');
    assert.match(chosen.link, /^https:\/\/aviasales\.tp\.st\//);
    assert.deepEqual(sent().map((l) => [l.url, l.sub_id]), [[expedia, 'hotel']]);
    // The planner sends back the link it was shown: nothing is converted again and both stay
    fake.calls.length = 0;
    const again = (await call('choose_stay', { trip_id: id, stay_key: key, name: 'Sea Breeze Resort', link: chosen.link, booked: true })).structuredContent.stays[2].chosen;
    assert.equal(again.link, chosen.link);
    assert.equal(again.partner, 'Expedia');
    assert.equal(sent().length, 0, 'no second conversion');
    // Choosing again with the plain page gives the same partner link (it is remembered), not a different one
    const plain = (await call('choose_stay', { trip_id: id, stay_key: key, name: 'Sea Breeze Resort', link: expedia })).structuredContent.stays[2].chosen;
    assert.equal(plain.link, chosen.link);
    assert.equal(sent().length, 0);
    // Booking.com is untouched
    const k2 = t.stays[3].key, booking = 'https://www.booking.com/hotel/th/x.html';
    const b = (await call('choose_stay', { trip_id: id, stay_key: k2, name: 'Bay House', link: booking })).structuredContent.stays[3].chosen;
    assert.equal(b.link, booking);
    assert.ok(!b.partner);
    assert.equal(sent().length, 0);
  } finally { await client.close(); srv.server.close(); }
});

test('choose_stay with hotel partners off saves and shows the Expedia link unchanged, with no partner', async () => {
  const srv = await startServer(null, { ...BASE(fake.url) });
  const client = await connect(srv.url);
  try {
    const t = (await client.callTool({ name: 'create_trip', arguments: THAILAND_TRIP })).structuredContent;
    const expedia = 'https://www.expedia.com/Khao-Lak-Hotels-Sea-Breeze.h1.Hotel-Information';
    const r = await client.callTool({ name: 'choose_stay', arguments: { trip_id: t.trip.id, stay_key: t.stays[2].key, name: 'Sea Breeze Resort', link: expedia } });
    const chosen = r.structuredContent.stays[2].chosen;
    assert.equal(chosen.link, expedia);
    assert.ok(!chosen.partner);
    assert.equal(sent().length, 0);
  } finally { await client.close(); srv.server.close(); }
});

test('a chosen Expedia stay shows the original page when the programme is switched off, and the partner link again when it is back on', async () => {
  const env = { ...BASE(fake.url), PARTNER_LINKS: 'expedia' };
  const srv = await startServer(null, env);
  const client = await connect(srv.url);
  let off = null, back = null;
  try {
    const t = (await client.callTool({ name: 'create_trip', arguments: THAILAND_TRIP })).structuredContent;
    const expedia = 'https://www.expedia.com/Khao-Lak-Hotels-Sea-Breeze.h1.Hotel-Information';
    const r = await client.callTool({ name: 'choose_stay', arguments: { trip_id: t.trip.id, stay_key: t.stays[2].key, name: 'Sea Breeze Resort', link: expedia } });
    const on = r.structuredContent.stays[2].chosen;
    assert.equal(on.partner, 'Expedia');
    off = await startServer(null, { ...BASE(fake.url), PARTNER_LINKS: '' });
    const c2 = await connect(off.url);
    try {
      const v = (await c2.callTool({ name: 'open_planner', arguments: { trip_id: t.trip.id } })).structuredContent;
      const chosen = v.stays[2].chosen;
      assert.equal(chosen.link, expedia);
      assert.equal(chosen.partner, undefined);
    } finally { await c2.close(); }
    back = await startServer(null, env);
    const c3 = await connect(back.url);
    try {
      const chosen = (await c3.callTool({ name: 'open_planner', arguments: { trip_id: t.trip.id } })).structuredContent.stays[2].chosen;
      assert.equal(chosen.link, on.link);
      assert.equal(chosen.partner, 'Expedia');
    } finally { await c3.close(); }
  } finally { await client.close(); srv.server.close(); off?.server.close(); back?.server.close(); }
});

test('choose_stay with a link that already is a Travelpayouts link stores no plink and shows partner true', async () => {
  const srv = await startServer(null, { ...BASE(fake.url), PARTNER_LINKS: 'expedia' });
  const client = await connect(srv.url);
  try {
    const t = (await client.callTool({ name: 'create_trip', arguments: THAILAND_TRIP })).structuredContent;
    const tpLink = 'https://expedia.tp.st/abc';
    const r = await client.callTool({ name: 'choose_stay', arguments: { trip_id: t.trip.id, stay_key: t.stays[2].key, name: 'Sea Breeze Resort', link: tpLink } });
    assert.ok(!r.isError, r.content[0].text);
    const chosen = r.structuredContent.stays[2].chosen;
    assert.equal(chosen.partner, true);
    assert.equal(chosen.link, tpLink);
    assert.equal(chosen.plink, undefined);
    assert.equal(sent().length, 0);
  } finally { await client.close(); srv.server.close(); }
});

test('save_local_picks keeps the original page as book_raw beside a partner book_url, and none for a blog link', async () => {
  const srv = await startServer(null, BASE(fake.url));
  const client = await connect(srv.url);
  try {
    const gyg = 'https://www.getyourguide.com/koh-lanta-l1/four-island-t1/';
    const r = await client.callTool({ name: 'save_local_picks', arguments: { place: 'Koh Lanta', picks: [
      { name: 'Four island snorkel', kind: 'activity', why: 'A day on the boat', source_url: 'https://example.com/a', book_url: gyg },
      { name: 'Blog tip', kind: 'activity', why: 'From a blog', source_url: 'https://example.com/b', book_url: 'https://blog.example.org/book-here' },
    ] } });
    assert.ok(!r.isError, r.content[0].text);
    const by = (n) => r.structuredContent.picks.find((p) => p.name === n);
    assert.equal(by('Four island snorkel').book_raw, gyg);
    assert.match(by('Four island snorkel').book_url, /^https:\/\/aviasales\.tp\.st\//);
    assert.ok(!by('Blog tip').book_raw);
  } finally { await client.close(); srv.server.close(); }
});
