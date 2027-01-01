// Where to stay, tapped in the chat and at the stop: areas as photos, then the hotels found there, each shown at once
// and saved behind it. Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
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

const AREAS = [{ name: 'Le Marais', why: 'Small shops and cafés', lat: 48.859, lon: 2.3622 }, { name: 'Saint-Germain', why: 'Calm streets and good food', lat: 48.853, lon: 2.3338 }];
const HOTELS = [{ name: 'Hôtel A', price: 600, currency: 'EUR', score: 8.9, area: 'Le Marais', photo: 'https://q-xx.bstatic.com/xdata/1.jpg', lat: 48.8601, lon: 2.3611 }, { name: 'Hôtel B', price: 640, currency: 'EUR', score: 8.4 }];
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
async function paris() {
  const home = { place: 'Köln', nights: 0, airport: 'CGN', lat: 50.9375, lon: 6.9603 };
  const v = await call('create_trip', { name: 'Paris', start: addDays(START, 20), adults: 2, stops: [home, { place: 'Paris', nights: 4, airport: 'CDG', lat: 48.8566, lon: 2.3522 }, home], getting_there: 'car' });
  await call('save_local_picks', { place: 'Paris', picks: [['Louvre', 48.8606, 2.3376], ['Place des Vosges', 48.8555, 2.3655], ['Sacré-Cœur', 48.8867, 2.3431]].map(([name, lat, lon]) => ({ name, lat, lon, kind: 'view', why: 'Worth it.', source_url: 'https://example.com/a' })) });
  await call('plan_local_picks', { place: 'Paris', choices: ['Louvre', 'Place des Vosges', 'Sacré-Cœur'].map((name) => ({ name, status: 'keep' })) });
  return { id: v.trip.id, key: v.stays[0].key };
}
async function open(id, phone = true) {
  const p = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true } : { viewport: { width: 1200, height: 900 } });
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.route('https://q-xx.bstatic.com/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, i, o]) => window.startHost(u, { trip_id: i }, 'light', o), [srv.url, id, phone ? { inline: [390, 800], full: [390, 844] } : { inline: [760, 640], full: [1200, 900] }]);
  const f = p.frameLocator('#planner');
  await f.locator('.see').first().waitFor();
  return [p, f];
}
const stay = async (id) => (await call('open_planner', { trip_id: id })).stays[0];
const until = async (get, want, what) => { for (let i = 0; i < 60; i++) { if (JSON.stringify(await get()) === JSON.stringify(want)) return; await new Promise((r) => setTimeout(r, 100)); } assert.deepEqual(await get(), want, what); };
const told = (p) => p.evaluate(() => window.__context.at(-1)?.content?.[0]?.text || '');

test('in the chat: the areas, then the hotels, each one tap to pick and one to take back', { skip }, async () => {
  const { id, key } = await paris();
  await call('set_hotel_prefs', { trip_id: id, place: 'Paris', areas: AREAS });
  let [p, f] = await open(id);
  assert.equal(await f.locator('.see-head b').textContent(), 'Which part of Paris do you like?');
  assert.match(await f.locator('.next').textContent(), /Pick an area to stay in Paris/);
  const marais = f.getByRole('button', { name: 'Stay in Le Marais' });
  assert.match(await marais.textContent(), /Small shops and cafés.*1 of your 3 sights nearby/s);
  await marais.click();
  assert.equal(await marais.getAttribute('aria-pressed'), 'true', 'it shows at once');
  assert.equal(await f.locator('.see-head b').textContent(), "You're staying in Le Marais");
  await until(async () => (await stay(id)).areas.pick, 'Le Marais');
  await until(async () => /wants to stay in Le Marais in Paris: find hotels there/.test(await told(p)), true, 'the assistant hears it');
  await marais.click();
  await until(async () => (await stay(id)).areas.pick, null);
  // a quick change of mind keeps the last tap
  await marais.click(); await f.getByRole('button', { name: 'Stay in Saint-Germain' }).click();
  await until(async () => (await stay(id)).areas.pick, 'Saint-Germain');
  assert.equal(await marais.getAttribute('aria-pressed'), 'false');
  await p.close();

  await call('save_stay_options', { trip_id: id, stay_key: key, options: HOTELS });
  [p, f] = await open(id);
  assert.equal(await f.locator('.see-head b').textContent(), 'Which hotel in Paris do you like?', 'the hotels are what was found last');
  const a = f.getByRole('button', { name: 'Pick Hôtel A' });
  assert.match(await a.textContent(), /€600 for 4 nights · rated\s8\.9.*Le Marais/s);
  await a.locator('img').waitFor();
  assert.equal(await f.getByRole('button', { name: 'Pick Hôtel B' }).locator('img').count(), 0, 'no photo is made up for one without');
  await a.click();
  assert.equal(await a.getAttribute('aria-pressed'), 'true');
  await until(async () => { const c = (await stay(id)).chosen; return [c?.name, c?.booked, c?.photo]; }, ['Hôtel A', false, HOTELS[0].photo]);
  await f.locator('.next', { hasText: 'Book your place to stay in Paris' }).waitFor();
  await a.click();
  await until(async () => (await stay(id)).chosen, null);
  await p.close();
});

