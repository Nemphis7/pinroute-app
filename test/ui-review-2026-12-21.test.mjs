// Weekly planner review, 21 Dec 2026: a fare card on the new trip's Flights step says it lands the next day and, once it
// is a day or more old, on which day it was checked; and a dialog opened while a toast shows covers the toast too, so
// the toast's Next can't be tapped behind it. Runs in the stand-in host; skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, START, addDays, toTrip } from './helpers.mjs';
import { checkedAt } from '../ui/dom.js';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, hostJs;
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r.structuredContent; };
const OUT = addDays(START, 20), BACK = addDays(OUT, 14);

before(async () => {
  if (!chromium) return;
  hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

async function host(tool, args, { phone = false, later = 0, hold = false } = {}) {
  const p = await browser.newPage(phone ? { viewport: { width: 390, height: 760 }, hasTouch: true } : { viewport: { width: 1160, height: 900 } });
  p.on('pageerror', (e) => console.error('page error:', e.message));
  // A toast goes after 6.5 seconds: here it waits, as the clicks that follow it can take longer than that on a busy computer
  if (hold) await p.addInitScript(() => { const wait = window.setTimeout; window.setTimeout = (f, ms, ...rest) => wait(f, ms === 6500 ? 120000 : ms, ...rest); });
  if (later) await p.clock.setFixedTime(new Date(Date.now() + later));     // the planner opened some days after the fares were found
  await p.goto(`${srv.base}/__host`);
  const opts = phone ? { inline: [390, 420], full: [390, 760], tool, context: { platform: 'mobile', safeAreaInsets: { top: 0, right: 0, bottom: 90, left: 0 } } } : { inline: [760, 420], full: [1160, 900], tool };
  await p.evaluate(([u, a, o]) => window.startHost(u, a, 'light', o), [srv.url, args, opts]);
  return [p, p.frameLocator('#planner')];
}

test('when a fare was checked: the time on that day, the day and time once it is older', () => {
  const at = new Date(2027, 2, 8, 14, 5);         // local time, as the planner shows it
  assert.equal(checkedAt(at.toISOString(), new Date(2027, 2, 8, 23, 50)), '14:05');
  assert.equal(checkedAt(at.toISOString(), new Date(2027, 2, 11, 9, 0)), 'Mon 8 Mar, 14:05');
  assert.equal(checkedAt('not a date'), '');
});

test('Flights step: a fare landing the next day says "(+1)", and one from days ago says the day it was checked', { skip }, async () => {
  await call('save_new_trip_draft', { country: 'Thailand', free_from: addDays(OUT, -3), free_until: addDays(BACK, 3), min_nights: 13, max_nights: 16, home_airports: ['FRA'] });
  await call('save_flight_deals', { country: 'Thailand', deals: [{ from: 'FRA', to: 'BKK', depart: OUT, arrive: addDays(OUT, 1), return: BACK, price: 900, currency: 'EUR', adults: 2, airline: 'Thai Airways', out: 'TG 921, 21:10 FRA → 13:40 BKK', back: 'TG 920, 23:45 BKK → 06:20 FRA (+1)', source: 'Kiwi.com', link: 'https://www.kiwi.com/deep?x=2' }] });
  for (const [later, when] of [[3 * 864e5, /^Checked \w{3} \d{1,2} \w{3}, \d\d:\d\d$/], [0, /^Checked \d\d:\d\d$/]]) {
    const [p, f] = await host('plan_new_trip', {}, { later });
    await f.getByRole('button', { name: 'Open planner' }).click();
    const card = f.locator('.results .fare-card', { hasText: 'Thai Airways' }).first();
    await card.waitFor({ timeout: 20000 });
    assert.match(await card.locator('.fc-leg').first().textContent(), /^Out: Thai Airways TG 921, 21:10 FRA → 13:40 BKK \(\+1\)$/);
    assert.match(await card.locator('.fc-leg').nth(1).textContent(), /^Back: Thai Airways TG 920, 23:45 BKK → 06:20 FRA \(\+1\)$/, 'a line that says it already is left as it is');
    assert.match(await card.locator('.fc-when').textContent(), when);
    await p.close();
  }
});

test('a dialog opened while a toast shows covers the toast: its Next is not tapped behind the dialog', { skip }, async () => {
  const trip = await call('create_trip', { name: 'Islands', start: START, adults: 2, home_airport: 'FRA', stops: [{ place: 'Bangkok', nights: 2 }, { place: 'Koh Samui', nights: 3 }, { place: 'Koh Phangan', nights: 3 }] });
  const ferry = trip.legs.find((l) => l.mode === 'ferry');
  for (const phone of [false, true]) {
    const [p, f] = await host('open_planner', { trip_id: trip.trip.id }, { phone, hold: true });
    await f.getByRole('button', { name: 'Open planner' }).click();
    await f.locator('#app[data-layout="app"]').waitFor();
    await f.locator(`.row[data-leg="${ferry.key}"]`).click();
    await f.getByRole('button', { name: 'Mark booked' }).click();
    const toast = f.locator('.toast', { hasText: 'booked' });
    await toast.waitFor();
    await toTrip(f);
    await f.getByRole('button', { name: 'Trip', exact: true }).click();
    await f.getByRole('menuitem', { name: 'Rename and details…' }).click();
    await f.locator('#ed-name').waitFor();
    assert.equal(await toast.count(), 1, 'the toast is still there, behind the dialog');
    const top = await toast.evaluate((t) => { const r = t.getBoundingClientRect(), el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { toast: t.contains(el), dialog: !!el?.closest('.am-wrap') }; });
    assert.deepEqual(top, { toast: false, dialog: true }, `${phone ? 'phone' : 'desktop'}: the dialog and its backdrop are on top`);
    await f.getByRole('button', { name: 'Cancel' }).click();
    await p.close();
    await call('mark_leg', { trip_id: trip.trip.id, leg_key: ferry.key, booked: false });
  }
});

test('must-sees on a computer: every kind of place can be clicked, none sits past the edge of a row that only scrolls sideways', { skip }, async () => {
  const trip = await call('create_trip', { name: 'Portugal', start: START, adults: 2, home_airport: 'FRA', stops: [{ place: 'Lisbon', nights: 10 }] });
  const [p, f] = await host('open_planner', { trip_id: trip.trip.id });
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.getByRole('button', { name: /Change the route on the map/ }).click();
  const row = f.locator('.bl-kinds');
  await row.locator('.chip').nth(5).waitFor();
  const out = await row.evaluate((r) => { const b = r.getBoundingClientRect(); return [...r.children].filter((c) => { const x = c.getBoundingClientRect(); return x.right > b.right + 1 || x.left < b.left - 1; }).map((c) => c.textContent); });
  assert.deepEqual(out, [], `in reach without scrolling sideways (${await row.locator('.chip').count()} kinds)`);
  await p.close();
  // on a phone the kinds stay one row to swipe, so the must-sees below don't move down
  const [p2, f2] = await host('open_planner', { trip_id: trip.trip.id }, { phone: true });
  await f2.getByRole('button', { name: 'Open planner' }).click();
  await f2.getByRole('button', { name: /Change the route on the map/ }).click();
  await f2.locator('.bl-kinds .chip').nth(5).waitFor();
  assert.equal(await f2.locator('.bl-kinds').evaluate((r) => new Set([...r.children].map((c) => Math.round(c.getBoundingClientRect().top))).size), 1, 'one row');
  await p2.close();
});
