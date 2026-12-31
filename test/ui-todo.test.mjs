// The next step on the card and the "Still to book" list on the bookings screen: the same list, most urgent first
// (ui/todo.js). A trip by own car with no hotel is not "All set". Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, START, addDays } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser;
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content[0].text); return r.structuredContent; };
before(async () => {
  if (!chromium) return;
  const hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });
async function open(id, phone = false) {
  const p = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true } : { viewport: { width: 1200, height: 900 } });
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, i, o]) => window.startHost(u, { trip_id: i }, 'light', o), [srv.url, id, phone ? { inline: [390, 420], full: [390, 844] } : { inline: [760, 400], full: [1200, 900] }]);
  const f = p.frameLocator('#planner');
  await f.locator('.next').waitFor();
  return [p, f];
}

test('a trip by own car: what to see, then where to stay, then all set', { skip }, async () => {
  const home = { place: 'Köln', nights: 0, airport: 'CGN', lat: 50.9375, lon: 6.9603 };
  const id = (await call('create_trip', { name: 'Paris', start: addDays(START, 20), adults: 2, stops: [home, { place: 'Paris', nights: 4, airport: 'CDG', lat: 48.8566, lon: 2.3522 }, home], getting_there: 'car' })).trip.id;
  const next = async (phone) => { const [p, f] = await open(id, phone); const t = await f.locator('.next').textContent(); await p.close(); return t; };
  assert.equal(await next(true), 'Next up · before the hotelFind what to see in Paris');
  await call('save_local_picks', { place: 'Paris', picks: [{ name: 'Louvre', kind: 'activity', why: 'Art.', source_url: 'https://example.com/a' }] });
  assert.match(await next(), /Pick what you want to see in Paris/);
  await call('plan_local_picks', { place: 'Paris', choices: [{ name: 'Louvre', status: 'keep' }] });
  assert.match(await next(), /Choose where to stay in Paris/);
  const [p, f] = await open(id);
  await f.locator('button.next').click();
  await f.locator('.detail .stay').waitFor();
  assert.equal(await f.locator('.detail h2').textContent(), 'Paris', 'the tap leads to where it is done');
  await p.close();
  const key = (await call('open_planner', { trip_id: id })).stays[0].key;
  await call('choose_stay', { trip_id: id, stay_key: key, name: 'Hôtel A', price: 600, currency: 'EUR' });
  assert.match(await next(), /picked, not marked booked.*Book your place to stay in Paris/);
  await call('choose_stay', { trip_id: id, stay_key: key, name: 'Hôtel A', price: 600, currency: 'EUR', booked: true });
  assert.match(await next(), /^All set/);
});

test('Budget & bookings: a drive by own car shows a car and "by car", as on the route', { skip }, async () => {
  const home = { place: 'Köln', nights: 0, airport: 'CGN', lat: 50.9375, lon: 6.9603 };
  const id = (await call('create_trip', { name: 'Paris', start: addDays(START, 20), adults: 2, stops: [home, { place: 'Paris', nights: 4, airport: 'CDG', lat: 48.8566, lon: 2.3522 }, home], getting_there: 'car' })).trip.id;
  const [p, f] = await open(id);
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#budget-open').click();
  const lines = f.locator('.detail .block', { hasText: 'Getting around' }).locator('.bline');
  await lines.first().waitFor();
  assert.deepEqual(await lines.locator('.bline-t').allTextContents(), ['Köln → Paris', 'Paris → Köln']);
  assert.deepEqual(await lines.locator('.bprice').allTextContents(), ['by car', 'by car']);
  const car = await f.locator('#list [data-leg] .leg-ic svg').first().innerHTML();
  assert.deepEqual(await lines.locator('.leg-ic svg').evaluateAll((l) => l.map((x) => x.innerHTML)), [car, car], 'the same picture as on the route');
  await p.close();
});

