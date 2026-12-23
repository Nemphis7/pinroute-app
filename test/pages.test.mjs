import { readFileSync } from 'node:fs';
// The public pages the directory listing links to: help with example prompts, the privacy policy, the icon.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';

let srv;
before(async () => { srv = await startServer(null, { OPENAI_APPS_CHALLENGE: 'challenge-token-1', GOOGLE_CONNECTED_APPS_TOKEN: 'google-token-1', MCP_SECRET: 's3cret-path', SUPPORT_EMAIL: 'help@pinroute.example', OPERATOR_NAME: 'Got a Plan Test Ltd', OPERATOR_ADDRESS: 'c/o Test Mailbox | Example Street 1 | 10115 Berlin' }); });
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
  assert.match(text, /Customize → Connectors<\/b>, choose <b>Got a Plan Trip Planner<\/b> and set its tools to <b>Always allow<\/b>/, 'how to stop the approval prompts');
  assert.doesNotMatch(text, /s3cret-path/, 'the secret never appears on a public page');
});

test('help mentions other assistants, and ChatGPT\'s and Google\'s ownership checks are served when set', async () => {
  assert.match((await get('/help')).text, /Other assistants/);
  const help = (await get('/help')).text;
  assert.match(help, /In ChatGPT/);
  assert.match(help, /Add custom MCP server/);
  assert.match(help, /Add a custom connector/);
  assert.doesNotMatch(help, /Plan trips inside Claude/);
  assert.equal((await get('/.well-known/openai-apps-challenge')).text, 'challenge-token-1');
  assert.equal((await get('/.well-known/google-connected-apps')).text, 'google-token-1');
  const plain = await startServer(null, {});
  assert.equal((await fetch(`${plain.base}/.well-known/openai-apps-challenge`)).status, 404);
  assert.equal((await fetch(`${plain.base}/.well-known/google-connected-apps`)).status, 404);
  plain.server.close();
});

test('the privacy policy covers collection, use, sharing, retention and contact', async () => {
  const { text } = await get('/privacy');
  for (const part of ['What Got a Plan keeps', 'What Got a Plan does not keep', 'Who else is involved', 'How long it is kept', 'Your rights', 'help@pinroute.example']) assert.match(text, new RegExp(part), part);
  assert.doesNotMatch(text, /Amadeus/, 'Amadeus is switched off, so the policy does not name it');
  assert.match(text, /Railway/);
});

