// What strangers ran into on the way from the start screen to a route (the walk of 26 December 2026), on a phone unless
// said otherwise. Each test sets up its own trip or draft; what the assistant would save is saved by the test.
// Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, addDays, START } from './helpers.mjs';
import { destById } from '../src/discover.mjs';

const Y = new Date().getUTCFullYear() + 1; // next year: always ahead of the server's clock
let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, page;
const frame = () => page.frameLocator('#planner');
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); if (r.isError) throw new Error(r.content[0].text); return r.structuredContent; };
const messages = () => page.evaluate(() => window.__messages.map((m) => m.content[0].text));
const tool = (name, args) => page.evaluate(([n, a]) => window.__client.callTool({ name: n, arguments: a }), [name, args]);
const trips = async () => (await call('list_trips')).trips;
const fresh = () => call('delete_my_data', { confirm: true });
const PHONE = [390, 844], DESK = [1280, 900];

async function openHost(tool, args = {}, size = PHONE) {
  await page?.close();
  page = await browser.newPage({ viewport: { width: size[0], height: size[1] } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, a, o]) => window.startHost(u, a, 'light', o), [srv.url, args, { inline: [Math.min(size[0], 760), 700], full: size, tool }]);
  await frame().locator('#app[data-screen]').waitFor();
}
const openHome = async (size) => { await openHost('open_planner', {}, size); await frame().getByRole('button', { name: 'Open Got a Plan' }).click(); await frame().locator('.home').waitFor(); };
const openTrip = async (id, size) => { await openHost('open_planner', { trip_id: id }, size); await frame().getByRole('button', { name: 'Open planner' }).click(); await frame().locator('#app[data-layout="app"]').waitFor(); };
const say = async (words) => { await frame().locator('#start-words').fill(words); await frame().locator('#start-go').click(); };

