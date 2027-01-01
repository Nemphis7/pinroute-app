// Place first in the planner: a place and no dates. "Plan the days first" starts the trip, its days are numbered,
// the hotel search and the calendar wait, and Add dates turns it into an ordinary trip. Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { build } from 'esbuild';
import { startServer, connect, addDays, START } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';
const SHOTS = process.env.SHOTS || null;   // a folder: the screens are saved there, to look at

let srv, client, browser;
const call = async (name, args = {}) => client.callTool({ name, arguments: args });
async function openHost(tool, args, { theme = 'light', phone = false } = {}) {
  const size = phone ? [390, 844] : [1280, 900];
  const p = await browser.newPage({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 1 });
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, a, t, o]) => window.startHost(u, a, t, o), [srv.url, args, theme, { inline: phone ? [390, 520] : [760, 420], full: size, tool }]);
  await p.frameLocator('#planner').locator('#app[data-screen]').waitFor();
  return p;
}
const shot = async (p, name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: `${SHOTS}/${name}.png` }); } };
const SIGHTS = [['Colosseum', 'activity', 'The arena of the emperors; book a timed ticket'], ['Pantheon', 'activity', 'The best kept Roman temple, free in the morning'], ['Trevi Fountain', 'view', 'Go at sunrise, before the crowds'],
  ['Vatican Museums', 'activity', 'The Sistine Chapel; go early'], ['Trastevere', 'food', 'Dinner in the lanes across the river'], ['Roman Forum', 'activity', 'The heart of ancient Rome'], ['Villa Borghese', 'view', 'A park above the city, best at sunset']];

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

test('a place and no dates: days first, numbered days, then Add dates', { skip }, async () => {
  await call('plan_new_trip', { reset: true, country: 'Italy', adults: 2, min_nights: 4, max_nights: 4, focus: [{ country: 'Italy', area: 'Rome', airports: ['FCO', 'CIA'] }] });
  const page = await openHost('plan_new_trip', {});
  const f = page.frameLocator('#planner');
  await f.getByRole('button', { name: /Open planner|Continue/ }).first().click().catch(() => {});
  await f.locator('#days-first').waitFor();
  await shot(page, 'desk-light-best-time');
  await f.locator('#days-first').click();
  await f.locator('#eyebrow', { hasText: 'No dates yet' }).waitFor();
  assert.match(await f.locator('#sub').innerText(), /5 days/);
  assert.equal(await f.locator('#trip-cal').count(), 0, 'no calendar without dates');
  await page.waitForFunction(() => /without dates/.test(JSON.stringify(window.__context.at(-1) || '')));
  const id = (await call('open_planner', {})).structuredContent.trips[0].id;
  await call('save_local_picks', { place: 'Rome', picks: SIGHTS.map(([name, kind, why]) => ({ name, kind, why, source_url: `https://en.wikipedia.org/wiki/${name.replace(/ /g, '_')}`, status: 'keep' })) });
  await page.close();

  for (const [theme, phone] of [['light', false], ['dark', false], ['light', true], ['dark', true]]) {
    const p = await openHost('open_planner', { trip_id: id }, { theme, phone }), g = p.frameLocator('#planner');
    await g.getByRole('button', { name: 'Open planner' }).click();
    await g.locator('.row.stop', { hasText: 'Rome' }).click();
    await g.locator('.plan .pday').first().waitFor();
    assert.equal(await g.locator('.plan .pday').count(), 5);
    assert.deepEqual(await g.locator('.plan .pday-date').allInnerTexts().then((l) => l.map((t) => t.replace(/\s+/g, ' ').trim().toUpperCase())), ['DAY 1', 'DAY 2', 'DAY 3', 'DAY 4', 'DAY 5']);
    assert.equal(await g.locator('.plan .pday-when', { hasText: /Arrive|Leave/ }).count(), 0, 'no arrival or leaving day yet');
    const stay = g.locator('.block.stay');
    await stay.getByRole('button', { name: 'Add dates' }).waitFor();
    assert.equal(await stay.getByRole('button', { name: /Booking\.com/ }).count(), 0);
    await shot(p, `${phone ? 'phone' : 'desk'}-${theme}-days`);
    if (SHOTS) await g.locator('.block.plan').screenshot({ path: `${SHOTS}/${phone ? 'phone' : 'desk'}-${theme}-plan.png` });
    if (theme === 'light' && !phone) {
      await stay.getByRole('button', { name: 'Add dates' }).click();
      await g.locator('#ed-start').waitFor();
      await shot(p, 'desk-light-add-dates');
      await g.getByRole('button', { name: 'Cancel' }).click();
    }
    await p.close();
  }

  const p = await openHost('open_planner', { trip_id: id }), g = p.frameLocator('#planner');
  await g.getByRole('button', { name: 'Open planner' }).click();
  await g.locator('#trip-dates').click();
  await g.locator('#ed-start').fill(addDays(START, 60));
  await g.getByRole('button', { name: 'Save' }).click();
  await g.locator('#trip-cal').waitFor();
  await g.locator('.row.stop', { hasText: 'Rome' }).click();
  await g.locator('.block.stay').getByRole('button', { name: /Booking\.com/ }).waitFor();
  assert.equal(await g.locator('.plan .pday-when', { hasText: /Arrive|Leave/ }).count(), 2, 'with dates the stay has its arrival and leaving day');
  const v = (await call('open_planner', { trip_id: id })).structuredContent;
  assert.ok(!v.trip.undated);
  assert.equal(v.trip.start, addDays(START, 60));
  await p.close();
});

