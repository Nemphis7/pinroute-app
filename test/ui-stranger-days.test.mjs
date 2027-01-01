// "Your days in …" as strangers met it: moving one plan moves only that one, sights in daylight, neighbours on one day,
// places to eat by the sight they are next to, a ticket and its sight as one plan, and a city visited twice planned once.
// The planner's screens are skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, START, addDays } from './helpers.mjs';
import { planDays, stopPlan, movedPick, SLOTS } from '../ui/days.js';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser;
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content[0].text); return r; };
before(async () => {
  const hostJs = chromium && (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  if (chromium) browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

// ---- helpers
const pick = (name, kind, lat, lon, extra = {}) => ({ name, kind, why: 'Worth it.', source_url: 'https://example.com/a', status: 'keep', ...(lat != null && { lat, lon }), ...extra });
const where = (days) => Object.fromEntries(days.flatMap((d) => SLOTS.flatMap((s) => d.slots[s].map((p) => [p.name, `${d.date} ${s}`]))));
// Put on another day by the traveller, as the store and the planner keep it
const moved = (p, date, slot) => movedPick({ ...p, date, slot }, p, '2027-01-02');
const dayOf = (w, name) => { assert.ok(w[name], `${name} is in the days`); return w[name].slice(0, 10); };
// Opens a trip in the planner at one of its stops; now: the browser's clock
async function planner(id, { phone = true, theme = 'light', now, stop = 0, card = false } = {}) {
  const p = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true } : { viewport: { width: 1280, height: 860 } });
  p.on('pageerror', (e) => console.error('page error:', e.message));
  if (now) await p.clock.setFixedTime(new Date(now));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, i, o, t]) => window.startHost(u, { trip_id: i }, t, o), [srv.url, id, phone ? { inline: [390, 800], full: [390, 844] } : { inline: [760, 640], full: [1280, 860] }, theme]);
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).waitFor();
  if (card) return [p, f];
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#app[data-layout="app"]').waitFor();
  await f.locator('#list .row.stop').nth(stop).click();
  await f.locator('.plan .days').waitFor();
  return [p, f];
}
// What each day on the screen holds: ["morning: A | evening: B", …] as text
const shownDays = (f) => f.locator('.plan .pday').evaluateAll((els) => els.map((e) => [...e.querySelectorAll('.slot')].map((s) => `${/s-(\w+)/.exec(s.className)[1]}: ${[...s.querySelectorAll('.pname')].map((n) => n.textContent).join(', ')}`).join(' | ')));

const TOKYO = [pick('Senso-ji', 'other', 35.7148, 139.7967), pick('Meiji Shrine', 'other', 35.6764, 139.6993), pick('Shinjuku Gyoen', 'other', 35.6852, 139.7100), pick('Yanaka Ginza', 'shop', 35.7277, 139.7661),
  pick('Tokyo National Museum', 'other', 35.7189, 139.7765), pick('Shibuya Sky', 'view', 35.6585, 139.7022), pick('Tsukiji Outer Market', 'shop', 35.6655, 139.7707), pick('Kamakura', 'activity', 35.3192, 139.5467, { day_trip: true })];
const ROME = [pick('Vatican Museums', 'activity', 41.9065, 12.4536), pick('Colosseum', 'activity', 41.8902, 12.4922), pick('Pantheon', 'other', 41.8986, 12.4769), pick('Galleria Borghese', 'activity', 41.9142, 12.4922),
  pick('Trevi Fountain', 'view', 41.9009, 12.4833), pick("St. Peter's Basilica", 'other', 41.9022, 12.4539), pick('Piazza Navona', 'other', 41.8992, 12.4731), pick("Campo de' Fiori market", 'shop', 41.8956, 12.4722)];
const FIVE = { arrive: '2027-04-17', depart: '2027-04-21', nights: 4 };