before(async () => {
  if (!chromium) return;
  const hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

test('must-sees asked for on the start screen: the answer shows on the step that is open, and the trip the assistant makes opens', { skip }, async () => {
  await fresh();
  await call('show_answer', { key: 'new|start', answer: 'An answer about an older trip.' });
  await openHome();
  await say('What are the must-see places in Portugal?');
  await frame().locator('#days-first').waitFor();
  await page.waitForFunction(() => window.__messages.length > 0);
  await frame().locator('.note.busy', { hasText: 'Your assistant is setting up your trip' }).waitFor();
  assert.equal(await frame().locator('.answer').count(), 0, 'an answer from an earlier trip stays away');
  await call('show_answer', { key: 'new|start', answer: 'Lisbon, Porto and Sintra are the ones not to miss.' });
  await frame().locator('.answer', { hasText: 'Lisbon, Porto and Sintra' }).waitFor({ timeout: 20000 });
  assert.ok(await frame().locator('#days-first').count(), 'the step itself stays');
  const { trip } = await call('start_trip_without_flights', { country: 'Portugal' });
  await frame().locator('#app[data-screen="trip"]').waitFor({ timeout: 20000 });
  assert.equal(await page.evaluate(() => document.querySelector('#planner').contentWindow.__pinroute.view.trip.id), trip.id);
  // Back shows the new-trip screen and stays there: the trip does not open over and over
  await frame().getByRole('button', { name: 'Back', exact: true }).click();
  await frame().locator('#app[data-screen="new"]').waitFor();
  await page.waitForTimeout(16500);
  assert.equal(await frame().locator('#app').getAttribute('data-screen'), 'new');
});

test('"Plan the days first" right after the assistant made the trip opens that trip, not a second one', { skip }, async () => {
  await fresh();
  await openHome();
  await say('What are the must-see places in Portugal?');
  await frame().locator('#days-first').waitFor();
  const { trip } = await call('start_trip_without_flights', { country: 'Portugal' });
  await frame().locator('#days-first').click();
  await frame().locator('#app[data-screen="trip"]').waitFor();
  assert.deepEqual((await trips()).map((t) => t.id), [trip.id]);
});

test('other words on Home ask before they replace a new trip with fares saved for it; Keep leaves both as they are', { skip }, async () => {
  await fresh();
  const from = addDays(START, 30), words = 'A week in Morocco in October';
  await call('plan_new_trip', { reset: true, country: 'Japan', free_from: from, free_until: addDays(from, 29), min_nights: 13, max_nights: 16, home_airports: ['DUB'], budget: 6000 });
  await call('save_flight_deals', { country: 'Japan', deals: [{ from: 'DUB', to: 'HND', depart: from, return: addDays(from, 14), price: 1560, currency: 'EUR', airline: 'KLM', source: 'Kiwi.com' }] });
  await openHome();
  await say(words);
  const dlg = frame().getByRole('dialog', { name: 'Replace your Japan plan?' });
  await dlg.waitFor();
  assert.match(await dlg.textContent(), /The dates, countries, airports, wishes and fares saved for it go\. Your trips are not touched\./);
  await dlg.getByRole('button', { name: 'Keep' }).click();
  await dlg.waitFor({ state: 'detached' });
  assert.equal(await frame().locator('#start-words').inputValue(), words, 'the words are still there');
  assert.equal(await frame().locator('body').evaluate(() => document.activeElement.id), 'start-go', 'and the focus is back on the button');
  assert.equal(await frame().locator('#start-go').getAttribute('aria-disabled'), null, 'ready for the next press');
  let now = await call('plan_new_trip');
  assert.deepEqual([destById(now.draft.country).name, now.draft.homes, now.deals[now.draft.country].length], ['Japan', ['DUB'], 1]);
  await frame().locator('#start-go').click();
  await dlg.getByRole('button', { name: 'Replace' }).click();
  await frame().locator('#app[data-screen="new"]').waitFor();
  now = await call('plan_new_trip');
  assert.equal(destById(now.draft.country).name, 'Morocco');
  // An empty box again next time, and nothing to ask about on a new trip that holds nothing yet
  await call('plan_new_trip', { reset: true, way: 'prompt' });
  await frame().getByRole('button', { name: 'Home' }).click();
  await frame().locator('.home').waitFor();
  assert.equal(await frame().locator('#start-words').inputValue(), '');
  await say('Ten days in Peru in June');
  await frame().locator('#app[data-screen="new"]').waitFor();
  assert.equal(destById((await call('plan_new_trip')).draft.country).name, 'Peru');
});

test('a new trip only looked at is not one in progress, and fares found for it are asked about before starting over', { skip }, async () => {
  await fresh();
  // "Plan a new trip" on the chat card, and back Home: still the welcome screen, nothing half begun and no empty list
  await openHost('open_planner');
  await frame().getByRole('button', { name: 'Plan a new trip' }).click();
  await frame().locator('#app[data-screen="new"]').waitFor();
  await openHome();
  await frame().getByRole('heading', { name: 'How it works' }).waitFor();
  await frame().getByRole('button', { name: /^Plan a trip to / }).first().waitFor();
  assert.equal(await frame().locator('.resume').count(), 0);
  assert.equal(await frame().getByRole('heading', { name: 'Your trips' }).count(), 0);
  assert.match((await client.callTool({ name: 'open_planner', arguments: {} })).content[0].text, /No new-trip draft yet/);
  // Fares alone, before any country is settled: that is a trip under way, and new words ask before they replace it
  const from = addDays(START, 30);
  await call('save_flight_deals', { country: 'Peru', deals: [{ from: 'DUB', to: 'LIM', depart: from, return: addDays(from, 14), price: 1980, currency: 'EUR', airline: 'KLM', source: 'Kiwi.com' }] });
  await openHome();
  await frame().locator('.resume', { hasText: '1 fare saved' }).waitFor();
  assert.equal(await frame().getByRole('heading', { name: 'Your trips' }).count(), 0, 'no heading over nothing');
  await say('Ten days in Morocco in June');
  await frame().getByRole('dialog', { name: 'Replace your new trip in progress?' }).waitFor();
  assert.equal(Object.values((await call('plan_new_trip')).deals).flat().length, 1, 'nothing is replaced before the answer');
});

test('a trip just made leaves nothing to ask about, and a second Enter does not start twice', { skip }, async () => {
  await fresh();
  const from = addDays(START, 30);
  await call('plan_new_trip', { reset: true, country: 'Japan', free_from: from, free_until: addDays(from, 29), min_nights: 13, max_nights: 16, home_airports: ['DUB'] });
  const { deals } = await call('save_flight_deals', { country: 'Japan', deals: [{ from: 'DUB', to: 'HND', depart: from, return: addDays(from, 14), price: 1560, currency: 'EUR', airline: 'KLM', source: 'Kiwi.com' }] });
  await call('start_trip_from_flight', { deal_id: deals[0].id });
  // "Plan a new trip" after it: a fresh draft, which keeps Japan's fares for the trip's Change flights
  await call('plan_new_trip', { fresh: true, way: 'prompt' });
  const kept = await call('plan_new_trip');
  assert.deepEqual([kept.draft.country, Object.values(kept.deals).flat().length], [null, 1]);
  // Nothing of it is begun, so the planner opens on the one trip there is, and Home speaks of no new trip in progress
  assert.equal((await call('open_planner')).sole, (await trips())[0].id);
  await openTrip((await trips())[0].id);
  await frame().getByRole('button', { name: 'Home' }).click();
  await frame().locator('.home').waitFor();
  assert.equal(await frame().locator('.resume').count(), 0);
  await frame().locator('#start-words').fill('Somewhere warm, no idea where yet');
  // Enter twice in the same moment, before the first has heard back
  const dimmed = await frame().locator('#start-words').evaluate((el) => {
    for (let i = 0; i < 2; i += 1) el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const b = document.getElementById('start-go');
    return [b.getAttribute('aria-disabled'), b.getAttribute('aria-busy')];
  });
  assert.deepEqual(dimmed, ['true', 'true'], 'the button answers the press at once');
  await page.waitForFunction(() => window.__messages.some((m) => m.content[0].text.startsWith('New trip in Got a Plan:')));
  await frame().locator('#app[data-screen="new"]').waitFor();
  assert.equal(await frame().getByRole('dialog').count(), 0, 'nothing in progress to replace');
  assert.equal((await messages()).filter((t) => t.startsWith('New trip in Got a Plan:')).length, 1, 'the words went to the assistant once');
  assert.equal((await trips()).length, 1, 'the trip made is untouched');
});

const stopDays = () => frame().locator('.bl-stop .sub').allTextContents();
test('a trip that gets its dates while the route is being built shows them on every stop', { skip }, async () => {
  await fresh();
  await call('plan_new_trip', { reset: true, country: 'Portugal' });
  const { trip } = await call('start_trip_without_flights');
  await openTrip(trip.id);              // not routed yet: it opens on the map
  await frame().locator('.bl-stop').first().waitFor();
  assert.match((await stopDays())[0], /Day 1/);
  await frame().locator('#trip-dates').click();
  await frame().getByRole('dialog').locator('input[type="date"]').first().fill(`${Y}-05-10`);
  await frame().getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await frame().locator('.bl-stop .sub', { hasText: '10–13 May' }).waitFor({ timeout: 5000 });
  // and when the assistant moves them
  await call('update_trip', { trip_id: trip.id, start: `${Y}-06-01` });
  await frame().locator('.bl-stop .sub', { hasText: '1–4 Jun' }).waitFor({ timeout: 20000 });
});

// A trip to Greece from a return fare: `nights` between landing and the flight home, on a route with a few stops
async function fareTrip(stops, nights) {
  const at = addDays(START, 20);
  await call('plan_new_trip', { reset: true, country: 'Greece', free_from: at, free_until: addDays(at, nights + 10), min_nights: nights, max_nights: nights, home_airports: ['WAW'] });
  const { deals } = await call('save_flight_deals', { country: 'Greece', deals: [{ from: 'WAW', to: 'ATH', back_from: 'HER', depart: at, return: addDays(at, nights), price: 900, currency: 'EUR', airline: 'LOT', source: 'Kiwi.com' }] });
  const { trip } = await call('start_trip_from_flight', { deal_id: deals[0].id });
  await call('update_trip', { trip_id: trip.id, stops });
  return trip;
}
test('the map counts the nights the two flights leave, also after Done with nights still to place', { skip }, async () => {
  await fresh();
  const trip = await fareTrip([{ place: 'Athens', nights: 5 }, { place: 'Santorini', nights: 5 }, { place: 'Heraklion', nights: 4 }], 14);
  await openTrip(trip.id);
  const sum = frame().locator('.bl-sum');
  await frame().locator('#build-open').click();
  const fewer = frame().getByRole('button', { name: 'One night fewer in Athens' });
  await fewer.click();
  await sum.getByText('1 night still to place').waitFor();
  await fewer.click();
  await sum.getByText('2 nights still to place').waitFor();
  await frame().locator('.bl-save', { hasText: 'Saved' }).waitFor();
  await frame().locator('#bl-done').click();
  await frame().locator('#build-open').click();
  await sum.getByText('2 nights still to place').waitFor({ timeout: 5000 });
  const more = frame().getByRole('button', { name: 'One night more in Santorini' });
  await more.click();
  await frame().locator('.bl-sum b', { hasText: '13 nights' }).waitFor();
  await more.click();
  await frame().locator('.bl-sum b', { hasText: '14 nights' }).waitFor();
  assert.doesNotMatch(await sum.textContent(), /allow|still to place/);
  await more.click();
  await sum.getByText('1 night more than your flights allow').waitFor();
});

test('new routes asked for while the map is open: the screen says so, and moves to Compare routes when they are saved', { skip }, async () => {
  await fresh();
  await call('plan_new_trip', { reset: true, country: 'Greece' });
  const { trip } = await call('start_trip_without_flights');
  await openTrip(trip.id);
  await frame().locator('.bl-musts .chips [id^="must-"]').first().click();
  await frame().locator('#musts-build').click();
  await frame().locator('.bl-save', { hasText: 'Saved' }).waitFor();
  const redo = async () => { await frame().locator('#trip-menu').click(); await frame().getByRole('menuitem', { name: 'Redo route planning…' }).click(); };
  await redo();
  await frame().locator('#redo-ask').click();
  const line = frame().getByText('Your assistant is suggesting routes; they appear here once saved.');
  await line.waitFor({ timeout: 5000 });
  const { stops } = await call('open_planner', { trip_id: trip.id });
  const total = stops.reduce((n, x) => n + x.nights, 0);
  await call('suggest_routes', { trip_id: trip.id, options: [
    { name: 'Athens and Nafplio', stops: [{ place: 'Athens', nights: total - 1 }, { place: 'Nafplio', nights: 1 }] },
    { name: 'Athens and Delphi', stops: [{ place: 'Athens', nights: total - 1 }, { place: 'Delphi', nights: 1 }] }] });
  await call('show_answer', { key: `${trip.id}|routes`, answer: 'Two routes to compare.' });
  await frame().getByRole('heading', { name: 'Compare routes' }).waitFor({ timeout: 20000 });
  assert.equal(await frame().locator('#app').getAttribute('data-build'), 'false');
  await frame().locator('.answer', { hasText: 'Two routes to compare.' }).waitFor({ timeout: 20000 });
  // On a phone Back leads from a route on its own page to all of them, for a look at the other one
  await frame().locator('.route-opt', { hasText: 'Athens and Nafplio' }).click();
  await frame().getByRole('button', { name: 'Use this route' }).waitFor();
  await frame().getByRole('button', { name: 'Back', exact: true }).click();
  await frame().getByRole('heading', { name: 'Compare routes' }).waitFor({ timeout: 5000 });
  // One of them is the route now. Asked again it waits for new ones, and does not take the ones it has for the answer
  await frame().locator('.route-opt', { hasText: 'Athens and Delphi' }).click();
  await frame().getByRole('button', { name: 'Use this route' }).click();
  await frame().getByRole('heading', { name: 'Compare routes' }).waitFor({ state: 'detached', timeout: 10000 });
  await redo();
  await frame().locator('#redo-options').click();
  await frame().locator('.route-opt .tag', { hasText: 'Your route now' }).waitFor({ timeout: 5000 });
  await frame().getByRole('button', { name: 'Other ideas' }).click();
  await page.waitForFunction(() => window.__messages.length > 1);
  assert.doesNotMatch((await messages()).at(-1), /This time|object/);
  // A night more at a stop while it still waits is not the answer: the route stays on screen
  await frame().getByRole('button', { name: 'Back to my route' }).click();
  await call('set_nights', { trip_id: trip.id, stop: 0, nights: stops[0].nights + 1 });
  await frame().locator('#screen').getByText(new RegExp(`\\b${stops[0].nights + 1} nights`)).first().waitFor({ timeout: 25000 });
  await page.waitForTimeout(8500);            // its next look for them, every 8 seconds
  assert.equal(await frame().getByRole('heading', { name: 'Compare routes' }).count(), 0);
  // picking from the options there are, with the map open, shows them too
  await frame().locator('#build-open').click();
  await redo();
  await frame().locator('#redo-options').click();
  await frame().getByRole('heading', { name: 'Compare routes' }).waitFor({ timeout: 5000 });
});

const monthsOn = (n) => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)).toISOString().slice(0, 10); };
const calMonths = () => frame().locator('.pc-month:visible').count();
// A draft at its Flights step with fares in Canadian dollars, one day out in each of the months given
async function draftWithFares(from, until, months) {
  await fresh();
  await call('plan_new_trip', { reset: true, country: 'Japan', free_from: from, free_until: until, min_nights: 14, max_nights: 14, home_airports: ['YYZ'], adults: 2, step: 'flights' });
  await call('save_flight_deals', { country: 'Japan', deals: months.map(([n, day, price]) => ({ from: 'YYZ', to: 'NRT', depart: addDays(monthsOn(n), day), return: addDays(monthsOn(n), day + 14), price, currency: 'CAD', adults: 2, airline: 'Air Canada', stops: 0, source: 'Kiwi.com', link: 'https://www.kiwi.com/deep?x=1' })) });
}
const openFlights = async (size) => { await openHost('plan_new_trip', {}, size); await frame().getByRole('button', { name: 'Open planner' }).click(); await frame().locator('.pcal').waitFor(); };

