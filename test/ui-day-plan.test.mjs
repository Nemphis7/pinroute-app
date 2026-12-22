// The day plan at a stop, on a phone and beside the map: names that can be read, and the first day's sign for how they
// come. Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { Car, PlaneLanding } from 'lucide';
import { startServer, connect, START, addDays } from './helpers.mjs';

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
async function days(id, phone) {
  const p = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true } : { viewport: { width: 1280, height: 860 } });
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, i, o]) => window.startHost(u, { trip_id: i }, 'light', o), [srv.url, id, phone ? { inline: [390, 800], full: [390, 844] } : { inline: [760, 640], full: [1280, 860] }]);
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#app[data-layout="app"]').waitFor();
  if (phone) await f.locator('#list button', { hasText: 'Paris' }).first().click();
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

test('the first day shows how they come: a car for a trip by car, a plane when they fly in', { skip }, async () => {
  const drawn = (icon) => icon.find(([tag]) => tag === 'path')[1].d;
  for (const [way, icon] of [['car', Car], ['fly', PlaneLanding]]) {
    const [p, f] = await days(await trip(way), false);
    assert.equal(await f.locator('.plan .daytag svg path').first().getAttribute('d'), drawn(icon), way);
    await p.close();
  }
});
