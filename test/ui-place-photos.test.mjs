// Photos on the map: a place with a photo is a round picture on its pin, the card shows it with the photographer's credit
// and a link to its page, and a photo that does not load leaves the plain pin. Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { startServer, connect, THAILAND_TRIP } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, page, tripId;
before(async () => {
  if (!chromium) return;
  const hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  }, { PUBLIC_URL: 'https://places.test' });
  client = await connect(srv.url);
  tripId = (await client.callTool({ name: 'create_trip', arguments: THAILAND_TRIP })).structuredContent.trip.id;
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  // The photo host: Koh Samui's photos load, Koh Phangan's fail, the rest load too
  await page.route('https://places.test/places/**', (r) => {
    const f = r.request().url().split('/places/')[1];
    if (f.startsWith('th-koh-phangan')) return r.abort();
    return r.fulfill({ body: readFileSync(new URL(`../src/data/photos/${f}`, import.meta.url)), contentType: 'image/jpeg' });
  });
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, id]) => window.startHost(u, { trip_id: id }, 'light', { inline: [760, 400], full: [1280, 900] }), [srv.url, tripId]);
  await frame().locator('#strip .seg').first().waitFor();
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('#app[data-layout="app"]').waitFor();
  await frame().locator('#build-open').click();
  await frame().locator('.bm .cand').first().waitFor();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });
const frame = () => page.frameLocator('#planner');

test('a place with a photo is a round picture on its pin; one whose photo fails is the plain pin', { skip }, async () => {
  const samui = frame().locator('.bm .cand[aria-label^="Koh Samui"]');
  assert.equal(await samui.locator('image.ph').count(), 1);
  assert.match(await samui.locator('image.ph').getAttribute('href'), /^https:\/\/places\.test\/places\/th-koh-samui-s\.jpg$/);
  const phangan = frame().locator('.bm .cand[aria-label^="Koh Phangan"]');
  await phangan.locator('.plus').waitFor({ state: 'attached' });
  assert.equal(await phangan.locator('image.ph').count(), 0, 'the failed photo is gone');
});

test('the card shows the photo, the photographer and a link to the photo\'s page', { skip }, async () => {
  await frame().locator('.bm .cand[aria-label^="Koh Samui"]').press('Enter');
  const card = frame().locator('.bm-card');
  await card.locator('.pc-art img').waitFor();
  const credit = card.locator('.pc-credit');
  assert.match(await credit.textContent(), /^Photo: .+ · CC .+ · Wikimedia Commons$/);
  assert.equal(await credit.evaluate((e) => e.tagName), 'SPAN', 'a line of text holding buttons, never a button in a button');
  assert.equal(await credit.locator('button').count(), 3, 'photographer, licence, Commons');
  assert.equal(await credit.locator('button').nth(1).textContent().then((t) => /^CC /.test(t)), true);
  await card.press('Escape');
});