test('the fare calendar on a phone scrolls with the page, a tapped day stays where it is, and prices fit under their month', { skip }, async () => {
  await draftWithFares(monthsOn(2), addDays(monthsOn(5), -1), [[2, 5, 2410], [3, 8, 2496], [4, 11, 2204]]);
  await openFlights();
  const cal = frame().locator('.pcal'), body = frame().locator('.body');
  assert.deepEqual(await frame().locator('.mprice').evaluateAll((els) => els.filter((e) => e.textContent).map((e) => [e.textContent, e.scrollWidth <= e.parentElement.clientWidth])), [['1,205', true], ['1,248', true], ['1,102', true]]);
  await frame().locator('.months .small', { hasText: 'the cheapest return per person in CAD found so far' }).waitFor();
  assert.equal(await calMonths(), 3);
  assert.ok(await cal.locator('.pc-months').evaluate((el) => el.scrollHeight <= el.clientHeight + 1 && getComputedStyle(el).overflowY === 'visible'), 'no box in the page that scrolls on its own');
  // A wheel over the calendar moves the page to the fares, the weekdays stay in sight at the very top
  await cal.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  const at = await body.evaluate((el) => el.scrollTop);
  await page.mouse.move(195, 450);
  await page.mouse.wheel(0, 500);
  await page.waitForTimeout(300);
  assert.ok(await body.evaluate((el) => el.scrollTop) >= at + 450, 'the page scrolls');
  const pinned = await cal.locator(':scope > .pc-week').evaluate((el) => el.getBoundingClientRect().top - el.closest('.body').getBoundingClientRect().top);
  assert.ok(Math.abs(pinned) <= 1, `the weekdays at the top: ${pinned}`);
  // Out, sooner after all, then back: the day tapped does not move under the finger, and the day picked is not greyed out
  const day = (n, d) => cal.locator(`[data-day="${addDays(monthsOn(n), d)}"]`), top = (l) => l.evaluate((el) => el.getBoundingClientRect().top);
  await day(3, 8).scrollIntoViewIfNeeded();
  const was = await top(day(3, 8));
  await day(3, 8).click();
  await cal.locator('.pc-day.sel').waitFor();
  assert.ok(Math.abs(await top(day(3, 8)) - was) <= 1, 'the day tapped stays put');
  assert.equal(await day(3, 8).isDisabled(), false);
  await day(3, 6).click();
  assert.equal(await day(3, 6).getAttribute('aria-pressed'), 'true', 'a sooner day moves the day out');
  await day(3, 20).click();
  assert.equal(await cal.locator('.pc-day[aria-pressed="true"]').count(), 2);
  // The button that names both days is longer than a phone is wide: it wraps, and Sundays stay inside the calendar's edge
  for (const wide of [390, 360, 320]) {
    await page.locator('#planner').evaluate((el, w) => { el.style.width = `${w}px`; }, wide);
    const over = await cal.evaluate((el) => { const edge = el.getBoundingClientRect().right; return [...el.querySelectorAll('.pc-day, .pc-field, .pc-go, .pc-week span')].filter((x) => x.getBoundingClientRect().right > edge - 1).map((x) => x.className); });
    assert.deepEqual(over, [], `at ${wide} px`);
  }
});

