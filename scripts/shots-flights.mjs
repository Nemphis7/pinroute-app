// Screenshots of the Flights step for a pull request: a traveller who ran a trip before starts a new one from words,
// without saying where they fly from; then sets an airport, and the fares from several sites are in.
// node scripts/shots-flights.mjs <out-dir> <prefix>
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const [OUT, PRE = ''] = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'pinroute-fl-'));
const { chromium } = createRequire(import.meta.url)('playwright');
const { createApp } = await import('../src/server.mjs');
const { addDays } = await import('../src/discover.mjs');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
const BG = { light: '#faf9f5', dark: '#262624' };
const hostJs = (await build({ entryPoints: [new URL('../test/host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
const { app, path } = createApp({ ...process.env, HOST: '127.0.0.1' });
app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const base = `http://127.0.0.1:${server.address().port}`;
const client = new Client({ name: 'shots', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(`${base}${path}`)));
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); if (r.isError) throw new Error(r.content[0].text); return r.structuredContent; };

const FROM = addDays(new Date().toISOString().slice(0, 10), 90);
// An earlier trip from Frankfurt, as the owner has
await call('create_trip', { name: 'Earlier trip', start: addDays(FROM, -40), adults: 3, home_airport: 'FRA', stops: [{ place: 'Bangkok', nights: 3 }] });
// A new trip from words, no airport said
await call('plan_new_trip', { reset: true, wishes: 'Two weeks somewhere warm, Vietnam or Sri Lanka', free_from: FROM, free_until: addDays(FROM, 24), min_nights: 13, max_nights: 16, adults: 2, compare: ['Vietnam', 'Sri Lanka'], flight_sites: ['kiwi', 'expedia', 'edreams', 'lastminute'] });
const browser = await chromium.launch();
async function open(theme, w, hgt) {
  const page = await browser.newPage({ viewport: { width: w + 40, height: hgt + 40 }, deviceScaleFactor: 2, colorScheme: theme });
  await page.goto(`${base}/__host`);
  await page.evaluate(([u, t, bg, w, hgt]) => { document.body.style.background = bg; return window.startHost(u, {}, t, { inline: [w, 400], full: [w, hgt], tool: 'plan_new_trip' }); }, [`${base}${path}`, theme, BG[theme], w, hgt]);
  const frame = page.frameLocator('#planner');
  await frame.getByRole('button', { name: 'Open planner' }).click();
  await frame.locator('.nt-main').waitFor();
  await page.waitForTimeout(500);
  return { page, frame };
}
const shot = async (page, file) => { await page.waitForTimeout(400); await page.locator('#planner').screenshot({ path: join(OUT, `${PRE}${file}`) }); console.log(file); };

// 1. no airport given
for (const [n, w, hgt] of [['desk', 1100, 900], ['phone', 390, 844]]) {
  const { page } = await open('light', w, hgt);
  await shot(page, `${n}-no-origin.png`);
  await page.close();
}
// 2. an airport set and fares from four sites
await call('plan_new_trip', { home_airports: ['MUC'] });
const f = (from, to, d, n, price, airline, stops, source) => ({ from, to, depart: addDays(FROM, d), return: addDays(FROM, d + n), price, currency: 'EUR', adults: 2, airline, stops, source,
  out: `${airline}, 21:10 ${from} → 13:40 ${to}`, back: `${airline}, 23:30 ${to} → 06:05 ${from}` });
await call('save_flight_deals', { country: 'Vietnam', deals: [
  f('MUC', 'SGN', 3, 14, 1290, 'Qatar Airways', 1, 'Kiwi.com'), f('MUC', 'HAN', 6, 15, 1384, 'Vietnam Airlines', 0, 'Kiwi.com'),
  f('MUC', 'SGN', 3, 14, 1342, 'Emirates', 1, 'Expedia'), f('MUC', 'DAD', 8, 14, 1468, 'Turkish Airlines', 1, 'eDreams')],
  sites: [{ site: 'kiwi', status: 'searched' }, { site: 'expedia', status: 'searched' }, { site: 'edreams', status: 'searched' }, { site: 'lastminute', status: 'not_connected' }] });
await call('save_flight_deals', { country: 'Sri Lanka', deals: [
  f('MUC', 'CMB', 2, 14, 1036, 'Etihad', 1, 'Kiwi.com'), f('MUC', 'CMB', 5, 15, 1118, 'Qatar Airways', 1, 'Expedia'), f('MUC', 'CMB', 9, 13, 1210, 'Emirates', 1, 'eDreams')] });
// more Kiwi.com fares, one per day, as Claude now saves them for the calendar
const days = Array.from({ length: 11 }, (_, i) => i);
await call('save_flight_deals', { country: 'Sri Lanka', deals: days.map((i) => f('MUC', 'CMB', i, 13 + (i % 3), 1060 + ((i * 137) % 520), ['Etihad', 'Qatar Airways', 'Emirates', 'Turkish Airlines'][i % 4], 1, 'Kiwi.com')) });
await call('save_flight_deals', { country: 'Vietnam', deals: days.map((i) => f('MUC', i % 2 ? 'HAN' : 'SGN', i, 14, 1240 + ((i * 211) % 600), ['Qatar Airways', 'Vietnam Airlines', 'Emirates'][i % 3], i % 3 ? 1 : 0, 'Kiwi.com')) });
for (const theme of ['light', 'dark']) for (const [n, w, hgt] of [['desk', 1100, 3000], ['phone', 390, 3600]]) {
  const { page } = await open(theme, w, hgt);
  await shot(page, `${n}-results-${theme}.png`);
  await page.close();
}
// dates picked on the calendar
for (const [n, w, hgt] of [['desk', 1100, 3000], ['phone', 390, 3600]]) {
  const { page, frame } = await open('light', w, hgt);
  if (await frame.locator('.pcal').count()) {
    await frame.locator('.pc-day.low').first().click();
    await frame.locator('.pc-day.fit').nth(1).click();
    await frame.locator('.pcal').scrollIntoViewIfNeeded();
    await shot(page, `${n}-dates-picked.png`);
  }
  await page.close();
}
await browser.close(); await client.close(); server.close();
