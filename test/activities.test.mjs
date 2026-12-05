// Tours and activities: Amadeus Travel Builder's activity search, against a stand-in that answers the way Amadeus's
// guide shows, with GetYourGuide and Klook booking links made into Travelpayouts partner links.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, THAILAND_TRIP } from './helpers.mjs';
import { fakeTravelpayouts } from './fake-travelpayouts.mjs';
import { fakeAmadeus, product } from './fake-amadeus.mjs';
import * as acts from '../src/providers/activities.mjs';
import * as tp from '../src/providers/travelpayouts.mjs';

let am, fake, srv, client;
before(async () => {
  am = await fakeAmadeus();
  fake = await fakeTravelpayouts();
  srv = await startServer(null, {
    AMADEUS_ENABLED: 'on', AMADEUS_API_KEY: 'am-test', AMADEUS_GATEWAY_URL: am.url, ACTIVITY_LIMIT_PER_DAY: '5',
    TRAVELPAYOUTS_API_URL: fake.url, TRAVELPAYOUTS_TOKEN: 'tp-test', TRAVELPAYOUTS_MARKER: '123456', TRAVELPAYOUTS_TRS: '987', TOUR_PARTNER_LINKS: 'viator',
  });
  client = await connect(srv.url);
});
after(async () => { await client.close(); srv.server.close(); fake.close(); am.close(); });
const call = async (name, args = {}) => client.callTool({ name, arguments: args });

test('maps a product: plain-text teaser without the supplier HTML, the first photo by order, productId as identity', () => {
  const a = acts.mapProduct(product(1));
  assert.equal(a.id, 57214961);
  assert.equal(a.summary, 'Experience authentic culture & food.');
  assert.equal(a.image, 'https://img.test/1-a.jpg');
  assert.deepEqual([a.priceFrom, a.currency, a.perPerson, a.rating, a.reviews, a.duration], [41, 'EUR', true, 4.7, 475, '3 hours']);
  assert.equal(acts.plainText('a/nb'), 'a b', 'list items joined by a literal /n');
  assert.ok(acts.plainText('word '.repeat(100), 50).length <= 51);
});

