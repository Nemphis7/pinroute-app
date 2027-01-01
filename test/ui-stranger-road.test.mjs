// What strangers ran into in the planner on a trip by rental car, while a trip was under way, and with the keyboard alone
// (findings of 31 December 2026 and 1 January 2027). Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, START, addDays } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed', SHOTS = process.env.SHOTS;

let srv, client, browser;
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content[0].text); return r.structuredContent; };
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

async function open(args, { phone = false, card = false, now, tool, reducedMotion, dark = false, size = [1280, 860] } = {}) {
  const [w, tall] = phone ? [390, 844] : size;
  const p = await browser.newPage({ viewport: { width: w, height: tall }, hasTouch: phone, colorScheme: dark ? 'dark' : 'light', reducedMotion, deviceScaleFactor: SHOTS ? 2 : 1 });
  p.setDefaultTimeout(15000);
  p.on('pageerror', (e) => console.error('page error:', e.message));
  if (now) await p.clock.setFixedTime(now);
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, a, t, o]) => window.startHost(u, a, t, o), [srv.url, args, dark ? 'dark' : 'light', { tool, inline: [Math.min(w, 760), 420], full: [w, tall] }]);
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).waitFor();
  if (card) return [p, f];
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator(tool ? '#body' : '#panes').waitFor();
  return [p, f];
}
const shot = async (p, name) => { if (SHOTS) { await p.waitForTimeout(700); await p.screenshot({ path: `${SHOTS}/${name}.png` }); } };
const text = (loc) => loc.innerText().then((t) => t.replace(/\s+/g, ' ').trim());
// What has the focus: its id, else its name
const focus = (f) => f.locator('body').evaluate(() => { const e = document.activeElement; return e === document.body ? null : e.id || e.getAttribute('aria-label') || e.textContent.trim(); });
const until = async (get, want) => { for (let i = 0; i < 60; i++) { if (await get() === want) return; await new Promise((r) => setTimeout(r, 100)); } assert.equal(await get(), want); };
const S = (place, nights, lat, lon) => ({ place, nights, lat, lon });
const SCOTLAND = [S('Edinburgh', 2, 55.9533, -3.1883), S('Pitlochry', 2, 56.7019, -3.7297), S('Fort William', 2, 56.8198, -5.1052), S('Glasgow', 2, 55.8642, -4.2518)];

test('giving up the car says it is for the whole trip, and one stretch can go by train', { skip }, async () => {
  const { trip, legs } = await call('create_trip', { name: 'Highlands', start: START, adults: 2, getting_around: 'car', stops: SCOTLAND }), key = legs.at(-1).key;
  const [p, f] = await open({ trip_id: trip.id });
  await f.locator('.row.leg').last().click();
  await f.getByRole('button', { name: 'Not driving on this trip' }).waitFor();
  await f.getByRole('button', { name: 'Train or bus for this one' }).click();
  await p.waitForFunction(() => window.__messages.some((m) => /from Fort William to Glasgow/.test(m.content[0].text)));
  await call('save_transport_options', { trip_id: trip.id, leg_key: key, options: [{ mode: 'train', operator: 'ScotRail', depart: '11:40', arrive: '15:30', minutes: 230, price: 30, currency: 'GBP' }] });
  await f.locator('.rides .pick, .rides li').first().waitFor({ timeout: 30000 });
  assert.match(await text(f.locator('.leg-hero')), /By road|Drive/, 'still the drive until it is picked');
  await shot(p, 'drive-ways');
  await call('choose_transport', { trip_id: trip.id, leg_key: key, option: 0 });
  await f.locator('.leg-hero', { hasText: 'Train' }).waitFor({ timeout: 30000 });
  assert.match(await text(f.locator('.leg-hero')), /Train · .* · about 3 h 50/);
  assert.equal(await f.locator('.row.leg', { hasText: 'Drive' }).count(), 2);
  await p.close();
});

