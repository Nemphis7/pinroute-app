// The planner inside a stand-in host, the way a traveller uses it: the trip card in the chat, then full screen,
// changing nights, choosing and booking flights, asking Claude for flights, picks and ferries and seeing what Claude
// saved, a flight whose date moved, and a host without full screen. Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, THAILAND_TRIP, START, LAST_DAY, KBV_BKK, shortDay, addDays, toTrip } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, page, tripId, hostJs;
const OUT = `out|FRA|BKK|${START}`;
const LANTA = THAILAND_TRIP.stops.findIndex((x) => x.place === 'Koh Lanta');

async function openHost(opts) {
  const p = await browser.newPage({ viewport: { width: 1200, height: 1700 } });
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, id, o]) => window.startHost(u, { trip_id: id }, 'light', o), [srv.url, tripId, opts]);
  await p.frameLocator('#planner').locator('#strip .seg, .row.stop').first().waitFor();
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
  tripId = (await client.callTool({ name: 'create_trip', arguments: THAILAND_TRIP })).structuredContent.trip.id;
  browser = await chromium.launch();
  page = await openHost({ inline: [760, 400], full: [1100, 900] });
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });
// Refresh in the waiting rows, tapped only if it is still there: the planner looks again by itself every few seconds while
// it waits, and once a look brings in what Claude saved, the waiting rows and their Refresh are gone. A click that
// waited for the button could find it gone and time out; this checks and taps in one step in the page.
const tapRefresh = (within) => within.getByRole('button', { name: 'Refresh' }).evaluateAll((buttons) => buttons.forEach((b) => b.click()));

const frame = () => page.frameLocator('#planner');
const leg = (key) => frame().locator(`.row[data-leg="${key}"]`);
const lastMessage = () => page.evaluate(() => window.__messages.at(-1).content[0].text);
const lastContext = () => page.evaluate(() => window.__context.at(-1)?.content[0].text || '');
const server = async () => (await client.callTool({ name: 'open_planner', arguments: { trip_id: tripId } })).structuredContent;

test('in the chat: a trip card with the nights strip, the next step, a map and two actions', { skip }, async () => {
  assert.equal(await frame().locator('#app').getAttribute('data-layout'), 'card');
  assert.equal(await frame().locator('#name').textContent(), 'Thailand island hop');
  assert.match(await frame().locator('#sub').textContent(), /2 travellers · 14 nights/);
  assert.equal(await frame().locator('#strip .seg').count(), 7, 'one segment per stay; the last stop has no nights');
  assert.match(await frame().locator('#strip .seg').nth(4).getAttribute('aria-label'), /^Koh Phi Phi, 3 nights/);
  assert.equal(await frame().locator('#status').textContent(), '', 'the settled count is in the planner, not on the card');
  assert.equal(await frame().locator('#progress .pring').count(), 0);
  assert.ok(await frame().locator('#card-map svg.map').isVisible(), 'the trip\'s own map is the picture');
  assert.equal(await frame().locator('#app svg.map').count(), 1, 'and the only one');
  assert.equal(await frame().locator('button.next').count(), 1, 'the next step is the main action');
  assert.deepEqual(await frame().locator('#open-row button').allTextContents(), ['Open planner']);
  assert.ok(await frame().locator('#panes').isHidden());
});

test('opens full screen: the whole trip, every stop and ride, beside its map', { skip }, async () => {
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('#app[data-layout="app"]').waitFor();
  assert.deepEqual(await page.evaluate(() => window.__modes), ['fullscreen']);
  assert.equal(await frame().locator('.row.stop').count(), 8);
  assert.equal(await frame().locator('.row.leg').count(), 9, 'out, seven between stops, home');
  assert.match(await leg(KBV_BKK).textContent(), new RegExp(`^Flight to Bangkok${shortDay(LAST_DAY)} · KBV → BKK.*To choose$`));
  assert.match(await frame().locator('.row.leg', { hasText: 'Ferry' }).first().textContent(), /To choose/);
  assert.ok(await frame().locator('#detail').isHidden(), 'one page at a time: no stop is open yet');
  assert.deepEqual(await frame().locator('.tb-part b').allTextContents(), (await frame().locator('.row.stop').evaluateAll((l) => l.filter((e) => /\d nights?/.test(e.textContent)).map((e) => e.querySelector('.place').textContent))), 'the bar has a part for every stay');
  assert.equal(await frame().locator('.aside-map svg.map .pin').count(), 7, 'Bangkok twice, one pin');
});

