// What strangers tripped over on the website and the shared trip page (stranger test, December 2026)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, START } from './helpers.mjs';

const PUB = 'https://gotaplan.example';
let srv;
before(async () => { srv = await startServer(null, { PUBLIC_URL: PUB, STATS_TOKEN: 'a-long-stats-token-0001' }); });
after(() => srv.server.close());
const get = async (p) => { const r = await fetch(`${srv.base}${p}`, { redirect: 'manual' }); return { status: r.status, type: r.headers.get('content-type'), headers: r.headers, text: await r.text() }; };

test('an address with nothing behind it shows a Got a Plan page with status 404', async () => {
  for (const p of ['/nope-404', '/plan/atlantis', '/save', '/a/b/c?x=<script>', '/stats/wrong', '/trip/abc']) {
    const r = await get(p);
    assert.equal(r.status, 404, p);
    assert.match(r.type, /text\/html/, p);
    assert.match(r.text, /<h1>This page does not exist<\/h1>/, p);
    assert.ok(r.text.includes(`href="${PUB}/">Home</a>`) && r.text.includes(`href="${PUB}/plan">Trip ideas by country</a>`), p);
    assert.match(r.text, /<footer/, p);
    assert.match(r.headers.get('content-security-policy'), /default-src 'none'/, p);
    assert.doesNotMatch(r.text, /<script/, p);
  }
  assert.match((await get('/trip/abc')).text, /No trip at this address\. The link may have been renewed or switched off in Got a Plan\./);
});

test('a country guide is found in any letter case, and /favicon.ico is the icon', async () => {
  for (const p of ['/plan/Japan', '/plan/JAPAN']) {
    const r = await get(p);
    assert.equal(r.status, 301, p);
    assert.equal(r.headers.get('location'), '/plan/japan');
  }
  assert.equal((await get('/plan/Japan?utm_source=news&x=%22')).headers.get('location'), '/plan/japan?utm_source=news&x=%22', 'what follows the address is kept');
  assert.equal((await get('/plan/japan')).status, 200);
  const icon = await get('/favicon.ico');
  assert.equal(icon.status, 200);
  assert.equal(icon.type, 'image/png');
});

test('"How it works" on the home page leads to the page that explains it', async () => {
  assert.match((await get('/')).text, new RegExp(`<a href="${PUB}/ai-trip-planner">How it works</a>`));
});

test('a country guide\'s "A week covers" example follows its own list, sights far from a town too, each a real stop apart', async () => {
  for (const [slug, three] of [['jordan', ['Petra', 'Wadi Rum', 'Amman']], ['kenya', ['Maasai Mara', 'Nairobi', 'Amboseli']], ['france', ['Paris', 'Mont-Saint-Michel', 'Chambord']], ['vietnam', ['Hanoi', 'Ha Long Bay', 'Ninh Binh']], ['dominican-republic', ['Santo Domingo', 'Punta Cana', 'Samaná']],
    ['india', ['Delhi', 'Taj Mahal', 'Jaipur']], ['egypt', ['Cairo', 'Luxor', 'Hurghada']]]) {
    const { text } = await get(`/plan/${slug}`);
    assert.ok(text.includes(`A week covers three places, such as ${three[0]}, ${three[1]} and ${three[2]};`), slug);
    const listed = [...text.matchAll(/<section class="place"><h3>([^<]*)<\/h3>/g)].map((m) => m[1].replace(/\s*\(.*\)/, ''));
    const at = three.map((name) => listed.indexOf(name));
    assert.ok(at.every((i) => i >= 0) && at[0] < at[1] && at[1] < at[2], `${slug}: in the order of the list below`);
  }
  // Versailles is a day trip from Paris, not a stop after it
  assert.doesNotMatch((await get('/plan/france')).text.match(/A week covers three places[^<]*/)[0], /Versailles/);
});

test('/plan groups countries under regions that fit them, and the planner\'s own regions stay', async () => {
  const { text } = await get('/plan');
  const under = (name) => [...text.match(new RegExp(`<h2>${name}</h2><ul class="countries">(.*?)</ul>`))[1].matchAll(/>([^<]+)<\/a>/g)].map((m) => m[1]);
  assert.deepEqual(under('Caucasus &amp; Central Asia'), ['Armenia', 'Azerbaijan', 'Georgia', 'Kazakhstan', 'Kyrgyzstan', 'Uzbekistan']);
  assert.deepEqual(under('Western Europe'), ['Belgium', 'France', 'Luxembourg', 'Netherlands']);
  assert.deepEqual(under('North America'), ['Canada', 'Mexico', 'United States']);
  for (const c of ['Georgia', 'Kazakhstan']) assert.ok(!under('Middle East').includes(c), c);
  const { REGIONS, DESTS } = await import('../src/discover.mjs');
  assert.ok(!REGIONS.includes('Western Europe') && DESTS.find((d) => d.cc === 'MX').region === 'Caribbean & Central America');
});

test('help is titled Help, and the tool table is folded shut for developers', async () => {
  const { text } = await get('/help');
  assert.match(text, /<title>Help · Got a Plan<\/title>/);
  const fold = text.match(/<details class="dev">([\s\S]*?)<\/details>/);
  assert.ok(fold, 'folded, and not open');
  assert.match(fold[1], /<summary>For developers: every tool<\/summary>/);
  assert.match(fold[1], /<code>save_new_trip_draft<\/code>/);
  assert.match(text, /\.tools code\{overflow-wrap:normal\}/, 'a name never breaks inside a word');
  assert.doesNotMatch(fold[1], /the traveller/);
});