test('sights fill the days as suggestions before anything is kept, and one tap keeps them', { skip }, async () => {
  await call('plan_new_trip', { reset: true, country: 'Portugal', adults: 2, min_nights: 2, max_nights: 2, focus: [{ country: 'Portugal', area: 'Lisbon', airports: ['LIS'] }] });
  const id = (await call('start_trip_without_flights', {})).structuredContent.trip.id;
  const names = ['Belém Tower', 'Alfama', 'Miradouro da Graça', 'Time Out Market'];
  await call('save_local_picks', { place: 'Lisbon', picks: names.map((name, i) => ({ name, kind: ['activity', 'activity', 'view', 'food'][i], why: 'Well known', source_url: 'https://en.wikipedia.org/wiki/Lisbon' })) });
  for (const phone of [false, true]) {
    const p = await openHost('open_planner', { trip_id: id }, { phone }), g = p.frameLocator('#planner');
    await g.getByRole('button', { name: 'Open planner' }).click();
    await g.locator('.row.stop', { hasText: 'Lisbon' }).click();
    await g.locator('.plan .pday').first().waitFor();
    assert.equal(await g.locator('.plan .pday').count(), 3);
    assert.equal(await g.locator('.plan .plan-item.suggested').count(), 3, 'every sight is in a day at once; the place to eat waits for them');
    assert.match(await g.locator('.plan .block-head').innerText(), /3 suggested/);
    if (SHOTS) await g.locator('.block.plan').screenshot({ path: `${SHOTS}/${phone ? 'phone' : 'desk'}-suggested.png` });
    if (phone) {
      await g.locator('#keep-all').click();
      await g.locator('.plan .plan-item').first().waitFor();
      await p.waitForFunction(() => /kept all 3 suggestions/.test(JSON.stringify(window.__context.at(-1) || '')));
      // with the sights kept, the place to eat joins the days as a suggestion; putting it on a day keeps it
      await g.locator('.plan .plan-item.suggested', { hasText: 'Time Out Market' }).waitFor();
      assert.equal(await g.locator('.plan .plan-item.suggested').count(), 1);
      assert.equal(await g.locator('.plan .plan-item').count(), 4);
      await g.locator('.plan .plan-item.suggested .pi-main').click();
      await g.locator('.plan .pi-edit .chip', { hasText: 'Day 2' }).click();
      await g.locator('.plan .plan-item .pin-dot').waitFor();
      assert.equal(await g.locator('.plan .plan-item.suggested').count(), 0);
    }
    await p.close();
  }
  const picks = (await call('get_local_picks', { place: 'Lisbon' })).structuredContent.picks;
  assert.ok(picks.every((x) => x.status === 'keep'));
});