test('a year to choose from starts at the first month with a fare and shows two months, the rest on a tap; a computer has two side by side', { skip }, async () => {
  await draftWithFares(monthsOn(1), addDays(monthsOn(12), 14), [[4, 5, 2410], [9, 11, 2204]]);
  await openFlights();
  const first = () => frame().locator('.pc-month:visible .pc-day').first().getAttribute('data-day');
  assert.equal(await calMonths(), 2);
  assert.equal(await first(), monthsOn(4));
  await frame().locator('.pc-cheap').click();
  await frame().locator('.pc-field.now', { hasText: 'Back' }).waitFor();
  assert.equal(await first(), monthsOn(9), 'the cheapest day further on is in sight');
  assert.equal(await frame().locator('.pc-all').count(), 0);
  await frame().getByRole('button', { name: 'Clear out' }).click();
  await frame().getByRole('button', { name: /^Show all \d+ months$/ }).press('Enter');
  assert.ok(await calMonths() >= 12);
  assert.equal(await first(), monthsOn(1));
  // Reading goes on after the last month that was there (the two from the first with a fare), with the keyboard too
  assert.deepEqual(await frame().locator('.pc-day:focus').evaluateAll((els) => els.map((el) => { const y = el.getBoundingClientRect(); return [el.dataset.day, y.top > 0 && y.bottom < innerHeight]; })), [[monthsOn(6), true]]);
  await openFlights(DESK);
  const x = await frame().locator('.pc-month:visible').evaluateAll((els) => els.map((e) => [Math.round(e.getBoundingClientRect().left), Math.round(e.getBoundingClientRect().top), e.querySelector('.pc-week').offsetHeight > 0]));
  assert.equal(x.length, 2);
  assert.ok(x[1][0] > x[0][0] && x[1][1] === x[0][1] && x[0][2] && x[1][2], JSON.stringify(x));
});

