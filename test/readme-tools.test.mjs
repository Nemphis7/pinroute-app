// The README's tool table names every tool the server offers, and the table on /help every tool the assistant can call,
// so what the docs say matches what Claude can call.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startServer, connect } from './helpers.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });

test('every tool the server lists is in the README', async () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const names = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(names.length > 30, 'the server lists its tools');
  const missing = names.filter((n) => !readme.includes(`\`${n}\``));
  assert.deepEqual(missing, []);
});

// Some tools come only with a switch: planning before signing up, an eSIM partner, a fare search of its own
test('the table on /help has a row for every tool the assistant can call on this server, and for no other', async () => {
  const accounts = { AUTH_ISSUER: 'https://sign-in.example', PUBLIC_URL: 'https://pinroute.example', WORKOS_API_KEY: 'sk_test_key', WORKOS_CLIENT_ID: 'client_test' };
  for (const [env, tool] of [[{}, 'search_flights'], [{ FLIGHT_PROVIDER: '' }, null], [accounts, 'save_to_account'], [{ TRAVELPAYOUTS_MARKER: '123', PARTNER_LINKS: 'airalo' }, 'find_esim']]) {
    const s = await startServer(null, env), c = await connect(s.url);
    const mine = (await c.listTools()).tools.filter((t) => t._meta?.ui?.visibility?.includes('model') ?? true).map((t) => t.name);
    const page = await (await fetch(`${s.base}/help`)).text();
    await c.close(); s.server.close();
    if (tool) assert.ok(mine.includes(tool), `${tool} is offered here`);
    assert.deepEqual([...page.matchAll(/<tr><td><code>([^<]+)<\/code>/g)].flatMap((m) => m[1].split(' / ')).sort(), mine.sort(), tool || 'no fare search');
  }
});
