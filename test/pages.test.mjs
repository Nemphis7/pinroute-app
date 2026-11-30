// The public pages the directory listing links to: help with example prompts, the privacy policy, the icon.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';

let srv;
before(async () => { srv = await startServer(null, { MCP_SECRET: 's3cret-path', SUPPORT_EMAIL: 'help@pinroute.example', OPERATOR_NAME: 'Got a Plan Test Ltd', OPERATOR_ADDRESS: 'c/o Test Mailbox | Example Street 1 | 10115 Berlin' }); });
after(() => srv.server.close());

const get = async (p) => { const r = await fetch(`${srv.base}${p}`); return { type: r.headers.get('content-type'), text: await r.text() }; };

test('help explains setup, gives at least three example prompts and a support contact', async () => {
  const { type, text } = await get('/help');
  assert.match(type, /text\/html/);
  assert.match(text, /Add custom connector/);
  assert.ok((text.match(/<li>[^<]*Got a Plan[^<]*<\/li>/g) || []).length >= 3, 'three or more example prompts');
  assert.match(text, /mailto:help@pinroute\.example/);
  assert.match(text, /Got a Plan Test Ltd/);
  assert.match(text, /delete_my_data/);
  assert.doesNotMatch(text, /s3cret-path/, 'the secret never appears on a public page');
});

test('the privacy policy covers collection, use, sharing, retention and contact', async () => {
  const { text } = await get('/privacy');
  for (const part of ['What Got a Plan keeps', 'What Got a Plan does not keep', 'Who else is involved', 'How long it is kept', 'Your rights', 'help@pinroute.example']) assert.match(text, new RegExp(part), part);
  assert.match(text, /Amadeus/);
  assert.match(text, /Railway/);
});

test('shows bracketed placeholders until the operator and support email are set', async () => {
  const bare = await startServer(null, { SUPPORT_EMAIL: '', OPERATOR_NAME: '' });
  const text = await (await fetch(`${bare.base}/privacy`)).text();
  assert.match(text, /\[operator name\]/);
  assert.match(text, /\[support email\]/);
  bare.server.close();
});

test('serves the icon as SVG', async () => {
  const { type, text } = await get('/icon.svg');
  assert.match(type, /image\/svg\+xml/);
  assert.match(text, /^<svg /);
});

test('the Impressum shows the operator name, address lines and email', async () => {
  const { text } = await get('/impressum');
  assert.match(text, /Got a Plan Test Ltd/);
  assert.match(text, /c\/o Test Mailbox<br>Example Street 1<br>10115 Berlin/);
  assert.match(text, /mailto:help@pinroute\.example/);
});

test('the Impressum escapes markup in the address, and the footer links it only once an address is set', async () => {
  const set = await startServer(null, { MCP_SECRET: 's', OPERATOR_NAME: 'N', SUPPORT_EMAIL: 'a@b.example', OPERATOR_ADDRESS: 'A <b>&\nB' });
  const unset = await startServer(null, { MCP_SECRET: 's' });
  try {
    const t = await (await fetch(`${set.base}/impressum`)).text();
    assert.match(t, /A &lt;b&gt;&amp;<br>B/);
    assert.match(await (await fetch(`${set.base}/help`)).text(), /\/impressum/);
    assert.match(await (await fetch(`${unset.base}/impressum`)).text(), /\[address\]/);
    assert.doesNotMatch(await (await fetch(`${unset.base}/help`)).text(), /\/impressum/);
  } finally { set.server.close(); unset.server.close(); }
});
