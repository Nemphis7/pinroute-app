// A one-place trip in the planner: a weekend trip started from a fare needs no route to plan, a longer one gets a
// "Just Lisbon" button that settles it, and a single-stop route option can be kept. A train hop reads "Train" in
// the route preview. Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, addDays, START } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, page;
const frame = () => page.frameLocator('#planner');
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); if (r.isError) throw new Error(r.content[0].text); return r.structuredContent; };
const LIS = { place: 'Lisbon', airport: 'LIS', lat: 38.7223, lon: -9.1393 };
const SINTRA = { place: 'Sintra', airport: 'LIS', lat: 38.8029, lon: -9.3817 };

async function open(tripId) {
  await page.evaluate(([u, id]) => { document.querySelector('#planner')?.remove(); return window.startHost(u, { trip_id: id }, 'light', { inline: [1100, 600], full: [1100, 800] }); }, [srv.url, tripId]);
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('#app[data-layout="app"]').waitFor();
}
// A trip from a fare, as the planner starts one
async function fromFare(nights) {
  await call('plan_new_trip', { reset: true, country: 'Portugal', adults: 2, home_airports: ['MUC'] });
  const d = (await call('save_flight_deals', { country: 'Portugal', deals: [{ from: 'MUC', to: 'LIS', depart: addDays(START, 30), return: addDays(START, 30 + nights), price: 580, currency: 'EUR', adults: 2, airline: 'TAP Portugal', source: 'Kiwi.com', stops: 0 }] })).deals[0];
  return (await call('start_trip_from_flight', { deal_id: d.id })).trip.id;
}

