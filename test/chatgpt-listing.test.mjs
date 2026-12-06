// The ChatGPT plugin package (listing/chatgpt) is uploaded as a ZIP; OpenAI's submission limits are checked here so a text edit can't break an upload.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const dir = new URL('../listing/chatgpt/', import.meta.url);
const read = (f) => JSON.parse(readFileSync(new URL(f, dir), 'utf8'));

test('the ChatGPT plugin package stays within OpenAI\'s submission limits', () => {
  const p = read('plugin.json'), o = p.extensions['com.openai'], i = o.interface;
  assert.match(p.name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
  assert.match(p.version, /^\d+\.\d+\.\d+$/);
  assert.ok(i.displayName.length <= 30 && i.shortDescription.length <= 30 && i.longDescription.length <= 4000 && i.developerName.length <= 80);
  assert.ok(i.capabilities.length <= 20 && i.capabilities.every((c) => c.length <= 120));
  assert.ok(i.defaultPrompt.length <= 3 && i.defaultPrompt.every((d) => d.length <= 128) && new Set(i.defaultPrompt).size === i.defaultPrompt.length);
  assert.ok(p.keywords.length <= 25);
  for (const k of ['websiteURL', 'supportURL', 'privacyPolicyURL', 'termsOfServiceURL']) assert.match(i[k], /^https:\/\/gotaplan\.app(\/|$)/, k);
  for (const k of ['logo', 'composerIcon']) assert.ok(i[k].startsWith('./') && existsSync(new URL(i[k], dir)), `${k} is in the package`);
  assert.equal(o.review.test_cases.positive.length, 5);
  assert.equal(o.review.test_cases.negative.length, 3);
  for (const c of o.review.test_cases.positive) assert.ok(c.description && c.prompt && c.tools_triggered && c.expected_behavior);
  assert.doesNotMatch(JSON.stringify(p) + JSON.stringify(read('mcp.json')), /claude/i, 'this listing is for another assistant: it says AI, not Claude');
});

test('its test cases name tools the server really has, and it points at the one public server', async () => {
  const { startServer, connect } = await import('./helpers.mjs');
  const srv = await startServer(), client = await connect(srv.url);
  try {
    const names = new Set((await client.listTools()).tools.map((t) => t.name));
    for (const c of read('plugin.json').extensions['com.openai'].review.test_cases.positive) for (const t of c.tools_triggered.split(/,\s*/)) assert.ok(names.has(t), `${t} exists`);
  } finally { await client.close(); srv.server.close(); }
  const servers = Object.values(read('mcp.json').mcpServers);
  assert.equal(servers.length, 1);
  assert.deepEqual([servers[0].type, servers[0].url], ['streamable-http', 'https://gotaplan.app/mcp']);
  // OpenAI's upload refuses a package that does not say how the server signs people in: ours registers clients by itself (DCR)
  assert.deepEqual(servers[0].extensions['com.openai'].auth, { type: 'oauth', client: { mode: 'dcr' }, authorizationUrl: 'https://gotaplan.app/authorize', tokenUrl: 'https://gotaplan.app/token', registrationUrl: 'https://gotaplan.app/register' });
});