test('two countries compared: the calendar turns to the months the one picked has fares in', { skip }, async () => {
  await fresh();
  await call('plan_new_trip', { reset: true, compare: ['Japan', 'Greece'], free_from: monthsOn(1), free_until: addDays(monthsOn(12), 14), min_nights: 14, max_nights: 14, home_airports: ['YYZ'], adults: 2, step: 'flights' });
  const fares = (to, list) => list.map(([n, price, stops]) => ({ from: 'YYZ', to, depart: addDays(monthsOn(n), 5), return: addDays(monthsOn(n), 19), price, currency: 'CAD', adults: 2, airline: 'Air Canada', stops, source: 'Kiwi.com', link: `https://www.kiwi.com/deep?x=${to}${n}` }));
  await call('save_flight_deals', { country: 'Greece', deals: fares('ATH', [[2, 1210, 1], [3, 1300, 1], [9, 1100, 0]]) });
  await call('save_flight_deals', { country: 'Japan', deals: fares('NRT', [[5, 2410, 1], [6, 2204, 1]]) });
  await openFlights();
  const priced = () => frame().locator('.pc-month:visible .pc-day').evaluateAll((els) => [...new Set(els.filter((el) => !/no price/.test(el.getAttribute('aria-label'))).map((el) => el.dataset.day.slice(0, 7)))]);
  const on = (...n) => n.map((x) => monthsOn(x).slice(0, 7)), chip = (name) => frame().locator('.cfilter .chip', { hasText: name }).click();
  assert.deepEqual(await priced(), on(2, 3));
  await chip('Japan');
  assert.deepEqual(await priced(), on(5, 6), 'the months Japan has fares in, not Greece\'s with a dash under every day');
  await chip('All');
  assert.deepEqual(await priced(), on(5, 6), 'there is a price in them, so they stay');
});

