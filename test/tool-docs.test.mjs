// Every argument of every tool says what it is, in its input schema: agents pick tools and fill them in from these
// descriptions, and the directories that list Got a Plan score them. Also keeps the registry entry (server.json) in
// step with the server: same version, and the brand icon from the server's own address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer, VERSION } from '../src/app.mjs';

// Every tool the server can offer: with and without its own fare search, with partner links on (the eSIM tool), signed in
// and not
async function allTools() {
  const seen = new Map();
  for (const env of [{}, { FLIGHT_PROVIDER: 'demo' }, { TRAVELPAYOUTS_MARKER: '123', PARTNER_LINKS: 'airalo,saily,viator,expedia,12go' }]) for (const account of [null, { identity: 'user_docs', name: 'Docs' }]) {
    const server = buildServer({ env, account });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: 'tool-docs', version: '1' });
    await client.connect(b);
    for (const t of (await client.listTools()).tools) seen.set(t.name, t);
    await client.close();
  }
  return [...seen.values()];
}

// Each named property, at any depth (inside lists, objects and either-or shapes), with its path
function args(schema, path = '', named = false, out = []) {
  if (!schema || typeof schema !== 'object') return out;
  if (named) out.push({ path, description: schema.description });
  for (const [k, v] of Object.entries(schema.properties || {})) args(v, path ? `${path}.${k}` : k, true, out);
  if (schema.items) args(schema.items, `${path}[]`, false, out);
  for (const k of ['anyOf', 'oneOf', 'allOf']) for (const v of schema[k] || []) args(v, path, false, out);
  if (schema.additionalProperties && typeof schema.additionalProperties === 'object') args(schema.additionalProperties, `${path}{}`, false, out);
  return out;
}

test('every argument of every tool has a description', async () => {
  const tools = await allTools();
  assert.ok(tools.length >= 40, `expected the full tool list, got ${tools.length}`);
  assert.ok(tools.some((t) => t.name === 'find_esim'), 'the tools that only show with partner links on are checked too');
  const bare = tools.flatMap((t) => args(t.inputSchema).filter((a) => !a.description || a.description.trim().length < 8).map((a) => `${t.name}: ${a.path}`));
  assert.deepEqual(bare, [], 'arguments without a description');
});

test('no argument description names a fare source the traveller is not shown', async () => {
  const tools = await allTools();
  const named = tools.flatMap((t) => args(t.inputSchema).filter((a) => /amadeus/i.test(a.description || '')).map((a) => `${t.name}: ${a.path}`));
  assert.deepEqual(named, []);
});

test('the registry entry matches the server: version, and icons from the server\'s own address', () => {
  const entry = JSON.parse(readFileSync(new URL('../server.json', import.meta.url), 'utf8'));
  assert.equal(entry.version, VERSION);
  assert.equal(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version, VERSION);
  const site = new URL(entry.remotes[0].url).origin;
  assert.ok(entry.icons?.length >= 1, 'an icon is listed');
  for (const icon of entry.icons) {
    assert.equal(new URL(icon.src).origin, site, 'icon comes from the server\'s own address');
    assert.ok(icon.src.length <= 255);
    assert.match(icon.mimeType, /^image\/(png|svg\+xml)$/);
    for (const s of icon.sizes) assert.match(s, /^(\d+x\d+|any)$/);
  }
  assert.equal(entry.icons[0].mimeType, 'image/png', 'PNG first: not every client draws SVG');
});
