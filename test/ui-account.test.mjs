// "Save to an account" in the planner, in the stand-in host, connected the way Claude connects with planning before
// signing up on: the start screen and the trip offer it, the sheet sends the code and saves once six digits are in,
// and the offer goes. Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { build } from 'esbuild';
import { startServer, connect, THAILAND_TRIP } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

const PUBLIC = 'https://pinroute.test', CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
let srv, workos, browser, hostJs;
const sent = [];

// A connection the way Claude makes one: register, /authorize (no screen), swap the code for a token
export async function anonToken(base) {
  const form = (o) => new URLSearchParams(o).toString();
  const reg = await (await fetch(`${base}/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none' }) })).json();
  const verifier = randomBytes(32).toString('base64url');
  const a = await fetch(`${base}/authorize?${form({ response_type: 'code', client_id: reg.client_id, redirect_uri: CALLBACK, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' })}`, { redirect: 'manual' });
  const code = new URL(a.headers.get('location')).searchParams.get('code');
  const t = await (await fetch(`${base}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: reg.client_id, redirect_uri: CALLBACK }) })).json();
  return t.access_token;
}

before(async () => {
  if (!chromium) return;
  workos = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const b = JSON.parse(body || '{}');
      const send = (status, o) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(o));
      if (req.url === '/user_management/magic_auth') { sent.push({ email: b.email, code: '424242' }); return send(201, { code: '424242' }); }
      if (req.url === '/user_management/authenticate') return b.code === '424242' ? send(200, { user: { id: 'user_saved' } }) : send(400, { message: 'Invalid code' });
      send(404, {});
    });
  });
  await new Promise((r) => workos.listen(0, '127.0.0.1', r));
  hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  }, { AUTH_ISSUER: 'http://127.0.0.1:9', PUBLIC_URL: PUBLIC, WORKOS_API_KEY: 'sk_test', WORKOS_CLIENT_ID: 'client_test', WORKOS_API_URL: `http://127.0.0.1:${workos.address().port}` });
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); srv?.server.close(); workos?.close(); });

async function open(token, tool, args, viewport = { width: 1200, height: 1000 }) {
  const page = await browser.newPage({ viewport });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, a, t, tk, w, hh]) => window.startHost(u, a, 'light', { inline: [760, 420], full: [w, hh], tool: t, token: tk }), [srv.url, args, tool, token, viewport.width - 100, viewport.height - 100]);
  const f = page.frameLocator('#planner');
  await f.locator('#app[data-screen]').waitFor();
  await f.getByRole('button', { name: /^Open (planner|Got a Plan)$/ }).click();
  await f.locator('#app[data-layout="app"]').waitFor();
  return { page, f };
}

test('the start screen offers to keep the trips, and saving takes a code', { skip }, async () => {
  const token = await anonToken(srv.base);
  const { page, f } = await open(token, 'open_planner', {});
  const row = f.locator('.keep');
  assert.match(await row.textContent(), /plans you don't use for 60 days are deleted/);
  await row.getByRole('button', { name: 'Save to an account' }).click();
  const dlg = f.getByRole('dialog', { name: 'Save to an account' });
  await dlg.locator('#acc-email').fill('nope');
  await dlg.getByRole('button', { name: 'Send code' }).click();
  await dlg.getByText(/Enter your email address/).waitFor();
  await dlg.locator('#acc-email').fill('Ben@Example.com');
  await dlg.locator('#acc-email').press('Enter');
  await dlg.getByText('ben@example.com').waitFor();
  assert.equal(sent.at(-1).email, 'ben@example.com');
  await dlg.locator('#acc-code').fill('111111');
  await dlg.getByText(/doesn't match/).waitFor();
  await dlg.locator('#acc-code').fill('424242');          // six digits save by themselves
  await dlg.getByText('Saved to your account').waitFor();
  await dlg.getByRole('button', { name: 'Done' }).click();
  await dlg.waitFor({ state: 'detached' });
  assert.equal(await f.locator('.keep').count(), 0, 'no offer once saved');
  await page.close();
});

test('the keyboard resizing the frame leaves the email field alone, so the keyboard stays up', { skip }, async () => {
  const token = await anonToken(srv.base);
  const { page, f } = await open(token, 'open_planner', {});
  await f.locator('.keep').getByRole('button', { name: 'Save to an account' }).click();
  const email = f.getByRole('dialog', { name: 'Save to an account' }).locator('#acc-email');
  await email.focus();
  await email.evaluate((el) => { el.dataset.same = 'yes'; });
  // The keyboard slides in and out: the frame gets shorter and taller again, as often as it likes
  for (const h of [600, 900, 560, 900]) {
    await page.evaluate((hh) => { document.getElementById('planner').style.height = `${hh}px`; }, h);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(await email.getAttribute('data-same'), 'yes', 'the same field, not one built again');
    assert.ok(await email.evaluate((el) => el === el.ownerDocument.activeElement), 'and it keeps focus');
  }
  // Nor does the host telling the planner about the new size and safe area
  await page.evaluate(() => window.__bridge.setHostContext({ theme: 'light', displayMode: 'fullscreen', availableDisplayModes: ['inline', 'fullscreen'], locale: 'en-GB', containerDimensions: { height: 480 }, safeAreaInsets: { top: 0, right: 0, bottom: 300, left: 0 } }));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(await email.getAttribute('data-same'), 'yes', 'the same field after a host context change');
  // A new width is a new layout
  const app = f.locator('#app');
  const narrow = await app.getAttribute('data-narrow');
  await page.evaluate(() => { document.getElementById('planner').style.width = '390px'; });
  await page.waitForFunction(() => document.getElementById('planner').contentDocument.getElementById('app').dataset.narrow === 'true');
  assert.notEqual(narrow, 'true', 'it was wide before');
  await page.close();
});

test('a trip has Save this route in its header until it is saved', { skip }, async () => {
  const token = await anonToken(srv.base);
  const c = await connect(srv.url, token);
  const trip = (await c.callTool({ name: 'create_trip', arguments: THAILAND_TRIP })).structuredContent.trip;
  const { page, f } = await open(token, 'open_planner', { trip_id: trip.id });
  await f.getByRole('button', { name: 'Save this route' }).click();
  const dlg = f.getByRole('dialog', { name: 'Save this route' });
  await dlg.locator('#acc-email').fill('ben@example.com');
  await dlg.getByRole('button', { name: 'Send code' }).click();
  await dlg.locator('#acc-code').fill('424242');
  await dlg.getByText('Saved to your account').waitFor();
  await dlg.getByRole('button', { name: 'Done' }).click();
  await dlg.waitFor({ state: 'detached' });
  await f.locator('#name', { hasText: THAILAND_TRIP.name }).waitFor();
  assert.equal(await f.getByRole('button', { name: 'Save this route' }).count(), 0);
  await page.close(); await c.close();
});