test('the map builder on a phone: Done and Undo right under the stops, what the flights allow in sight, Back leads out', { skip }, async () => {
  await fresh();
  const trip = await fareTrip([{ place: 'Athens', nights: 4 }, { place: 'Naxos', nights: 3 }, { place: 'Santorini', nights: 3 }, { place: 'Heraklion', nights: 4 }], 14);
  await openTrip(trip.id, [390, 600]);
  await frame().locator('#build-open').click();
  await frame().locator('#bl-done').waitFor();
  const at = (sel) => frame().locator(sel).first().evaluate((el) => { const s = document.getElementById('screen'), r = el.getBoundingClientRect(); return { top: r.top + s.scrollTop, bottom: r.bottom + s.scrollTop }; });
  const rail = await at('.bl-rail'), done = await at('#bl-done');
  assert.ok(done.top - rail.bottom < 60, `Done under the last stop: ${rail.bottom} and ${done.top}`);
  // The night too many is said where it was added, also with the last stop at the bottom of the screen
  await frame().getByRole('button', { name: 'One night more in Heraklion' }).click();
  const warn = frame().locator('.bl-sum .warn', { hasText: '1 night more than your flights allow' });
  await warn.waitFor();
  await frame().locator('.bl-save', { hasText: 'Saved' }).waitFor();   // drawn once more when it is saved, so what is measured stays on the page
  const y = async (move) => { await frame().locator('#screen').evaluate(move); await page.waitForTimeout(100); return frame().locator('#screen').evaluate((el) => document.querySelector('.bl-sum .warn').getBoundingClientRect().top - el.getBoundingClientRect().top); };
  const last = await y(() => [...document.querySelectorAll('.bl-rail > li')].pop().scrollIntoView({ block: 'end' }));
  assert.ok(last >= 0 && last < 400, `in sight: ${last}`);
  // Pinned while the stops scroll by (what follows them, such as photo credits, can be longer than the screen)
  const top = await y((el) => { el.scrollTop += document.querySelector('.bl-rail').getBoundingClientRect().top - el.getBoundingClientRect().top + 150; });
  assert.ok(top >= 0 && top < 60, `pinned at the top of the screen: ${top}`);
  await frame().getByRole('button', { name: 'Undo' }).click();
  await warn.waitFor({ state: 'detached' });
  await frame().getByRole('button', { name: 'Back', exact: true }).click();
  await frame().locator('.bl-rail').waitFor({ state: 'detached' });
  await frame().locator('.row.stop').first().waitFor();
});