test('at the stop: areas first, hotel cards with photo and what is near, and the assistant is asked for areas, then for hotels in the one picked', { skip }, async () => {
  for (const phone of [true, false]) {
    const { id, key } = await paris();
    let [p, f] = await open(id, phone);
    await f.locator('button.next').click();
    await f.locator('.detail .stay').getByRole('button', { name: 'Ask your assistant where to stay' }).click();
    await p.waitForFunction(() => /Where should I stay in Paris/.test(window.__messages.at(-1)?.content[0].text || ''));
    let said = await p.evaluate(() => window.__messages.at(-1).content[0].text);
    assert.match(said, /If Paris has different parts to stay in, only the area for now: save the two to four/);
    assert.match(said, /We come by car, so tell me about parking/);
    await p.close();

    await call('set_hotel_prefs', { trip_id: id, place: 'Paris', areas: AREAS, area: 'Le Marais' });
    [p, f] = await open(id, phone);
    await f.locator('button.next').click();
    const block = f.locator('.detail .stay');
    assert.equal(await block.locator('.areas .see-head b').textContent(), "You're staying in Le Marais");
    const wide = await f.locator(phone ? '#screen' : '#panel').evaluate((e) => e.scrollWidth - e.clientWidth);
    assert.ok(wide <= 1, `the row scrolls inside the screen (${wide})`);
    await block.getByRole('button', { name: 'Find hotels in Le Marais' }).click();
    await p.waitForFunction(() => /Where should I stay in Le Marais, Paris/.test(window.__messages.at(-1)?.content[0].text || ''));
    said = await p.evaluate(() => window.__messages.at(-1).content[0].text);
    assert.doesNotMatch(said, /only the area for now/);
    await p.close();

    await call('save_stay_options', { trip_id: id, stay_key: key, options: HOTELS });
    [p, f] = await open(id, phone);
    await f.locator('button.next').click();
    const card = f.locator('.detail .stay-opt', { hasText: 'Hôtel A' });
    assert.match(await card.textContent(), /Le Marais · 1 of your 3 sights nearby/);
    await card.locator('img').waitFor();
    await card.getByRole('button', { name: 'Choose Hôtel A' }).click();
    await f.locator('.stay-ticket img').waitFor();
    await p.close();
  }
});

test('without dates the areas can be picked already', { skip }, async () => {
  await call('plan_new_trip', { reset: true, country: 'Italy', adults: 2, focus: [{ country: 'Italy', area: 'Rome', airports: ['FCO'] }], min_nights: 5, max_nights: 5 });
  const id = (await call('start_trip_without_flights', {})).trip.id;
  await call('set_hotel_prefs', { trip_id: id, place: 'Rome', areas: [{ name: 'Trastevere', why: 'Lively lanes and small trattorias', lat: 41.889, lon: 12.469 }] });
  const [p, f] = await open(id);
  assert.equal(await f.locator('.see-head b').textContent(), 'Which part of Rome do you like?');
  await f.locator('button.next').click();
  const tile = f.locator('.detail').getByRole('button', { name: 'Stay in Trastevere' });
  await tile.click();
  await until(async () => (await stay(id)).areas.pick, 'Trastevere');
  await p.close();
});

test('once a hotel is chosen the card is about it, not the areas; one named in the chat is opened by a tap, never lost', { skip }, async () => {
  const { id, key } = await paris();
  await call('set_hotel_prefs', { trip_id: id, place: 'Paris', areas: AREAS });
  await call('choose_stay', { trip_id: id, stay_key: key, name: 'Hôtel C', price: 500, currency: 'EUR' });
  let [p, f] = await open(id);
  assert.match(await f.locator('.see-head b').textContent(), /want to see in Paris/, 'without a photo or position it is in the next step only');
  await p.close();
  await call('choose_stay', { trip_id: id, stay_key: key, name: 'Hôtel C', price: 500, currency: 'EUR', photo: HOTELS[0].photo, lat: 48.86, lon: 2.36 });
  [p, f] = await open(id);
  assert.equal(await f.locator('.see-head b').textContent(), 'Your hotel in Paris');
  await f.getByRole('button', { name: 'Pick Hôtel C' }).click();
  await f.locator('.stay-ticket', { hasText: 'Hôtel C' }).waitFor();
  assert.equal((await stay(id)).chosen.name, 'Hôtel C');
  await p.close();
});

test('a chosen hotel without a photo or a position still leads the row of hotels found', { skip }, async () => {
  const { id, key } = await paris();
  await call('save_stay_options', { trip_id: id, stay_key: key, options: HOTELS });
  await call('choose_stay', { trip_id: id, stay_key: key, name: 'Hôtel C', price: 500, currency: 'EUR' });
  const [p, f] = await open(id);
  assert.equal(await f.locator('.see-head b').textContent(), 'Your hotel in Paris');
  assert.deepEqual(await f.locator('.see .see-t b').allTextContents(), ['Hôtel C', 'Hôtel A', 'Hôtel B']);
  assert.deepEqual(await f.locator('.see').evaluateAll((l) => l.map((b) => b.getAttribute('aria-pressed'))), ['true', 'false', 'false']);
  await p.close();
});

test('an area they named themselves shows at the stop, with a way back', { skip }, async () => {
  const { id } = await paris();
  await call('set_hotel_prefs', { trip_id: id, place: 'Paris', area: 'Montmartre' });
  const [p, f] = await open(id);
  await f.locator('button.next').click();
  const line = f.locator('.detail .area-named');
  assert.match(await line.textContent(), /Looking in Montmartre\./);
  await line.getByRole('button', { name: 'Look everywhere' }).click();
  await line.waitFor({ state: 'detached' });
  assert.equal((await stay(id)).areas, null);
  await p.close();
});

test('a tap that could not be saved is taken back, with the reason', { skip }, async () => {
  const { id } = await paris();
  await call('set_hotel_prefs', { trip_id: id, place: 'Paris', areas: AREAS });
  const [p, f] = await open(id);
  await call('delete_trip', { trip_id: id });
  const tile = f.getByRole('button', { name: 'Stay in Le Marais' });
  await tile.click();
  await until(async () => tile.getAttribute('aria-pressed'), 'false');
  await p.close();
});
