// The trip guides by country (/plan/<country>) and their index (/plan): built only from places.json and
// destinations.json, listed in the sitemap, and an unknown country answers the site's usual 404.
import { readFileSync } from 'node:fs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';
import { PLAN_COUNTRIES, countrySlug, bestMonthsSentence, guideWhy, planCountryPage } from '../src/pages.mjs';
import { DESTS, MONTHS } from '../src/discover.mjs';

const PLACES = JSON.parse(readFileSync(new URL('../src/data/places.json', import.meta.url), 'utf8'));
const PUB = 'https://gotaplan.example';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let srv;
before(async () => { srv = await startServer(null, { MCP_SECRET: '', PUBLIC_URL: PUB, SUPPORT_EMAIL: '', OPERATOR_NAME: '', OPERATOR_ADDRESS: '' }); });
after(() => srv.server.close());
const get = async (p) => { const r = await fetch(`${srv.base}${p}`); return { status: r.status, type: r.headers.get('content-type'), text: await r.text() }; };

test('/plan/japan answers with the guide: heading, a Japanese place, the best months and the AI section', async () => {
  const { status, type, text } = await get('/plan/japan');
  assert.equal(status, 200);
  assert.match(type, /text\/html/);
  assert.match(text, /<h1>Plan a trip to Japan<\/h1>/);
  const [name, , , , region, , why, doing] = PLACES.JP[0];
  assert.ok(text.includes(`<h3>${esc(name)}</h3>`), 'a place from places.json');
  assert.ok(text.includes(esc(region)) && text.includes(esc(why)) && text.includes(esc(doing[0])), 'with its region, why and things to do');
  assert.match(text, /<h2>When is the best time to visit Japan\?<\/h2>/);
  assert.match(text, /Best from March to May and from October to November\./);
  // The month strip says each month in words, not by colour alone
  assert.equal((text.match(/<li class="[Gox]"><b>[A-Z][a-z]{2}<\/b><span>(Good|Mixed|Off season)<\/span><\/li>/g) || []).length, 12);
  assert.match(text, /Good, Mixed or Off season for the weather in each month/);
  assert.doesNotMatch(text, /Avoid/);
  assert.match(text, /<h2>What are the must-see places in Japan\?<\/h2>/);
  assert.match(text, /<h2>How to plan a Japan trip with AI<\/h2>/);
  assert.match(text, /Claude, ChatGPT and Grok/);
  assert.ok(text.includes(`href="${PUB}/add"`) && text.includes(`href="${PUB}/ai-trip-planner"`));
  assert.ok(text.includes(`<link rel="canonical" href="${PUB}/plan/japan">`));
  assert.match(text, /<meta name="description" content="[^"]{50,}/);
  assert.doesNotMatch(text, /<script/i, 'no scripts');
  assert.doesNotMatch(text, /undefined|>null<|\[operator name\]/);
});

test('the best months are named as runs, a run over the new year kept whole', () => {
  assert.equal(bestMonthsSentence('GGGooxxxxoGG'), 'Best from November to March.');
  assert.equal(bestMonthsSentence('oooGGGGGGGoo'), 'Best from April to October.');
  assert.equal(bestMonthsSentence('oooGoooooooo'), 'Best in April.');
  assert.equal(bestMonthsSentence('GGGGGGGGGGGG'), 'Good all year round.');
  assert.equal(bestMonthsSentence('oooooxxxxooo'), null);
});

test('/plan lists every country by region, Japan among them', async () => {
  const { status, text } = await get('/plan');
  assert.equal(status, 200);
  assert.match(text, /<h1>Trip ideas by country<\/h1>/);
  assert.ok(text.includes(`<a href="${PUB}/plan/japan">Japan</a>`));
  assert.match(text, /<h2>East Asia<\/h2>/);
  for (const c of PLAN_COUNTRIES) assert.ok(text.includes(`href="${PUB}/plan/${c.slug}"`), c.name);
});

