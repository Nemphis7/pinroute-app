// The day plan at a stop, on a phone and beside the map: names that can be read, the first day's sign for how they come,
// and days as full as the traveller likes them. Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { Car, Plane } from 'lucide';
import { startServer, connect, START, addDays, toTrip } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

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

const LONG = 'New Year fireworks and light show at the Arc de Triomphe on the Champs-Élysées', NIGHT = addDays(START, 21);
async function trip(getting_there) {
  const home = { place: 'Köln', nights: 0, airport: 'CGN', lat: 50.9375, lon: 6.9603 };
  const v = await call('create_trip', { name: 'Paris', start: addDays(START, 20), adults: 2, home_airport: 'CGN', stops: [...(getting_there === 'car' ? [home] : []), { place: 'Paris', nights: 4, airport: 'CDG', lat: 48.8566, lon: 2.3522 }, ...(getting_there === 'car' ? [home] : [])], getting_there });
  await call('save_local_picks', { place: 'Paris', picks: [{ name: LONG, lat: 48.8738, lon: 2.295, kind: 'activity', area: 'Champs-Élysées', why: 'Worth it.', source_url: 'https://example.com/a', status: 'keep' }] });
  await call('plan_local_picks', { place: 'Paris', choices: [{ name: LONG, date: NIGHT, slot: 'evening' }] });
  return v.trip.id;
}
async function days(id, phone, { place = 'Paris', theme = 'light' } = {}) {
  const p = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true } : { viewport: { width: 1280, height: 860 } });
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, i, o, t]) => window.startHost(u, { trip_id: i }, t, o), [srv.url, id, phone ? { inline: [390, 800], full: [390, 844] } : { inline: [760, 640], full: [1280, 860] }, theme]);
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#app[data-layout="app"]').waitFor();
  await f.locator('.row.stop', { hasText: place }).first().click();
  await f.locator('.plan .days').waitFor();
  return [p, f];
}

test('a long name in the day plan is read in full, on a phone and in the column beside the map', { skip }, async () => {
  const id = await trip('car');
  for (const phone of [true, false]) {
    const [p, f] = await days(id, phone);
    const cut = await f.locator('.plan .pname', { hasText: LONG }).evaluate((e) => Math.max(e.scrollHeight - e.clientHeight, e.scrollWidth - e.clientWidth));
    assert.ok(cut <= 1, `${phone ? 'phone' : 'computer'}: ${cut} px of the name are cut`);
    assert.equal(await f.locator('.plan .slot').first().evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(' ').length), 1, 'the part of the day goes above its plan');
    await p.close();
  }
});

test('the way there shows how they come: a car for a trip by car, a plane when they fly in', { skip }, async () => {
  const drawn = (icon) => icon.find(([tag]) => tag === 'path')[1].d;
  for (const [way, icon] of [['car', Car], ['fly', Plane]]) {
    const [p, f] = await days(await trip(way), false);
    await toTrip(f);
    assert.equal(await f.locator('.row.leg .leg-ic svg path').first().getAttribute('d'), drawn(icon), way);
    await p.close();
  }
});

test('"Take it slow" on a city trip empties the days to one or two ideas each, and says where the rest is', { skip }, async () => {
  const id = await trip('car');
  const names = ['Louvre', 'Notre-Dame', 'Place des Vosges', 'Grand Palais'];
  await call('save_local_picks', { place: 'Paris', picks: names.map((name) => ({ name, kind: 'activity', why: 'Worth it.', source_url: 'https://example.com/a' })) });
  await call('plan_local_picks', { place: 'Paris', choices: names.map((name, i) => ({ name, date: addDays(START, 22), slot: ['morning', 'afternoon', 'evening', 'evening'][i] })) });
  const [p, f] = await days(id, false);
  const full = f.locator('.pday', { hasText: 'Louvre' }).locator('.plan-item');
  assert.equal(await full.count(), 4);
  assert.equal(await f.locator('.plan .calm').count(), 0);
  await toTrip(f);
  const card = f.locator('section.taste');
  await card.getByRole('button', { name: /^(Tell us|Change)$/ }).click();
  await card.getByRole('group', { name: 'How full your days are' }).getByRole('button', { name: 'Take it slow' }).click();
  assert.ok(await full.nth(2).waitFor({ state: 'detached' }).then(() => true), 'on the trip\'s page too');
  await f.locator('.row.stop', { hasText: 'Paris' }).first().click();
  await f.locator('.plan .calm').waitFor();
  assert.equal(await f.locator('.plan .calm').textContent(), 'One or two things a day, as you take it slow; 2 more are on the cards. Keep or skip each one there, or tap one here.');
  assert.equal(await full.count(), 2);
  assert.equal(await f.locator('.plan .pname', { hasText: LONG }).count(), 1, 'the one they kept stays');
  assert.equal(await f.locator('#keep-all').textContent(), 'Keep all 2 suggestions');
  await toTrip(f);
  await card.getByRole('button', { name: 'Culture' }).click();
  await card.getByRole('button', { name: 'Done' }).click();
  assert.match(await f.locator('section.taste.done').textContent(), /By car · Take it slow · Culture/);
  await p.close();
});