test('a country without dates opens on its must-sees and says how many nights they need', { skip }, async () => {
  await call('plan_new_trip', { reset: true, country: 'Portugal', adults: 2 });
  const id = (await call('start_trip_without_flights', {})).structuredContent.trip.id;
  for (const phone of [false, true]) {
    const p = await openHost('open_planner', { trip_id: id }, { phone, theme: phone ? 'dark' : 'light' }), g = p.frameLocator('#planner');
    await g.getByRole('button', { name: 'Open planner' }).click();
    await g.locator('.bl-musts').waitFor();
    assert.equal(await g.locator('#musts-need').isHidden(), true, 'nothing kept, nothing claimed');
    await g.locator('#stay-put').waitFor();   // the way out for a traveller who wants just the one place
    await g.locator('.bl-musts .chip', { hasText: /^Porto$/ }).click();
    await g.locator('.bl-musts .chip', { hasText: /^Coimbra$/ }).click();
    assert.match(await g.locator('#musts-need').innerText(), /2 places need about 4 nights as stops\. With 3 nights in Lisbon, that is a trip of about 8 days\./);
    await shot(p, `${phone ? 'phone-dark' : 'desk-light'}-musts`);
    if (phone) {
      await g.locator('#musts-build').click();
      // the builder saves a moment after the change: wait for it before the page goes
      for (let i = 0; i < 60; i++) { if ((await call('open_planner', { trip_id: id })).structuredContent.stops.length === 3) break; await new Promise((r) => setTimeout(r, 250)); }
      // a place kept after the route exists: the nights are the route's, not the first stop's
      await g.locator('.bl-musts .chip', { hasText: /^Tomar$/ }).click();
      assert.match(await g.locator('#musts-need').innerText(), /1 place needs about 2 nights as a stop\. With the 7 nights on your route, that is a trip of about 10 days\./);
    }
    await p.close();
  }
  // the route was saved with the nights the places need, on top of the first stay: the length followed the places
  const v = (await call('open_planner', { trip_id: id })).structuredContent;
  assert.deepEqual(v.stops.map((x) => x.place).sort(), ['Coimbra', 'Lisbon', 'Porto']);
  assert.equal(v.stops.reduce((n, x) => n + x.nights, 0), 7);
  assert.equal(v.trip.undated, true);
});

test('the budget of a trip without dates names everything still to pick, and a sight kept takes no hotel off it', { skip }, async () => {
  await call('plan_new_trip', { reset: true, country: 'Japan', adults: 2 });
  const id = (await call('start_trip_without_flights')).structuredContent.trip.id;
  await call('update_trip', { trip_id: id, home_airport: 'FRA', getting_there: 'fly', stops: [{ place: 'Tokyo', airport: 'HND', nights: 4 }, { place: 'Kyoto', airport: 'KIX', nights: 3 }, { place: 'Osaka', airport: 'KIX', nights: 2 }] });
  await call('save_local_picks', { trip_id: id, place: 'Tokyo', picks: [{ name: 'Senso-ji', kind: 'view', why: 'The oldest temple', status: 'keep' }] });
  const v = (await call('open_planner', { trip_id: id })).structuredContent;
  assert.equal(v.trip.undated, true);
  const p = await openHost('open_planner', { trip_id: id }), g = p.frameLocator('#planner');
  await g.getByRole('button', { name: 'Open planner' }).click();
  await g.locator('#budget-open').click();
  assert.match(await g.locator('.budget-head').innerText(), /Not in the total yet: 2 flights, 2 transfers, 3 hotels to pick\./);
  await p.close();
});