test('changes nights in place, moves the dates, and tells Claude', { skip }, async () => {
  await frame().locator('.row.stop', { hasText: 'Koh Lanta' }).click();
  assert.equal(await frame().locator('.detail h2').textContent(), 'Koh Lanta');
  assert.ok(await frame().locator('.list').isHidden(), 'the stop takes the place of the trip');
  await frame().getByRole('button', { name: 'One night more' }).click();
  await frame().locator('.stepper .val', { hasText: '4 nights' }).waitFor();
  assert.equal((await server()).stops[LANTA].nights, 4);
  assert.match(await frame().locator('#sub').textContent(), /15 nights/);
  assert.match(await lastContext(), /changed Koh Lanta to 4 nights/);
  await frame().getByRole('button', { name: 'One night fewer' }).click();
  await frame().locator('.stepper .val', { hasText: '3 nights' }).waitFor();
  assert.equal((await server()).trip.end, LAST_DAY);
});

test('shows fares for a flight leg and saves the choice as a ticket', { skip }, async () => {
  await toTrip(frame());
  await leg(KBV_BKK).click();
  await frame().getByRole('button', { name: 'Find flights' }).click();
  await frame().locator('.fare').first().waitFor();
  assert.ok(await frame().locator('.fare').count() >= 5);
  assert.equal(await frame().locator('.dbar').count(), 5, 'the day and two either side');
  assert.equal(await frame().locator('.dbar.here').count(), 1);
  assert.equal(await frame().locator('.dbar.low').count(), 1, 'the cheapest day is marked');
  assert.match(await frame().locator('.quotes').textContent(), /Airlines.*Trip\.com.*Compare on Trip\.com/);
  assert.match(await frame().locator('.fare').first().locator('.ftags').textContent(), /Cheapest/, 'the cheapest fare is marked');
  const all = await frame().locator('.fare').count();
  await frame().getByRole('button', { name: /^Evening/ }).click();
  const evening = await frame().locator('.fare .dep').allTextContents();
  assert.ok(evening.every((t) => t.slice(0, 5) >= '18:00'), evening.join(' / '));
  await frame().getByRole('button', { name: 'Clear 1 filter' }).click();
  assert.equal(await frame().locator('.fare').count(), all, 'clearing the filters shows every fare again');
  await frame().getByRole('button', { name: 'Fastest' }).click();
  assert.equal(await frame().locator('.fare').count(), all);
  await frame().getByRole('button', { name: 'Cheapest' }).click();
  await frame().locator('.fare').first().getByRole('button', { name: 'Choose' }).click();
  await frame().locator('.ticket').waitFor();
  assert.match(await frame().locator('.ticket').textContent(), /KBV.*BKK.*€\d+.*for 2/);
  await toTrip(frame());
  assert.match(await leg(KBV_BKK).textContent(), /Chosen/);
  assert.match(await lastContext(), new RegExp(`chose .* for Ao Nang → Bangkok on ${LAST_DAY}`));
  assert.match(await frame().locator('#status').textContent(), /1 of 4 flights chosen/);
});