test('a sight put on a day it is closed says so, and the days to move it to name the closed one', { skip }, async () => {
  let start = addDays(START, 40);
  while (new Date(`${start}T00:00:00Z`).getUTCDay() !== 1) start = addDays(start, 1);   // a Monday
  const v = await call('create_trip', { name: 'Madrid', start, adults: 2, stops: [{ place: 'Madrid', nights: 4, airport: 'MAD', lat: 40.4168, lon: -3.7038 }] });
  await call('save_local_picks', { place: 'Madrid', picks: [{ name: 'Reina Sofía', kind: 'activity', why: 'Go for Guernica.', source_url: 'https://example.com/a', closed: ['tue'], status: 'keep' }] });
  for (const phone of [true, false]) {
    await call('plan_local_picks', { place: 'Madrid', choices: [{ name: 'Reina Sofía', date: null, slot: null }] });
    const [p, f] = await days(v.trip.id, phone, { place: 'Madrid', theme: phone ? 'light' : 'dark' });
    const item = f.locator('.plan .plan-item', { hasText: 'Reina Sofía' });
    assert.equal(await item.locator('.shut').count(), 0, 'left to the planner it is on an open day');
    await item.locator('.pi-main').click();
    const tuesday = item.getByRole('button', { name: 'Day 2 · Tue · closed' });
    assert.equal(await item.getByRole('button', { name: /closed/ }).count(), 1);
    await tuesday.click();
    await f.locator('.plan .pday', { hasText: 'Day 2' }).locator('.shut').waitFor();
    assert.equal(await item.locator('.shut').textContent(), 'Closed on Tuesdays');
    await p.close();
  }
  // Taking it slow, an idea that is closed all through the stay waits on the cards, and the plan says that is why
  const short = await call('create_trip', { name: 'Toledo', start, adults: 2, pace: 'relaxed', stops: [{ place: 'Toledo', nights: 1, lat: 39.8628, lon: -4.0273 }] });
  await call('save_local_picks', { place: 'Toledo', picks: ['Old town walk', 'Synagogue'].map((name) => ({ name, kind: 'activity', why: 'Worth it.', source_url: 'https://example.com/a', ...(name === 'Synagogue' ? { closed: ['mon', 'tue'] } : {}) })) });
  const [p, f] = await days(short.trip.id, true, { place: 'Toledo' });
  assert.match(await f.locator('.plan .calm').textContent(), /^Synagogue is closed on Mondays and Tuesdays, so it waits on the cards\./);
  assert.equal(await f.locator('.plan .pname', { hasText: 'Synagogue' }).count(), 0);
  await p.close();
});

test('a flight with a change: its ticket and the first day show where and when the last flight lands', { skip }, async () => {
  const v = await call('create_trip', { name: 'Saigon', start: addDays(START, 40), adults: 2, home_airport: 'FRA', stops: [{ place: 'Ho Chi Minh City', nights: 3, airport: 'SGN', lat: 10.7769, lon: 106.7009 }] });
  await call('choose_flight', { trip_id: v.trip.id, leg_key: v.legs.find((l) => l.kind === 'out').key, summary: 'Qatar Airways QR 70, 21:10 FRA → 06:00 DOH, QR 970, 08:30 DOH → 19:15 SGN (+1)', price: 1480, currency: 'EUR' });
  await call('save_local_picks', { place: 'Ho Chi Minh City', picks: [{ name: 'War Remnants Museum', kind: 'activity', why: 'Worth it.', source_url: 'https://example.com/a', status: 'keep' }] });
  // two tickets saved: one for a time still in the air, one that fits
  for (const [name, n, time] of [['Street food tour', 0, '17:30'], ['Mekong boat', 2, '09:00']]) await call('save_activity', { trip_id: v.trip.id, place: 'Ho Chi Minh City', name, date: addDays(START, 40 + n), time });
  const [p, f] = await days(v.trip.id, false, { place: 'Ho Chi Minh City' });
  assert.match(await f.locator('.plan .days').innerText(), /Arrive · lands 19:15/);
  assert.match(await f.locator('.plan .k-ticket', { hasText: 'Street food tour' }).innerText(), /Your flight lands at 19:15 on \w{3} \d+ \w{3}/);
  assert.equal(await f.locator('.plan .k-ticket', { hasText: 'Mekong boat' }).locator('.shut').count(), 0);
  await toTrip(f);
  await f.locator('.row.leg').first().click();
  const stub = f.locator('.detail .ticket');
  await stub.waitFor();
  assert.match((await stub.innerText()).replace(/\s+/g, ' '), /FRA 21:10 SGN 19:15 ?\+1 Qatar Airways QR\u00a0?\s?70 · 1 change/);
  await p.close();
});