test('a place the map does not know: the search says so, and the assistant can put it there', { skip }, async () => {
  await fresh();
  const trip = await fareTrip([{ place: 'Athens', nights: 7 }, { place: 'Heraklion', nights: 7 }], 14);
  await openTrip(trip.id);
  await frame().locator('#build-open').click();
  const box = frame().locator('#bl-q');
  await box.fill('Folegandros');
  await frame().locator('.bl-none', { hasText: 'No pin or airport town called "Folegandros".' }).waitFor();
  await frame().getByRole('button', { name: 'Ask your assistant to put it on the map' }).click();
  await page.waitForFunction(() => window.__messages.length > 0);
  assert.match((await messages()).at(-1), /Put "Folegandros" in Greece on the map .*save_route_ideas.*Don't change the route itself/);
  await call('save_route_ideas', { trip_id: trip.id, places: [{ place: 'Folegandros', lat: 36.62, lon: 24.91, island: true, why: 'A quiet island' }] });
  const found = frame().locator('.bl-found button', { hasText: 'Folegandros' });
  await found.waitFor({ timeout: 20000 });
  await found.click();
  await frame().locator('.bl-stop', { hasText: 'Folegandros' }).waitFor();
  // A name that fits towns all over the world: the trip's own country comes first
  await box.fill('Ka');
  await frame().locator('.bl-found .sub', { hasText: /· [A-Z]{3}$/ }).first().waitFor();
  assert.match((await frame().locator('.bl-found .sub').allTextContents()).find((t) => /· [A-Z]{3}$/.test(t)), /^Greece/);
});

test('flights filled in by hand on a phone: the number is read in full, the way home is the way out turned round, and what is missing is said at its box', { skip }, async () => {
  await fresh();
  await openHost('plan_new_trip', {});
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().getByRole('button', { name: 'Start from your flights' }).click();
  assert.equal(await frame().getByRole('button', { name: 'Read it with AI' }).isDisabled(), true, 'nothing to read yet');
  await frame().locator('.own textarea').fill('TP 573');
  assert.equal(await frame().getByRole('button', { name: 'Read it with AI' }).isDisabled(), false);
  await frame().getByText('Or fill it in yourself').click();
  const f = (side, k) => frame().locator(`#own-new-${side}-${k}`);
  await f('out', 'number').fill('TP 573');
  assert.ok(await f('out', 'number').evaluate((el) => el.scrollWidth <= el.clientWidth && parseFloat(getComputedStyle(el).fontSize) <= 16), 'the whole number fits its box');
  const plan = frame().getByRole('button', { name: 'Plan around these flights' });
  await plan.click();
  const said = (n) => frame().locator('.own-flight').nth(n).getByRole('alert');
  assert.match(await said(0).textContent(), /Where does it leave from\?/);
  assert.equal(await f('out', 'from').evaluate((el) => el === document.activeElement && el.getAttribute('aria-invalid')), 'true');
  await f('out', 'from').pressSequentially('ham');
  assert.equal(await said(0).count(), 0, 'gone once it is being answered');
  await f('out', 'to').pressSequentially('lis');
  assert.deepEqual([await f('back', 'from').inputValue(), await f('back', 'to').inputValue()], ['LIS', 'HAM']);
  await f('out', 'date').fill(addDays(START, 20));
  await plan.click();
  assert.match(await said(1).textContent(), /Fill in the flight home too/, 'airports filled in for them are no flight home yet');
  await f('back', 'from').fill('OPO');
  await f('out', 'to').fill('FAO');
  assert.deepEqual([await f('back', 'from').inputValue(), await f('back', 'to').inputValue()], ['OPO', 'HAM'], 'what they typed themselves stays');
  await f('back', 'date').fill(addDays(START, 27));
  await plan.click();
  await frame().locator('#app[data-screen="trip"]').waitFor();
});

test('a follow-up on the first screen keeps saying it is being answered until its own answer is there', { skip }, async () => {
  await fresh();
  await openHome();
  await say('I have two weeks off and no idea, surprise me');
  await page.waitForFunction(() => window.__messages.length > 0);
  await call('show_answer', { key: 'new|start', answer: 'When are your two weeks?' });
  await frame().locator('.answer', { hasText: 'When are your two weeks?' }).waitFor({ timeout: 20000 });
  await frame().locator('.answer-reply textarea').fill('and I like hiking');
  await frame().locator('.answer-reply').getByRole('button', { name: 'Ask' }).click();
  const busy = frame().getByText('Your assistant is answering; it shows here.');
  await busy.waitFor();
  await page.waitForTimeout(17500);                    // two looks of the first question, whose answer is long there
  assert.equal(await busy.count(), 1);
  assert.equal(await frame().locator('.answer-reply').getByRole('button', { name: 'Ask' }).isDisabled(), true);
  await call('show_answer', { key: 'new|start', answer: 'Then Madeira in spring.' });
  await frame().locator('.answer', { hasText: 'Then Madeira in spring.' }).waitFor({ timeout: 20000 });
  await busy.waitFor({ state: 'detached', timeout: 20000 });
});