test('the bookings screen lists what is left to book, flights first, and a tap opens it', { skip }, async () => {
  const id = (await call('create_trip', { name: 'Portugal', start: addDays(START, 40), adults: 2, home_airport: 'FRA', stops: [{ place: 'Porto', nights: 3, airport: 'OPO', lat: 41.15, lon: -8.61 }, { place: 'Lisbon', nights: 4, airport: 'LIS', lat: 38.72, lon: -9.14 }] })).trip.id;
  for (const phone of [false, true]) {
    const [p, f] = await open(id, phone);
    assert.match(await f.locator('button.next b').textContent(), /^Choose flight: /);
    await f.getByRole('button', { name: 'Open planner' }).click();
    await f.locator('#budget-open').click();
    const rows = f.locator('#todo .bline');
    await rows.first().waitFor();
    const list = await rows.locator('.bline-t').allTextContents();
    assert.match(list[0], /^Choose flight: .* → Porto$/); assert.match(list[1], /^Choose flight: Lisbon → /);
    assert.deepEqual(list.slice(2, 6), ['Find what to see in Porto', 'Choose where to stay in Porto', 'Find what to see in Lisbon', 'Choose where to stay in Lisbon']);
    assert.match(list[6], /^Find a train: Porto → Lisbon$/);
    assert.equal(list.length, 7);
    assert.equal(await f.locator('#todo h3').textContent(), 'Still to settle');
    assert.equal(await f.locator('.plabel b').textContent(), '7 to settle', 'the number beside the ring is the rows of the list');
    assert.ok((await rows.first().boundingBox()).height >= 44, 'a finger can hit a row');
    assert.equal(await f.locator('.detail .bline', { hasText: 'To pick' }).count(), 0, 'nothing is listed twice');
    await rows.nth(5).click();
    await f.locator('.detail .stay').waitFor();
    assert.equal(await f.locator('.detail h2').textContent(), 'Lisbon');
    await p.close();
  }
});

test('a ticket opens at its own row, ready to mark', { skip }, async () => {
  const id = (await call('create_trip', { name: 'Porto', start: addDays(START, 40), adults: 2, home_airport: 'FRA', stops: [{ place: 'Porto', nights: 4, airport: 'OPO', lat: 41.15, lon: -8.61 }] })).trip.id;
  const key = (await call('open_planner', { trip_id: id })).stays[0].key;
  await call('choose_stay', { trip_id: id, stay_key: key, name: 'Casa', booked: true });
  for (let i = 0; i < 5; i++) await call('save_activity', { trip_id: id, place: 'Porto', name: `Walk ${i}`, booked: true });
  await call('save_activity', { trip_id: id, place: 'Porto', name: 'Douro cruise', price: 40, currency: 'EUR', link: 'https://example.com/d' });
  const [p, f] = await open(id, true);
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#budget-open').click();
  await f.locator('#todo .bline', { hasText: 'Book Douro cruise' }).click();
  const mark = f.locator('[data-act="Porto|Douro cruise"]').getByRole('button', { name: 'Mark booked' });
  await f.locator('[data-act="Porto|Douro cruise"] button:focus').waitFor();
  await p.waitForTimeout(500);
  const box = await mark.boundingBox();
  assert.ok(box.y > 0 && box.y + box.height < 844, 'the row is on screen');
  await mark.click();
  await f.locator('#todo .bline', { hasText: 'Douro cruise' }).waitFor({ state: 'detached' });
  await p.close();
});

test('the ring is full once everything is chosen, and says what is only to book', { skip }, async () => {
  const home = { place: 'Köln', nights: 0, airport: 'CGN', lat: 50.9375, lon: 6.9603 };
  const id = (await call('create_trip', { name: 'Paris', start: addDays(START, 40), adults: 2, stops: [home, { place: 'Paris', nights: 4, airport: 'CDG', lat: 48.8566, lon: 2.3522 }, home], getting_there: 'car' })).trip.id;
  await call('choose_stay', { trip_id: id, stay_key: (await call('open_planner', { trip_id: id })).stays[0].key, name: 'Hôtel A', booked: true });
  const ring = async (phone) => {
    const [p, f] = await open(id, phone);
    await f.getByRole('button', { name: 'Open planner' }).click();
    const at = f.locator(phone ? '#progress' : '#hero-progress'); await at.locator('.pct').waitFor();
    const out = [await at.locator('.pct').textContent(), await at.locator('.plabel').innerText().then((t) => t.replace(/\s+/g, ' '))];
    await p.close(); return out;
  };
  // A tour that is free or has nothing to book counts for nothing
  await call('save_activity', { trip_id: id, place: 'Paris', name: 'Walk along the Seine' });
  assert.deepEqual(await ring(true), ['100%', 'All settled']);
  await call('save_activity', { trip_id: id, place: 'Paris', name: 'Louvre', price: 44, currency: 'EUR', link: 'https://example.com/louvre' });
  for (const phone of [true, false]) assert.deepEqual(await ring(phone), ['100%', 'All picked · 1 to book Next: Book Louvre']);
  await call('save_activity', { trip_id: id, place: 'Paris', name: 'Louvre', price: 44, currency: 'EUR', link: 'https://example.com/louvre', booked: true });
  assert.deepEqual(await ring(true), ['100%', 'All settled']);
});