test('a plan moved to any other day or part of the day moves nothing else; a whole-day outing changes places with that day', () => {
  for (const picks of [TOKYO, ROME]) for (const opts of [{}, { arriveAt: '16:30' }, { relaxed: true }]) {
    const first = where(planDays(FIVE, picks, opts));
    for (const p of picks) for (let i = 0; i <= 4; i++) for (const slot of SLOTS) {
      const date = addDays(FIVE.arrive, i), w = where(planDays(FIVE, picks.map((q) => (q === p ? moved(q, date, slot) : q)), opts));
      // the outing has the day to itself: what was there in the morning or afternoon has the day it left, in the same part
      const left = first[p.name].slice(0, 10), swaps = p.day_trip && slot === 'morning' && date !== left;
      const rest = Object.fromEntries(Object.entries(first).map(([name, on]) => [name, swaps && on.startsWith(date) && !on.endsWith('evening') ? on.replace(date, left) : on]));
      assert.deepEqual(w, { ...rest, [p.name]: `${date} ${slot}` }, `${p.name} to ${date} ${slot}`);
    }
  }
});

test('on the screen: one sight moved, the rest stays, and "Let Got a Plan place it" puts it back', { skip }, async () => {
  const id = (await call('create_trip', { name: 'Rome', start: START, adults: 2, stops: [{ place: 'Rome', nights: 4, lat: 41.9028, lon: 12.4964 }] })).structuredContent.trip.id;
  await call('save_local_picks', { place: 'Rome', picks: ROME });
  const [p, f] = await planner(id);
  const first = await shownDays(f), from = first.findIndex((d) => d.includes("St. Peter's")), to = from === 2 ? 1 : 2;
  const item = f.locator('.plan .plan-item', { hasText: "St. Peter's" });
  await item.locator('.pi-main').click();
  await item.getByRole('button', { name: new RegExp(`^Day ${to + 1} `) }).click();
  await f.locator('.plan .pday').nth(to).locator('.pname', { hasText: "St. Peter's" }).waitFor();
  const without = (days) => days.map((d) => d.replace(/(, )?St\. Peter's Basilica(, )?/, (m, a, b) => (a && b ? ', ' : '')).split(' | ').filter((l) => !l.endsWith(': ')).join(' | '));
  assert.deepEqual(without(await shownDays(f)), without(first));
  await item.locator('.pi-main').click();
  await item.getByRole('button', { name: 'Let Got a Plan place it' }).click();
  await f.locator('.plan .pday').nth(from).locator('.pname', { hasText: "St. Peter's" }).waitFor();
  assert.deepEqual(await shownDays(f), first);
  // the assistant reads the same days
  const said = (await call('get_local_picks', { place: 'Rome' })).content[0].text;
  first.forEach((d, i) => { for (const line of d.split(' | ')) for (const name of (line.split(': ')[1] || '').split(', ').filter(Boolean)) assert.match(said, new RegExp(`${addDays(START, i)}[^/]*${name}`)); });
  await p.close();
});

test('sights, beaches, shops and day trips are never put in the evening, however full the days are', () => {
  const many = ['other', 'beach', 'shop'].flatMap((kind) => Array.from({ length: 5 }, (_, i) => pick(`${kind} ${i}`, kind, null, null, i ? {} : { why: 'Lovely at sunset' })));
  const trips = ['One', 'Two', 'Three', 'Four'].map((n) => pick(`${n} day trip`, 'activity', null, null, { day_trip: true }));
  for (const picks of [TOKYO, ROME, many, trips]) for (const opts of [{}, { arriveAt: '13:00' }, { arriveAt: '20:15' }]) {
    const w = where(planDays(FIVE, picks, opts));
    for (const p of picks) if (p.kind !== 'view' && (p.kind !== 'activity' || p.day_trip)) assert.doesNotMatch(w[p.name], /evening$/, p.name);
  }
  assert.match(where(planDays(FIVE, [pick('Shibuya Sky', 'view')]))['Shibuya Sky'], /evening$/, 'a view may be');
});

test('after a landing later than 15:00 or a long ride, the first day has at most one place to eat', () => {
  const picks = [...TOKYO, pick('Izakaya', 'food'), pick('Ramen', 'food'), pick('Sushi', 'food'), pick('Tempura', 'food'), pick('Soba', 'food'), pick('Bar', 'drink')];
  const first = (opts) => SLOTS.flatMap((s) => planDays(FIVE, picks, opts)[0].slots[s]);
  for (const opts of [{ arriveAt: '15:05' }, { arriveAt: '19:15' }, { arriveBy: 'ground', rideMinutes: 360 }, { arriveBy: 'ground', rideMinutes: 600, wholeFirst: true }]) {
    assert.deepEqual(first(opts).map((p) => p.kind), ['food'], JSON.stringify(opts));
  }
  for (const opts of [{ arriveAt: '13:00' }, { arriveBy: 'ground', rideMinutes: 210 }]) assert.ok(first(opts).some((p) => p.kind !== 'food'), JSON.stringify(opts));
  // the ride's length comes from the trip's own leg
  const x = { index: 1, place: 'Tokyo', ...FIVE };
  const V = (minutes) => ({ trip: {}, stops: [{ index: 0, place: 'Osaka', nights: 2, arrive: '2027-04-15', depart: FIVE.arrive }, x], picks: { Tokyo: TOKYO }, legs: [{ after: 0, mode: 'road', minutes }] });
  assert.equal(SLOTS.flatMap((s) => stopPlan(V(380), x).days[0].slots[s]).length, 0);
  assert.ok(SLOTS.flatMap((s) => stopPlan(V(200), x).days[0].slots[s]).length);
  const train = { after: 0, mode: 'train', chosen: { ride: 'train', summary: 'Train, 08:10' }, rides: [{ mode: 'train', depart: '06:00', minutes: 150 }, { mode: 'train', depart: '08:10', minutes: 400 }] };
  assert.equal(SLOTS.flatMap((s) => stopPlan({ ...V(), legs: [train] }, x).days[0].slots[s]).length, 0, 'the train they picked');
});

test('the word "Other" is on no card and in no day; the part of town stands alone', { skip }, async () => {
  const id = (await call('create_trip', { name: 'Kyoto', start: START, adults: 2, stops: [{ place: 'Kyoto', nights: 3, lat: 35.0116, lon: 135.7681 }] })).structuredContent.trip.id;
  await call('save_local_picks', { place: 'Kyoto', picks: [pick('Kinkaku-ji', 'other', 35.0394, 135.7292, { area: 'Kita', status: undefined }), pick('Nishiki Market', 'shop', 35.005, 135.7649, { status: undefined }), pick('Ginkaku-ji', 'other', 35.027, 135.7982, { status: undefined })] });
  const [p, f] = await planner(id, { card: true });
  assert.equal(await f.locator('.see', { hasText: 'Kinkaku-ji' }).locator('.see-t .small').textContent(), 'Kita');
  assert.doesNotMatch(await f.locator('.see-row').innerText(), /Other/);
  await p.close();
  const [q, g] = await planner(id);
  assert.equal((await g.locator('.dcard.front .dtags').innerText()).trim(), 'Kita');
  const temple = g.locator('.plan .plan-item', { hasText: 'Kinkaku-ji' });
  assert.match(await temple.locator('.when').innerText(), /^(Morning|Afternoon) · Suggested$/);
  assert.equal(await temple.locator('.kind').innerText(), 'Kita');
  assert.doesNotMatch(await g.locator('.plan').first().innerText(), /Other/);
  await q.close();
});

test('sights next door to each other share a day, in a compact centre too and in any order they were saved', () => {
  const PARIS = [pick('Louvre', 'activity', 48.8606, 2.3376), pick('Notre-Dame', 'other', 48.853, 2.3499), pick('Versailles', 'activity', 48.8049, 2.1204, { day_trip: true }), pick('Orsay', 'activity', 48.86, 2.3266),
    pick('Sainte-Chapelle', 'other', 48.8554, 2.345), pick('Marais walk', 'activity', 48.8575, 2.3622), pick('Eiffel Tower', 'view', 48.8584, 2.2945), pick('Montmartre', 'activity', 48.8867, 2.3431), pick('Jardin du Luxembourg', 'other', 48.8462, 2.3372)];
  const next = [[ROME, ['Vatican Museums', "St. Peter's Basilica"]], [ROME, ['Pantheon', 'Piazza Navona', "Campo de' Fiori market"]], [PARIS, ['Notre-Dame', 'Sainte-Chapelle']]];
  for (const [picks, names] of next) for (const opts of [{}, { arriveAt: '16:30' }]) for (let turn = 0; turn < picks.length; turn++) {
    const w = where(planDays(FIVE, [...picks.slice(turn), ...picks.slice(0, turn)], opts));
    assert.equal(new Set(names.map((n) => dayOf(w, n))).size, 1, `${names.join(', ')}: ${JSON.stringify(w)}`);
  }
  // with every part of the days taken, what is left over goes anywhere but on top of the day trip
  const days = planDays(FIVE, TOKYO, { arriveAt: '16:30' });
  assert.equal(days.find((d) => d.slots.morning.some((p) => p.wholeDay)).slots.morning.length, 1);
});

const EAT = [pick('Asakusa Unana', 'food', 35.7125, 139.7955, { why: 'Grilled eel on rice.' }), pick('Kayaba Coffee', 'drink', 35.7215, 139.7708, { why: 'Egg sandwiches in an old house.' }), pick('Uobei Dogenzaka', 'food', 35.6592, 139.6975, { why: 'Sushi by rail.' }),
  pick('Sushi Zanmai', 'food', 35.6656, 139.7705, { why: 'Open late.' }), pick('Golden Gai bar', 'drink', 35.6841, 139.7085, { why: 'Six seats.' }), pick('Mensho', 'food', 35.6850, 139.7110, { why: 'A lunch spot.' })];
test('a place to eat is on the day of the sight it is nearest to: lunch or dinner, a coffee beside the sight', () => {
  const late = { leaveAt: '23:55' };                                  // a last day with room for lunch and dinner
  const sights = where(planDays(FIVE, TOKYO, late)), w = where(planDays(FIVE, [...EAT, ...TOKYO], late));
  for (const [name] of Object.entries(sights)) assert.equal(w[name], sights[name], 'the sights are placed as without them');
  for (const [eat, sight] of [['Asakusa Unana', 'Senso-ji'], ['Uobei Dogenzaka', 'Shibuya Sky'], ['Sushi Zanmai', 'Tsukiji Outer Market'], ['Mensho', 'Shinjuku Gyoen']]) {
    assert.equal(dayOf(w, eat), dayOf(w, sight), `${eat} by ${sight}`);
    assert.doesNotMatch(w[eat], /morning$/, `${eat} is no breakfast`);
  }
  assert.equal(w['Kayaba Coffee'], w['Tokyo National Museum'], 'a coffee is in the same part of the day');
  assert.match(w.Mensho, /afternoon$/, 'its own words say lunch');
  // not on a day it is closed, and a bar waits for the evening
  const fri = where(planDays(FIVE, [...TOKYO, { ...EAT[0], closed: [['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date(`${dayOf(w, 'Senso-ji')}T00:00:00Z`).getUTCDay()]] }], late));
  assert.notEqual(dayOf(fri, 'Asakusa Unana'), dayOf(fri, 'Senso-ji'));
  const gyoen = { ...TOKYO[2], date: '2027-04-19', slot: 'morning' };
  assert.equal(where(planDays(FIVE, [gyoen, EAT[4]]))['Golden Gai bar'], '2027-04-19 evening');
  // with no sight nearby: one dinner a day, and a café is not an evening drink
  const far = where(planDays(FIVE, ['One', 'Two', 'Three'].map((n) => pick(n, 'food'))));
  assert.equal(new Set(Object.values(far)).size, 3);
  for (const p of [pick('Café de Flore', 'drink'), pick('Fuglen', 'drink', null, null, { why: 'The best coffee in town.' }), pick('Marukyu', 'drink', null, null, { why: 'Green tea.' }), pick('Bills', 'drink', null, null, { why: 'Breakfast by the sea.' })]) assert.doesNotMatch(where(planDays(FIVE, [p]))[p.name], /evening$/, p.name);
  for (const p of [pick('Harry’s Bar', 'drink'), pick('Steak and wine', 'drink')]) assert.match(where(planDays(FIVE, [p]))[p.name], /evening$/, p.name);
});

test('places to eat found after a sight was moved go to its new day; ones already there stay when it moves again', async () => {
  await call('create_trip', { name: 'Tokyo', start: START, adults: 2, stops: [{ place: 'Tokyo', nights: 4, lat: 35.6762, lon: 139.6503 }] });
  const days = async () => { const v = (await call('open_planner', { trip_id: (await call('list_trips')).structuredContent.trips.find((t) => t.name === 'Tokyo').id })).structuredContent; return where(stopPlan(v, v.stops[0]).days); };
  const move = (name, date, slot = null) => call('plan_local_picks', { place: 'Tokyo', choices: [{ name, date, slot }] });
  await call('save_local_picks', { place: 'Tokyo', picks: TOKYO });
  const first = await days(), others = [1, 2, 3].map((i) => addDays(START, i)).filter((d) => d !== dayOf(first, 'Senso-ji'));
  await move('Senso-ji', others[0], 'morning');
  await call('save_local_picks', { place: 'Tokyo', picks: EAT });
  const found = await days();
  assert.equal(dayOf(found, 'Asakusa Unana'), others[0]);
  assert.doesNotMatch(found['Asakusa Unana'], /morning$/);
  await move('Senso-ji', others[1], 'afternoon');
  assert.deepEqual(await days(), { ...found, 'Senso-ji': `${others[1]} afternoon` });
  await move('Senso-ji', null);
  assert.deepEqual(await days(), { ...found, 'Senso-ji': first['Senso-ji'] });
});

const at = (days, name) => days.flatMap((d) => SLOTS.flatMap((s) => d.slots[s].filter((p) => p.name === name).map((p) => ({ ...p, on: `${d.date} ${s}` }))));
test('a ticket with the name of a kept sight is that sight, on the ticket\'s day and time, and nothing else moves', () => {
  const first = where(planDays(FIVE, ROME));
  for (const name of ['Colosseum', 'colosseum', 'Skip the line: Colosseum tickets', 'Skip-the-Line Colosseum Entry Ticket', 'Ticket to the Colosseum']) {
    const days = planDays(FIVE, ROME, { fixed: [{ name, date: '2027-04-19', time: '14:30', booked: true, price: 36, currency: 'EUR' }] });
    assert.deepEqual(where(days), { ...first, Colosseum: '2027-04-19 afternoon' }, name);
    const [one, two] = at(days, 'Colosseum');
    assert.ok(!two && one.fixed && one.booked && one.time === '14:30' && one.price === 36);
  }
  // another outing, or a sight not kept yet, stays a plan of its own
  assert.equal(Object.keys(where(planDays(FIVE, ROME, { fixed: [{ name: 'Colosseum food tour', date: '2027-04-19', time: '20:00' }] }))).length, ROME.length + 1);
  // without a time it keeps the part of the day it had on that day; a day trip still takes its whole day
  const [day, slot] = first.Colosseum.split(' ');
  assert.equal(where(planDays(FIVE, ROME, { fixed: [{ name: 'Colosseum', date: day }] })).Colosseum, `${day} ${slot}`);
  const [trip] = at(planDays(FIVE, TOKYO, { fixed: [{ name: 'Kamakura ticket', date: '2027-04-20', time: '08:00' }] }), 'Kamakura');
  assert.ok(trip.on === '2027-04-20 morning' && trip.fixed);
});

test('on the screen and in the reply a booked ticket and its sight are one plan', { skip }, async () => {
  const id = (await call('create_trip', { name: 'Paris', start: START, adults: 2, stops: [{ place: 'Paris', nights: 3, lat: 48.8566, lon: 2.3522 }] })).structuredContent.trip.id;
  await call('save_local_picks', { place: 'Paris', picks: [pick('Louvre Museum', 'activity', 48.8606, 2.3376, { area: '1st arr.', book_url: 'https://example.com/louvre', price_from: 22, currency: 'EUR' }), pick('Marais walk', 'activity', 48.8575, 2.3622)] });
  await call('save_activity', { trip_id: id, place: 'Paris', name: 'Louvre Museum', date: addDays(START, 2), time: '09:30', price: 44, currency: 'EUR', booked: true });
  const [p, f] = await planner(id);
  const item = f.locator('.plan .plan-item', { hasText: 'Louvre Museum' });
  assert.equal(await item.count(), 1);
  assert.match((await item.innerText()).replace(/\s+/g, ' '), /Morning · 09:30 Louvre Museum Booked · €44/);
  assert.equal(await f.locator('.plan .pday').nth(2).locator('.plan-item', { hasText: 'Louvre Museum' }).count(), 1);
  assert.match(await f.locator('.plan .block-head .small').first().innerText(), /2 plans/);
  await p.close();
  const said = (await call('get_local_picks', { place: 'Paris' })).content[0].text.split('Suggested days')[1];
  assert.equal(said.match(/Louvre Museum/g).length, 1);
  assert.match(said, new RegExp(`${addDays(START, 2)}[^/]*morning [^;/]*Louvre Museum at 09:30`));
});

// Istanbul 5 nights · Cappadocia 3 · Istanbul 2
const IST = [pick('Hagia Sophia', 'other', 41.0086, 28.9802), pick('Topkapi Palace', 'activity', 41.0115, 28.9834), pick("Princes' Islands", 'activity', 40.8747, 29.1291, { day_trip: true }), pick('Balat and Fener streets', 'other', 41.0297, 28.9482),
  pick('Kadikoy market', 'shop', 40.9903, 29.0257), pick('Galata Tower', 'view', 41.0256, 28.9741), pick('Grand Bazaar', 'shop', 41.0106, 28.968), pick('Süleymaniye', 'other', 41.0162, 28.9640)];
const twice = (picks, { outings = [], pace = null, nights = [5, 3, 2] } = {}) => {
  let day = '2027-03-07';
  const stops = ['Istanbul', 'Göreme', 'Istanbul'].map((place, index) => { const s = { index, place, nights: nights[index], arrive: day, depart: addDays(day, nights[index]) }; day = s.depart; return s; });
  const V = { trip: { pace }, stops, legs: [], picks: { Istanbul: picks }, outings };
  return [0, 2].map((i) => stopPlan(V, stops[i]));
};
test('a city at both ends of the trip: each thing is planned once, in the first visit with room', () => {
  for (const suggested of [false, true]) {
    const [a, b] = twice(suggested ? IST.map((p) => ({ ...p, status: undefined })) : IST);
    assert.deepEqual(Object.keys(where(a.days)).sort(), IST.map((p) => p.name).sort());
    assert.deepEqual([where(b.days), b.days.length, b.open.length, b.left.length], [{}, 3, 0, 0]);
    assert.equal(a.open.length, suggested ? IST.length : 0);
  }
  // more than the first holds: the rest is in the second, and nothing twice or lost, however much there is
  for (const n of [6, 16, 40]) for (const nights of [[2, 3, 5], [5, 3, 1]]) {
    const many = [...IST, ...Array.from({ length: n }, (_, i) => pick(`Sight ${i}`, 'other'))], [a, b] = twice(many, { nights });
    const names = [...Object.keys(where(a.days)), ...Object.keys(where(b.days))];
    assert.equal(names.length, many.length);
    assert.deepEqual(names.sort(), many.map((p) => p.name).sort());
    if (nights[0] === 2) assert.ok(Object.keys(where(b.days)).length, 'the later visit plans what is left');
  }
  // taken slow, the ideas over two a day in both visits wait on the cards
  const ideas = Array.from({ length: 30 }, (_, i) => pick(`Sight ${i}`, 'other', null, null, { status: undefined })), slow = twice(ideas, { pace: 'relaxed' });
  assert.equal(slow[0].open.length + slow[1].open.length + slow[0].left.length, 30);
  assert.ok(slow[1].open.length && slow[0].left.length);
});

test('a thing put on a day by hand, or with a ticket, is in the visit that holds the day, and nothing else moves', () => {
  const [a, b] = twice(IST).map((p) => where(p.days)), day = '2027-03-16';
  const { 'Grand Bazaar': gone, ...rest } = a;
  assert.ok(gone);
  assert.deepEqual(twice(IST.map((p) => (p.name === 'Grand Bazaar' ? moved(p, day, 'morning') : p))).map((p) => where(p.days)), [rest, { ...b, 'Grand Bazaar': `${day} morning` }]);
  assert.deepEqual(twice(IST, { outings: [{ place: 'Istanbul', name: 'Grand Bazaar ticket', date: day, time: '15:00' }] }).map((p) => where(p.days)), [rest, { ...b, 'Grand Bazaar': `${day} afternoon` }]);
  const trips = twice(IST, { outings: [{ place: 'Istanbul', name: "Princes' Islands boat tour", date: day, time: '09:00' }] });
  assert.ok(!where(trips[0].days)["Princes' Islands"] && !where(trips[1].days)["Princes' Islands"]);
});

test('the reply for a city visited twice names each sight once, with the days of both visits', async () => {
  await call('create_trip', { name: 'Turkey', start: START, adults: 2, stops: [{ place: 'Istanbul', nights: 2, lat: 41.0082, lon: 28.9784 }, { place: 'Göreme', nights: 3, lat: 38.643, lon: 34.829 }, { place: 'Istanbul', nights: 3, lat: 41.0082, lon: 28.9784 }] });
  const said = (await call('save_local_picks', { place: 'Istanbul', picks: IST })).content[0].text.split('Suggested days')[1];
  for (const p of IST) assert.equal(said.split(p.name).length, 2, p.name);
  assert.match(said, new RegExp(`(${[1, 2].map((i) => addDays(START, i)).join('|')})[\\s\\S]*(${[5, 6, 7].map((i) => addDays(START, i)).join('|')})`));
});

test('in a city visited twice a plan can be moved to the other stay with a tap, and a stay without plans says where they are', { skip }, async () => {
  const id = (await call('create_trip', { name: 'Thailand', start: START, adults: 2, stops: [{ place: 'Bangkok', nights: 3, lat: 13.7563, lon: 100.5018 }, { place: 'Chiang Mai', nights: 2, lat: 18.7883, lon: 98.9853 }, { place: 'Bangkok', nights: 2, lat: 13.7563, lon: 100.5018 }] })).structuredContent.trip.id;
  await call('save_local_picks', { place: 'Bangkok', picks: [pick('Wat Pho', 'other', 13.7465, 100.4927), pick('Grand Palace', 'activity', 13.75, 100.4913), pick('Mahanakhon SkyWalk', 'view', 13.7235, 100.5284)] });
  for (const phone of [true, false]) {
    const [q, g] = await planner(id, { phone, stop: 2 });
    if (phone) assert.match(await g.locator('.plan').innerText(), /Your plans for Bangkok are in your other days here, .+\. Tap one there to move it to these\./);
    await q.close();
    const [p, f] = await planner(id, { phone, stop: 0 }), item = f.locator('.plan .plan-item', { hasText: phone ? 'Mahanakhon SkyWalk' : 'Grand Palace' });
    await item.locator('.pi-main').click();
    const chips = item.locator('.chips').first().locator('.chip');
    assert.equal(await chips.count(), 4 + 3, 'the days of both stays');
    assert.ok(await chips.evaluateAll((els) => els.every((e) => e.getBoundingClientRect().right <= innerWidth)), 'inside the screen');
    await chips.nth(5).click();
    await item.waitFor({ state: 'detached' });
    await p.close();
  }
  const v = (await call('open_planner', { trip_id: id })).structuredContent, there = where(stopPlan(v, v.stops[2]).days);
  assert.deepEqual(Object.entries(there).map(([n, on]) => `${n} ${on.slice(0, 10)}`).sort(), [`Grand Palace ${addDays(START, 6)}`, `Mahanakhon SkyWalk ${addDays(START, 6)}`]);
  assert.deepEqual(Object.keys(where(stopPlan(v, v.stops[0]).days)), ['Wat Pho']);
});

test('on holiday the card shows the sights of the town they are in today, and today is marked in its days', { skip }, async () => {
  const id = (await call('create_trip', { name: 'Portugal', start: START, adults: 2, stops: [{ place: 'Lisbon', nights: 2, lat: 38.7223, lon: -9.1393 }, { place: 'Évora', nights: 3, lat: 38.5714, lon: -7.9135 }, { place: 'Lagos', nights: 3, lat: 37.1028, lon: -8.6730 }] })).structuredContent.trip.id;
  await call('save_local_picks', { place: 'Évora', picks: [pick('Chapel of Bones', 'other', 38.5688, -7.9089), pick('Roman Temple', 'other', 38.5726, -7.9073)] });
  await call('save_local_picks', { place: 'Lagos', picks: [pick('Ponta da Piedade', 'view', 37.0803, -8.6695)] });
  const title = async (n) => { const [p, f] = await planner(id, { card: true, now: `${addDays(START, n)}T09:00:00Z` }); const t = await f.locator('.see-head b').allTextContents(); await p.close(); return t.join(); };
  assert.equal(await title(-20), 'What you want to see in Lagos', 'before the trip, what was found last');
  assert.equal(await title(3), 'What you want to see in Évora');
  assert.equal(await title(2), 'What you want to see in Évora', 'on the day of moving on, the town they go to');
  assert.equal(await title(8), 'What you want to see in Lagos', 'on the last day too');
  assert.equal(await title(0), '', 'nothing found for today\'s town: not another town\'s sights');
  for (const phone of [true, false]) {
    const [p, f] = await planner(id, { phone, now: `${addDays(START, 3)}T09:00:00Z`, stop: 1 });
    assert.deepEqual(await f.locator('.plan .pday').evaluateAll((els) => els.map((e) => /Today/.test(e.textContent))), [false, true, false, false]);
    await p.close();
  }
  const [p, f] = await planner(id, { now: `${addDays(START, -20)}T09:00:00Z`, stop: 1 });
  assert.equal(await f.locator('.plan .days', { hasText: 'Today' }).count(), 0);
  await p.close();
});

test('on holiday, what they ask about the next town today is on the card, as the reply says; tomorrow it is today’s town again', { skip }, async () => {
  const today = new Date().toISOString().slice(0, 10), stops = [{ place: 'Porto', nights: 3, lat: 41.1579, lon: -8.6291 }, { place: 'Braga', nights: 2, lat: 41.5454, lon: -8.4265 }];
  const id = (await call('create_trip', { name: 'Under way', start: addDays(today, -1), adults: 2, stops })).structuredContent.trip.id;
  await call('save_local_picks', { place: 'Porto', picks: [pick('Ribeira', 'other', 41.1406, -8.613)] });
  const title = async (now) => { const [p, f] = await planner(id, { card: true, now }); const t = await f.locator('.see-head b').allTextContents(); await p.close(); return t.join(); };
  assert.equal(await title(), 'What you want to see in Porto');
  assert.match((await call('save_local_picks', { place: 'Braga', picks: [pick('Bom Jesus', 'view', 41.5547, -8.377)] })).content[0].text, /on the map of Braga/);
  assert.equal(await title(), 'What you want to see in Braga');
  assert.equal(await title(`${addDays(today, 1)}T09:00:00Z`), 'What you want to see in Porto');
});

test('the days of driving on say so, with how long: on the chips and in the reply', { skip }, async () => {
  const V = await call('create_trip', { name: 'Utah', start: START, adults: 2, getting_around: 'car', stops: [{ place: 'Las Vegas', nights: 2, lat: 36.1699, lon: -115.1398 }, { place: 'Zion', nights: 2, lat: 37.2002, lon: -112.9869 }, { place: 'Bryce Canyon', nights: 1, lat: 37.593, lon: -112.1871 }] });
  const id = V.structuredContent.trip.id, legs = V.structuredContent.legs.filter((l) => l.mode === 'road'), time = (l) => `about ${Math.floor(l.minutes / 60)} h${l.minutes % 60 ? ` ${l.minutes % 60}` : ''}`;
  assert.equal(legs.length, 2);
  const said = (await call('save_local_picks', { place: 'Zion', picks: [pick('Angels Landing', 'activity', 37.269, -112.948), pick('The Narrows', 'activity', 37.285, -112.9478), pick('Emerald Pools', 'activity', 37.2525, -112.9587), pick('Riverside Walk', 'activity', 37.2853, -112.9476), pick('Canyon Overlook', 'view', 37.2134, -112.9407)] })).content[0].text;
  assert.ok(said.includes(`(Arrive, ${time(legs[0])} drive from Las Vegas)`), said);
  assert.ok(said.includes(`(Leave for Bryce Canyon, ${time(legs[1])} drive)`), said);
  const [p, f] = await planner(id, { stop: 1 });
  const heads = await f.locator('.plan .pday-when').allInnerTexts();
  assert.ok(heads[0].includes(` · Arrive · ${time(legs[0])} drive from Las Vegas`), heads[0]);
  assert.ok(heads.at(-1).includes(` · Leave for Bryce Canyon · ${time(legs[1])} drive`), heads.at(-1));
  assert.ok(await f.locator('.plan .pday-when').evaluateAll((els) => els.every((e) => e.getBoundingClientRect().right <= e.closest('.pday').getBoundingClientRect().right && e.scrollWidth <= e.clientWidth + 1)), 'inside its day');
  await p.close();
  // no word of a drive where they don't drive, and an hour that is known comes first
  const x = { index: 1, place: 'Rome', ...FIVE }, tags = (leg) => stopPlan({ trip: {}, stops: [{ index: 0, place: 'Naples', nights: 1, arrive: '2027-04-16', depart: FIVE.arrive }, x], picks: { Rome: ROME }, legs: [{ after: 0, minutes: 140, fromName: 'Naples', ...leg }] }, x).days[0].tag;
  assert.equal(tags({ mode: 'road', selfDrive: true }), 'Arrive · about 2 h 20 drive from Naples');
  assert.equal(tags({ mode: 'road' }), 'Arrive');
  assert.equal(tags({ mode: 'train', chosen: { ride: 'train', summary: 'Train 09:00 → 10:10' } }), 'Arrive · arrives 10:10');
});
