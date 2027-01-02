// The new-trip planner in a stand-in host, both ways a traveller uses it: from the start screen, "I know when"
// (When → Where → Flights → a trip from a fare, then Claude plans the route) and "I know where" (Country → Best time
// and flights, one step). Fares are demo data; what Claude would save is saved by the test. Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, addDays, START, toTrip } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, page, hostJs;
const FROM = addDays(START, 10), UNTIL = addDays(FROM, 23);
// Words name a month or season that is not under way: of one that is, only the days left count
const NOW = new Date().getUTCMonth();
const [MONTH, MM] = NOW === 4 ? ['October', '10'] : ['May', '05'];
const [SEASON, SPAN] = NOW >= 5 && NOW <= 7 ? ['winter', /December to February/] : ['summer', /June to August/];
const frame = () => page.frameLocator('#planner');
const lastMessage = () => page.evaluate(() => window.__messages.at(-1).content[0].text);
const draft = async () => (await client.callTool({ name: 'plan_new_trip', arguments: {} })).structuredContent;
// A new trip with nothing in it: words on Home ask first when one is already filled in (test/ui-stranger-start.test.mjs)
const emptyDraft = () => client.callTool({ name: 'plan_new_trip', arguments: { reset: true, way: 'prompt' } });

async function openHost(tool, args, opts = {}) {
  const p = await browser.newPage({ viewport: { width: 1200, height: 1100 } });
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, a, o]) => window.startHost(u, a, 'light', o), [srv.url, args, { inline: [760, 420], full: [1100, 900], tool, ...opts }]);
  await p.frameLocator('#planner').locator('#app[data-screen]').waitFor();
  return p;
}