test('the card says what today brings, and a long route stays inside a phone with today on its stop', { skip }, async () => {
  const names = ['Madrid', 'Toledo', 'Segovia', 'Salamanca', 'Porto', 'Coimbra', 'Lisbon', 'Evora', 'Seville', 'Cordoba', 'Granada', 'Valencia', 'Barcelona', 'Girona', 'Zaragoza', 'Pamplona', 'San Sebastian', 'Bilbao'];
  const { trip, legs, stops } = await call('create_trip', { name: 'Long way round', start: START, adults: 2, stops: names.map((n, i) => S(n, i % 3 ? 1 : 5, 40 + (i % 5), -4 - (i % 4))) });
  const day = stops[16].arrive, leg = legs.find((l) => l.after === 15);
  await call('save_transport_options', { trip_id: trip.id, leg_key: leg.key, options: [{ mode: 'bus', operator: 'Alsa', depart: '10:05', arrive: '12:45', price: 20, currency: 'EUR' }] });
  await call('choose_transport', { trip_id: trip.id, leg_key: leg.key, option: 0 });
  const [p, f] = await open({ trip_id: trip.id }, { phone: true, card: true, now: `${day}T08:00:00Z` });
  const line = f.locator('#status');
  assert.match(await text(line), /^Today: 10:05 bus to San Sebastian · Next: .* to Bilbao, /);
  assert.ok((await line.boundingBox()).height >= 16, 'on the screen, not only for screen readers');
  const at = await f.locator('#strip').evaluate((el) => { const r = (e) => e.getBoundingClientRect(), segs = [...el.querySelectorAll('.seg')].map(r), t = r(el.querySelector('.today')); return { right: segs.at(-1).right, row: r(el.querySelector('.segs')).right, wide: document.documentElement.scrollWidth - innerWidth, on: segs.findIndex((s) => t.left + 1 >= s.left && t.left + 1 <= s.right), n: segs.length }; });
  assert.equal(at.n, 18); assert.ok(at.right <= at.row + 1, JSON.stringify(at)); assert.ok(at.wide <= 0, JSON.stringify(at));
  assert.equal(at.on, 16);
  await shot(p, 'phone-today');
  await p.close();
  const [q, g] = await open({ trip_id: trip.id }, { phone: true, card: true, now: `${addDays(START, -9)}T08:00:00Z` });
  assert.equal(await g.locator('#status').isVisible(), false, 'nothing to say before the trip');
  await q.close();
});

test('a month\'s price fits its tile on a tablet, and a long place name stays clear of the card\'s map', { skip }, async () => {
  const from = addDays(START, 70);
  await call('plan_new_trip', { reset: true, country: 'United Kingdom', adults: 2, home_airports: ['YYZ'], free_from: from, free_until: addDays(from, 29), min_nights: 10, max_nights: 10 });
  await call('save_flight_deals', { country: 'United Kingdom', deals: [{ from: 'YYZ', to: 'EDI', depart: addDays(from, 9), return: addDays(from, 19), price: 1560, currency: 'CAD', airline: 'Air Canada', source: 'Kiwi.com' }] });
  const [p, f] = await open({}, { tool: 'plan_new_trip', size: [820, 1180] });
  await f.locator('.mprice', { hasText: 'CA$780' }).first().waitFor();
  assert.ok(await f.locator('.mcell').evaluateAll((l) => l.every((e) => e.scrollWidth <= e.clientWidth)), 'nothing wider than its tile');
  await shot(p, 'tablet-months');
  await p.close();
  const { trip } = await call('create_trip', { name: 'Spain by train', start: START, adults: 2, stops: [S('San Sebastian de los Reyes', 2, 40.5474, -3.6261), S('Barcelona', 3, 41.3874, 2.1686)] });
  for (const dark of [false, true]) {
    const [q, g] = await open({ trip_id: trip.id }, { phone: true, card: true, dark, now: `${START}T09:00:00Z` });
    await g.locator('#side .map, #side svg').first().waitFor();
    const at = await g.locator('#hero').evaluate((el) => [el.querySelector('#eyebrow').getBoundingClientRect().right, el.querySelector('#side').getBoundingClientRect().left]);
    assert.ok(at[0] <= at[1] + 2, at.join(' '));
    await shot(q, `badge-${dark ? 'dark' : 'light'}`);
    await q.close();
  }
});

test('the keyboard keeps its place: nights on a stop, and moving and removing stops on the map', { skip }, async () => {
  const { trip } = await call('create_trip', { name: 'Keys', start: START, adults: 2, stops: [S('Turin', 2, 45.0703, 7.6869), S('Milan', 2, 45.4642, 9.19), S('Verona', 2, 45.4384, 10.9916), S('Venice', 2, 45.4408, 12.3155)] });
  const [p, f] = await open({ trip_id: trip.id });
  await f.locator('.row.stop', { hasText: 'Milan' }).click();
  const more = f.locator('#detail').getByRole('button', { name: /One night more/ });
  await more.focus();
  for (const n of [3, 4]) {
    await p.keyboard.press('Enter');
    await f.locator('#detail .stepper .val', { hasText: String(n) }).waitFor();
    await until(() => focus(f).then((x) => /One night more/.test(x || '')), true);
  }
  await f.locator('#build-open').click();
  await f.locator('#bs-name-2').focus();
  await p.keyboard.press('Enter');
  await f.locator('#bs-up').focus();
  await p.keyboard.press('Enter');
  await f.locator('.bl-stop.sel[data-bstop="1"]', { hasText: 'Verona' }).waitFor();
  assert.equal(await focus(f), 'bs-up');
  await p.keyboard.press('Enter');
  await f.locator('.bl-stop.sel[data-bstop="0"]', { hasText: 'Verona' }).waitFor();
  assert.equal(await focus(f), 'bs-down', 'first now, so Earlier is off and the focus is beside it');
  await f.locator('#bs-remove').focus();
  await p.keyboard.press('Enter');
  await f.locator('.bl-stop', { hasText: 'Verona' }).waitFor({ state: 'detached' });
  assert.equal(await focus(f), 'bs-name-0', 'on the stop that took its place');
  await p.close();
});

