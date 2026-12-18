// The OpenJarvis skill and set-up guide (listing/openjarvis): the skill follows the agentskills.io format OpenJarvis
// reads, avoids the words its importer rewrites, names only tools the server offers to the model, and the guide's tool
// list is the same set the skill teaches, in both the macOS/Linux and the Windows configuration.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startServer, connect } from './helpers.mjs';

const read = (p) => readFileSync(new URL(`../listing/openjarvis/${p}`, import.meta.url), 'utf8');
const skill = read('got-a-plan/SKILL.md');
const guide = read('README.md');
const [, front = '', body = ''] = skill.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/) || [];
const field = (name) => (front.match(new RegExp(`^${name}: (.*)$`, 'm')) || [])[1] || '';
const configs = [...guide.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]));

let srv, client, tools;
before(async () => {
  // As on gotaplan.app: partner links on (find_esim) and planning before signing up (save_to_account). Listing the
  // tools needs no sign-in, so the sign-in services named here are never called.
  srv = await startServer(null, { TRAVELPAYOUTS_MARKER: '123456', TRAVELPAYOUTS_TRS: '987', AUTH_ISSUER: 'https://signin.pinroute.test', PUBLIC_URL: 'https://pinroute.test', WORKOS_API_KEY: 'sk_test_key', WORKOS_CLIENT_ID: 'client_test' });
  client = await connect(srv.url);
  tools = (await client.listTools()).tools;
});
after(async () => { await client.close(); srv.server.close(); });

test('the skill has the frontmatter OpenJarvis and agentskills.io ask for', () => {
  assert.ok(front && body, 'frontmatter between --- lines, then the instructions');
  assert.equal(field('name'), 'got-a-plan', 'the name matches the folder');
  assert.match(field('name'), /^[a-z0-9]+(-[a-z0-9]+)*$/);
  const description = field('description');
  assert.ok(description.length > 100 && description.length <= 1024, 'a description of at most 1024 characters');
  assert.ok(field('compatibility').length <= 500, 'compatibility is at most 500 characters');
  // Read as plain YAML scalars: a ": " or " #" would break the YAML, and OpenJarvis then falls back to the folder name
  for (const f of ['name', 'description', 'compatibility']) assert.doesNotMatch(field(f), /: | #/, `${f} stays a plain YAML value`);
  assert.match(front, /^ {4}version: "\d+\.\d+\.\d+"$/m, 'an OpenJarvis version under metadata');
});

test('no word the OpenJarvis importer rewrites, no single assistant named, no one traveller assumed', () => {
  // openjarvis/skills/tool_translator.py turns these words (Claude Code tool names) into its own tool names
  assert.doesNotMatch(skill, /\b(Bash|Read|Write|Edit|Glob|Grep|WebFetch|WebSearch|Task|NotebookEdit)\b/);
  assert.doesNotMatch(skill + guide.replace(/^## For maintainers[\s\S]*$/m, ''), /\bClaude\b/, 'it says AI or assistant');
  assert.doesNotMatch(skill + guide, /\b(FRA|Frankfurt)\b|Constantin|Köster/, 'no home airport or person built in');
});

test('every tool the skill names is offered to the model, and the guide loads exactly those', () => {
  const planner = (t) => { const v = t._meta?.ui?.visibility; return Array.isArray(v) && v.length > 0 && v.every((x) => x === 'app'); };
  const offered = new Set(tools.filter((t) => !planner(t)).map((t) => t.name));
  const all = new Set(tools.map((t) => t.name));
  const named = new Set([...body.matchAll(/\b[a-z]+(?:_[a-z]+)+\b/g)].map((m) => m[0]).filter((w) => all.has(w) || /^(list|find|save|set|get|choose|clear|delete|create|update|open|plan|show)_/.test(w)));
  for (const n of named) assert.ok(offered.has(n), `${n} is a tool the server offers to the model`);
  assert.equal(configs.length, 2, 'one configuration for macOS and Linux, one for Windows');
  for (const [server] of configs) {
    assert.equal(server.name, 'gotaplan');
    for (const n of server.include_tools) assert.ok(offered.has(n), `${n} in the guide's include_tools is a tool the server offers to the model`);
    assert.deepEqual(new Set(server.include_tools), named, 'the guide loads the tools the skill teaches, no more');
    assert.ok(!server.include_tools.includes('delete_my_data'), 'deleting everything stays out of the small set');
  }
});

test('both configurations start the same pinned bridge to the live address', () => {
  const [unix, windows] = configs.map(([s]) => s);
  assert.equal(unix.command, 'npx');
  assert.deepEqual(windows.command, 'cmd');
  assert.deepEqual(windows.args, ['/c', 'npx', ...unix.args], 'Windows only adds cmd /c, since Python cannot start npx.cmd itself');
  assert.deepEqual(unix.args, ['-y', unix.args[1], 'https://gotaplan.app/mcp']);
  assert.match(unix.args[1], /^mcp-remote@\d+\.\d+\.\d+$/, 'an exact mcp-remote version, so it cannot change under travellers');
  assert.ok(guide.includes(`(${unix.args[1].split('@')[1]},`), 'the maintainer note names the pinned version');
  assert.ok(guide.includes('raw.githubusercontent.com/Nemphis7/pinroute-app/main/listing/openjarvis/got-a-plan/SKILL.md'), 'the download points at this file on main');
});

test('the help page points OpenJarvis users to this guide', async () => {
  const help = await (await fetch(`${srv.base}/help`)).text();
  assert.match(help, /<h2>In OpenJarvis<\/h2>/);
  assert.ok(help.includes('href="https://github.com/Nemphis7/pinroute-app/tree/main/listing/openjarvis"'), 'the link is the folder of this guide');
  assert.doesNotMatch(help.slice(help.indexOf('In OpenJarvis'), help.indexOf('Other assistants')), /\bClaude\b/);
});