test('the licence name opens the licence text and the rest of the line opens the photo\'s page', { skip }, async () => {
  await frame().locator('.bm .cand[aria-label^="Koh Samui"]').press('Enter');
  const card = frame().locator('.bm-card');
  const buttons = card.locator('.pc-credit button');
  await buttons.nth(2).waitFor();
  const before = await page.evaluate(() => window.__links.length);
  await buttons.nth(1).click();
  await buttons.nth(2).dispatchEvent('click');   // the end of a long line may be cut off by the ellipsis; a tap there lands on the line, which opens the same page
  await buttons.nth(0).click();
  await page.waitForFunction((n) => window.__links.length >= n + 3, before);   // the host hears of each link a moment after the tap
  const opened = (await page.evaluate(() => window.__links)).slice(before);
  assert.match(opened[0], /^https:\/\/creativecommons\.org\/(licenses|publicdomain)\//, 'the licence');
  assert.match(opened[1], /^https:\/\/commons\.wikimedia\.org\//, '"Wikimedia Commons" opens the photo\'s page');
  assert.equal(opened[2], opened[1], 'so does the photographer');
  await card.press('Escape');
});

// photo.js on its own, with a stand-in for the server: the licence table, and what is sent for a place
const photoModule = async (calls) => {
  const stub = { name: 'stub', setup(b) {
    b.onResolve({ filter: /^lucide$/ }, () => ({ path: 'lucide', namespace: 'stub' }));
    b.onResolve({ filter: /core\.js$/ }, () => ({ path: 'core', namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({ contents: a.path === 'lucide' ? 'export const MapPin = {};' : 'export const app = new Proxy({}, { get: (_, k) => globalThis.__app[k] });', loader: 'js' }));
  } };
  const out = (await build({ entryPoints: [new URL('../ui/photo.js', import.meta.url).pathname], bundle: true, format: 'esm', platform: 'neutral', write: false, plugins: [stub] })).outputFiles[0].text;
  globalThis.__app = { callServerTool: async ({ arguments: a }) => { calls.push(a.places); return { structuredContent: { photos: a.places.map(() => null) } }; }, openLink() {} };
  return import(`data:text/javascript;base64,${Buffer.from(out).toString('base64')}`);
};

test('licenceUrl: the short name to the Creative Commons page, nothing else', async () => {
  const { licenceUrl } = await photoModule([]);
  const table = { 'CC BY-SA 3.0': 'https://creativecommons.org/licenses/by-sa/3.0/', 'CC BY 2.0 at': 'https://creativecommons.org/licenses/by/2.0/at/',
    'CC BY-SA 3.0 igo': 'https://creativecommons.org/licenses/by-sa/3.0/igo/', 'CC BY 2.1 jp': 'https://creativecommons.org/licenses/by/2.1/jp/', 'CC BY 4.0': 'https://creativecommons.org/licenses/by/4.0/',
    CC0: 'https://creativecommons.org/publicdomain/zero/1.0/', 'CC0 1.0': 'https://creativecommons.org/publicdomain/zero/1.0/', 'CC-0': 'https://creativecommons.org/publicdomain/zero/1.0/',
    'Public domain': null, 'GFDL': null, '': null, 'CC BY 2.0 ../evil': null, 'CC BY-SA 3.0 https://evil.test': null };
  for (const [lic, url] of Object.entries(table)) assert.equal(licenceUrl(lic), url, lic);
  assert.equal(licenceUrl(undefined), null);
});

test('the kind of place is sent, and two askers of one place with different kinds make one request', async () => {
  const calls = [], { wantPhoto } = await photoModule(calls);
  const got = [];
  wantPhoto({ name: 'Kind Town', lat: 1, lon: 2, kind: 'stop' }, (p) => got.push(p));
  wantPhoto({ name: 'Kind Town', lat: 1, lon: 2, kind: 'todo' }, (p) => got.push(p));
  wantPhoto({ name: 'Other Town', lat: 3, lon: 4, kind: 'bogus' }, (p) => got.push(p));
  wantPhoto({ name: 'Third Town', kind: 'place' }, (p) => got.push(p));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(calls.length, 1, 'one call');
  assert.deepEqual(calls[0].map((q) => [q.name, q.kind]), [['Kind Town', 'stop'], ['Other Town', undefined], ['Third Town', 'place']]);
  assert.equal(got.length, 4, 'every asker is answered');
});

test('on a phone the long list of photo credits comes after the buttons and starts closed; opened, it stays open', { skip }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const p = await ctx.newPage(), f = p.frameLocator('#planner');
  await p.route('https://places.test/places/**', (r) => r.fulfill({ body: readFileSync(new URL(`../src/data/photos/${r.request().url().split('/places/')[1]}`, import.meta.url)), contentType: 'image/jpeg' }));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, id]) => window.startHost(u, { trip_id: id }, 'light', { inline: [390, 700], full: [390, 760] }), [srv.url, tripId]);
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#build-open').click();
  const list = f.locator('.bl-credits details');
  await list.waitFor();
  assert.ok(await list.locator('li').count() > 6);
  assert.equal(await list.evaluate((el) => matchMedia('(hover: none)').matches && el.open), false);
  const y = (l) => l.evaluate((el) => el.getBoundingClientRect().top);
  assert.ok(await y(list) > await y(f.locator('#bl-done')));
  await list.locator('summary').click();
  await f.getByRole('button', { name: /^One night more in/ }).first().click();
  await f.locator('.bl-save', { hasText: 'Saved' }).waitFor();
  assert.equal(await list.evaluate((el) => el.open), true, 'kept as the traveller left it');
  await ctx.close();
});