test('marks the flight booked, then removes it', { skip }, async () => {
  await leg(KBV_BKK).click();
  await frame().getByRole('button', { name: 'Mark booked', exact: true }).click();
  await frame().getByRole('button', { name: 'Booked', exact: true }).waitFor();
  assert.equal((await server()).legs.find((l) => l.key === KBV_BKK).booked, true);
  await toTrip(frame());
  assert.match(await leg(KBV_BKK).textContent(), /Booked/);
  await leg(KBV_BKK).click();
  await frame().getByRole('button', { name: 'Booked', exact: true }).click();
  await frame().getByRole('button', { name: 'Mark booked', exact: true }).waitFor();
  await frame().getByRole('button', { name: 'Remove' }).click();
  await frame().getByRole('button', { name: 'Find flights' }).waitFor();
  assert.equal((await server()).legs.find((l) => l.key === KBV_BKK).chosen, null);
  await toTrip(frame());
  assert.match(await leg(KBV_BKK).textContent(), /To choose/);
});

test('a flight leg has one Find flights button: Got a Plan searches and Claude searches the flight sites too', { skip }, async () => {
  await toTrip(frame());
  await leg(OUT).click();
  const acts = await frame().locator('.detail .acts').first().locator('button').allTextContents();
  assert.deepEqual(acts.map((t) => t.trim()), ['Find flights']);
  assert.equal(await frame().getByRole('button', { name: /Ask (Claude|your assistant) to find flights|Compare on Trip\.com|Compare on Aviasales/ }).count(), 0);
  const before = await page.evaluate(() => window.__messages.length);
  await frame().getByRole('button', { name: 'Find flights' }).click();
  await frame().locator('.fare').first().waitFor();
  await page.waitForFunction((n) => window.__messages.length > n, before);
  const msg = await lastMessage();
  assert.match(msg, /^Find flights from Frankfurt.*\(FRA\) to .*\(BKK\)/);
  assert.match(msg, /flight-search connectors I have in Claude \(Kiwi\.com, Expedia, eDreams or lastminute\.com, whichever are connected\); Got a Plan's own airline search already runs/);
  assert.match(msg, new RegExp(`choose_flight \\(trip_id "${tripId}", leg_key "${OUT.replaceAll('|', '\\|')}"`));
  assert.match(await frame().locator('.leg-sites').textContent(), /Your assistant is also searching your flight sites/);
});

test('asks Claude for local picks and shows them once saved', { skip }, async () => {
  await toTrip(frame());
  await frame().locator('.row.stop', { hasText: 'Koh Lanta' }).click();
  const before = await page.evaluate(() => window.__messages.length);   // the flight ask before it is already there
  await frame().getByRole('button', { name: 'Ask your assistant for local picks' }).click();
  await page.waitForFunction((n) => window.__messages.length > n, before);
  assert.match(await lastMessage(), /save_local_picks \(place: "Koh Lanta"\)/);
  // While the assistant researches, the waiting rows offer Refresh; nothing was saved, so nothing can take it away yet
  const researching = frame().locator('.skel', { hasText: 'Your assistant is researching picks for Koh Lanta' });
  await researching.getByRole('button', { name: 'Refresh' }).waitFor();
  await client.callTool({ name: 'save_local_picks', arguments: { place: 'Koh Lanta', picks: [{ name: 'Time for Lime', kind: 'food', why: 'Cooking class and dinner on Klong Dao beach.', source_url: 'https://www.reddit.com/r/Thailand/' }] } });
  await tapRefresh(researching);
  await frame().locator('.pickdeck .dcard.front', { hasText: 'Time for Lime' }).waitFor();
  assert.match(await frame().locator('.pickdeck h3').textContent(), /Pick what you like in Koh Lanta/);
  await frame().getByRole('button', { name: 'Source · reddit.com' }).click();
  await page.waitForFunction(() => window.__links.includes('https://www.reddit.com/r/Thailand/'));
  // Kept: it leaves the deck and lands on an evening of the stay
  await frame().locator('.pickdeck').getByRole('button', { name: 'Keep Time for Lime' }).click();
  // (it stood in that evening as a suggestion before, so wait for the kept one, and for the card to have flown out)
  await frame().locator('.plan .s-evening .plan-item:not(.suggested)', { hasText: 'Time for Lime' }).waitFor();
  await frame().locator('.pickdeck').waitFor({ state: 'detached' });
  assert.match(await frame().locator('.sorted').textContent(), /All sorted: 1 kept in Koh Lanta/);
  const saved = (await client.callTool({ name: 'get_local_picks', arguments: { place: 'Koh Lanta' } })).structuredContent.picks;
  assert.equal(saved[0].status, 'keep');
  // Moved to the first day's afternoon: pinned there for good
  await frame().locator('.pi-main', { hasText: 'Time for Lime' }).click();
  await frame().locator('.pi-edit').getByRole('button', { name: 'Afternoon' }).click();
  await frame().locator('.plan .pday').first().locator('.s-afternoon .plan-item', { hasText: 'Time for Lime' }).waitFor();
  const moved = (await client.callTool({ name: 'get_local_picks', arguments: { place: 'Koh Lanta' } })).structuredContent.picks[0];
  assert.equal(moved.slot, 'afternoon');
  assert.match(moved.date, /^\d{4}-\d{2}-\d{2}$/);
  // Taken out again: skipped, with a way back
  await frame().locator('.pi-main', { hasText: 'Time for Lime' }).click();
  await frame().locator('.pi-edit').getByRole('button', { name: 'Remove' }).click();
  await frame().locator('.skipped summary', { hasText: 'Skipped (1)' }).waitFor();
  assert.equal(await frame().locator('.plan').count(), 0);
});

test('a stop\'s hotel: a Booking.com search for its nights, Claude\'s pick saved, marked booked and removed', { skip }, async () => {
  await toTrip(frame());
  await frame().locator('.row.stop', { hasText: 'Koh Lanta' }).click();
  const stay = frame().locator('.detail .stay');
  assert.match(await stay.textContent(), /Where to stay.*To choose.*3 nights/);
  await stay.getByRole('button', { name: 'Find hotels on Booking.com' }).click();
  await page.waitForFunction(() => /booking\.com\/searchresults/.test(window.__links.at(-1)));
  const link = new URL(await page.evaluate(() => window.__links.at(-1)));
  assert.equal(link.searchParams.get('ss'), 'Koh Lanta, Thailand');
  assert.equal(link.searchParams.get('group_adults'), '2');
  await stay.getByRole('button', { name: 'Ask your assistant where to stay' }).click();
  await page.waitForFunction(() => window.__messages.length > 1);
  const key = (await server()).stays.find((x) => x.place === 'Koh Lanta').key;
  assert.ok((await lastMessage()).includes(`choose_stay (trip_id "${tripId}", stay_key "${key}")`));
  assert.ok((await lastMessage()).includes(`hotel_link (trip_id "${tripId}", stop `), 'the stop\'s Booking.com search comes with the answer');
  assert.match(await lastMessage(), /hotel-search connector in Claude/, 'the traveller\'s own hotel connectors have the places and prices');
  assert.match(await lastMessage(), /For flights, tours and getting between places, use only Got a Plan's own tools/);
  assert.doesNotMatch(await lastMessage(), /cleanliness and quiet/, 'reviews are pointed at only for what the traveller asked');
  // While the assistant looks, the waiting rows offer Refresh; nothing was saved, so nothing can take it away yet
  const looking = stay.locator('.skel', { hasText: 'Your assistant is suggesting where to stay in Koh Lanta' });
  await looking.getByRole('button', { name: 'Refresh' }).waitFor();
  await client.callTool({ name: 'choose_stay', arguments: { trip_id: tripId, stay_key: key, name: 'Lanta Sand Resort', price: 240, currency: 'EUR', source: 'Booking.com', link: 'https://www.booking.com/hotel/th/lanta-sand.html' } });
  await tapRefresh(looking);
  await stay.locator('.stay-ticket', { hasText: 'Lanta Sand Resort' }).waitFor();
  assert.match(await stay.textContent(), /Chosen/);
  await stay.getByRole('button', { name: 'Mark booked' }).click();
  await stay.getByRole('button', { name: 'Booked', exact: true }).waitFor();
  assert.equal((await server()).stays.find((x) => x.key === key).chosen.booked, true);
  await stay.getByRole('button', { name: 'Choose another hotel' }).click();
  await frame().locator('.dlg').getByRole('button', { name: 'Take it off' }).click();        // it is booked: asked first
  await stay.getByRole('button', { name: 'Find hotels on Booking.com' }).waitFor();
  assert.equal((await server()).stays.find((x) => x.key === key).chosen, null);
});

test('a stop\'s hotel: saved options show as cards, Choose picks one and the way back brings the cards again', { skip }, async () => {
  await toTrip(frame());
  await frame().locator('.row.stop', { hasText: 'Koh Lanta' }).click();
  const stay = frame().locator('.detail .stay');
  const key = (await server()).stays.find((x) => x.place === 'Koh Lanta').key;
  const opt = (n) => ({ name: `Lanta Option ${n}`, link: `https://www.booking.com/hotel/th/lanta-${n}.html`, stars: 4, score: 8.4, reviews: 512, price: 200 + n, currency: 'EUR', meals: 'breakfast', note: 'Beach side' });
  await client.callTool({ name: 'save_stay_options', arguments: { trip_id: tripId, stay_key: key, options: [1, 2, 3, 4, 5].map(opt) } });
  await tapRefresh(stay);
  await stay.locator('.stay-opt').first().waitFor();
  assert.equal(await stay.locator('.stay-opt').count(), 5);
  // Each card says what a night costs beside the stay's total, and the cheapest one is marked
  const nights = (await server()).stays.find((x) => x.key === key).nights;
  assert.ok(nights > 1, 'the test stop has more than one night');
  const perNight = (p) => `€${Math.round(p / nights)} a night`;
  assert.match(await stay.locator('.stay-opt', { hasText: 'Lanta Option 3' }).textContent(), new RegExp(`${nights} nights · ${perNight(203)}`));
  assert.equal(await stay.locator('.so-low').count(), 1, 'one card is the lowest price');
  assert.match(await stay.locator('.stay-opt', { has: frame().locator('.so-low') }).textContent(), /Lanta Option 1/);
  await stay.locator('.stay-opt', { hasText: 'Lanta Option 2' }).getByRole('button', { name: 'Choose' }).click();
  await stay.locator('.stay-ticket', { hasText: 'Lanta Option 2' }).waitFor();
  assert.match(await stay.locator('.stay-ticket').textContent(), new RegExp(perNight(202)), 'the chosen hotel keeps its price a night');
  assert.equal(await stay.locator('.stay-opt').count(), 0, 'the cards give way to the pick');
  assert.equal((await server()).stays.find((x) => x.key === key).chosen.link, 'https://www.booking.com/hotel/th/lanta-2.html');
  await stay.getByRole('button', { name: 'Choose another hotel' }).click();
  await stay.locator('.stay-opt').first().waitFor();
  assert.equal(await stay.locator('.stay-opt').count(), 5, 'the cards come back');
  // A tie for the lowest price, or prices in two currencies, marks no card
  await client.callTool({ name: 'save_stay_options', arguments: { trip_id: tripId, stay_key: key, options: [opt(1), { ...opt(2), price: 201 }, opt(3)] } });
  await tapRefresh(stay);
  await stay.locator('.stay-opt').nth(2).waitFor();
  await stay.locator('.stay-opt').nth(3).waitFor({ state: 'detached' });
  assert.equal(await stay.locator('.so-low').count(), 0, 'a tie marks none');
  await client.callTool({ name: 'save_stay_options', arguments: { trip_id: tripId, stay_key: key, options: [opt(1), { ...opt(2), currency: 'USD' }] } });
  await tapRefresh(stay);
  await stay.locator('.stay-opt').nth(2).waitFor({ state: 'detached' });
  assert.equal(await stay.locator('.so-low').count(), 0, 'two currencies mark none');
  // A card with no price shows its nights only, and one priced card alone is not marked
  const { price, currency, ...bare } = opt(4);
  await client.callTool({ name: 'save_stay_options', arguments: { trip_id: tripId, stay_key: key, options: [bare] } });
  await tapRefresh(stay);
  await stay.locator('.stay-opt').nth(1).waitFor({ state: 'detached' });
  const lone = await stay.locator('.stay-opt').textContent();
  assert.match(lone, new RegExp(`${nights} nights`));
  assert.doesNotMatch(lone, /a night|NaN/, 'no price, no price a night');
  await client.callTool({ name: 'save_stay_options', arguments: { trip_id: tripId, stay_key: key, options: [bare, opt(5)] } });
  await tapRefresh(stay);
  await stay.locator('.stay-opt', { hasText: 'Lanta Option 5' }).waitFor();
  assert.equal(await stay.locator('.so-low').count(), 0, 'one priced card is not marked');
});

test('a stop\'s hotel: chips for what matters filter the Booking.com search and go into what Claude is asked', { skip }, async () => {
  await toTrip(frame());
  await frame().locator('.row.stop', { hasText: 'Koh Lanta' }).click();
  const stay = frame().locator('.detail .stay');
  const prefs = stay.locator('.hprefs');
  assert.equal(await prefs.locator('.hp-title').textContent(), 'What do you want from a place to stay?', 'nothing picked yet: asked as a question, for every stop');
  assert.match(await prefs.textContent(), /Tap what matters, for every stop or only Koh Lanta\./);
  await prefs.getByRole('button', { name: 'Mid-range' }).click();
  assert.equal(await prefs.locator('.hp-title').textContent(), 'What matters to you');
  await prefs.getByRole('button', { name: 'Breakfast' }).click();
  await prefs.getByRole('button', { name: 'Quiet' }).click();
  assert.equal(await prefs.getByRole('button', { name: 'Mid-range' }).getAttribute('aria-pressed'), 'true', 'a tap shows at once');
  const want = JSON.stringify({ price: 'mid', wants: ['breakfast', 'quiet'] });
  for (let i = 0; i < 40 && JSON.stringify((await server()).hotels.prefs) !== want; i++) await page.waitForTimeout(100);
  assert.equal(JSON.stringify((await server()).hotels.prefs), want, 'every tap is saved');
  assert.equal(await prefs.getByRole('button', { name: 'Breakfast' }).getAttribute('aria-pressed'), 'true');
  assert.match(await prefs.textContent(), /your assistant also looks for quiet/);
  await stay.getByRole('button', { name: 'Find hotels on Booking.com' }).click();
  await page.waitForFunction(() => /nflt=/.test(window.__links.at(-1)));
  assert.equal(new URL(await page.evaluate(() => window.__links.at(-1))).searchParams.get('nflt'), 'class=3;class=4;mealplan=1');
  await stay.getByRole('button', { name: 'Ask your assistant where to stay' }).click();
  await page.waitForFunction(() => /What matters to me/.test(window.__messages.at(-1).content[0].text));
  assert.match(await lastMessage(), /What matters to me: a mid-range price \(3 to 4 stars\); breakfast included; a quiet place/);
  await prefs.getByRole('button', { name: 'Clear' }).click();
  for (let i = 0; i < 40 && (await server()).hotels.prefs; i++) await page.waitForTimeout(100);
  assert.equal((await server()).hotels.prefs, null);
});

test('flags a chosen flight whose date moved, and clears it', { skip }, async () => {
  await client.callTool({ name: 'choose_flight', arguments: { trip_id: tripId, leg_key: KBV_BKK, summary: 'Thai AirAsia, 11:40 KBV → 12:55 DMK', price: 138, currency: 'EUR', source: 'LetsFG' } });
  await toTrip(frame());
  await frame().locator('.row.stop', { hasText: 'Koh Lanta' }).click();
  await frame().getByRole('button', { name: 'One night more' }).click();
  await frame().locator('.stepper .val', { hasText: '4 nights' }).waitFor();
  const moved = `leg|KBV|BKK|${addDays(LAST_DAY, 1)}`;
  await toTrip(frame());
  assert.match(await leg(moved).textContent(), /Date moved/);
  await leg(moved).click();
  assert.match(await frame().locator('.detail .note.warn').textContent(), new RegExp(`chosen for ${shortDay(LAST_DAY)}, before the dates moved: Thai AirAsia`));
  await frame().getByRole('button', { name: 'Remove it' }).click();
  await frame().locator('.detail .note.warn').waitFor({ state: 'detached' });
  await toTrip(frame());
  assert.match(await leg(moved).textContent(), /To choose/);
  await frame().locator('.row.stop', { hasText: 'Koh Lanta' }).click();
  await frame().getByRole('button', { name: 'One night fewer' }).click();
  await frame().locator('.stepper .val', { hasText: '3 nights' }).waitFor();
});

test('a ferry: searches 12Go for its day, Claude saves the ways to go, the traveller picks one and books it', { skip }, async () => {
  const ferry = (await server()).legs.find((l) => l.fromName === 'Koh Phi Phi' && l.toName === 'Koh Lanta');
  await toTrip(frame());
  await leg(ferry.key).click();
  assert.match(await frame().locator('.detail .meta').first().textContent(), /^Ferry · .* · \d+ km in a straight line$/);
  // Got a Plan's own search gives the booking sites for the leg's day straight away
  await frame().getByRole('button', { name: `Search 12Go for ${shortDay(ferry.date)}` }).click();
  await page.waitForFunction(() => window.__links.some((u) => u.startsWith('https://12go.asia/en/travel/koh-phi-phi/koh-lanta?date=')));
  await frame().getByRole('button', { name: 'Routes on Rome2Rio' }).waitFor();
  await frame().getByRole('button', { name: 'Find ferries and buses' }).click();
  await page.waitForFunction(() => /Find the ferries, buses, minivans or trains from Koh Phi Phi to Koh Lanta/.test(window.__messages.at(-1).content[0].text));
  const msg = await lastMessage();
  assert.ok(msg.includes(`save_transport_options (trip_id "${tripId}", leg_key "${ferry.key}")`) && msg.includes('find_transport'));
  assert.match(msg, /From what you know.*use only Got a Plan's own tools/si, 'getting around is answered without other travel tools');
  await frame().getByText(/Your assistant is working out the ferries/).waitFor();
  // while the assistant looks, a ferry booked already can still be marked; the search button waits
  assert.equal(await frame().getByRole('button', { name: 'Mark booked', exact: true }).isVisible(), true, 'Mark booked stays while the assistant works');
  assert.equal(await frame().getByRole('button', { name: 'Find ferries and buses' }).count(), 0);
  // Claude saves two ways; the open planner shows them as they land
  await client.callTool({ name: 'save_transport_options', arguments: { trip_id: tripId, leg_key: ferry.key, options: [
    { mode: 'ferry', operator: 'Phi Phi Cruiser', depart: '09:00', arrive: '10:30', minutes: 90, price: 500, currency: 'THB', per_person: true, from_point: 'Tonsai pier', to_point: 'Saladan pier' },
    { mode: 'speedboat', operator: 'Andaman Wave', depart: '13:30', arrive: '14:15', minutes: 45, price: 900, currency: 'THB', per_person: true, note: 'Nov to Apr' }] } });
  const cards = frame().locator('.detail .pick.ride');
  await cards.first().waitFor({ timeout: 25000 });
  assert.equal(await cards.count(), 2);
  assert.match(await cards.first().textContent(), /Ferry · Phi Phi Cruiser.*09:00 → 10:30 · 1 h 30 min · THB\s?500 each/s);
  await cards.first().getByRole('button', { name: 'Choose' }).click();
  await frame().locator('.ride-ticket').waitFor();
  assert.match(await frame().locator('.ride-ticket').textContent(), /09:00 → 10:30.*Ferry · Phi Phi Cruiser · Tonsai pier → Saladan pier · book on 12Go/s);
  await frame().getByRole('button', { name: 'Book on 12Go' }).waitFor();
  await frame().getByRole('button', { name: 'Mark booked', exact: true }).click();
  await frame().getByRole('button', { name: 'Booked', exact: true }).waitFor();
  await toTrip(frame());
  assert.match(await leg(ferry.key).textContent(), /Booked/);
  assert.match(await frame().locator('#status').textContent(), /1 of 5 ferries and rides chosen/);
});

test('the open planner follows what Claude saves in the chat', { skip }, async () => {
  await toTrip(frame());
  const sok = (await server()).stops.find((x) => x.place === 'Khao Sok');
  await client.callTool({ name: 'set_nights', arguments: { trip_id: tripId, stop: sok.index, nights: sok.nights + 1 } });
  await frame().locator('.row.stop', { hasText: 'Khao Sok' }).locator('.sub', { hasText: `${sok.nights + 1} nights` }).waitFor({ timeout: 25000 });
  await client.callTool({ name: 'set_nights', arguments: { trip_id: tripId, stop: sok.index, nights: sok.nights } });
  await frame().locator('.row.stop', { hasText: 'Khao Sok' }).locator('.sub', { hasText: `${sok.nights} night` }).waitFor({ timeout: 25000 });
});

test('moves along the route with the arrow keys, and Enter opens the one it is on', { skip }, async () => {
  const on = () => frame().locator('body').evaluate(() => document.activeElement?.closest('.row')?.textContent || '');
  await frame().locator('.row.stop', { hasText: 'Khao Sok' }).press('ArrowDown');
  assert.match(await on(), /to Khao Lak/, 'the ride after it');
  await page.keyboard.press('ArrowDown');
  assert.match(await on(), /^\d*Khao Lak/, `then the next stop: ${await on()}`);
  await frame().locator('.trip-bar[aria-valuetext$="Khao Lak"]').waitFor();
  await page.keyboard.press('Enter');
  await frame().locator('.detail h2', { hasText: /^Khao Lak$/ }).waitFor();
});

test('back to chat returns to the card', { skip }, async () => {
  await toTrip(frame());
  await frame().getByRole('button', { name: 'Back to chat' }).click();
  await frame().locator('#app[data-layout="card"]').waitFor();
  assert.deepEqual(await page.evaluate(() => window.__modes), ['fullscreen', 'inline']);
});

test('Claude offers no pip: no Pin button on the card', { skip }, async () => {
  assert.equal(await frame().getByRole('button', { name: 'Pin', exact: true }).count(), 0);
});

test('a host with picture-in-picture: Pin keeps the card on screen, Unpin puts it back in the chat', { skip }, async () => {
  const p = await openHost({ inline: [760, 400], full: [1100, 900], modes: ['inline', 'fullscreen', 'pip'] });
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Pin', exact: true }).click();
  await f.getByRole('button', { name: 'Unpin' }).waitFor();
  assert.equal(await f.locator('#app').getAttribute('data-layout'), 'card', 'the pinned window shows the card');
  await f.getByRole('button', { name: 'Unpin' }).click();
  await f.getByRole('button', { name: 'Pin', exact: true }).waitFor();
  // Full screen offers Pin too, beside Back to chat
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#app[data-layout="app"]').waitFor();
  await f.locator('.bar-row').getByRole('button', { name: 'Pin', exact: true }).click();
  await f.locator('#app[data-layout="card"]').waitFor();
  assert.deepEqual(await p.evaluate(() => window.__modes), ['pip', 'inline', 'fullscreen', 'pip']);
  await p.close();
});

test('a host without full screen shows the planner in place, one pane at a time', { skip }, async () => {
  const p = await openHost({ inline: [420, 1400], modes: ['inline'] });
  const f = p.frameLocator('#planner');
  assert.equal(await f.locator('#app').getAttribute('data-layout'), 'stacked');
  assert.ok(await f.locator('.list').isVisible());
  await f.locator('.row.stop', { hasText: 'Koh Lanta' }).click();
  await f.locator('.detail').waitFor();
  assert.ok(await f.locator('.list').isHidden());
  assert.equal(await f.locator('.detail h2').textContent(), 'Koh Lanta');
  await toTrip(f);
  assert.ok(await f.locator('.list').isVisible());
  await p.close();
});