test('an unknown country answers 404', async () => {
  assert.equal((await get('/plan/atlantis')).status, 404);
  assert.equal((await get('/plan/%3Cscript%3E')).status, 404);
});

test('the sitemap lists /plan and every country guide; the welcome page and /ai-trip-planner link to /plan', async () => {
  const locs = [...(await get('/sitemap.xml')).text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.ok(locs.includes(`${PUB}/plan`) && locs.includes(`${PUB}/plan/japan`) && locs.includes(`${PUB}/plan/united-kingdom`));
  assert.equal(locs.filter((l) => l.startsWith(`${PUB}/plan/`)).length, Object.keys(PLACES).length);
  for (const p of ['/', '/ai-trip-planner']) assert.ok((await get(p)).text.includes(`<a href="${PUB}/plan">Trip ideas by country</a>`), p);
});

test('every country in places.json gets a unique slug and a page with its places, escaped', async () => {
  assert.equal(PLAN_COUNTRIES.length, Object.keys(PLACES).length);
  assert.equal(new Set(PLAN_COUNTRIES.map((c) => c.slug)).size, PLAN_COUNTRIES.length, 'slugs are unique');
  assert.equal(countrySlug('Côte d’Ivoire'), 'cote-d-ivoire');
  assert.equal(countrySlug('United Kingdom'), 'united-kingdom');
  for (const c of PLAN_COUNTRIES) {
    assert.match(c.slug, /^[a-z0-9]+(-[a-z0-9]+)*$/, c.name);
    const { status, text } = await get(`/plan/${c.slug}`);
    assert.equal(status, 200, c.slug);
    assert.ok(text.includes(`<h1>Plan a trip to ${esc(c.name)}</h1>`), c.slug);
    for (const [name, , , , region, , why, doing] of PLACES[c.cc]) {
      for (const s of [name, region, why, ...(doing || [])].filter(Boolean)) {
        assert.ok(text.includes(esc(s)), `${c.slug}: ${s}`);
        if (/[<>&"']/.test(s)) assert.ok(!text.includes(`>${s}<`), `${c.slug}: raw ${s}`);
      }
    }
    assert.doesNotMatch(text, /undefined|>null</, c.slug);
  }
  // The one place text with a "&" in it is written as &amp;
  const za = (await get('/plan/south-africa')).text;
  assert.ok(za.includes('Walk the V&amp;A Waterfront') && !za.includes('V&A'));
});

test('the opening line is the why without its timing, so the month strip is the only word on when to go', async () => {
  assert.equal(guideWhy('Islands, temples and street food; Andaman coast best November to April.'), 'Islands, temples and street food.');
  assert.equal(guideWhy('Islands and ancient sites; May, June and September are best.'), 'Islands and ancient sites.');
  assert.equal(guideWhy('Caribbean beaches and whale watching from January to March.'), 'Caribbean beaches and whale watching.');
  assert.equal(guideWhy('Amsterdam’s canals and museums, tulips in April, Rotterdam and Utrecht.'), 'Amsterdam’s canals and museums, Rotterdam and Utrecht.');
  assert.equal(guideWhy('Cherry blossom in spring, autumn colours in November; Tokyo, Kyoto, the Alps.'), 'Cherry blossom in spring; Tokyo, Kyoto, the Alps.');
  assert.equal(guideWhy('Clear water, cays and swimming pigs; best December to April, hurricane risk late summer.'), 'Clear water, cays and swimming pigs; hurricane risk late summer.');
  assert.equal(guideWhy('Zurich, Lucerne and the Alps: lakes in summer, snow in winter.'), 'Zurich, Lucerne and the Alps: lakes in summer, snow in winter.');
  assert.equal(guideWhy(null), null);
  const monthName = new RegExp(`\\b(${MONTHS.join('|')})\\b`);
  const whyOf = Object.fromEntries(DESTS.map((d) => [d.cc, d.why]));
  for (const c of PLAN_COUNTRIES) {
    if (!whyOf[c.cc]) continue;
    const { text } = await get(`/plan/${c.slug}`);
    const opening = text.match(/<\/header>\s*<p>([^<]*)<\/p>/)?.[1];
    assert.ok(opening, `${c.slug}: an opening line`);
    assert.doesNotMatch(opening, monthName, `${c.slug}: ${opening}`);
    assert.equal(opening, esc(c.why), c.slug);
  }
});

test('a guide page follows its address and footer: canonical per PUBLIC_URL, Impressum only with OPERATOR_ADDRESS', () => {
  const env = (url, address = '') => ({ PUBLIC_URL: url, OPERATOR_ADDRESS: address, OPERATOR_NAME: '', SUPPORT_EMAIL: '' });
  const a = planCountryPage('japan', env('https://one.example'));
  const b = planCountryPage('japan', env('https://two.example'));
  const aWith = planCountryPage('japan', env('https://one.example', 'c/o Mailbox | 1 Street | 10115 Berlin'));
  assert.ok(a.includes('<link rel="canonical" href="https://one.example/plan/japan">'));
  assert.ok(b.includes('<link rel="canonical" href="https://two.example/plan/japan">'));
  assert.ok(!a.includes('two.example') && !b.includes('one.example'), 'no address leaks from the other build');
  assert.ok(aWith.includes('<link rel="canonical" href="https://one.example/plan/japan">'));
  assert.ok(aWith.includes('<a href="https://one.example/impressum">Impressum</a>'), 'Impressum with OPERATOR_ADDRESS');
  assert.ok(!a.includes('/impressum') && !b.includes('/impressum'), 'no Impressum without OPERATOR_ADDRESS');
});

test('each guide answers "how many days": two nights a stop, example stops a real stop apart, far and small countries said so', async () => {
  for (const c of PLAN_COUNTRIES) assert.ok(planCountryPage(c.slug, { PUBLIC_URL: PUB }).includes(`<h2>How many days do you need in ${esc(c.name)}?</h2>`), c.name);
  const pt = (await get('/plan/portugal')).text;
  assert.match(pt, /Plan about two nights for each place you stay at/);
  assert.match(pt, /A week covers three places, such as Lisbon, /);
  const ptWeek = pt.match(/A week covers three places[^<]*/)[0];
  assert.doesNotMatch(ptWeek, /Sintra|Cascais|Pena Palace/, 'day trips from Lisbon are not given as stops of their own');
  // A sight far from any town is a place to stay at; one inside a city is not
  assert.match((await get('/plan/jordan')).text, /A week covers three places, such as Petra, Wadi Rum and Amman;/);
  assert.doesNotMatch((await get('/plan/china')).text.match(/A week covers three places[^<]*/)[0], /Forbidden City|Great Wall/);
  assert.doesNotMatch(pt, /lie up to about/, 'Portugal is not spread out enough to warn');
  const ma = (await get('/plan/morocco')).text;
  assert.match(ma, /The places below lie up to about [\d,]+ km apart, so on a trip of less than two weeks keep to one part of Morocco/);
  const mt = (await get('/plan/malta')).text;
  assert.match(mt, /all within about \d+ km of each other, so one or two bases are enough/);
  assert.doesNotMatch(mt, /A week covers three places/);
});

test('"how many days": islands a flight away are never called day trips, and a far country\'s example stays in one part', async () => {
  const bs = (await get('/plan/bahamas')).text;
  assert.doesNotMatch(bs, /all within about/, 'the Bahamas islands need flights or ferries');
  const ca = (await get('/plan/canada')).text;
  assert.match(ca, /keep to one part of Canada, such as Toronto and the places near it/);
  assert.doesNotMatch(ca.match(/A week covers three places[^<]*/)[0], /Vancouver/, 'not Toronto and Vancouver in one week');
  assert.match((await get('/plan/united-states')).text, /keep to one part of the United States/);
});