test('a place of their own settles a stop: "I have a place"', { skip }, async () => {
  const home = { place: 'Köln', nights: 0, airport: 'CGN', lat: 50.9375, lon: 6.9603 };
  const id = (await call('create_trip', { name: 'Paris', start: addDays(START, 20), adults: 2, stops: [home, { place: 'Paris', nights: 4, airport: 'CDG', lat: 48.8566, lon: 2.3522 }, home], getting_there: 'car' })).trip.id;
  for (const phone of [true, false]) {
    const [p, f] = await open(id, phone);
    await f.locator('button.next').click();
    await f.getByRole('button', { name: 'I have a place' }).click();
    const name = f.getByLabel('Where are you staying?');
    await name.fill("Anna's flat"); await name.press('Enter');
    await f.locator('.stay-ticket', { hasText: "Anna's flat" }).waitFor();
    assert.equal(await f.locator('.stay').getByRole('button', { name: 'Find hotels on Booking.com' }).count(), 0, 'nothing left to search');
    const v = await call('open_planner', { trip_id: id });
    assert.deepEqual([v.stays[0].chosen.name, v.stays[0].chosen.booked], ["Anna's flat", true]);
    await p.close();
    const [q, g] = await open(id, phone);
    assert.match(await g.locator('.next').textContent(), /^All set/);
    await q.close();
    await call('clear_stay', { trip_id: id, stay_key: v.stays[0].key });
  }
});

test('flying there with no airport yet: asked for first, typed in place, and the flights join the route', { skip }, async () => {
  for (const phone of [false, true]) {
    const id = (await call('create_trip', { name: 'Rome', start: addDays(START, 40), adults: 2, stops: [{ place: 'Rome', nights: 4, airport: 'FCO', lat: 41.9, lon: 12.5 }], getting_there: 'fly' })).trip.id;
    const key = (await call('open_planner', { trip_id: id })).stays[0].key;
    await call('choose_stay', { trip_id: id, stay_key: key, name: 'Casa', booked: true });
    const [p, f] = await open(id, phone);
    assert.equal(await f.locator('.next').textContent(), 'Next up · your flights need itAdd where you fly from', 'never "All set" without a flight');
    await f.locator('button.next').click();
    await f.locator('.dlg #home-q:focus').waitFor();
    assert.equal(await f.locator('.dlg input').count(), 1, 'only the airport is asked for');
    const note = await f.locator('.dlg #home-note').boundingBox();
    assert.ok(note.y > 0 && note.y + note.height < 844, 'with what it is for, on screen');
    assert.equal(await f.locator('.plabel b').textContent(), '2 to settle', 'the ring is not full either');
    await f.locator('#home-q').pressSequentially(phone ? 'Köln' : 'cgn');
    await f.locator('#home-CGN', { hasText: 'Cologne (CGN)' }).waitFor();
    if (phone) await f.locator('#home-CGN').click(); else await f.locator('#home-q').press('Enter');
    await f.locator('.dlg').waitFor({ state: 'detached' });
    await f.locator('.plabel b', { hasText: '3 to settle' }).waitFor({ state: 'attached' });
    const v = await call('open_planner', { trip_id: id });
    assert.equal(v.trip.home, 'CGN');
    assert.deepEqual(v.legs.map((l) => [l.kind, l.mode]), [['out', 'flight'], ['home', 'flight']]);
    await p.close();
  }
});