test('the privacy policy lists what a trip holds, the answers kept for the planner, and what the shared page shows', async () => {
  const { text } = await get('/privacy');
  for (const part of ['the ages of children', 'how you travel and your pace', 'what you want from a hotel', 'with its booking reference if you gave one']) assert.ok(text.includes(part), part);
  assert.match(text, /<b>Answers from your AI assistant<\/b> to questions you asked in the planner/);
  assert.match(text, /booking links, and the notes you added to anything not marked as booked\. The page leaves booking references out, but the calendar behind the same link contains them/);
  assert.match(text, /how you eat if you said so/);
  assert.match(text, /Your trips, draft, picks and answers are kept until you delete them;/, 'no keep time without anonymous start');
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

test('serves the brand icons: forest-and-gold SVGs and PNG copies', async () => {
  const light = await get('/icon.svg');
  assert.match(light.text, /#f4efe3/); assert.match(light.text, /#c8a24c/);
  assert.doesNotMatch(light.text, /0f8aa6|ffd27a/, 'no teal or old pin left');
  const dark = await get('/icon-dark.svg');
  assert.match(dark.text, /fill="#14392c"/);
  for (const path of ['/icon.png', '/apple-touch-icon.png']) {
    const res = await fetch(srv.base + path);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.equal(Buffer.from(await res.arrayBuffer()).subarray(1, 4).toString(), 'PNG');
  }
});

test('serves the walkthrough video for the ChatGPT review, kept out of search', async () => {
  const res = await fetch(`${srv.base}/media/chatgpt-walkthrough.mp4`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'video/mp4');
  assert.equal(res.headers.get('x-robots-tag'), 'noindex');
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(bytes.subarray(4, 8).toString(), 'ftyp');
  assert.ok(bytes.length > 500_000 && bytes.length < 5_000_000, 'a real video, small enough to load quickly');
  // Opened by itself it must play: the browser's own player page needs media allowed, and Safari asks in byte ranges
  assert.match(res.headers.get('content-security-policy'), /media-src 'self'/);
  assert.doesNotMatch((await fetch(`${srv.base}/help`)).headers.get('content-security-policy'), /media-src/);
  const url = `${srv.base}/media/chatgpt-walkthrough.mp4`;
  const part = await fetch(url, { headers: { Range: 'bytes=0-1' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), `bytes 0-1/${bytes.length}`);
  assert.equal((await part.arrayBuffer()).byteLength, 2);
  const tail = await fetch(url, { headers: { Range: 'bytes=-4' } });
  assert.deepEqual([tail.status, (await tail.arrayBuffer()).byteLength], [206, 4]);
  const open = await fetch(url, { headers: { Range: 'bytes=100-' } });
  assert.deepEqual([open.status, (await open.arrayBuffer()).byteLength], [206, bytes.length - 100]);
  assert.equal((await fetch(url, { headers: { Range: `bytes=${bytes.length}-` } })).status, 416);
});

test('the pages carry the wordmark and the brand palette', async () => {
  const { text } = await get('/help');
  assert.match(text, /got <b>a<\/b> plan/);
  assert.match(text, /--bg:#f4efe3/);
  assert.doesNotMatch(text, /0e7490|5cc3d9/);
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
    assert.match(await (await fetch(`${set.base}/impressum`)).text(), /A &lt;b&gt;&amp;<br>B/);
    assert.match(await (await fetch(`${set.base}/help`)).text(), /\/impressum/);
    assert.doesNotMatch(await (await fetch(`${unset.base}/impressum`)).text(), /\[address\]/);
    assert.doesNotMatch(await (await fetch(`${unset.base}/help`)).text(), /\/impressum/);
  } finally { set.server.close(); unset.server.close(); }
});

test('help and privacy never name Amadeus while it is switched off', async () => {
  const off = await startServer(null, { AMADEUS_API_KEY: 'k', TRAVELPAYOUTS_MARKER: '1', FLIGHT_PROVIDER: '' });
  for (const path of ['/help', '/privacy']) assert.doesNotMatch(await (await fetch(`${off.base}${path}`)).text(), /Amadeus/i, path);
  off.server.close();
});

test('the add page explains the three steps with the real address, and the country count matches the data', async () => {
  const { type, text } = await get('/add');
  assert.match(type, /html/);
  assert.match(text, /Add custom connector/);
  assert.match(text, /\/mcp\/&lt;the secret you were given&gt;/);
  assert.match(text, /never books/);
  const n = Object.keys(JSON.parse(readFileSync(new URL('../src/data/destinations.json', import.meta.url), 'utf8')).dests).length;
  assert.match(text, new RegExp(`${n} countries`));
  assert.doesNotMatch(text, /s3cret-path/);
});

// Welcome page, one-tap link and status page
const PUB = 'https://gotaplan.example';
const open = (extra = {}) => startServer(null, { MCP_SECRET: '', PUBLIC_URL: PUB, SUPPORT_EMAIL: '', OPERATOR_NAME: '', OPERATOR_ADDRESS: '', ...extra });

test('the welcome page at / has the one-tap Add to Claude link and no placeholders', async () => {
  const s = await open();
  try {
    const r = await fetch(`${s.base}/`);
    assert.match(r.headers.get('content-type'), /text\/html/);
    const t = await r.text();
    assert.match(t, /Plan your trip inside your AI chat/);
    assert.match(t, /It works in Claude today/);
    // The button goes through /go/add, which counts the tap and redirects to the claude.ai install link
    assert.match(t, new RegExp(`<a class="cta" href="${PUB}/go/add" rel="nofollow">Add to Claude</a>`));
    const go = await fetch(`${s.base}/go/add`, { redirect: 'manual' });
    assert.equal(go.status, 302);
    const href = go.headers.get('location');
    const u = new URL(href);
    assert.equal(`${u.origin}${u.pathname}`, 'https://claude.ai/customize/connectors');
    assert.equal(u.searchParams.get('modal'), 'add-custom-connector');
    assert.equal(u.searchParams.get('connectorName'), 'Got a Plan Trip Planner');
    assert.equal(u.searchParams.get('connectorUrl'), `${PUB}/mcp`);
    assert.doesNotMatch(t, /is running/);
    assert.doesNotMatch(t, /\[/);
    assert.match(t, /pip-and-wren\.jpg/);
  } finally { s.server.close(); }
});

test('the home page carries Google Search Console\'s verification tag in its head, and only the home page', async () => {
  const s = await open();
  try {
    const tag = '<meta name="google-site-verification" content="XbQPBSHvy-9mxQfqouTP3q9IX8-ecrxHC18G2kk2U7M" />';
    const home = await (await fetch(`${s.base}/`)).text();
    const head = home.slice(0, home.indexOf('</head>'));
    assert.ok(head.includes(tag), 'the exact tag Google gave sits inside <head>');
    assert.equal(home.split(tag).length - 1, 1, 'once');
    assert.ok(!(await (await fetch(`${s.base}/help`)).text()).includes('google-site-verification'));
  } finally { s.server.close(); }
});

test('on gotaplan.app, Add to Claude opens the directory listing and adding by address stays the other way', async () => {
  const { welcomePage, addPage, helpPage, connectorsPage, addTarget, addToClaudeUrl, DIRECTORY_URL } = await import('../src/pages.mjs');
  const env = { ...process.env, PUBLIC_URL: 'https://gotaplan.app', MCP_SECRET: '' };
  assert.match(DIRECTORY_URL, /^https:\/\/claude\.ai\/directory\/[\w-]+$/);
  assert.equal(addTarget(env), DIRECTORY_URL);
  const welcome = welcomePage(env);
  assert.match(welcome, /<a class="cta" href="https:\/\/gotaplan\.app\/go\/add" rel="nofollow">Add to Claude<\/a>/);
  assert.match(welcome, /Opens Got a Plan in Claude's connector directory; choose Connect there\./);
  const add = addPage(env);
  assert.match(add, /Got a Plan is in Claude's connector directory\. The button opens its listing/);
  assert.match(add, /<h2>Or add it by its address<\/h2>/);
  assert.match(add, /Add custom connector/);
  assert.match(add, /<span class="url">https:\/\/gotaplan\.app\/mcp<\/span>/);
  const help = helpPage(env);
  assert.match(help, /connector directory: open <a href="https:\/\/gotaplan\.app\/go\/add" rel="nofollow">its listing<\/a>/);
  assert.match(help, /Add custom connector/);
  assert.match(connectorsPage(env), /Got a Plan is in Claude's connector directory: <a/);
  // A server at any other address is not the listed one, so it keeps the custom connector link
  const other = { ...env, PUBLIC_URL: 'https://gotaplan.example' };
  assert.equal(addTarget(other), addToClaudeUrl(other));
  assert.doesNotMatch(addPage(other) + helpPage(other) + welcomePage(other), /connector directory/);
  assert.doesNotMatch(connectorsPage(other), /Got a Plan is in Claude's connector directory/);
  // The Glama page is the listed server's: /add and /travel-connectors link to it on gotaplan.app only
  const glama = /also listed on <a href="https:\/\/glama\.ai\/mcp\/connectors\/io\.github\.Nemphis7\/got-a-plan">Glama<\/a>/;
  assert.match(add, glama);
  assert.match(connectorsPage(env), glama);
  assert.doesNotMatch(addPage(other) + connectorsPage(other), /glama\.ai/);
  // Only the exact host counts as the listed one
  const { directoryUrl } = await import('../src/pages.mjs');
  for (const u of ['not a url', 'gotaplan.app', 'https://gotaplan.app.evil.example', 'https://www.gotaplan.app', 'https://evil.example/gotaplan.app']) assert.equal(directoryUrl({ PUBLIC_URL: u }), null, u);
  // and /go/add sends the tap on to the listing
  const s = await startServer(null, { MCP_SECRET: '', PUBLIC_URL: 'https://gotaplan.app' });
  try {
    const go = await fetch(`${s.base}/go/add`, { redirect: 'manual' });
    assert.equal(go.status, 302);
    assert.equal(go.headers.get('location'), DIRECTORY_URL);
  } finally { s.server.close(); }
});

test('with MCP_SECRET and no sign-in, /go/add falls back to the add page', async () => {
  const go = await fetch(`${srv.base}/go/add`, { redirect: 'manual' });
  assert.equal(go.status, 302);
  assert.match(go.headers.get('location'), /\/add$/);
});

test('with MCP_SECRET and no sign-in the welcome page has no claude.ai link', async () => {
  const t = await (await fetch(`${srv.base}/`)).text();
  assert.doesNotMatch(t, /claude\.ai/);
  assert.match(t, /Add to Claude/);
  assert.doesNotMatch(t, /s3cret-path/);
});

test('/status keeps the status text, and the picture is served', async () => {
  assert.match((await get('/status')).text, /Got a Plan MCP server .* is running\./);
  const r = await fetch(`${srv.base}/pip-and-wren.jpg`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /image\/jpeg/);
});

test('/add and /help say Customize → Connectors', async () => {
  for (const p of ['/add', '/help']) {
    const { text } = await get(p);
    assert.match(text, /Customize → Connectors/);
    assert.doesNotMatch(text, /Settings → Connectors/);
  }
});

test('the impressum never shows [address]', async () => {
  const s = await open();
  try {
    const t = await (await fetch(`${s.base}/impressum`)).text();
    assert.doesNotMatch(t, /\[address\]/);
    assert.match(t, /is run by \[operator name\], reachable by email at/);
  } finally { s.server.close(); }
  const t = await get('/impressum');
  assert.match(t.text, /c\/o Test Mailbox<br>Example Street 1<br>10115 Berlin/);
  assert.match(t.text, /reachable by post at the address above and by email/);
});

test('the privacy page names its legal basis and where data goes outside the EU', async () => {
  const { text } = await get('/privacy');
  assert.match(text, /<p><b>Legal basis<\/b>[^<]*Art\. 6\(1\)\(b\)[^<]*Art\. 6\(1\)\(f\)/);
  assert.match(text, /<p><b>Outside the EU:<\/b>/);
  assert.doesNotMatch(text, /Email to us/, 'no email route line until SUPPORT_EMAIL_ROUTE is set');
});

test('the privacy page says how email to the support address travels only when SUPPORT_EMAIL_ROUTE is set, escaped', async () => {
  const routed = await startServer(null, { SUPPORT_EMAIL: 'help@pinroute.example', SUPPORT_EMAIL_ROUTE: 'Forwarded through <b>Mailgun</b> & Gmail' });
  const text = await (await fetch(`${routed.base}/privacy`)).text();
  routed.server.close();
  assert.match(text, /<p><b>Email to us:<\/b> Forwarded through &lt;b&gt;Mailgun&lt;\/b&gt; &amp; Gmail<\/p>/);
  assert.doesNotMatch(text, /<b>Mailgun<\/b>/);
});

test('every page names the person or company behind it in full, "run by Ada Example, trading as Got a Plan"', async () => {
  const named = await startServer(null, { SUPPORT_EMAIL: 'help@pinroute.example', OPERATOR_NAME: 'Ada Example, trading as Got a Plan', OPERATOR_ADDRESS: 'c/o Test Mailbox | Example Street 1 | 10115 Berlin' });
  const page = async (p) => (await fetch(`${named.base}${p}`)).text();
  try {
    for (const p of ['/privacy', '/terms', '/impressum']) {
      const text = await page(p);
      assert.match(text, /run by Ada Example, trading as Got a Plan/, p);
      assert.doesNotMatch(text, /run by Got a Plan/, p);
    }
    const help = await page('/help');
    assert.match(help, /Run by Ada Example, trading as Got a Plan/);
    assert.doesNotMatch(help, /run by Got a Plan/i);
  } finally { named.server.close(); }
});

test('the Travelpayouts line of the privacy page covers the tour or hotel pages saved to a trip', async () => {
  const on = await startServer(null, { SUPPORT_EMAIL: 'help@pinroute.example', TRAVELPAYOUTS_MARKER: '123456' });
  const text = await (await fetch(`${on.base}/privacy`)).text();
  on.server.close();
  assert.match(text, /a tour's name and place, the page of a tour or hotel saved to your trip from one of those sites, or a country for an eSIM\)/);
});

test('/status is kept out of search indexes', async () => {
  assert.equal((await fetch(`${srv.base}/status`)).headers.get('x-robots-tag'), 'noindex');
});

test('with MCP_SECRET set and no sign-in, the welcome page does not claim Claude opens with the details filled in', async () => {
  assert.doesNotMatch((await get('/')).text, /Opens Claude with the name and address filled in/);
});

test('answer pages, robots.txt and the sitemap are served, and the sitemap lists only pages that exist', async () => {
  const s = await open();
  try {
    const robots = await (await fetch(`${s.base}/robots.txt`)).text();
    assert.match(robots, /^User-agent: \*$/m);
    assert.match(robots, /^Disallow: \/stats\/$/m);
    assert.match(robots, /^Disallow: \/go\/$/m, 'crawlers are kept out of the tap addresses so they do not count');
    assert.doesNotMatch(robots, /Disallow: \/status/, 'this answers noindex itself, which a crawler must be able to read');
    assert.match(robots, new RegExp(`^Sitemap: ${PUB}/sitemap\\.xml$`, 'm'));
    const map = await fetch(`${s.base}/sitemap.xml`);
    assert.match(map.headers.get('content-type'), /xml/);
    const locs = [...(await map.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    assert.ok(locs.includes(`${PUB}/ai-trip-planner`) && locs.includes(`${PUB}/multi-stop-trip`) && locs.includes(`${PUB}/road-trip`) && locs.includes(`${PUB}/travel-connectors`));
    assert.ok(!locs.includes(`${PUB}/impressum`), 'no Impressum in the sitemap until an address is set');
    for (const loc of locs) {
      const path = new URL(loc).pathname;
      const r = await fetch(`${s.base}${path}`);
      assert.equal(r.status, 200, path);
      const t = await r.text();
      assert.ok(t.includes(`<link rel="canonical" href="${loc}">`), `${path} names its own address`);
      assert.match(t, /<meta name="description" content="[^"]{50,}/, `${path} has a description`);
      if (path === '/travel-connectors') {
        for (const n of ['Booking.com', 'Kiwi.com', 'Tripadvisor', 'Viator', 'AllTrails']) assert.ok(t.includes(`<td>${n}</td>`), `${n} is on the connectors page`);
        assert.ok(t.includes('Got a Plan is not connected with these companies'), 'says it is not connected with the companies named');
      }
      assert.match(t, /<meta property="og:image"/);
      if (/trip|connectors|^\/$/.test(path)) assert.doesNotMatch(t, /\[operator name\]|\[support email\]|undefined/, path);
    }
    const planner = await (await fetch(`${s.base}/ai-trip-planner`)).text();
    assert.match(planner, /AI trip planner/);
    assert.match(planner, /never books/);
    // Every page leads to the road trip page and the country guides, so readers and crawlers find them
    for (const p of ['/', '/help', '/plan/italy']) for (const to of ['/road-trip', '/plan']) assert.ok((await (await fetch(`${s.base}${p}`)).text()).includes(`<a href="${PUB}${to}">`), `${p} links to ${to}`);
    // "no sign-up" is only said where planning starts without one (here: no sign-in service set, so it is not said)
    assert.doesNotMatch(await (await fetch(`${s.base}/add`)).text(), /<meta name="description" content="[^"]*no sign-up/);
  } finally { s.server.close(); }
});

test('privacy and terms fit any AI assistant, and partner links are affiliate links, not advertising', async () => {
  const privacy = (await get('/privacy')).text, terms = (await get('/terms')).text;
  for (const [name, text] of [['privacy', privacy], ['terms', terms]]) {
    assert.match(text, /runs inside your AI assistant, such as Claude, ChatGPT or Grok/, name);
    assert.doesNotMatch(text, /runs inside Claude|asking Claude|Ask Claude|through Claude|Anthropic's privacy policy/, name);
  }
  assert.match(privacy, /Anthropic for Claude, OpenAI for ChatGPT, xAI for Grok/);
  assert.match(privacy, /Links marked “Affiliate links · Anzeige” are partner links/);
  assert.doesNotMatch(privacy, /marked Ad\b|shows no advertising apart/);
  const bare = await startServer(null, {});
  const plain = await (await fetch(`${bare.base}/privacy`)).text();
  bare.server.close();
  assert.match(plain + privacy, /Railway(?: and WorkOS)?, like Anthropic, OpenAI and xAI, (?:is a company|are companies) in the United States/);
});

test('the save page offers Google only when it is switched on, and keeps unsaved plans a year by default', async () => {
  const { savePage } = await import('../src/pages.mjs');
  const env = { PUBLIC_URL: 'https://gotaplan.app' };
  assert.doesNotMatch(savePage(env, { step: 'email' }), /Continue with Google/);
  assert.match(savePage(env, { step: 'email', google: 'prs_abc/google?n=k' }), /href="\/save\/prs_abc\/google\?n=k">Continue with Google/);
  const { anonConfig } = await import('../src/oauth.mjs');
  const auth = { resource: 'https://gotaplan.app/mcp', base: 'https://gotaplan.app' };
  assert.equal(anonConfig({ WORKOS_API_KEY: 'k', WORKOS_CLIENT_ID: 'c' }, auth).keepDays, 365);
  assert.equal(anonConfig({ WORKOS_API_KEY: 'k', WORKOS_CLIENT_ID: 'c' }, auth).google, false);
  assert.equal(anonConfig({ WORKOS_API_KEY: 'k', WORKOS_CLIENT_ID: 'c', SIGNIN_GOOGLE: 'on' }, auth).google, true);
});
