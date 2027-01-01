// "With a suitcase": what a checked bag adds to a fare is counted in once the travellers say they bring one, so fares with
// and without a bag can be compared. Nobody asked for it: everything stays as it was.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, addDays, START } from './helpers.mjs';
import { withBag, dealPP, dealTotal, dealRatio, dealsFor, fareNotes, valuePP, perPerson } from '../src/discover.mjs';
import { sitesMessage, assistantMessage } from '../ui/sources.js';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
let srv, client, browser;
before(async () => {
  let hostJs = '';
  if (chromium) hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  if (chromium) browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client.close(); srv.server.close(); });
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };

const fare = { from: 'BER', to: 'LIS', depart: START, return: addDays(START, 7), price: 240, currency: 'EUR', adults: 2, airline: 'Air', source: 'Kiwi.com', km: 2300 };
const light = { ...fare, id: 'light', bags: 0, bag_price: 70 }, full = { ...fare, id: 'full', price: 320, bags: 1, source: 'eDreams' }, guess = { ...fare, id: 'guess', price: 230, bags: 0, source: 'Expedia' }, open = { ...fare, id: 'open', price: 250, source: 'lastminute.com' };

test('what a suitcase adds: the fare has one, the site\'s price, a rough one, or not stated', () => {
  const at = (x) => { const y = withBag(x, true); return [y.bagSays, dealPP(y), dealTotal(y)]; };
  assert.deepEqual(at(full), ['in', 160, 320]);
  assert.deepEqual(at(light), ['exact', 190, 380]);
  assert.deepEqual(at(guess), ['about', 195, 390]);
  assert.deepEqual(at({ ...guess, km: 9000 }), ['about', 265, 530]);
  assert.deepEqual(at(open), ['open', 205, 410], 'not stated: a rough one counts, or it would look cheapest');
  assert.deepEqual(at({ ...light, bag_price: 0 }), ['in', 120, 240]);
  assert.deepEqual(at({ ...guess, currency: 'ZZZ' }), [null, 115, 230], 'no rate, no made-up amount');
  assert.equal(perPerson(withBag({ ...guess, currency: 'ZZZ' }, true)), 'per person');
  assert.equal(withBag({ ...guess, currency: 'JPY', price: 40000 }, true).bag % 100, 0, 'a rough amount is a round one');
  assert.equal(perPerson(withBag(light, true)), 'per person with a suitcase');
  assert.equal(dealRatio(withBag(light, true)), dealRatio(light), 'the usual price is one without a bag');
  // Counted once however often it is worked out, and gone when it is not wanted any more
  assert.equal(dealPP(withBag(withBag(light, true), true)), 190);
  assert.deepEqual(withBag(withBag(light, true), null), light);
});

test('not said, a fare is as before; cabin bags only, a missing bag counts for nothing', () => {
  const words = (x) => fareNotes({ id: 'pt' }, x, '').map(([, t]) => t).join('; ');
  assert.match(words(light), /No checked bag included/);
  assert.equal(valuePP(light), 180);
  const cabin = withBag(light, false);
  assert.doesNotMatch(words(cabin), /bag|suitcase/i);
  assert.equal(valuePP(cabin), 120);
  assert.match(words(withBag(light, true)), /^€70 of it for the suitcase, €120 without/);
  assert.match(words(withBag(guess, true)), /^About €80 of it for the suitcase, €115 without/);
  assert.match(words(withBag(open, true)), /^Bags not stated: about €80 of it for the suitcase, €125 without/);
  assert.match(words(withBag({ ...guess, currency: 'ZZZ' }, true)), /No checked bag included/);
});

test('with a suitcase the fare that includes one wins', () => {
  const d = { from: START, until: addDays(START, 20), minNights: 5, maxNights: 9 }, ids = (suitcase) => dealsFor([light, full, guess, open], { ...d, suitcase }).map((x) => x.id);
  assert.deepEqual(ids(undefined), ['guess', 'light', 'open', 'full']);
  assert.deepEqual(ids(true), ['full', 'light', 'guess', 'open']);
});

const draft = async (extra = {}) => {
  await call('plan_new_trip', { reset: true, country: 'Portugal', compare: ['Portugal'], home_airports: ['BER'], free_from: START, free_until: addDays(START, 20), min_nights: 5, max_nights: 9, adults: 2, step: 'flights', ...extra });
  const pick = ({ id, km, ...x }) => x;
  return call('save_flight_deals', { country: 'Portugal', deals: [light, full, guess, open].map(pick) });
};