test('"All set" speaks of the way there only when the trip knows it', { skip }, async () => {
  const id = (await call('create_trip', { name: 'Rome', start: addDays(START, 40), adults: 2, stops: [{ place: 'Rome', nights: 4, airport: 'FCO', lat: 41.9, lon: 12.5 }] })).trip.id;
  const key = (await call('open_planner', { trip_id: id })).stays[0].key;
  await call('choose_stay', { trip_id: id, stay_key: key, name: 'Casa', booked: true });
  await call('save_activity', { trip_id: id, place: 'Rome', name: 'Trevi Fountain' });     // something to see is saved
  const said = async () => { const [p, f] = await open(id); const t = await f.locator('.next').textContent(); await p.close(); return t; };
  assert.equal(await said(), 'All setEvery place to stay is settled');
  await call('update_trip', { trip_id: id, stops: [{ place: 'Rome', nights: 4, airport: 'FCO', lat: 41.9, lon: 12.5 }, { place: 'Naples', nights: 0, airport: 'NAP', lat: 40.85, lon: 14.27 }] });
  const hop = (await call('open_planner', { trip_id: id })).legs[0];
  await call('mark_leg', { trip_id: id, leg_key: hop.key, booked: true });
  assert.equal(await said(), 'All setEvery place to stay is settled', 'the last hop of the route is no way there');
  await call('update_trip', { trip_id: id, getting_there: 'car' });
  assert.equal(await said(), 'All setYour way there and every place to stay are settled');
});

test('by train with no town yet: the town is asked for, and the train there and back joins the list', { skip }, async () => {
  for (const phone of [false, true]) {
    const id = (await call('create_trip', { name: 'Paris', start: addDays(START, 40), adults: 2, stops: [{ place: 'Paris', nights: 4, airport: 'CDG', lat: 48.86, lon: 2.35 }], getting_there: 'train' })).trip.id;
    const key = (await call('open_planner', { trip_id: id })).stays[0].key;
    await call('choose_stay', { trip_id: id, stay_key: key, name: 'Chez nous', booked: true });
    const [p, f] = await open(id, phone);
    assert.equal(await f.locator('.next').textContent(), 'Next up · your train there needs itAdd where you start from');
    await f.locator('button.next').click();
    await f.locator('#home-q').pressSequentially('London');
    await f.locator('.home-found .place', { hasText: 'London' }).first().waitFor();
    assert.equal(await f.locator('.home-found .sub', { hasText: 'United Kingdom' }).count(), 1, 'a town once, however many airports it has');
    await f.locator('#home-q').fill('Munich');
    await f.locator('#home-MUC').click();
    await f.locator('.dlg').waitFor({ state: 'detached' });
    const v = await call('open_planner', { trip_id: id });
    assert.deepEqual(v.legs.map((l) => [l.mode, l.fromName, l.toName]), [['train', 'Munich', 'Paris'], ['train', 'Paris', 'Munich']]);
    await f.locator('.plabel b', { hasText: '2 to settle' }).waitFor({ state: 'attached' });
    for (const l of v.legs) await call('mark_leg', { trip_id: id, leg_key: l.key, booked: true });
    await p.close();
    const [q, g] = await open(id, phone);
    assert.equal(await g.locator('.next').textContent(), 'All setYour way there and every place to stay are settled');
    await q.close();
  }
});

test('a town the search does not have goes to the assistant', { skip }, async () => {
  const id = (await call('create_trip', { name: 'Paris', start: addDays(START, 40), adults: 2, stops: [{ place: 'Paris', nights: 4, airport: 'CDG', lat: 48.86, lon: 2.35 }], getting_there: 'train' })).trip.id;
  const [p, f] = await open(id);
  await f.locator('button.next').click();
  await f.locator('#home-q').fill('Oxford');
  await f.locator('#home-ask', { hasText: 'Start from “Oxford”' }).click();
  await f.locator('.dlg').waitFor({ state: 'detached' });
  const said = await p.evaluate(() => JSON.stringify(window.__messages));
  assert.match(said, /by train or bus from .{1,3}Oxford/);
  await p.close();
});