before(async () => {
  if (!chromium) return;
  hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  await client.callTool({ name: 'create_trip', arguments: { name: 'Island hop', start: START, adults: 2, home_airport: 'FRA', stops: [{ place: 'Koh Lanta', nights: 3 }, { place: 'Ao Nang', nights: 2 }] } });
  // A second, later trip: with one trip alone the planner opens that trip instead of the start screen (test/flexible.test.mjs)
  await client.callTool({ name: 'create_trip', arguments: { name: 'Later on', start: addDays(START, 200), adults: 2, stops: [{ place: 'Krabi', nights: 2 }] } });
  browser = await chromium.launch();
  page = await openHost('open_planner', {});
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

test('in the chat: the start screen is a small card with one main action', { skip }, async () => {
  assert.equal(await frame().locator('#app').getAttribute('data-layout'), 'card');
  assert.equal(await frame().locator('#name').textContent(), 'Your trips');
  assert.match(await frame().locator('#sub').textContent(), /^2 trips · Island hop: starts in /);
  assert.deepEqual(await frame().locator('#hero .wa-pin:visible').allTextContents(), ['Island hop', 'Later on'], 'the trips on the world');
  assert.equal(await frame().locator('#hero button.wa-pin').count(), 0, 'to look at: a tap on the picture opens the planner');
  assert.equal(await frame().locator('button.primary').count(), 1);
  await frame().getByRole('button', { name: 'Open Got a Plan' }).click();
  await frame().locator('#app[data-layout="app"] .home').waitFor();
  assert.equal(await frame().locator('.way').count(), 2);
  assert.match(await frame().locator('.trips').textContent(), /Island hop.*Koh Lanta, Ao Nang/);
});

test('I know when: the days off, the length and the airports, saved as the traveller sets them', { skip }, async () => {
  await frame().getByRole('button', { name: /I know when/ }).click();
  await frame().locator('#w-from').waitFor();
  assert.equal(await frame().locator('.step[aria-current="step"]').textContent(), '1When');
  // Both days stand on the screen: changing one leaves the other, also while they are only the planner's suggestion
  const shown = await frame().locator('#w-from').inputValue();
  await frame().locator('#w-until').fill(UNTIL);
  for (let i = 0; i < 50 && (await draft()).draft.until !== UNTIL; i++) await page.waitForTimeout(100);
  assert.deepEqual([(await draft()).draft.from, await frame().locator('#w-from').inputValue()], [shown, shown]);
  await frame().locator('#w-from').fill(FROM);
  await frame().locator('#w-until').fill(UNTIL);
  await frame().getByRole('button', { name: /About two weeks/ }).click();
  await frame().locator('.chip[aria-pressed="true"]', { hasText: 'About two weeks' }).waitFor();
  // nothing is taken from the earlier trip: its airport is offered as one tap
  assert.equal(await frame().locator('.token').count(), 0, 'no airport assumed');
  await frame().locator('.chips.used .chip', { hasText: 'FRA' }).click();
  await frame().locator('.token', { hasText: 'FRA' }).waitFor();
  await frame().locator('#w-air').fill('Munich');
  await frame().getByRole('option', { name: /MUC/ }).click();
  await frame().locator('.token', { hasText: 'MUC' }).waitFor();
  const d = (await draft()).draft;
  assert.deepEqual([d.from, d.until, d.minNights, d.maxNights], [FROM, UNTIL, 13, 16]);
  assert.ok(d.homes.includes('MUC'));
  assert.ok(d.homes.includes('FRA'), 'the earlier trip\'s airport, tapped');
  assert.match(await frame().locator('.box .meta').textContent(), /^Any 13–16 nights between /);
});

test('Where: countries ranked for those months, the best four ticked and on the map, which is golden where it is good', { skip }, async () => {
  await frame().getByRole('button', { name: 'Next: where is good then' }).click();
  await frame().locator('.dest.on').nth(3).waitFor();
  assert.equal(await frame().locator('.dest.on').count(), 4, 'the four best matches are compared to start with');
  assert.ok(await frame().locator('.wa-land .go').count() >= 100, 'every country can be tapped on the map');
  assert.ok(await frame().locator('.wa-land :is(.g3, .g2)').count() >= 10, 'golden where the weather is good then');
  const pins = () => frame().locator('.wa-pin:not(.gone) b > span').allTextContents(), ticked = () => frame().locator('.dest.on .dname b').allTextContents();
  assert.deepEqual((await pins()).sort(), (await ticked()).sort(), 'a pin for each country ticked');
  const name = (await frame().locator('.dest:not(.on) .dname b').first().textContent());
  await frame().getByRole('checkbox', { name: `Compare ${name}` }).click();      // clicked, not check(): the list redraws at once
  await frame().locator('.dest.on').nth(4).waitFor();
  assert.equal((await draft()).draft.compare.length, 5);
  assert.deepEqual((await pins()).sort(), (await ticked()).sort(), 'the fifth has flown onto the map');
  await frame().locator('.refine summary').click();      // narrowing it down sits under Refine, out of the way of the countries
  await frame().getByRole('button', { name: 'Beaches' }).click();
  await frame().locator('.chip[aria-pressed="true"]', { hasText: 'Beaches' }).waitFor();
  await frame().getByRole('button', { name: 'Ask your assistant about these' }).click();
  await page.waitForFunction(() => window.__messages.length > 0);
  assert.match(await lastMessage(), /for 13–16 nights, 2 travellers flying from .*, and we like beaches\. Got a Plan ranks these countries by the weather then: /);
});

test('Flights: one Find flights button prices every country, the best deal leads', { skip }, async () => {
  // The fares saved from here on fly to Bangkok, so Thailand takes the fifth place, whichever country the season ranks there
  await client.callTool({ name: 'save_new_trip_draft', arguments: { compare: [...(await draft()).draft.compare.slice(0, 4), 'Thailand'] } });
  await frame().locator('.stepnav button.primary').click();
  await frame().locator('.results').waitFor();
  assert.equal(await frame().locator('.cfilter .chip').count(), 6, 'All and the five countries');
  assert.equal(await frame().locator('.fsearch button.primary').count(), 1, 'one Find flights, no Ask Claude or quick-check buttons');
  await frame().locator('.fsearch').getByRole('button', { name: 'Find flights' }).click();
  await frame().locator('.banner').waitFor({ timeout: 30000 });
  await frame().locator('.cfilter .chip .num').nth(4).waitFor({ timeout: 30000 });   // a best price for every country
  assert.match(await frame().locator('.banner h3').textContent(), /^.+ from €[\d,]+ per person$/);
  assert.match(await frame().locator('.results .fare-card.fc-lead').textContent(), /per person · €[\d,]+ for 2/);
});

test('Flights: every fare is a card, cheapest first, each with a Book button, and Stops narrows them to direct or one change', { skip }, async () => {
  const card = frame().locator('.results');
  assert.match(await card.locator('.res-head h3').textContent(), /^\d+ fares? from \d+ sites?$/);
  // by default the step shows less: Refine is closed, the calendar and the fares stay in view
  assert.equal(await frame().locator('.sorter').count(), 0, 'Stops and Sort sit inside Refine');
  assert.equal(await frame().locator('.pcal').first().isVisible(), true);
  assert.equal(await frame().locator('.fare-card').first().isVisible(), true);
  assert.equal(await frame().locator('.foot', { hasText: /Ratings compare/ }).count(), 0, 'no rating-formula footnote');
  await frame().locator('.refine-btn').click();
  await frame().locator('#refine').waitFor();
  await frame().locator('.sorter[aria-label="Sort"]').getByRole('button', { name: 'Price' }).click();
  assert.equal(await card.locator('.fare-card .fc-place').count() > 0, true, 'every country in one list, each card says its country');
  const cards = card.locator('.fare-cards').first().locator('.fare-card:not(.outside)');
  assert.ok(await cards.count() >= 2, 'more than one fare to choose from');
  const pp = (await cards.locator('.pp').allTextContents()).map((t) => Number(t.replace(/[^\d.]/g, '')));
  assert.deepEqual(pp, pp.slice().sort((a, b) => a - b), 'cheapest first');
  assert.match(await cards.first().locator('.fc-dates').textContent(), /^.+ → .+ · \d+ nights$/);
  for (const c of await cards.all()) assert.match(await c.locator('button.book').textContent(), /^Book/);
  assert.equal(await card.locator('.fare-card.fc-win').count(), 1, 'the cheapest marked');
  const stops = frame().locator('.sorter[aria-label="Changes"]');
  assert.deepEqual((await stops.locator('button').allTextContents()), ['Any', 'Max 1', 'Direct']);
  await stops.getByRole('button', { name: 'Direct' }).click();
  for (const t of await frame().locator('.results .fare-card .small:not(.fc-leg):not(.fc-when)').allTextContents()) if (/ → /.test(t)) assert.match(t, /Direct/);
  await stops.getByRole('button', { name: 'Any' }).click();
  await frame().locator('.sorter[aria-label="Sort"]').getByRole('button', { name: 'Deal' }).click();
});

test('fares Claude saves show up on the Flights step', { skip }, async () => {
  await client.callTool({ name: 'save_flight_deals', arguments: { country: 'Thailand', deals: [{ from: 'FRA', to: 'BKK', depart: addDays(FROM, 1), return: addDays(FROM, 15), price: 100, currency: 'EUR', adults: 2, airline: 'Test Air', out: 'TA 1, 10:00 FRA → 06:00 BKK', source: 'LetsFG', link: 'https://letsfg.co/b/test' }] } });
  await frame().locator('.stepnav button').first().click();               // back to Where and on again: the step loads the draft afresh
  await frame().locator('.results').waitFor({ state: 'detached' });
  await frame().locator('.stepnav button.primary').click();
  await frame().locator('.banner', { hasText: '€50 per person' }).waitFor({ timeout: 15000 });
  assert.match(await frame().locator('.banner').textContent(), /Exceptional deal.*via LetsFG/);
});

test('the price calendar puts a fare saved in pounds into euros before it compares the days', { skip }, async () => {
  const out = addDays(FROM, 4);
  const pound = (price) => client.callTool({ name: 'save_flight_deals', arguments: { country: 'Thailand', deals: [{ from: 'FRA', to: 'BKK', depart: out, return: addDays(out, 14), price, currency: 'GBP', adults: 2, airline: 'Pound Air', source: 'Pound Air', link: 'https://www.example.com/pound-air' }] } });
  await pound(2);
  await frame().locator('.stepnav button').first().click();
  await frame().locator('.results').waitFor({ state: 'detached' });
  await frame().locator('.stepnav button.primary').click();
  const cal = frame().locator('.pcal').first();
  await cal.locator('.pc-hint', { hasText: 'in EUR (other currencies at a rough rate)' }).waitFor({ timeout: 15000 });
  // £1 per person is the cheapest fare of all: its day reads about €1, never £1 counted as €1 or as pounds among euros
  assert.match(await cal.locator(`[data-day="${out}"]`).getAttribute('aria-label'), /, from about €1 per person$/);
  assert.match(await cal.locator('.pc-cheap').textContent(), /Cheapest day to leave: .+ about €1$/);
  await cal.locator('.pc-cheap').click();               // the day out picked: it keeps its "about"
  await cal.locator(`[data-day="${out}"][aria-pressed="true"]`).waitFor();
  assert.match(await cal.locator(`[data-day="${out}"]`).getAttribute('aria-label'), /, from about €1 per person$/);
  await cal.getByRole('button', { name: 'Clear out' }).click();
  await pound(20000);                                    // the same fare again, dear: it replaces the £1 one, so the best deal stays as the next tests expect
});

test('Flights: the traveller taps the sites to search, Claude searches them, the sites compared side by side', { skip }, async () => {
  if (!(await frame().locator('#refine').count())) await frame().locator('.refine-btn').click();
  const chips = frame().locator('.site-chip');
  assert.deepEqual((await frame().locator('.site-chip .site-txt b').allTextContents()), ['Got a Plan', 'Kiwi.com', 'Expedia', 'eDreams', 'lastminute.com']);
  assert.equal(await frame().locator('.site-chip.on').count(), 1, 'Got a Plan\'s own search to start with');
  await chips.filter({ hasText: 'Kiwi.com' }).click();
  await frame().locator('.site-chip.on', { hasText: 'Kiwi.com' }).waitFor();
  await chips.filter({ hasText: 'eDreams' }).click();
  await frame().locator('.site-chip.on', { hasText: 'eDreams' }).waitFor();
  assert.deepEqual((await draft()).draft.sites, ['pinroute', 'kiwi', 'edreams']);

  const before = await page.evaluate(() => window.__messages.length);
  await frame().locator('.fsearch').getByRole('button', { name: 'Find flights' }).click();
  await page.waitForFunction((n) => window.__messages.length > n, before);
  const msg = await lastMessage();
  assert.match(msg, /^Find flight deals for my new trip in Got a Plan with my own flight-search connectors in Claude: Kiwi\.com, eDreams\./);
  assert.match(msg, /Kiwi\.com \(search-flight\) searches date ranges.* parts: .*departureDate \d\d\/\d\d\/\d{4} and departureDateTo .* \/ departureDate .*nights_in_dst_from 12, nights_in_dst_to 16, adults 2/);
  assert.match(msg, /DATE COVERAGE COMES FIRST.*every date pair above from the main departure airport/);
  const pairs = msg.split('\n').find((l) => l.startsWith('- ')).split(': ')[1].split('; ');
  assert.ok(new Set(pairs.map((p) => p.split(' to ')[0])).size >= 4, 'a different leaving day in most pairs, so the calendar fills');
  assert.ok(new Set(pairs.map((p) => Math.round((new Date(p.split(' to ')[1]) - new Date(p.split(' to ')[0])) / 864e5))).size >= 3, 'the trip length steps through the range');
  assert.match(msg, /Nights count by the calendar, from the day the flight leaves to the day the flight home leaves/);
  assert.match(msg, /search each of these airports on the cheapest dates/);
  assert.match(msg, /eDreams \(search_flights\): .*total_booking_price .*clickout_url/);
  assert.match(msg, /A site is failed only when none of its searches gave a result/);
  assert.match(msg, /Don't list the fares or compare them in the chat/);
  assert.match(msg, /eDreams search exact dates, these date pairs, and the cheapest dates Kiwi\.com finds:\n- /);
  assert.match(msg, /From: (FRA, MUC|MUC, FRA)\.\nAlso nearby, often cheaper on a long flight: [A-Z]{3} \(/);
  assert.match(msg, /save_flight_deals: source exactly "Kiwi\.com" \/ "eDreams"/);
  assert.doesNotMatch(msg, /use only Got a Plan's own tools/i, 'this one message lets Claude use the traveller\'s connectors');
  await frame().locator('.res-head .busy', { hasText: 'Your assistant is searching Kiwi.com, eDreams' }).waitFor();
  assert.match(msg, /Search all 2 sites at the same time/);
  await frame().locator('.sprog', { hasText: '0 of 2 sites done' }).waitFor();

  // what Claude would do: save Kiwi's fares, and say eDreams isn't connected
  await client.callTool({ name: 'save_flight_deals', arguments: { country: 'Thailand', deals: [{ from: 'MUC', to: 'BKK', depart: addDays(FROM, 2), return: addDays(FROM, 16), price: 120, currency: 'EUR', adults: 2, airline: 'Kiwi Air', stops: 1, source: 'Kiwi.com', link: 'https://www.kiwi.com/deep?x=1' }],
    sites: [{ site: 'kiwi', status: 'searched' }] } });
  await frame().locator('.sprog', { hasText: '1 of 2 sites done' }).waitFor({ timeout: 20000 });
  await client.callTool({ name: 'save_flight_deals', arguments: { country: 'Thailand', sites: [{ site: 'edreams', status: 'not_connected' }] } });
  await frame().locator('.fway', { hasText: 'Connect eDreams' }).waitFor({ timeout: 20000 });
  await frame().locator('.fway', { hasText: 'Connect eDreams' }).click();
  await frame().locator('.connect', { hasText: 'eDreams isn\'t connected in your Claude yet' }).waitFor({ timeout: 20000 });
  assert.match(await frame().locator('.connect ol').textContent(), /Customize → Connectors/);
  assert.equal(await frame().locator('.site-chip.miss').textContent().then((t) => /eDreams.*Not connected/.test(t)), true);
  await frame().locator('.res-head .busy').waitFor({ state: 'detached', timeout: 20000 });

  const cmp = frame().locator('.results .site-cmp');
  await cmp.waitFor();
  const rows = await cmp.locator('.sc-who .sc-name').allTextContents();
  assert.equal(rows[0], 'LetsFG', 'the cheapest site first, a source Claude used before by its own name');
  assert.ok(rows.includes('Kiwi.com'));
  assert.match(await cmp.locator('.sc-row.sc-win').textContent(), /LetsFG€\d+ less.*€50$/);
  await cmp.locator('.sc-row').nth(1).click();
  await cmp.locator('.sc-row.sc-picked').waitFor();
  const only = await cmp.locator('.sc-row.sc-picked .sc-name').textContent();
  for (const t of await frame().locator('.results .fare-card .fc-site').allTextContents()) assert.match(t, new RegExp(only), 'only that site\'s fares');
  await cmp.locator('.sc-row.sc-picked').click();
  await cmp.locator('.sc-row.sc-picked').waitFor({ state: 'detached' });

  // the Kiwi.com fare books on Kiwi.com, with the link Claude saved
  const kiwi = frame().locator('.results .fare-card', { hasText: 'Kiwi Air' }).first();
  assert.equal((await kiwi.locator('button.book').textContent()).trim(), 'Book on Kiwi.com');
  await kiwi.locator('button.book').click();
  await page.waitForFunction(() => window.__links.at(-1) === 'https://www.kiwi.com/deep?x=1');

  // a site that fails is left out of the results, said in one line, and the search goes on
  await client.callTool({ name: 'save_flight_deals', arguments: { country: 'Thailand', deals: [{ from: 'MUC', to: 'BKK', depart: addDays(FROM, 2), return: addDays(FROM, 16), price: 60, currency: 'EUR', adults: 2, airline: 'Dreams Air', source: 'eDreams' }],
    sites: [{ site: 'edreams', status: 'searched' }] } });
  await frame().locator('.fare-card', { hasText: 'Dreams Air' }).first().waitFor({ timeout: 20000 });
  await client.callTool({ name: 'save_flight_deals', arguments: { country: 'Thailand', sites: [{ site: 'edreams', status: 'failed', note: 'no fares in the result' }] } });
  await frame().locator('.site-failed', { hasText: 'eDreams couldn\'t be searched this time, so it is left out of the results.' }).waitFor({ timeout: 20000 });
  assert.equal(await frame().locator('.fare-card', { hasText: 'Dreams Air' }).count(), 0, 'its fares are hidden');
  assert.ok(await frame().locator('.fare-card', { hasText: 'Kiwi Air' }).count() >= 1, 'the other sites stay');
});

test('plans a trip with the best fare, then Claude plans the route', { skip }, async () => {
  await frame().locator('.banner').getByRole('button', { name: /with this flight/ }).click();
  await frame().locator('#app[data-screen="trip"]').waitFor();
  // A trip still to be routed opens on the map; what the traveller has in mind goes to Claude from the box beside it
  await frame().locator('#app[data-build="true"]').waitFor();
  await frame().locator('#bl-wish').fill('quiet beaches and good street food');
  await frame().locator('#bl-wish').press('Enter');
  await page.waitForFunction(() => /quiet beaches and good street food/.test(window.__messages.at(-1)?.content[0].text || ''));
  assert.match(await lastMessage(), /save_route_ideas/);
  await frame().locator('#bl-done').click();
  assert.match(await frame().locator('#sub').textContent(), /2 travellers · 14 nights/);
  assert.match(await frame().locator('#status').textContent(), /2 of 2 flights chosen/);
  // both flights are in, but the route between them is still to plan: nothing reads as all settled yet
  assert.equal(await frame().locator('.plabel b').textContent(), 'Route to plan');
  assert.equal(await frame().locator('.pring .pct').textContent(), '40%', 'the route, a place to sleep and what to see count as things to settle, not just the flights');
  const trip = await frame().locator('body').evaluate(() => window.__pinroute.view.trip);
  assert.equal(trip.ticket.source, 'LetsFG');
  await frame().locator('.row.leg').last().click();
  assert.match(await frame().locator('.ticket').textContent(), /In the return fare/);
  await toTrip(frame());
  await frame().getByRole('button', { name: 'Ask your assistant for route options' }).click();
  await page.waitForFunction(() => /^Plan the route for my Got a Plan trip/.test(window.__messages.at(-1).content[0].text));
  assert.match(await lastMessage(), new RegExp(`trip_id "${trip.id}".*Suggest 2 or 3 routes.*each at a relaxed pace with the stops.*suggest_routes.*keeps Bangkok first and ends in Bangkok, uses all 14 nights.*end with a stay of a night or more in Bangkok.*plan the train, not a flight`));
  assert.doesNotMatch(await lastMessage(), /\[object /, 'the click event never ends up in the message');
  const bad = await client.callTool({ name: 'suggest_routes', arguments: { trip_id: trip.id, options: [{ name: 'Short', stops: [{ place: 'Bangkok', nights: 3 }, { place: 'Bangkok', nights: 0 }] }, { name: 'Also short', stops: [{ place: 'Bangkok', nights: 2 }, { place: 'Bangkok', nights: 0 }] }] } });
  assert.match(bad.content[0].text, /"Short" has 3 nights; the trip's flights leave room for 14/);
  // While the assistant works, the waiting rows offer Refresh; nothing was saved, so nothing can take it away yet
  const refresh = frame().locator('.callout').getByRole('button', { name: 'Refresh' });
  await refresh.waitFor();
  await client.callTool({ name: 'suggest_routes', arguments: { trip_id: trip.id, options: [
    { name: 'Andaman islands', why: 'Beaches on the west coast', stops: [{ place: 'Bangkok', nights: 3 }, { place: 'Koh Lanta', nights: 6 }, { place: 'Ao Nang', nights: 5 }, { place: 'Bangkok', nights: 0 }] },
    { name: 'The north', why: 'Temples and mountains', stops: [{ place: 'Bangkok', nights: 4 }, { place: 'Chiang Mai', nights: 6 }, { place: 'Chiang Rai', nights: 4 }, { place: 'Bangkok', nights: 0 }] },
  ] } });
  // The planner looks again by itself every few seconds while it waits, and once that look brings the routes in, the
  // waiting rows and their Refresh are gone. So Refresh is tapped only if it is still there at this moment (checked
  // and tapped in one step in the page); either way the routes are what the traveller sees next
  await refresh.evaluateAll((buttons) => buttons.forEach((b) => b.click()));
  await frame().locator('.route-opt').first().waitFor();
  assert.equal(await frame().locator('.route-opt').count(), 2, 'both routes side by side');
  assert.equal(await frame().locator('.stage .ghost').count(), 1, 'the other route faint on the map');
  assert.match(await frame().locator('.detail h2').textContent(), /Andaman islands/);
  await frame().locator('.stage .ghost .ghost-dot').dispatchEvent('click');
  await frame().locator('.detail h2', { hasText: 'The north' }).waitFor();
  assert.match(await frame().locator('.stage:not(.bm) svg.stage-svg').getAttribute('aria-label'), /Chiang Mai/, 'the map shows the route picked');
  assert.equal(await frame().locator('.row.stop').count(), 0, 'the route is not changed until one is chosen');
  await frame().locator('.route-opt', { hasText: 'Andaman islands' }).click();
  await frame().getByRole('button', { name: 'Use this route' }).click();
  await frame().locator('.row.stop', { hasText: 'Koh Lanta' }).waitFor();
  assert.equal(await frame().locator('.callout').count(), 0, 'once planned, the route stands on its own');
  assert.match(await frame().locator('.plabel b').textContent(), /^\d+ to settle$/, 'once planned, the legs to settle are counted');
  assert.match(await frame().locator('#redo-open').textContent(), /Redo route planning.*Pick another of your 2 routes/);
  assert.match(await frame().locator('#status').textContent(), /2 of 4 flights chosen · 0 of 1 ferry chosen/);
});

test('I know where: a country, its best months with fares, then the flights of one month', { skip }, async () => {
  await frame().getByRole('button', { name: 'Home', exact: true }).click();
  await frame().locator('.home').waitFor();
  await frame().getByRole('button', { name: /I know where/ }).click();
  await frame().locator('#c-q').fill('jap');
  assert.equal(await frame().locator('.dp').count(), 1);
  await frame().getByRole('button', { name: /^Japan/ }).click();
  await frame().locator('.mgrid').waitFor();
  assert.equal(await frame().locator('.mcell').count(), 12);
  assert.match(await frame().locator('.nt-head h2').textContent(), /When is best for Japan\?/);
  // the weather by month, from Open-Meteo through the server, drawn in the month to tap and said in its name
  await frame().locator('.mcell .ccap').first().waitFor();
  assert.equal(await frame().locator('.mcell .ccap').count(), 12);
  for (const label of await frame().locator('.mcell').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')))) {
    assert.match(label, /^[A-Z][a-z]+ \d{4}: [a-z ]+ weather, -?\d+° to -?\d+°C, \d+ mm of rain on \d+ days, [\d.]+ hours of sun a day/);
  }
  assert.equal(await frame().locator('.mcell .csea').count(), 0, 'Japan has no beach tag, so no sea');
  // a new trip assumes no airport: Find flights waits for one, and the ones flown from before are a tap away
  assert.equal(await frame().getByRole('button', { name: 'Find flights' }).isDisabled(), true);
  await frame().locator('.chips.used .chip').first().click();
  await frame().locator('.token').first().waitFor();
  // while the months are still being searched, the cheapest good month stays the one first shown (no jumping as fares arrive)
  await frame().locator('body').evaluate(() => {
    window.__bannerSeen = [];
    const look = () => { const b = document.querySelector('.banner h3'), held = !!document.querySelector('.banner .held'); if (b) window.__bannerSeen.push([b.textContent.split(':')[0], held, held && !!document.querySelector('.offseason, .mcell.save')]); };
    new MutationObserver(look).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  await frame().getByRole('button', { name: 'Find flights' }).click();
  await frame().locator('.banner', { hasText: 'Cheapest good month' }).waitFor({ timeout: 30000 });
  await frame().getByRole('button', { name: 'Find flights' }).waitFor({ timeout: 30000 });
  assert.equal(await frame().locator('.banner .eyebrow').textContent(), 'Cheapest good month', 'no "so far" once the search is done');
  await frame().locator('.banner .held').waitFor({ state: 'detached' });
  const seen = await frame().locator('body').evaluate(() => window.__bannerSeen);
  assert.ok(seen.some(([, held]) => held), 'the banner says other months are still being searched');
  assert.equal(new Set(seen.filter(([, held]) => held).map(([m]) => m)).size, 1, `one month while searching: ${JSON.stringify(seen)}`);
  assert.ok(!seen.some(([, , off]) => off), 'no off-season line moving about while the months are searched');
  const month = await frame().locator('.banner h3').textContent();
  await frame().locator('.banner button.primary').click();
  await frame().locator('.results').waitFor();
  assert.equal(await frame().locator('.cfilter').count(), 0, 'one country, no country filter');
  assert.equal(await frame().locator('.fsearch .fs-row').nth(1).locator('.fs-text').textContent(), 'Japan', 'To, under From');
  assert.ok(await frame().locator('.results .fare-card').count() >= 1, `fares for ${month}`);
  // best time and flights are one step: the months stay above the flights, the chosen one marked, and another is one tap
  assert.deepEqual(await frame().locator('.steps .step').allTextContents(), ['1Country', '2Best time and flights']);
  assert.equal(await frame().locator('.step[aria-current="step"]').textContent(), '2Best time and flights');
  assert.equal(await frame().locator('.months.chosen .mcell').count(), 12);
  const chosen = frame().locator('.months.chosen .mcell[aria-pressed="true"]');
  assert.equal(await chosen.count(), 1);
  // the month marked is the one the draft's dates start in (the banner's month can change while fares still come in)
  const set = new Date((await draft()).draft.from).toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' });
  await frame().locator(`.months.chosen .mcell[aria-pressed="true"][aria-label^="${set}"]`).waitFor();
  // a day picked on the price calendar belongs to its month: with another month the calendar starts fresh and the fares still list
  await frame().locator('.pcal [data-day]:not([disabled])').first().click();
  await frame().locator('.pcal [data-day][aria-pressed="true"]').waitFor();
  const other = frame().locator('.months.chosen .mcell[aria-pressed="false"]').first(), name = (await other.getAttribute('aria-label')).split(':')[0];
  await other.click();
  await frame().locator(`.months.chosen .mcell[aria-pressed="true"][aria-label^="${name}"]`).waitFor();
  assert.equal(await frame().locator('.pcal [data-day][aria-pressed="true"]').count(), 0, 'no day left picked from the month before');
  await frame().locator(`.months.chosen .mcell[aria-pressed="true"][aria-label^="${name}"]`).waitFor();
  assert.equal(await frame().locator('.months.chosen .mcell[aria-pressed="true"]').count(), 1);
  assert.equal((await draft()).draft.step, 'flights');
  await frame().locator(`.months.chosen .mcell[aria-label^="${set}"]`).click();   // and back, for the tests after this one
  await frame().locator(`.months.chosen .mcell[aria-pressed="true"][aria-label^="${set}"]`).waitFor();
  await frame().locator('.results .fare-card').first().waitFor();
  // every step in the bar is a button: back to the country and on again, without Back
  await frame().locator('.steps .step', { hasText: 'Country' }).click();
  await frame().locator('#c-q').waitFor();
  await frame().locator('.steps .step', { hasText: 'Best time and flights' }).click();
  await frame().locator('.months.chosen').waitFor();
  assert.doesNotMatch(await frame().locator('.nt-map').textContent(), /Tap a country to compare/, 'one country chosen: the map does not offer to compare');
  assert.equal((await draft()).draft.compare.length, 1, 'still only Japan to compare');
  assert.equal(await frame().locator('.fsearch .fs-row').nth(1).locator('.fs-text').textContent(), 'Japan', 'To, under From');
});

test('colours: a host that sends its whole set of neutrals is worn; one that sends none or a few gets the planner\'s own paper', { skip }, async () => {
  const vars = (list) => Object.fromEntries(list.map((k, i) => [`--color-${k}`, `#1${i}1${i}1${i}`]));
  const whole = ['background-primary', 'background-secondary', 'background-tertiary', 'text-primary', 'text-secondary', 'text-tertiary'];
  const look = async (variables) => {
    const p = await openHost('open_planner', {}, { context: variables ? { styles: { variables } } : {} });
    const r = await p.frameLocator('#planner').locator('html').evaluate((el) => ({ own: el.hasAttribute('data-own-colours'), bg: getComputedStyle(el).backgroundColor, set: el.style.getPropertyValue('--color-background-primary') }));
    await p.close();
    return r;
  };
  assert.deepEqual(await look(vars(whole)), { own: false, bg: 'rgba(0, 0, 0, 0)', set: '#101010' });
  assert.deepEqual(await look(null), { own: true, bg: 'rgb(251, 248, 240)', set: '' });
  assert.deepEqual(await look(vars(whole.slice(0, 2))), { own: true, bg: 'rgb(251, 248, 240)', set: '' }, 'a few host colours are not mixed with the planner\'s own');
});

test('the draft in the chat: a card with where it stands and Open planner', { skip }, async () => {
  const p = await openHost('plan_new_trip', {});
  const f = p.frameLocator('#planner');
  assert.equal(await f.locator('#name').textContent(), 'New trip: Japan');
  assert.match(await f.locator('#status').textContent(), /^Best deal: Japan from €/);
  assert.equal(await f.locator('#hero .world-art').count(), 1);
  assert.equal(await f.locator('#hero .wa-land .on').count(), 1, 'the country is lit on the world');
  assert.deepEqual(await f.locator('#hero .wa-pin').allTextContents(), ['Japan']);
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#app[data-layout="app"] .results').waitFor();
  await p.close();
});

test('words with dates and a country move on at once, with no wait for Claude', { skip }, async () => {
  await emptyDraft();
  const p = await openHost('open_planner', {});
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open Got a Plan' }).click();
  await f.locator('#start-words').fill('I want to go on a trip to Japan in April for two weeks');
  assert.equal(await f.locator('.way').count(), 2, 'setting it up by hand stays, as two small buttons');
  await f.getByRole('button', { name: 'Plan it with AI' }).click();
  await f.locator('.step[aria-current="step"]').waitFor({ timeout: 30000 });
  assert.equal(await f.locator('.step[aria-current="step"]').textContent(), '2Best time and flights', 'straight to the flights for Japan');
  assert.match(await f.locator('.brief').textContent(), /Japan.*April.*13–16 nights/s, 'the planner shows what it understood');
  assert.equal(await p.evaluate(() => (window.__messages || []).length), 0, 'no message went to Claude');
  assert.equal((await draft()).draft.country, '392');
  await p.close();
});

test('words with dates but no country land on where is good then, at once', { skip }, async () => {
  await emptyDraft();
  const p = await openHost('open_planner', {});
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open Got a Plan' }).click();
  await f.locator('#start-words').fill('Warm in February, 10 days, about €1,000');
  await f.getByRole('button', { name: 'Plan it with AI' }).click();
  await f.locator('.step[aria-current="step"]').waitFor({ timeout: 30000 });
  assert.equal(await f.locator('.step[aria-current="step"]').textContent(), '2Where');
  const line = await f.locator('.brief').textContent();
  assert.match(line, /February/); assert.match(line, /9–11 nights/); assert.match(line, /1,000/);
  assert.equal(await f.locator('.brief').textContent().then((t) => /adults|travellers/.test(t)), false, 'what was never said is not shown as understood');
  assert.equal(await p.evaluate(() => (window.__messages || []).length), 0);
  await p.close();
});

test('on a computer the one-line summary spans the top and the map stays beside the list', { skip }, async () => {
  await emptyDraft();
  const p = await openHost('open_planner', {});
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open Got a Plan' }).click();
  await f.locator('#start-words').fill(`Warm in the ${SEASON}, 10 days`);
  await f.getByRole('button', { name: 'Plan it with AI' }).click();
  await f.locator('.step[aria-current="step"]').waitFor({ timeout: 30000 });
  await f.locator('.brief').waitFor();
  assert.match(await f.locator('.brief').textContent(), SPAN, 'three months read as a span');
  const [brief, list, map] = await Promise.all(['.brief', '.nt-main', '.nt-map'].map((s) => f.locator(s).boundingBox()));
  assert.ok(brief.width > 900, 'the summary spans the width');
  assert.ok(map.x > list.x + list.width - 1 && map.y < list.y + 400, 'the map sits beside the list, not under it');
  await p.close();
});

test('words with a country, dates and "by train" start the trip at once, mid-month, with no flights step', { skip }, async () => {
  await emptyDraft();
  const p = await openHost('open_planner', {});
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open Got a Plan' }).click();
  await f.locator('#start-words').fill(`Italy in ${MONTH}, 1 week, by train from Cologne`);
  await f.getByRole('button', { name: 'Plan it with AI' }).click();
  await f.locator('#name', { hasText: new RegExp(`^Italy · ${MONTH}`) }).waitFor({ timeout: 30000 });
  const trips = (await client.callTool({ name: 'list_trips', arguments: {} })).structuredContent.trips;
  const t = trips.find((x) => x.name.startsWith(`Italy · ${MONTH}`));
  assert.ok(t, 'the trip exists');
  assert.ok(new RegExp(`-${MM}-(0[5-9]|1\\d)$`).test(t.start), `starts mid-month, not on the 1st (${t.start})`);
  await p.waitForFunction(() => /town they start from/.test(window.__context.at(-1)?.content[0].text || ''), null, { timeout: 15000 });
  await p.close();
});

test('"by car" in the words starts the trip as one they drive; "by train" does not', { skip }, async () => {
  await emptyDraft();
  const p = await openHost('open_planner', {});
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open Got a Plan' }).click();
  await f.locator('#start-words').fill('Portugal in September, 10 days, by car from Porto');
  await f.getByRole('button', { name: 'Plan it with AI' }).click();
  await f.locator('#name', { hasText: /^Portugal · September/ }).waitFor({ timeout: 30000 });
  const trips = (await client.callTool({ name: 'list_trips', arguments: {} })).structuredContent.trips;
  const driven = async (name) => (await client.callTool({ name: 'open_planner', arguments: { trip_id: trips.find((x) => name.test(x.name)).id } })).structuredContent.trip.selfDrive;
  assert.equal(await driven(/^Portugal · September/), true);
  assert.equal(await driven(new RegExp(`^Italy · ${MONTH}`)), false, 'the trip by train from the test before');
  await p.close();
});

test('ways, places and the start town from the words show in the summary line while Claude sets them', { skip }, async () => {
  await emptyDraft();
  const p = await openHost('open_planner', {});
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open Got a Plan' }).click();
  await f.locator('#start-words').fill('Island hopping near Sicily in June, 10 days from Cologne');
  await f.getByRole('button', { name: 'Plan it with AI' }).click();
  await f.locator('.brief').waitFor({ timeout: 30000 });
  const line = await f.locator('.brief').textContent();
  for (const x of ['June', 'Island hopping', 'Sicily', 'from Cologne']) assert.match(line, new RegExp(x), x);
  await p.close();
});

test('words that give nothing to go on are asked of Claude, and the planner follows what Claude saves', { skip }, async () => {
  await emptyDraft();
  const p = await openHost('open_planner', {});
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open Got a Plan' }).click();
  await f.locator('#start-words').fill('Somewhere quiet with good food');
  await f.getByRole('button', { name: 'Plan it with AI' }).click();
  await p.waitForFunction(() => /^New trip in Got a Plan: "Somewhere quiet with good food"( Use only Got a Plan's own tools[^\[]*)? \[Got a Plan planner · answer key "new\|start"\]$/.test(window.__messages?.at(-1)?.content[0].text));
  assert.ok((await p.evaluate(() => window.__messages.at(-1).content[0].text)).length < 220, 'what the traveller sees in the chat box is short');
  await f.locator('#words').waitFor();
  assert.equal(await f.locator('#words').inputValue(), 'Somewhere quiet with good food');
  assert.equal((await draft()).draft.step, 'prompt');
  await client.callTool({ name: 'save_new_trip_draft', arguments: { country: 'Japan', free_from: addDays(FROM, 30), free_until: addDays(FROM, 50), min_nights: 13, max_nights: 15 } });
  await f.locator('.fsearch .fs-text', { hasText: 'Japan' }).waitFor({ timeout: 30000 });
  assert.equal(await f.locator('.step[aria-current="step"]').textContent(), '2Best time and flights', 'straight to the flights for Japan');
  await p.close();
});

for (const flag of ['__failMessages', '__refuseMessages']) test(`a message Claude never receives (${flag}) leaves no spinner: the words button comes back`, { skip }, async () => {
  await emptyDraft();
  const p = await openHost('open_planner', {});
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open Got a Plan' }).click();
  await f.locator('#start-words').fill('Somewhere quiet with good food');
  await p.evaluate((fl) => { window[fl] = true; }, flag);
  await f.getByRole('button', { name: 'Plan it with AI' }).click();
  await f.locator('#words').waitFor();
  await p.waitForFunction(() => window.__messages.length > 0);
  const go = f.locator('#words-go');
  await go.waitFor();
  for (let i = 0; i < 100 && !(await go.isEnabled()); i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(await go.isEnabled(), 'the button can be pressed again');
  assert.match(await go.textContent(), /Plan it with AI/);
  assert.equal(await f.locator('.note.busy').count(), 0, 'no "Your assistant is on it" note stays');
  await p.close();
});

test('the start screen has one quiet row: Help, Privacy, Terms open in the browser, and Delete my data asks first', { skip }, async () => {
  const made = await client.callTool({ name: 'create_trip', arguments: { name: 'Row test', start: addDays(FROM, 40), adults: 2, home_airport: 'FRA', stops: [{ place: 'Lisbon', nights: 2 }, { place: 'Porto', nights: 2 }] } });
  assert.equal(made.isError, undefined, made.content[0].text);
  const p = await openHost('open_planner', {});
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open Got a Plan' }).click();
  const row = f.getByRole('navigation', { name: 'Help and data' });
  await row.waitFor();
  for (const [name, path] of [['Help', '/help'], ['Privacy', '/privacy'], ['Terms', '/terms']]) {
    await row.getByRole('button', { name }).click();
    await p.waitForFunction((x) => window.__links.some((u) => u.endsWith(x)), path);
  }
  await row.getByRole('button', { name: 'Delete my data' }).click();
  await f.getByRole('button', { name: 'Keep' }).click();
  assert.match((await client.callTool({ name: 'list_trips', arguments: {} })).content[0].text, /Row test/, 'Keep leaves the trips');
  await row.getByRole('button', { name: 'Delete my data' }).click();
  await f.getByRole('button', { name: 'Delete everything' }).click();
  await f.getByRole('region', { name: 'How it works' }).waitFor();
  assert.doesNotMatch((await client.callTool({ name: 'list_trips', arguments: {} })).content[0].text, /Row test/);
  await p.close();
});

test('the countries ticked to compare can be cleared at once', { skip }, async () => {
  await client.callTool({ name: 'plan_new_trip', arguments: { compare: ['Vietnam', 'Thailand', 'Japan'], step: 'where', way: 'when' } });
  const p = await openHost('plan_new_trip', {});
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('.picked', { hasText: '3 of 8 ticked' }).waitFor();
  const japan = f.getByRole('checkbox', { name: 'Compare Japan' });
  await japan.click();
  await f.locator('.picked', { hasText: '2 of 8 ticked' }).waitFor();
  assert.deepEqual([await japan.count(), await japan.isChecked()], [1, false], 'one unticked stays in the list while the step is open');
  await f.getByRole('button', { name: 'Clear all' }).click();
  await f.locator('.picked').waitFor({ state: 'detached' });
  assert.deepEqual((await draft()).draft.compare, []);
  await p.close();
});

test('on a phone the map is the top of Where, and shows what is ticked in the list under it', { skip }, async () => {
  await client.callTool({ name: 'plan_new_trip', arguments: { reset: true, way: 'when', step: 'where', free_from: FROM, free_until: UNTIL, min_nights: 13, max_nights: 16 } });
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, a, o]) => window.startHost(u, a, 'light', o), [srv.url, {}, { inline: [390, 420], full: [390, 800], tool: 'plan_new_trip' }]);
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('.dests').waitFor();
  const y = (sel) => f.locator(sel).first().evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
  assert.ok((await y('.nt-hero .world-box')) < (await y('.dests')), 'the map comes first');
  assert.ok((await f.locator('.dests li').nth(1).boundingBox()).y < 700, 'and the first countries are on the screen with it');
  assert.equal(await f.locator('.wa-land .go').count(), 0, 'it is for looking: a country there is too small for a finger');
  const pins = f.locator('.wa-pin:not(.gone)'), before = await pins.count(), name = await f.locator('.dest:not(.on) .dname b').first().textContent();
  await f.getByRole('checkbox', { name: `Compare ${name}` }).click();
  await pins.nth(before).waitFor({ state: 'attached' });
  assert.ok((await pins.locator('b > span').allTextContents()).includes(name), 'the one ticked is on the map');
  const box = await f.locator('.refine summary').boundingBox();
  assert.ok(box.height >= 44, 'Refine is a full-size tap target');
  await p.close();
});

test('first use: a fresh account sees the welcome and how it works, and it goes once a trip exists', { skip }, async () => {
  await client.callTool({ name: 'delete_my_data', arguments: { confirm: true } });
  const open = async () => {
    const p = await openHost('open_planner', {});
    const f = p.frameLocator('#planner');
    // With its one trip the planner opens on that trip: the start screen is under Home
    if (!(await f.locator('.home').count())) {
      await f.getByRole('button', { name: /^Open (Got a Plan|planner)$/ }).click();
      await f.locator('#app[data-layout="app"]').waitFor();
      if (!(await f.locator('.home').count())) await f.getByRole('navigation', { name: 'Got a Plan' }).getByRole('button', { name: 'Home', exact: true }).click();
      await f.locator('.home').waitFor();
    }
    return { p, f };
  };
  let { p, f } = await open();
  const starts = f.locator('.home-hero').getByRole('button', { name: /^Plan a trip to / });
  assert.ok(await starts.count() >= 4, 'the world has countries to start with');
  assert.deepEqual(await f.locator('.first-steps li b').allTextContents(), ['Say what you have in mind', 'Pick what you want to see', 'Get your route']);
  assert.equal(await f.getByRole('heading', { name: 'Your trips' }).count(), 0);
  await p.close();
  await client.callTool({ name: 'create_trip', arguments: { name: 'Island hop', start: START, adults: 2, home_airport: 'FRA', stops: [{ place: 'Koh Lanta', nights: 3 }] } });
  ({ p, f } = await open());
  await f.getByRole('heading', { name: 'Your trips' }).waitFor();
  assert.equal(await f.locator('.first').count(), 0);
  assert.deepEqual(await f.locator('.home-hero .wa-pin').evaluateAll((l) => l.map((e) => e.getAttribute('aria-label'))), ['Island hop'], 'and now the trip');
  await p.close();
});

test('the Best time and flights step without a country asks for one, and without dates shows the months with "Plan the days first"', { skip }, async () => {
  await client.callTool({ name: 'plan_new_trip', arguments: { reset: true, way: 'where', step: 'country' } });
  const p = await openHost('plan_new_trip', {});
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#c-q').waitFor();
  await f.locator('.steps .step', { hasText: 'Best time and flights' }).click();
  await f.locator('.empty', { hasText: 'Pick a country first.' }).waitFor();
  assert.equal(await f.locator('.step[aria-current="step"]').textContent(), '2Best time and flights');
  await f.getByRole('button', { name: 'Choose a country' }).click();
  await f.locator('#c-q').fill('portu');
  await f.getByRole('button', { name: /^Portugal/ }).click();
  await f.locator('#days-first').waitFor();
  // no dates yet: the step's tab stays on the months, never on a flight search for dates nobody gave
  await f.locator('.steps .step', { hasText: 'Country' }).click();
  await f.locator('#c-q').waitFor();
  await f.locator('.steps .step', { hasText: 'Best time and flights' }).click();
  await f.locator('#days-first').waitFor();
  assert.equal(await f.locator('.months.chosen').count(), 0);
  assert.equal((await draft()).draft.step, 'season');
  await p.close();
});