// A trip with a flight out that lands the next day, and its shared page
let shared;
async function sharedTrip() {
  if (shared) return shared;
  const client = await connect(srv.url);
  const call = async (name, args) => (await client.callTool({ name, arguments: args })).structuredContent;
  const { trip } = await call('create_trip', { name: 'Thailand in March', start: START, adults: 2, home_airport: 'FRA', stops: [{ place: 'Bangkok', nights: 3 }, { place: 'Khao Sok', nights: 2 }, { place: 'Koh Lanta', nights: 5 }, { place: 'Ao Nang', nights: 3 }] });
  await call('choose_flight', { trip_id: trip.id, leg_key: `out|FRA|BKK|${START}`, summary: '14:45 → 06:30 +1', price: 900, currency: 'EUR' });
  const { links } = await call('calendar_link', { trip_id: trip.id });
  await client.close();
  const at = (url) => `${srv.base}${new URL(url).pathname}`;
  return (shared = { page: await (await fetch(at(links.page))).text(), ics: (await (await fetch(at(links.ics))).text()).replace(/\r\n /g, '') });
}

test('a shared trip\'s link previews with its name, dates and stops, and stays out of search', async () => {
  const { page } = await sharedTrip();
  assert.match(page, /<meta property="og:title" content="Thailand in March · Got a Plan">/);
  const description = page.match(/<meta property="og:description" content="([^"]*)">/)?.[1];
  assert.match(description, /^\w{3}, \d.* to .*\d{4} · Bangkok, Khao Sok, Koh Lanta and Ao Nang$/);
  assert.match(page, /<meta name="robots" content="noindex,nofollow">/);
  assert.doesNotMatch(page, /og:url|rel="canonical"/, 'the secret address is not repeated in the page');
});

test('every page\'s title carries Got a Plan', async () => {
  for (const p of ['/', '/ai-trip-planner', '/multi-stop-trip', '/road-trip', '/travel-connectors', '/plan', '/plan/japan', '/add', '/help', '/impressum', '/privacy', '/terms', '/nope']) {
    assert.match((await get(p)).text.match(/<title>([^<]*)<\/title>/)[1], /Got a Plan/, p);
  }
});

test('the shared page reads a flight town to town, above the hotel it leads to, with no calendar sentence', async () => {
  const { page, ics } = await sharedTrip();
  assert.match(page, /Flight Frankfurt am Main → Bangkok · 14:45–06:30/);
  assert.match(page, /Flight Krabi airport \(KBV\), from Ao Nang → Frankfurt/);
  assert.doesNotMatch(page, /\(BKK\)|\(FRA\)|FRA → |calendar shows/);
  assert.match(page, /Times are local at each end\./);
  const first = page.match(/<section class="day">[\s\S]*?<\/section>/)[0];
  assert.ok(first.indexOf('Flight Frankfurt') < first.indexOf('📍 Bangkok'), 'the flight stands above the hotel');
  assert.equal(first.match(/📍 Bangkok/g).length, 1);
  assert.doesNotMatch(page, /No flight chosen yet\.\s*Not booked yet/);
  assert.match(page, /No flight chosen yet\./);
  // The calendar keeps the airports and says how its times show
  assert.match(ics, /Flight FRA → BKK/);
  assert.match(ics, /Bangkok \(BKK\)|Frankfurt[^\\]*\(FRA\) → Bangkok \(BKK\)/);
  assert.match(ics, /the calendar shows it in your own time zone/);
});

test('a place with another town\'s airport says whose airport it is', async () => {
  const { tripEvents } = await import('../src/calendar.mjs');
  const trip = { id: 't', name: 'T', start: START, adults: 2, stops: [{ place: 'Bangkok', iata: 'BKK', nights: 2 }, { place: 'Khao Sok', iata: 'URT', nights: 2 }], modes: { 'leg|BKK|URT': 'fly' } };
  const flight = tripEvents(trip, {}, { share: true }).events.find((e) => e.summary.includes('Flight'));
  assert.ok(flight, 'the flight between the stops');
  assert.equal(flight.summary, '✈️ Flight Bangkok → Surat Thani airport (URT), for Khao Sok');
});

test('example sentences are plain quotes, the dated ones both with a year, and the connector tables line up', async () => {
  const home = (await get('/')).text, help = (await get('/help')).text;
  assert.match(home, /from 1 to 24 March 2027/);
  assert.doesNotMatch(home.match(/\.prompts li\{[^}]*\}/)[0], /background|border-radius/, 'nothing that looks like a button');
  assert.match(home, /\.prompts li::before\{content:open-quote\}/);
  assert.doesNotMatch(help.replace(/<details[\s\S]*<\/details>/, '').replace(/<style>[\s\S]*<\/style>/, ''), /\bleg\b|\blegs\b|MCP connectors|bridge/);
  const conn = (await get('/travel-connectors')).text;
  assert.equal(conn.match(/<div class="table pairs">/g).length, 5);
});