test('finds the top activities at a trip stop by its coordinates, with partner links to GetYourGuide, Klook and Viator', async () => {
  const t = (await call('create_trip', THAILAND_TRIP)).structuredContent.trip;
  const r = await call('find_activities', { trip_id: t.id, stop: 5, limit: 3 });
  assert.equal(r.isError, undefined, r.content[0].text);
  const s = r.structuredContent;
  assert.equal(s.place, 'Koh Lanta');
  const req = am.calls.at(-1);
  assert.equal(req.method, 'POST', 'a trip stop brings its day and the kind of traveller, so recommendations are used');
  assert.equal(req.key, 'am-test');
  const f = req.body.recommendationFilters;
  assert.ok(f.geoLocation.latitude && f.geoLocation.longitude && f.radius === 15);
  assert.equal(f.travelerType, 'couple');
  assert.match(f.travelDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(s.activities.length, 3);
  for (const a of s.activities) {
    assert.deepEqual(a.links.map((l) => l.site), ['GetYourGuide', 'Klook', 'Viator'], 'Amadeus\'s own link is left out once partner links are on');
    assert.ok(a.links.every((l) => l.url.startsWith('https://aviasales.tp.st/')), 'made into partner links');
    assert.equal(a.bookingUrl, undefined);
  }
  assert.deepEqual(s.more.map((l) => l.site), ['GetYourGuide', 'Klook', 'Viator']);
  const sent = fake.calls.filter((c) => c.path === '/links/v1/create').flatMap((c) => c.body.links.map((l) => l.url));
  assert.ok(sent.includes(acts.gygSearch('Tour 30 Koh Lanta')) && sent.includes(acts.klookSearch('Koh Lanta')));
  assert.match(r.content[0].text, /1\. Tour 30, from €70 pp, 4\.7★ \(475 reviews\), 3 hours/);
});

test('a city by name gets the top activities; filters switch to recommendations; duplicates and products without an id are dropped', async () => {
  let r = await call('find_activities', { place: 'Chiang Mai', limit: 5 });
  const top = am.calls.at(-1);
  assert.equal(top.path, '/recommendation/v1/top-activities');
  assert.deepEqual([top.query.cityName, top.query.maxRecommendations, top.query.currency], ['Chiang Mai', '5', 'EUR']);
  const ids = r.structuredContent.activities.map((a) => a.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(r.structuredContent.activities.every((a) => a.title));

  r = await call('find_activities', { place: 'Chiang Mai', interests: ['street food'], max_price: 80, traveller_type: 'family', limit: 12 });
  const rec = am.calls.at(-1).body;
  assert.deepEqual([rec.maxRecommendations, rec.recommendationFilters.city, rec.recommendationFilters.interests, rec.recommendationFilters.maxPrice, rec.recommendationFilters.travelerType],
    [12, 'Chiang Mai', ['street food'], 80, 'family']);
  assert.equal(r.structuredContent.activities.length, 12);

  r = await call('find_activities', { place: 'Chiang Mai', interests: ['nothing'] });
  assert.match(r.content[0].text, /found no tours or activities in Chiang Mai with those filters/);
});

test('an unknown place, a missing place and the daily limit answer plainly', async () => {
  let r = await call('find_activities', { place: 'Atlantis' });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /no tours or activities for Atlantis/);
  r = await call('find_activities', {});
  assert.match(r.content[0].text, /Give a place/);
  for (let i = 0; i < 3; i++) await call('find_activities', { place: 'Hanoi' });
  r = await call('find_activities', { place: 'Hanoi' });
  assert.match(r.content[0].text, /today's 5 activity searches/);
});

test('a GetYourGuide or Klook link the Links API can\'t convert stays a plain link, never an Aviasales-style marker=', async () => {
  tp._forget();
  const env = { TRAVELPAYOUTS_TOKEN: 't', TRAVELPAYOUTS_MARKER: '1', TRAVELPAYOUTS_TRS: '2' };
  const fetchImpl = async (url, opts) => {
    const { links } = JSON.parse(opts.body);
    return new Response(JSON.stringify({ result: { links: links.map((l) => (l.url.includes('klook') ? { url: l.url, code: 'brand_not_connected' } : { url: l.url, code: 'success', partner_url: 'https://gyg.tp.st/x' })) } }), { status: 200 });
  };
  const lines = [];
  const out = await tp.partnerLinks([acts.gygSearch('Rome'), acts.klookSearch('Rome')], { env, fetchImpl, fallback: 'plain', log: (l) => lines.push(l) });
  assert.deepEqual(out, ['https://gyg.tp.st/x', acts.klookSearch('Rome')]);
  assert.match(lines[0], /fell back to plain links/);
});

test('saves an activity as a local pick with its booking link and price', async () => {
  const r = await call('save_local_picks', { place: 'Koh Lanta', picks: [{ name: 'Four Islands snorkel trip', kind: 'activity', why: 'Most booked day trip from Lanta.', source_url: 'https://gyg.tp.st/x', book_url: 'https://gyg.tp.st/x', price_from: 35, currency: 'EUR' }] });
  const p = r.structuredContent.picks.find((x) => x.name === 'Four Islands snorkel trip');
  assert.deepEqual([p.book_url, p.price_from, p.currency], ['https://gyg.tp.st/x', 35, 'EUR']);
});

test('with Amadeus switched off, even with a key set, nothing calls Amadeus and the tool gives search links only', async () => {
  const s2 = await startServer(null, { AMADEUS_ENABLED: '', AMADEUS_API_KEY: 'am-test', AMADEUS_GATEWAY_URL: am.url });
  const c2 = await connect(s2.url);
  const { tools } = await c2.listTools();
  const t = tools.find((x) => x.name === 'find_activities');
  assert.ok(t);
  assert.ok(!/amadeus/i.test(t.description), 'the description does not name Amadeus');
  const before = am.calls.length;
  const r = await c2.callTool({ name: 'find_activities', arguments: { place: 'Chiang Mai' } });
  assert.equal(am.calls.length, before, 'no call reached Amadeus');
  assert.deepEqual(r.structuredContent.activities, []);
  assert.deepEqual(r.structuredContent.more.map((l) => l.site), ['GetYourGuide', 'Klook']);
  assert.ok(!/amadeus/i.test(JSON.stringify(r)));
  await c2.close(); s2.server.close();
});

test('with Amadeus off the daily limit still covers the search links', async () => {
  const s3 = await startServer(null, { AMADEUS_ENABLED: '', ACTIVITY_LIMIT_PER_DAY: '2' });
  const c3 = await connect(s3.url);
  await c3.callTool({ name: 'find_activities', arguments: { place: 'Hoi An' } });
  await c3.callTool({ name: 'find_activities', arguments: { place: 'Hue' } });
  assert.equal((await c3.callTool({ name: 'find_activities', arguments: { place: 'Hanoi' } })).isError, true);
  // a stop of the traveller's own trip is not counted: the planner asks each time a stop opens, so the links never run out
  const id = (await c3.callTool({ name: 'create_trip', arguments: THAILAND_TRIP })).structuredContent.trip.id;
  for (let i = 0; i < 4; i++) {
    const r = await c3.callTool({ name: 'find_activities', arguments: { trip_id: id, stop: i % 2, limit: 1 } });
    assert.equal(r.isError, undefined);
    assert.deepEqual(r.structuredContent.more.map((l) => l.site), ['GetYourGuide', 'Klook']);
  }
  await c3.close(); s3.server.close();
});

test('Viator shows only as a partner link: without a partner ID, or when the Links API leaves it plain, it is left out', async () => {
  const list = [{ title: 'Street food tour', bookingUrl: 'https://amadeus.test/x' }];
  const plain = await acts.withBookingLinks(list, 'Hoi An', { env: {} });
  assert.deepEqual(plain.activities[0].links.map((l) => l.site), ['GetYourGuide', 'Klook', 'Amadeus']);
  assert.deepEqual(plain.more.map((l) => l.site), ['GetYourGuide', 'Klook']);
  // Travelpayouts converts GetYourGuide and Klook but not Viator (its programme is not connected yet)
  const fetchImpl = async (_url, init) => ({ ok: true, json: async () => ({ result: { links: JSON.parse(init.body).links.map((l) => (/viator/.test(l.url)
    ? { url: l.url, code: 'failure' } : { url: l.url, code: 'success', partner_url: `https://tp.test/${encodeURIComponent(l.url)}` })) } }) });
  tp._forget();
  const env = { TRAVELPAYOUTS_TOKEN: 't', TRAVELPAYOUTS_MARKER: '1', TRAVELPAYOUTS_TRS: '2', TOUR_PARTNER_LINKS: 'viator' };
  const off = await acts.withBookingLinks(list, 'Hoi An', { env: { ...env, TOUR_PARTNER_LINKS: '' }, fetchImpl, log: () => {} });
  assert.deepEqual(off.activities[0].links.map((l) => l.site), ['GetYourGuide', 'Klook'], 'Viator is off until TOUR_PARTNER_LINKS names it');
  tp._forget();
  const part = await acts.withBookingLinks(list, 'Hoi An', { env, fetchImpl, log: () => {} });
  assert.deepEqual(part.activities[0].links.map((l) => l.site), ['GetYourGuide', 'Klook']);
  assert.deepEqual(part.more.map((l) => l.site), ['GetYourGuide', 'Klook']);
  assert.match(acts.viatorSearch('Hoi An food'), /^https:\/\/www\.viator\.com\/searchResults\/all\?text=Hoi%20An%20food$/);
});