test('a redraw never scrolls back to a button they have scrolled away from, and a new step starts at its heading', { skip }, async () => {
  const names = ['Turin', 'Milan', 'Verona', 'Venice', 'Bologna', 'Florence', 'Siena', 'Perugia', 'Rome', 'Naples'];
  const { trip } = await call('create_trip', { name: 'Long list', start: START, adults: 2, stops: names.map((n, i) => S(n, 2, 45 - i * 0.45, 7.7 + i * 0.7)) });
  const [p, f] = await open({ trip_id: trip.id });
  await f.locator('#build-open').click();
  await f.locator('#bs-more-0').click();
  await f.locator('.bl-stop[data-bstop="0"] .val', { hasText: '3' }).waitFor();
  await p.waitForTimeout(1200);                                  // the map saves a moment after the press
  await f.locator('.bl-stop').last().scrollIntoViewIfNeeded();
  const top = () => f.locator('.bl-stop').first().evaluate((e) => Math.round(e.getBoundingClientRect().top));
  const was = await top();
  await call('update_trip', { trip_id: trip.id, name: 'Long list again' });
  await f.locator('#name', { hasText: 'Long list again' }).waitFor({ state: 'attached', timeout: 30000 });
  await p.waitForTimeout(200);
  assert.ok(Math.abs((await top()) - was) <= 40, `${was} to ${await top()}`);
  await p.close();
  for (const reducedMotion of ['no-preference', 'reduce']) {
    await call('plan_new_trip', { reset: true, adults: 2 });
    const [q, g] = await open({}, { tool: 'plan_new_trip', reducedMotion });
    const start = g.getByRole('button', { name: /I know when/ }).first();
    await start.focus();
    await q.keyboard.press('Enter');
    await until(() => g.locator('body').evaluate(() => ['H1', 'H2'].includes(document.activeElement?.tagName)), true);
    await q.waitForTimeout(500);
    assert.ok(await g.locator('body').evaluate(() => ['H1', 'H2'].includes(document.activeElement?.tagName)), `still there after a redraw (${reducedMotion})`);
    await q.close();
  }
});

test('a fare home from another airport opens a search for each way, and planning the days first keeps the airport', { skip }, async () => {
  const from = addDays(START, 10), until2 = addDays(START, 40);
  await call('plan_new_trip', { reset: true, country: 'South Africa', adults: 2, home_airports: ['WAW'], free_from: from, free_until: until2, min_nights: 14, max_nights: 14 });
  await call('save_flight_deals', { country: 'South Africa', deals: [{ from: 'WAW', to: 'CPT', back_from: 'PLZ', depart: from, return: addDays(from, 14), price: 1400, currency: 'EUR', airline: 'Lufthansa', source: 'Kiwi.com' }] });
  const [p, f] = await open({}, { tool: 'plan_new_trip' });
  const card = f.locator('.fare-card').first();
  await card.waitFor();
  assert.deepEqual(await card.locator('.book').allInnerTexts().then((l) => l.map((x) => x.trim())), ['WAW → CPT on Trip.com', 'PLZ → WAW on Trip.com']);
  assert.match(await text(card), /look for this fare on Kiwi\.com as a multi-city trip/);
  await card.scrollIntoViewIfNeeded();
  await shot(p, 'open-jaw');
  await p.close();
  await call('plan_new_trip', { reset: true, country: 'South Africa', adults: 2, home_airports: ['WAW'], min_nights: 10, max_nights: 10 });
  const [q, g] = await open({}, { tool: 'plan_new_trip' });
  await g.locator('#days-first').click();
  await g.locator('#panes').waitFor();
  const t = (await call('open_planner', {})).trips.find((x) => x.undated && x.country === 'South Africa');
  let v; for (let i = 0; i < 40 && !v?.trip.home; i++) { v = await call('open_planner', { trip_id: t.id }); if (!v.trip.home) await new Promise((r) => setTimeout(r, 200)); }
  assert.equal(v.trip.home.code || v.trip.home, 'WAW');
  const dated = await call('update_trip', { trip_id: t.id, start: addDays(START, 30) });
  assert.deepEqual(dated.legs.filter((l) => l.mode === 'flight').map((l) => l.kind), ['out', 'home']);
  await q.close();
});
