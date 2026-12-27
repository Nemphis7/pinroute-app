// "Your days in …" as strangers met it: moving one plan moves only that one, sights in daylight, neighbours on one day,
// places to eat by the sight they are next to, a ticket and its sight as one plan, and a city visited twice planned once.
// The planner's screens are skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, START, addDays } from './helpers.mjs';
import { planDays, stopPlan, SLOTS } from '../ui/days.js';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser;
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content[0].text); return r; };
before(async () => {
  const hostJs = chromium && (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  if (chromium) browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

// ---- helpers
const pick = (name, kind, lat, lon, extra = {}) => ({ name, kind, why: 'Worth it.', source_url: 'https://example.com/a', status: 'keep', ...(lat != null && { lat, lon }), ...extra });
const where = (days) => Object.fromEntries(days.flatMap((d) => SLOTS.flatMap((s) => d.slots[s].map((p) => [p.name, `${d.date} ${s}`]))));
const dayOf = (w, name) => { assert.ok(w[name], `${name} is in the days`); return w[name].slice(0, 10); };
// Opens a trip in the planner at one of its stops; now: the browser's clock
async function planner(id, { phone = true, theme = 'light', now, stop = 0, card = false } = {}) {
  const p = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true } : { viewport: { width: 1280, height: 860 } });
  p.on('pageerror', (e) => console.error('page error:', e.message));
  if (now) await p.clock.setFixedTime(new Date(now));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, i, o, t]) => window.startHost(u, { trip_id: i }, t, o), [srv.url, id, phone ? { inline: [390, 800], full: [390, 844] } : { inline: [760, 640], full: [1280, 860] }, theme]);
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).waitFor();
  if (card) return [p, f];
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#app[data-layout="app"]').waitFor();
  if (phone || stop) await f.locator('#list .row.stop').nth(stop).click();
  await f.locator('.plan .days').waitFor();
  return [p, f];
}
// What each day on the screen holds: ["Day 1 …", …] as text
const shownDays = (f) => f.locator('.plan .pday').evaluateAll((els) => els.map((e) => [...e.querySelectorAll('.slot')].map((s) => `${s.querySelector('.slot-l').textContent}: ${[...s.querySelectorAll('.pname')].map((n) => n.textContent).join(', ')}`).join(' | ')));

const TOKYO = [pick('Senso-ji', 'other', 35.7148, 139.7967), pick('Meiji Shrine', 'other', 35.6764, 139.6993), pick('Shinjuku Gyoen', 'other', 35.6852, 139.7100), pick('Yanaka Ginza', 'shop', 35.7277, 139.7661),
  pick('Tokyo National Museum', 'other', 35.7189, 139.7765), pick('Shibuya Sky', 'view', 35.6585, 139.7022), pick('Tsukiji Outer Market', 'shop', 35.6655, 139.7707), pick('Kamakura', 'activity', 35.3192, 139.5467, { day_trip: true })];
const ROME = [pick('Vatican Museums', 'activity', 41.9065, 12.4536), pick('Colosseum', 'activity', 41.8902, 12.4922), pick('Pantheon', 'other', 41.8986, 12.4769), pick('Galleria Borghese', 'activity', 41.9142, 12.4922),
  pick('Trevi Fountain', 'view', 41.9009, 12.4833), pick("St. Peter's Basilica", 'other', 41.9022, 12.4539), pick('Piazza Navona', 'other', 41.8992, 12.4731), pick("Campo de' Fiori market", 'shop', 41.8956, 12.4722)];
const FIVE = { arrive: '2027-04-17', depart: '2027-04-21', nights: 4 };

test('a plan moved to any other day or part of the day moves nothing else', () => {
  for (const picks of [TOKYO, ROME]) for (const opts of [{}, { arriveAt: '16:30' }, { relaxed: true }]) {
    const first = where(planDays(FIVE, picks, opts));
    for (const p of picks) for (let i = 0; i <= 4; i++) for (const slot of SLOTS) {
      const date = addDays(FIVE.arrive, i), w = where(planDays(FIVE, picks.map((q) => (q === p ? { ...q, date, slot } : q)), opts));
      assert.deepEqual(w, { ...first, [p.name]: `${date} ${slot}` }, `${p.name} to ${date} ${slot}`);
    }
  }
});

test('on the screen: one sight moved, the rest stays, and "Let Got a Plan place it" puts it back', { skip }, async () => {
  const id = (await call('create_trip', { name: 'Rome', start: START, adults: 2, stops: [{ place: 'Rome', nights: 4, lat: 41.9028, lon: 12.4964 }] })).structuredContent.trip.id;
  await call('save_local_picks', { place: 'Rome', picks: ROME });
  const [p, f] = await planner(id);
  const first = await shownDays(f), from = first.findIndex((d) => d.includes("St. Peter's")), to = from === 2 ? 1 : 2;
  const item = f.locator('.plan .plan-item', { hasText: "St. Peter's" });
  await item.locator('.pi-main').click();
  await item.getByRole('button', { name: new RegExp(`^Day ${to + 1} `) }).click();
  await f.locator('.plan .pday').nth(to).locator('.pname', { hasText: "St. Peter's" }).waitFor();
  const without = (days) => days.map((d) => d.replace(/(, )?St\. Peter's Basilica(, )?/, (m, a, b) => (a && b ? ', ' : '')));
  assert.deepEqual(without(await shownDays(f)), without(first));
  await item.locator('.pi-main').click();
  await item.getByRole('button', { name: 'Let Got a Plan place it' }).click();
  await f.locator('.plan .pday').nth(from).locator('.pname', { hasText: "St. Peter's" }).waitFor();
  assert.deepEqual(await shownDays(f), first);
  // the assistant reads the same days
  const said = (await call('get_local_picks', { place: 'Rome' })).content[0].text;
  first.forEach((d, i) => { for (const line of d.split(' | ')) for (const name of line.split(': ')[1].split(', ').filter(Boolean)) assert.match(said, new RegExp(`${addDays(START, i)}[^/]*${name}`)); });
  await p.close();
});