test('the draft keeps the answer, the replies count the suitcase in, and a trip started from the fare says what it adds', async () => {
  const r = await draft({ suitcase: true });
  assert.match(r.content[0].text, /€190 pp with a suitcase \(€380 for 2\)/);
  const p = await call('plan_new_trip', {});
  assert.match(p.content[0].text, /each with a suitcase to check in/);
  assert.match(p.content[0].text, /Best fare for Portugal: €160 pp with a suitcase \(€320 for 2\)/);
  assert.equal(p.structuredContent.draft.suitcase, true);
  const list = Object.values(p.structuredContent.deals)[0], deal = list.find((x) => x.bagSays === 'exact');
  assert.equal(deal.price, 240, 'the site\'s price stays what it is');
  const t = await call('start_trip_from_flight', { deal_id: deal.id });
  assert.match(t.content[0].text, /a suitcase adds €70 a person, not counted in the trip's cost/);
  assert.equal(t.structuredContent.trip.ticket.price, 240);
  await call('delete_trip', { trip_id: t.structuredContent.trip.id });
  assert.equal((await call('plan_new_trip', { suitcase: false })).structuredContent.draft.suitcase, false);
  assert.equal((await call('plan_new_trip', { reset: true })).structuredContent.draft.suitcase, null, 'asked again for the next trip');
});

test('the search asks for the price of a bag only with a suitcase', () => {
  const dr = { from: START, until: addDays(START, 20), minNights: 5, maxNights: 9, adults: 2, children: [] }, of = { countries: [{ id: 'pt', name: 'Portugal', airports: ['LIS'], pairs: [[START, addDays(START, 7)]] }], homes: ['BER'] };
  for (const ask of [(d) => assistantMessage(d, of), (d) => sitesMessage({ ...d, sites: ['kiwi'] }, of)]) {
    assert.match(ask({ ...dr, suitcase: true }), /bag_price/);
    assert.doesNotMatch(ask(dr), /bag_price/);
  }
});

test('Refine has the choice; the cards, their order and the best deal follow at once', { skip: !chromium && 'Playwright is not installed' }, async () => {
  await draft();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }), errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${srv.base}/__host`);
  await page.evaluate((u) => window.startHost(u, {}, 'light', { inline: [390, 420], full: [390, 844], tool: 'plan_new_trip' }), srv.url);
  const f = page.frameLocator('iframe').first();
  await f.locator('#app[data-screen]').waitFor();
  await f.getByRole('button', { name: /^Open (planner|Got a Plan)$/ }).click().catch(() => {});
  const first = f.locator('.fare-card').first();
  await first.waitFor();
  assert.doesNotMatch(await f.locator('.results').textContent(), /suitcase/i, 'nothing about it until it is asked for');
  await f.locator('.refine-btn').click();
  const group = f.getByRole('group', { name: 'Suitcase to check in' });
  await group.getByRole('button', { name: 'One each' }).click();
  await f.locator('.fare-card', { hasText: 'per person with a suitcase · €320 for 2' }).first().waitFor();
  assert.equal(await group.getByRole('button', { name: 'One each' }).getAttribute('aria-pressed'), 'true');
  assert.match(await first.textContent(), /eDreams.*1 checked bag each/s);
  assert.match(await f.locator('.fc-win').textContent(), /eDreams/);
  assert.match(await f.locator('.refine-btn').textContent(), /Refine · 1/);
  assert.equal(await f.getByText('125', { exact: true }).count(), 0, 'the calendar counts it too');
  const sites = await f.locator('.sc-row').allTextContents();
  assert.match(sites[0], /eDreams.*€30 less.*€160/);
  assert.match(sites.at(-1), /lastminute.com.*€205/);
  assert.match(await f.locator('.fare-card', { hasText: 'lastminute.com' }).textContent(), /Bags not stated: about €80 of it for the suitcase, €125 without/);
  if (process.env.SHOTS) {
    await f.locator('.site-cmp').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env.SHOTS}/suitcase.png` });
    await first.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await page.screenshot({ path: `${process.env.SHOTS}/suitcase-cards.png` });
  }
  await group.getByRole('button', { name: 'No' }).click();
  await f.locator('.fc-win', { hasText: 'Expedia' }).waitFor();
  assert.deepEqual(errors, []);
  await page.close();
});