test('Enter takes only the one place that is exactly what is typed by then', { skip }, async () => {
  const id = (await call('create_trip', { name: 'Rome', start: addDays(START, 40), adults: 2, stops: [{ place: 'Rome', nights: 4, airport: 'FCO', lat: 41.9, lon: 12.5 }], getting_there: 'fly' })).trip.id;
  const [p, f] = await open(id);
  await f.locator('button.next').click();
  const q = f.locator('#home-q');
  await q.pressSequentially('Ham');
  await f.locator('#home-HAM').waitFor();
  await q.press('m'); await q.press('Enter');   // the list still shows what "Ham" found
  await f.locator('#home-ask', { hasText: 'Start from “Hamm”' }).waitFor();
  assert.equal((await call('open_planner', { trip_id: id })).trip.home, null);
  await q.fill('Birmingham');
  await f.locator('#home-BHM').waitFor();
  await q.press('Enter');
  await f.locator('#home-BHX').click();   // two of that name: the dialog is still there to choose
  await f.locator('.dlg').waitFor({ state: 'detached' });
  assert.equal((await call('open_planner', { trip_id: id })).trip.home, 'BHX');
  await p.close();
});

test('with one flight booked, a search for the other says nothing of return fares from elsewhere', { skip }, async () => {
  const from = addDays(START, 50), until = addDays(from, 10);
  await call('plan_new_trip', { reset: true, country: 'Japan', free_from: from, free_until: until, min_nights: 10, max_nights: 10, home_airports: ['CGN', 'DUS'], adults: 2 });
  const search = async (booked) => {
    const id = (await call('create_trip', { name: 'Tokyo', start: from, adults: 2, home_airport: 'CGN', stops: [{ place: 'Tokyo', nights: 10, airport: 'HND', lat: 35.68, lon: 139.69 }] })).trip.id;
    if (booked) await call('add_booked_flight', { trip_id: id, out: { from: 'CGN', to: 'HND', date: from, departs: '08:00', arrives: '20:00' } });
    await call('update_trip', { trip_id: id, route_done: true });
    const [p, f] = await open(id);
    await f.locator('button.next').click();
    await f.locator('.detail').getByRole('button', { name: 'Find flights' }).click();
    await p.waitForFunction(() => window.__messages.length > 0);
    const said = await p.evaluate(() => JSON.stringify(window.__messages));
    await p.close();
    return said;
  };
  assert.match(await search(false), /I can also leave from Düsseldorf \(DUS\)/);
  assert.doesNotMatch(await search(true), /Düsseldorf/);
});

test('a cheaper fare from another of their airports is offered, and one tap flies from there', { skip }, async () => {
  const from = addDays(START, 50), until = addDays(from, 10), fare = (code, price) => ({ from: code, to: 'HND', depart: from, return: until, price, currency: 'EUR', adults: 2, airline: 'ANA', source: 'kiwi' });
  for (const phone of [false, true]) {
    await call('plan_new_trip', { reset: true, country: 'Japan', free_from: from, free_until: until, min_nights: 10, max_nights: 10, home_airports: ['CGN', 'DUS'], adults: 2 });
    const { deals } = await call('save_flight_deals', { country: 'Japan', deals: [fare('CGN', 1400), fare('DUS', 1200)] });
    const id = (await call('start_trip_from_flight', { deal_id: deals.find((x) => x.from === 'CGN').id })).trip.id;
    await call('update_trip', { trip_id: id, route_done: true });
    const [p, f] = await open(id, phone);
    await f.locator('button.next').click();
    if (phone) await f.locator('.dhead').getByRole('button', { name: 'Route' }).or(f.getByRole('button', { name: 'Route', exact: true })).first().click();
    const block = f.locator('.cheaper');
    assert.equal(await block.locator('.ch-t').innerText().then((t) => t.replace(/\s+/g, ' ')), 'Flying from Düsseldorf is cheaper Same dates: €600 per person, €100 less than your flights. From fares already found on Kiwi.com, not searched again.');
    await block.getByRole('button', { name: 'Fly from Düsseldorf' }).click();
    await block.waitFor({ state: 'detached' });
    assert.equal((await call('open_planner', { trip_id: id })).trip.home, 'DUS');
    await p.close();
  }
});
