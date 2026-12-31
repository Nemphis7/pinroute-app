// Starts the server in-process on a free port with a throwaway database, and connects an MCP client to it.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'pinroute-'));
process.env.FLIGHT_PROVIDER ||= 'demo';
// Place photos are never looked up at the real Wikipedia: off unless a test brings its own stand-in
process.env.PLACE_PHOTOS ||= 'off';

// Weather by month comes from a stand-in for Open-Meteo, never the real one
const { fakeOpenMeteo } = await import('./fake-openmeteo.mjs');
export const openMeteo = await fakeOpenMeteo();
process.env.OPEN_METEO_ARCHIVE_URL = openMeteo.base;
process.env.OPEN_METEO_MARINE_URL = openMeteo.base;

const { createApp } = await import('../src/server.mjs');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');

export async function startServer(extraRoutes, env = {}) {
  const { app, path } = createApp({ MAP_TILES: 'off', ...process.env, HOST: '127.0.0.1', ...env });   // the drawn map: tests never reach the tile server
  // The stand-in Claude host pages run scripts and frame the planner, which the real pages' headers forbid
  app.use((req, res, next) => { if (req.path.startsWith('/__')) { res.removeHeader('Content-Security-Policy'); res.removeHeader('X-Frame-Options'); } next(); });
  if (extraRoutes) extraRoutes(app);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { server, base, url: `${base}${path}` };
}

export async function connect(url, token) {
  const client = new Client({ name: 'pinroute-test', version: '1.0.0' });
  const requestInit = token ? { headers: { Authorization: `Bearer ${token}` } } : undefined;
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit }));
  return client;
}

// One raw JSON-RPC POST, to see HTTP statuses and headers the MCP client hides
export async function rpc(url, method, params = {}, token) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return { status: r.status, headers: r.headers, text: await r.text() };
}

export const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
// Dates are relative to today, so searches never ask for a day that has passed
export const START = addDays(new Date().toISOString().slice(0, 10), 60);
export const LAST_DAY = addDays(START, 14);                 // Ao Nang → Bangkok, and the flight home
export const KBV_BKK = `leg|KBV|BKK|${LAST_DAY}`;
export const shortDay = (iso) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));

// The route from Got a Plan's Plan B, without anything personal in it
export const THAILAND_TRIP = {
  name: 'Thailand island hop', start: START, adults: 2, home_airport: 'FRA',
  stops: [
    { place: 'Bangkok', nights: 1 }, { place: 'Khao Sok', nights: 1 }, { place: 'Khao Lak', nights: 2 },
    { place: 'Koh Yao Noi', nights: 2 }, { place: 'Koh Phi Phi', nights: 3 }, { place: 'Koh Lanta', nights: 3 },
    { place: 'Ao Nang', nights: 2 }, { place: 'Bangkok', nights: 0 },
  ],
};

// The planner shows one page at a time: from the page of a stop, a ride or the budget, Back leads to the trip's own page,
// with the days, the rides between them and what the trip has at its end (f: the planner's frame in Playwright)
export async function toTrip(f) {
  if (await f.locator('#app[data-pane="detail"]').count()) await f.locator('#bar').getByRole('button', { name: 'Back', exact: true }).click();
  await f.locator('#app[data-pane="list"]').waitFor();
}