before(async () => {
  if (!chromium) return;
  const hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`${srv.base}/__host`);
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

// The stop's page, opened from the trip's
const toStop = async (place) => { await frame().locator('.row.stop', { hasText: place }).first().click(); await frame().getByText('Where to stay').first().waitFor(); };

test('a weekend in one city has no route to plan: its hotel and days come first', { skip }, async () => {
  await open(await fromFare(2));
  assert.equal(await frame().locator('.callout').count(), 0, 'no "route options" callout');
  assert.equal(await frame().locator('.routes-head').count(), 0, 'no route picker');
  assert.equal(await frame().locator('.pday').count(), 3, 'its three days are there');
  await toStop('Lisbon');
  assert.doesNotMatch(await frame().locator('.pring').textContent(), /Route to plan/);
});

test('a week in one city offers "Just Lisbon", and one tap settles the route', { skip }, async () => {
  await open(await fromFare(7));
  // an unrouted trip opens on the map, which has the one-tap answer too
  await frame().locator('#app[data-build="true"]').waitFor();
  await frame().locator('#stay-put').click();
  await frame().locator('.pday').first().waitFor();
  assert.equal(await frame().locator('.callout').count(), 0);
  await toStop('Lisbon');
});

test('route options saved while the untouched map is open take its place', { skip }, async () => {
  const id = await fromFare(7);
  await open(id);
  await frame().locator('#app[data-build="true"]').waitFor();
  await call('suggest_routes', { trip_id: id, options: [
    { name: 'One base', stops: [{ ...LIS, nights: 7 }] },
    { name: 'A night in Sintra', stops: [{ ...LIS, nights: 3 }, { ...SINTRA, nights: 4 }, { ...LIS, nights: 0 }] }] });
  await frame().locator('body').evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await frame().getByRole('button', { name: /A night in Sintra/ }).first().waitFor();
  assert.equal(await frame().locator('#app').getAttribute('data-build'), 'false');
});

test('a one-stop option can be kept, and a train hop reads Train in the preview', { skip }, async () => {
  const id = await fromFare(7);
  await call('suggest_routes', { trip_id: id, options: [
    { name: 'One base', stops: [{ ...LIS, nights: 7 }] },
    { name: 'A night in Sintra', stops: [{ ...LIS, nights: 3 }, { ...SINTRA, nights: 4 }, { ...LIS, nights: 0 }] }] });
  await open(id);
  await frame().getByRole('button', { name: /A night in Sintra/ }).first().click();
  assert.match(await frame().locator('.opt-stops').textContent(), /Train/);
  assert.doesNotMatch(await frame().locator('.opt-stops').textContent(), /Drive/);
  await frame().getByRole('button', { name: /One base/ }).first().click();
  await frame().getByRole('button', { name: 'Keep this route' }).click();
  await toStop('Lisbon');
});

test('a trip from home by train has its two train legs listed, and opens on the first place to stay from the card', { skip }, async () => {
  const MUC = { place: 'Munich', nights: 0, lat: 48.1351, lon: 11.582 };
  const t = await call('create_trip', { name: 'Vienna weekend', start: START, adults: 2, stops: [MUC, { place: 'Vienna', nights: 2, airport: 'VIE', lat: 48.2082, lon: 16.3738 }, MUC] });
  await open(t.trip.id);
  assert.deepEqual(await frame().locator('.row.leg .main > span:first-child').allTextContents(), ['Train to Vienna', 'Train to Munich']);
  await frame().getByRole('button', { name: 'Back to chat' }).click();
  await frame().locator('button.next', { hasText: 'Vienna' }).click();
  assert.equal(await frame().locator('.stop-hero h2').textContent(), 'Vienna');
  await frame().getByText('Things to do in Vienna').first().waitFor();
});

test('a weekend flight search is one line once fares are in, and Edit search opens the whole card', { skip }, async () => {
  await call('plan_new_trip', { reset: true, adults: 2, home_airports: ['MUC'], free_from: addDays(START, 20), free_until: addDays(START, 40), min_nights: 2, max_nights: 3, compare: ['Portugal'], step: 'flights' });
  await call('save_flight_deals', { country: 'Portugal', deals: [{ from: 'MUC', to: 'LIS', depart: addDays(START, 20), return: addDays(START, 22), price: 579, currency: 'EUR', adults: 2, airline: 'TAP Portugal', source: 'Kiwi.com', stops: 0 }] });
  await page.evaluate(([u]) => { document.querySelector('#planner')?.remove(); return window.startHost(u, {}, 'light', { inline: [760, 420], full: [1100, 900], tool: 'plan_new_trip' }); }, [srv.url]);
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('.fsearch.fs-sum').waitFor();
  assert.equal(await frame().locator('.fs-go').count(), 0);
  await frame().getByRole('button', { name: 'Edit search' }).click();
  await frame().locator('.fs-go').waitFor();
});

test('a short trip to one place has no "Redo route planning" entry, from a fare or made in the chat; a week keeps it', { skip }, async () => {
  await open(await fromFare(3));
  await frame().locator('#build-open').waitFor();
  assert.equal(await frame().locator('#redo-open').count(), 0, 'from a fare');
  const chat = await call('create_trip', { name: 'Lisbon weekend', start: addDays(START, 20), adults: 2, stops: [{ ...LIS, nights: 3 }] });
  await open(chat.trip.id);
  await frame().locator('#build-open').waitFor();
  assert.equal(await frame().locator('#redo-open').count(), 0, 'made in the chat');
  const week = await call('create_trip', { name: 'Lisbon week', start: addDays(START, 20), adults: 2, stops: [{ ...LIS, nights: 7 }] });
  await open(week.trip.id);
  await frame().locator('#redo-open').waitFor();
});

test('a flight picked days ago says how old its price is, and one button asks Claude to check it', { skip }, async () => {
  const id = await fromFare(3);
  await open(id);
  const leg = (await call('open_planner', { trip_id: id })).legs.find((l) => l.kind === 'out');
  await frame().locator(`.row[data-leg="${leg.key}"]`).click();
  await frame().locator('.ticket').first().waitFor();
  assert.equal(await frame().locator('.fare-age').count(), 0, 'found today: nothing to say');
  // the same trip six days later
  const first = page;
  page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  try {
    await page.addInitScript(() => { const now = Date.now; Date.now = () => now() + 6 * 864e5; });
    await page.goto(`${srv.base}/__host`);
    await open(id);
    await frame().locator(`.row[data-leg="${leg.key}"]`).click();
    const note = frame().locator('.fare-age');
    await note.waitFor();
    assert.match(await note.textContent(), /This price is from 6 days ago, on Kiwi\.com\. Fares change, so check it before you book\./);
    await note.getByRole('button', { name: 'Check the price again' }).click();
    await frame().getByRole('button', { name: 'Your assistant is checking…' }).waitFor();
    const msg = await page.evaluate(() => window.__messages.at(-1).content[0].text);
    assert.match(msg, /Check the price of the return flights .* MUC → LIS on .* I saved it 6 days ago at €580 for everyone on Kiwi\.com/);
    assert.match(msg, /save_flight_deals \(country "Portugal", adults 2\), then set_trip_fare/);
    // a night more: the fare's dates are no longer the trip's, so there is nothing to check on them
    await call('set_nights', { trip_id: id, stop: 0, nights: 4 });
    await note.waitFor({ state: 'detached', timeout: 40000 });
  } finally { await page.close(); page = first; }
});

test('a tour left on another day of its stay: the changes list moves it back in one tap, and its card can keep the day', { skip }, async () => {
  const PORTO = { place: 'Porto', airport: 'OPO', lat: 41.1496, lon: -8.6109 };
  const t = await call('create_trip', { name: 'Lisbon and Porto', start: addDays(START, 20), adults: 2, stops: [{ ...LIS, nights: 2 }, { ...PORTO, nights: 4 }] });
  const id = t.trip.id, day3 = addDays(START, 24);
  const shortDay = (iso) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
  await call('save_activity', { trip_id: id, place: 'Porto', name: 'Douro boat', date: day3 });
  await call('save_activity', { trip_id: id, place: 'Porto', name: 'Port cellar', date: day3 });
  await call('set_nights', { trip_id: id, stop: 0, nights: 3 });
  await open(id);
  const box = frame().locator('.changes');
  assert.match(await box.locator('.ch-t').textContent(), /2 changes to sort.*these are on another day of the stay/);
  assert.equal(await box.locator('.ch-all').count(), 0, 'no "Keep all": moving a tour is not keeping it');
  assert.match(await box.locator('.ch-row', { hasText: 'Douro boat' }).textContent(), /Was day 3 of the stay · now day 2/);
  await box.locator('.ch-row', { hasText: 'Douro boat' }).getByRole('button', { name: `Move to ${shortDay(addDays(day3, 1))}` }).click();
  await box.locator('.ch-row', { hasText: 'Douro boat' }).waitFor({ state: 'detached' });
  await box.locator('.ch-row', { hasText: 'Port cellar' }).locator('.ch-open').click();
  await frame().locator('.pick.k-activity', { hasText: 'Port cellar' }).getByRole('button', { name: `Keep ${shortDay(day3)}` }).click();
  await box.waitFor({ state: 'detached' });
  const v = await call('open_planner', { trip_id: id });
  assert.deepEqual(v.outings.map((a) => [a.name, a.date, a.shifted]), [['Port cellar', day3, null], ['Douro boat', addDays(day3, 1), null]]);
});
