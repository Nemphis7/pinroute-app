// What strangers ran into on a trip's stops, its bookings and what is still to settle (findings of 26 December 2026).
// Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { readAmount, typedAmount } from '../ui/amount.js';
import { stopPlan } from '../ui/days.js';
import { noteRest, refOf, withRef } from '../ui/note.js';
import { startServer, connect, START, addDays, shortDay, toTrip } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser;
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content[0].text); return r.structuredContent; };
const view = (id) => call('open_planner', { trip_id: id });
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

// The planner on a phone or a computer; full: past the card, in the planner itself
async function open(id, { phone = false, full = false, tool, args } = {}) {
  const p = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true } : { viewport: { width: 1280, height: 860 } });
  p.setDefaultTimeout(15000);
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, a, o]) => window.startHost(u, a, 'light', o), [srv.url, args || { trip_id: id }, { tool, ...(phone ? { inline: [390, 420], full: [390, 844] } : { inline: [760, 420], full: [1280, 860] }) }]);
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).waitFor();
  if (full) { await f.getByRole('button', { name: 'Open planner' }).click(); await f.locator(tool ? '#body' : '#panes').waitFor(); }
  return [p, f];
}
const said = (p) => p.evaluate(() => window.__messages.map((m) => m.content[0].text));
const text = (loc) => loc.innerText().then((t) => t.replace(/\s+/g, ' ').trim());
const inView = async (p, loc) => { const b = await loc.boundingBox(), v = p.viewportSize(); return !!b && b.y >= 0 && b.y + Math.min(b.height, 40) <= v.height; };

const PARIS = { place: 'Paris', nights: 4, airport: 'CDG', lat: 48.8566, lon: 2.3522 };
const COLOGNE = { place: 'Cologne', nights: 0, airport: 'CGN', lat: 50.9375, lon: 6.9603 };
// Paris by own car: only what to see and where to stay is open
const paris = async (more = {}) => (await call('create_trip', { name: 'Paris', start: addDays(START, 20), adults: 2, stops: [COLOGNE, PARIS, COLOGNE], getting_there: 'car', ...more })).trip.id;

test('an answer far down a page never makes the whole planner scroll away', { skip }, async () => {
  const from = addDays(START, 60);
  await call('plan_new_trip', { reset: true, free_from: from, free_until: addDays(from, 60), min_nights: 8, max_nights: 10, adults: 2, home_airports: ['ORD'], compare: ['Mexico', 'Costa Rica', 'Jamaica'] });
  await call('show_answer', { key: 'new|take', answer: 'Costa Rica suits you best.' });
  for (const phone of [true, false]) {
    const [p, f] = await open(null, { phone, full: true, tool: 'plan_new_trip', args: {} });
    await f.getByRole('button', { name: /^(\d )?Where/ }).first().click();
    await f.getByRole('button', { name: /^Show all \d+/ }).click();
    await f.locator('.answer-reply').waitFor();
    await p.waitForTimeout(900);                                  // past the answer's entrance, which holds the label in place
    const high = await f.locator('html').evaluate((el) => [el.scrollHeight, el.clientHeight, document.querySelector('#body').scrollHeight]);
    assert.ok(high[2] > 2000, `a long page: ${high[2]} px`);
    assert.ok(high[0] <= high[1] + 1, `only the page scrolls, not the document: ${high[0]} px in ${high[1]}`);
    await p.close();
  }
});

test('an amount is read the way people type it', () => {
  const read = (t) => { const a = readAmount(t); return a && [a.value, a.currency || a.sign]; };
  for (const [t, v, c = null] of [['1,212.40', 1212.4], ['1.212,40', 1212.4], ['1 212', 1212], ['1\u202f212,50', 1212.5], ["1'240.50", 1240.5], ['1’240', 1240], ['1,240', 1240], ['3.000', 3000], ['1,240,500', 1240500], ['1,00,000', 100000],
    ['12,60', 12.6], ['1240.50', 1240.5], ['0.5', 0.5], ['0', 0], ['CA$1,180', 1180, 'CAD'], ['€780', 780, 'EUR'], ['780 €', 780, 'EUR'], ['CHF 3000', 3000, 'CHF'], ['Fr. 780.-', 780, 'CHF'], ['US$1298', 1298, 'USD'], ['JP¥4,940', 4940, 'JPY'], ['$45', 45, '$']]) assert.deepEqual(read(t), [v, c], t);
  for (const t of ['', 'free', '-5', '12 34', '1,2,3', '3k', '2 for 30', '1,240.5000', 'EUR 5 USD']) assert.equal(read(t), null, t);
});

test('a currency with three decimals: dinars are not read a thousand times too high', () => {
  const read = (t, c) => readAmount(t, c)?.value ?? null;
  for (const [t, c, v] of [['35.000 JOD', null, 35], ['KWD 12.500', null, 12.5], ['35.000', 'JOD', 35], ['1,234.500', 'BHD', 1234.5], ['1 234,500', 'TND', 1234.5], ['1200', 'JOD', 1200], ['1,240.50', 'OMR', 1240.5], ['1,234,567', 'LYD', 1234567],
    // the same digits elsewhere, and Iraq's dinar, which is counted in thousands
    ['35.000', 'EUR', 35000], ['35.000 EUR', 'JOD', 35000], ['25,000', 'IQD', 25000], ['1,200', 'JPY', 1200]]) assert.equal(read(t, c), v, `${t} ${c}`);
  for (const c of ['JOD', 'TND']) assert.equal(read('1,200', c), null, `${c}: 1200 or 1.2 is asked again, not guessed`);
  assert.deepEqual([typedAmount(12.345, 'KWD'), typedAmount(12.345, 'EUR'), typedAmount(35, 'JOD'), typedAmount(null, 'JOD')], ['12.345', '12.35', '35', '']);
  assert.equal(read(typedAmount(12.345, 'KWD'), 'KWD'), 12.345, 'what a form shows is read back as it was');
});

test('a price paid typed as money is saved as typed; one that cannot be read says so and keeps the form', { skip }, async () => {
  const id = await paris(), key = (await view(id)).stays[0].key;
  await call('choose_stay', { trip_id: id, stay_key: key, name: 'Hotel A', price: 900, currency: 'CHF', booked: true });
  const [p, f] = await open(id, { full: true });
  await f.locator('.row.stop', { hasText: 'Paris' }).click();
  const form = f.locator('.stay .bform'), price = form.getByLabel('Price paid');
  const type = async (t) => { await f.locator('.stay .booking-info button').click(); await price.fill(t); await form.getByRole('button', { name: 'Save details' }).click(); };
  const now = async () => { const c = (await view(id)).stays[0].chosen; return [c.price, c.currency]; };
  for (const [t, want] of [["1'240.50", [1240.5, 'CHF']], ['1,298', [1298, 'CHF']], ['€780', [780, 'EUR']]]) { await type(t); await form.waitFor({ state: 'detached' }); assert.deepEqual(await now(), want, t); }
  await type('about 800');
  assert.equal(await text(form.locator('.field-err')), "This amount can't be read. Type it like 1240.50.");
  assert.equal(await price.inputValue(), 'about 800', 'what was typed stays');
  assert.deepEqual(await now(), [780, 'EUR']);
  await price.fill('$800');
  assert.equal(await form.locator('.field-err').count(), 0, 'typing takes the message away');
  await form.getByRole('button', { name: 'Save details' }).click();
  assert.match(await text(form.locator('.field-err')), /^Which currency is "\$"\?/);
  await form.getByLabel('Currency').fill('usd');
  await form.getByRole('button', { name: 'Save details' }).click();
  await form.waitFor({ state: 'detached' });
  assert.deepEqual(await now(), [800, 'USD']);
  // Prices in dong or rupiah run into the millions; for more than can be saved the form says the limit, not that "something" does not fit
  await type('VND 3,500,000');
  await form.waitFor({ state: 'detached' });
  assert.deepEqual(await now(), [3500000, 'VND']);
  await type('VND 3,500,000,000');
  assert.equal(await text(form.locator('.field-err')), 'Amounts up to 1,000,000,000 can be saved. Type this one in another currency, such as USD or EUR.');
  await price.fill('€120');
  await form.getByRole('button', { name: 'Save details' }).click();
  await form.waitFor({ state: 'detached' });
  assert.deepEqual(await now(), [120, 'EUR']);
  // The trip's budget reads the same way, and never clears itself over a sign
  await toTrip(f);
  await f.locator('#budget-open').click();
  const goal = async (t) => { await f.locator('#budget-set').click(); await f.locator('.target input').fill(t); await f.locator('.target').getByRole('button', { name: 'Save' }).click(); };
  await goal('CHF 3000');
  await f.locator('.target').waitFor({ state: 'detached' });
  let b = (await view(id)).budget.target; assert.deepEqual([b.amount, b.currency], [3000, 'CHF']);
  await goal('lots');
  await f.locator('.target .field-err').waitFor();
  await f.locator('.target input').fill("3'500");
  await f.locator('.target').getByRole('button', { name: 'Save' }).click();
  await f.locator('.target').waitFor({ state: 'detached' });
  b = (await view(id)).budget.target; assert.deepEqual([b.amount, b.currency], [3500, 'CHF']);
  // And so does an activity
  await f.locator('#act-add').click();
  const act = f.locator('.acts-block .bform');
  await act.getByLabel('What').fill('Louvre'); await act.getByLabel('Price, everyone').fill('1,240');
  await act.getByRole('button', { name: 'Save activity' }).click();
  await act.waitFor({ state: 'detached' });
  assert.equal((await view(id)).outings[0].price, 1240);
  await p.close();
});

const AREAS = [{ name: 'Le Marais', why: 'Small shops and cafés, a short walk from the islands and the Pompidou, lively in the evening and quiet by midnight on most of its streets', lat: 48.859, lon: 2.3622 }, { name: 'Saint-Germain', why: 'Calm streets and good food', lat: 48.853, lon: 2.3338 }];
const HOTELS = [{ name: 'Hôtel A', price: 600, currency: 'EUR', score: 8.9, area: 'Le Marais', lat: 48.8601, lon: 2.3611 }, { name: 'Hôtel B', price: 640, currency: 'EUR', score: 8.4 }];

test('an area picked is followed by its own button for hotels there, on the card and at the stop', { skip }, async () => {
  for (const phone of [true, false]) for (const full of [false, true]) {
    const id = await paris(), key = (await view(id)).stays[0].key;
    await call('set_hotel_prefs', { trip_id: id, place: 'Paris', areas: AREAS });
    let [p, f] = await open(id, { phone });
    if (full) await f.locator('button.next').click();
    const box = full ? f.locator('.detail .areas') : f.locator('#see');
    if (full) await box.waitFor();
    assert.equal(await box.getByRole('button', { name: /^Find hotels/ }).count(), 0, 'not before one is picked');
    const why = box.locator('.see .why').first();
    assert.ok(await why.evaluate((e) => e.scrollHeight <= e.clientHeight + 1), 'the whole reason shows');
    await box.getByRole('button', { name: 'Stay in Le Marais' }).click();
    const find = box.getByRole('button', { name: 'Find hotels in Le Marais' });
    await find.waitFor();
    assert.equal(await text(box.locator('.see-head')), "You're staying in Le Marais Picked");
    const [a, b] = [await box.locator('.see-row').boundingBox(), await find.boundingBox()];
    assert.ok(b.y - (a.y + a.height) < 40, 'right under the areas');
    assert.equal(await f.getByRole('button', { name: 'Ask your assistant for hotels' }).count(), 0, 'and nowhere else');
    await find.click();
    await box.getByRole('button', { name: 'Looking for hotels in Le Marais…' }).waitFor();
    assert.match((await said(p)).at(-1), /^Where should I stay in Le Marais, Paris/);
    await p.close();
    await call('save_stay_options', { trip_id: id, stay_key: key, options: HOTELS });
    [p, f] = await open(id, { phone });
    await f.locator('button.next').click();
    await f.locator('.stay-opt').first().waitFor();
    assert.doesNotMatch(await text(f.locator('.detail .stay')), /come next/);
    await p.close();
  }
});

const PORTUGAL = [{ place: 'Lisbon', nights: 4, airport: 'LIS', lat: 38.72, lon: -9.14 }, { place: 'Porto', nights: 3, airport: 'OPO', lat: 41.15, lon: -8.61 }];
test('hotels booked first: what to see stays the next step, the same on the card, beside the ring, on the stop and in the toast', { skip }, async () => {
  const v = await call('create_trip', { name: 'Portugal', start: addDays(START, 40), adults: 2, stops: PORTUGAL }), id = v.trip.id;
  for (const st of v.stays) await call('choose_stay', { trip_id: id, stay_key: st.key, name: `Hotel ${st.place}`, price: 600, currency: 'EUR', booked: true });
  for (const phone of [true, false]) {
    const [p, f] = await open(id, { phone });
    assert.match(await text(f.locator('.next')), /Find what to see in Lisbon$/);
    await f.getByRole('button', { name: 'Open planner' }).click();
    const line = f.locator('#next-line');
    assert.equal(await text(line), '3 to settle Next: Find what to see in Lisbon');
    assert.equal(await f.locator('.pct').textContent(), '40%');
    assert.deepEqual(await f.locator('.pchip').allInnerTexts().then((l) => l.map((t) => t.replace(/\s+/g, ''))), ['0/1', '2/2', '0/2']);
    await line.click();
    assert.equal(await f.locator('.detail h2').textContent(), 'Lisbon');
    assert.match(await text(f.locator('.guide')), /Next up .*Find what to see in Lisbon/, 'also on the stop itself');
    await p.close();
  }
  await call('save_transport_options', { trip_id: id, leg_key: v.legs[0].key, options: [{ mode: 'train', operator: 'CP', depart: '09:00', arrive: '12:00', price: 30, currency: 'EUR' }] });
  const [p, f] = await open(id, { full: true });
  await f.locator('.row.leg').click();
  await f.locator('.ride').getByRole('button', { name: 'Choose' }).click();
  assert.equal(await text(f.locator('.toast .small')), 'Next: Find what to see in Lisbon');
  await toTrip(f);
  await f.locator('#budget-open').click();
  assert.deepEqual(await f.locator('#todo h3').allTextContents(), ['Still to settle', 'Still to book']);
  await p.close();
});

test('after a route is set the toast names the first thing on the list', { skip }, async () => {
  const id = (await call('create_trip', { name: 'Portugal by train', start: addDays(START, 40), adults: 2, stops: PORTUGAL })).trip.id;
  await call('suggest_routes', { trip_id: id, options: [{ name: 'South first', stops: PORTUGAL }, { name: 'Coast', stops: [PORTUGAL[0], { place: 'Nazaré', nights: 1, airport: 'LIS', lat: 39.6, lon: -9.07 }, { ...PORTUGAL[1], nights: 2 }] }] });
  const [p, f] = await open(id, { full: true });
  await f.locator('#redo-open').click(); await f.locator('#redo-options').click();
  await f.locator('.route-opt').nth(1).click();
  await f.getByRole('button', { name: 'Use this route' }).click();
  await f.locator('.toast').waitFor();
  assert.equal(await text(f.locator('.toast .small')), 'Next: Find what to see in Lisbon');
  assert.match(await text(f.locator('#next-line')), /Next: Find what to see in Lisbon$/);
  await p.close();
});

test('a long trip name never runs under the line that says what comes next, and the line is read in full', { skip }, async () => {
  const id = (await call('create_trip', { name: 'Three weeks through Portugal, Madeira and the Azores', start: addDays(START, 40), adults: 2, home_airport: 'FRA', stops: PORTUGAL })).trip.id;
  for (const width of [1100, 1280, 1000, 390]) {
    const [p, f] = await open(id, { phone: width === 390, full: true });
    if (width !== 390) await p.evaluate((w) => { document.querySelector('#planner').style.width = `${w}px`; }, width);
    const line = f.locator('#next-line'), name = f.locator('#name');
    await line.waitFor();
    await p.waitForTimeout(400);
    const [a, b] = [await line.boundingBox(), await name.boundingBox()];
    if (b) assert.ok(a.x >= b.x + b.width || a.y >= b.y + b.height || a.y + a.height <= b.y, `${width}: ${JSON.stringify([a, b])}`);
    assert.match(await text(line), /^7 to settle.*Next: Choose flight: Frankfurt am Main → Lisbon$/);
    if (width === 390) assert.ok(await line.locator('.small').evaluate((e) => e.scrollHeight <= e.clientHeight + 1 && e.scrollWidth <= e.clientWidth + 1), 'read in full on a phone');
    await p.close();
  }
});

test('"Book the Louvre" shows the day the plan has it on, opens its ticket page, and the way back is a form with that day filled in', { skip }, async () => {
  const id = await paris();
  await call('save_local_picks', { place: 'Paris', picks: [{ name: 'Sainte-Chapelle', kind: 'other' }, { name: 'Le Marais', kind: 'shop' }, { name: 'Louvre Museum', kind: 'other', book_url: 'https://www.ticketlouvre.fr/', price_from: 22, currency: 'EUR' }].map((p) => ({ why: 'Worth it', source_url: 'https://example.com/paris', ...p })) });
  await call('plan_local_picks', { place: 'Paris', choices: ['Sainte-Chapelle', 'Le Marais', 'Louvre Museum'].map((name) => ({ name, status: 'keep' })) });
  await call('choose_stay', { trip_id: id, stay_key: (await view(id)).stays[0].key, name: 'Hôtel A', price: 600, currency: 'EUR', booked: true });
  const v = await view(id), x = v.stops[1], days = stopPlan(v, x).days, on = days.find((d) => Object.values(d.slots).flat().some((p) => p.name === 'Louvre Museum')).date;
  assert.notEqual(on, x.arrive);
  for (const phone of [true, false]) {
    const [p, f] = await open(id, { phone });
    assert.equal(await text(f.locator('.next .next-t')), `Next up · Paris · ${shortDay(on)} Book Louvre Museum`);
    await f.locator('.next').click();
    const form = f.locator('.acts-block .bform');
    await form.waitFor();
    assert.deepEqual(await p.evaluate(() => window.__links), ['https://www.ticketlouvre.fr/'], 'its ticket page');
    assert.equal(await form.getByLabel('Day').inputValue(), on);
    assert.equal(await form.getByLabel('What').inputValue(), 'Louvre Museum');
    assert.equal(await form.getByLabel('Price, everyone').inputValue(), '44', 'for both of them');
    await p.waitForTimeout(500);
    assert.ok(await inView(p, form), 'the form is on screen');
    assert.match(await text(f.locator('#todo')), new RegExp(`Book Louvre Museum Paris · ${shortDay(on)}`));
    assert.match(await text(f.locator('.kept-tours')), new RegExp(`Louvre Museum Paris · ${shortDay(on)} · from €22 each`));
    if (!phone) {
      await form.getByLabel('Booked already').check();
      await form.getByRole('button', { name: 'Save activity' }).click();
      await f.locator('[data-act="Paris|Louvre Museum"]', { hasText: 'Booked' }).waitFor();
      assert.equal(await f.locator('#todo').count(), 0, 'nothing left to book');
      assert.equal((await view(id)).outings[0].date, on);
    } else {
      // Left open, it waits on this trip and on no other
      const other = (await call('create_trip', { name: 'Portugal later', start: addDays(START, 40), adults: 2, home_airport: 'FRA', stops: PORTUGAL })).trip.id;
      const bookings = async (name) => {
        await f.locator('#tabs').getByRole('button', { name: 'Planner' }).click();
        await f.getByRole('menuitem', { name: new RegExp(`^${name}`) }).first().click();
        await f.locator('.bar-title', { hasText: name }).waitFor();
        await f.locator('#budget-open').click();
      };
      await bookings('Portugal later');
      await f.locator('#act-add').waitFor();
      assert.equal(await f.locator('.acts-block .bform').count(), 0, 'the Louvre is no ticket of the trip to Portugal');
      await bookings('Paris');
      assert.equal(await form.getByLabel('What').inputValue(), 'Louvre Museum');
      await call('delete_trip', { trip_id: other });
    }
    await p.close();
  }
});

test('the step "where to stay" lands on that section, and the hotel chosen there has its buttons and its booking right under it', { skip }, async () => {
  const id = await paris();
  await call('save_local_picks', { place: 'Paris', picks: ['Sainte-Chapelle', 'Le Marais', 'Louvre', 'Montmartre', 'Orsay', 'Latin Quarter'].map((name) => ({ name, kind: 'other', why: 'Worth it', source_url: 'https://example.com/paris' })) });
  await call('plan_local_picks', { place: 'Paris', choices: [{ name: 'Louvre', status: 'keep' }] });
  const key = (await view(id)).stays[0].key;
  await call('show_answer', { key: `${id}|stay|${key}`, answer: `Le Marais suits you. ${'It is close to most of what you want to see, and quiet at night. '.repeat(12)}` });
  for (const phone of [true, false]) {
    await call('choose_stay', { trip_id: id, stay_key: key, name: 'Hôtel Caron', price: 640, currency: 'EUR', link: 'https://www.booking.com/hotel/fr/caron.html', note: 'free cancellation until 1 May' });
    const [p, f] = await open(id, { phone });
    await f.locator('.next', { hasText: 'Book your place to stay in Paris' }).click();
    const stay = f.locator('.detail .stay');
    await stay.locator('h3:focus').waitFor();
    await p.waitForTimeout(300);
    const top = async (l) => (await l.boundingBox()).y;
    assert.ok(await top(stay) >= 0 && await top(stay) < 330, `the section is at the top of the screen: ${await top(stay)}`);
    // The hotel, then its buttons, on one screen; how to look for a hotel is put away while there is one
    const card = await stay.locator('.stay-ticket').boundingBox(), buttons = await stay.getByRole('button', { name: 'Mark booked' }).boundingBox();
    assert.ok(buttons.y - (card.y + card.height) < 40, 'the buttons are right under the hotel');
    assert.equal(await stay.locator('.hprefs').count(), 0);
    assert.equal(await stay.getByRole('button', { name: 'Ask your assistant where to stay' }).count(), 0);
    assert.ok(await top(stay.locator('.answer')) > buttons.y, 'the answer comes after');
    // Booked: the form opens under the buttons, in view; the number goes beside what the note already said
    await stay.getByRole('button', { name: 'Mark booked' }).click();
    const form = stay.locator('.bform');
    await form.waitFor();
    assert.ok(await inView(p, form), 'the form is on screen');
    await form.getByLabel('Confirmation number').fill('4471.220.918');
    await form.getByRole('button', { name: 'Save details' }).click();
    await stay.locator('.booking-info').waitFor();
    assert.equal((await view(id)).stays[0].chosen.note, 'Confirmation 4471.220.918, free cancellation until 1 May');
    assert.equal(await text(stay.locator('.booking-info')), 'Confirmation 4471.220.918 · paid €640 Edit');
    assert.match(await text(stay.locator('.stay-ticket')), /free cancellation until 1 May/);
    assert.doesNotMatch(await text(stay.locator('.stay-ticket')), /4471/, 'the number is said once');
    // Another hotel: asked first, as it is booked
    await stay.getByRole('button', { name: 'Choose another hotel' }).click();
    const ask = f.locator('.dlg');
    assert.match(await text(ask), /It is marked booked\. Its confirmation number and the price you paid go too\. This does not cancel the booking itself\./);
    await ask.getByRole('button', { name: 'Keep' }).click();
    await ask.waitFor({ state: 'detached' });
    assert.equal((await view(id)).stays[0].chosen.name, 'Hôtel Caron');
    await stay.getByRole('button', { name: 'Choose another hotel' }).click();
    await ask.getByRole('button', { name: 'Take it off' }).click();
    await stay.locator('.hprefs').waitFor();
    assert.equal((await view(id)).stays[0].chosen, null);
    await p.close();
  }
});

test('a place of their own is settled as it is: nothing booked, no number or price missing, no hotel wishes', { skip }, async () => {
  const id = await paris();
  const key = (await view(id)).stays[0].key;
  // A hotel somebody booked, known by its name alone, is none: its price is still to come
  await call('choose_stay', { trip_id: id, stay_key: key, name: 'Hotel Sacher', booked: true });
  assert.equal((await view(id)).budget.unpriced, 1);
  const r = await client.callTool({ name: 'choose_stay', arguments: { trip_id: id, stay_key: key, name: "At Claire and Tom's", booked: true, source: 'Own place' } });
  assert.doesNotMatch(r.content[0].text, /no price/i);
  const [p, f] = await open(id, { full: true });
  await f.locator('.row.stop', { hasText: 'Paris' }).click();
  const stay = f.locator('.detail .stay'), said = await text(stay);
  assert.match(said, /^Where to stay Settled .*At Claire and Tom's Change Find a hotel instead Add a price or confirmation number$/);
  await toTrip(f);
  await f.locator('#budget-open').click();
  assert.match(await text(f.locator('.detail')), /At Claire and Tom's, Paris [A-Z][a-z]{2} \d+ [A-Z][a-z]{2} · Settled/);
  assert.doesNotMatch(await text(f.locator('.detail')), /no price|has no price/);
  await toTrip(f);
  await f.locator('.row.stop', { hasText: 'Paris' }).click();
  // Change asks for another name and keeps the place until there is one; the hotel search has its own button
  await stay.getByRole('button', { name: 'Change' }).click();
  const name = stay.getByLabel('Where are you staying?');
  assert.deepEqual(await name.evaluate((el) => [el.value, document.activeElement === el]), ["At Claire and Tom's", true]);
  await stay.getByRole('button', { name: 'Cancel' }).click();
  assert.match(await text(stay), /At Claire and Tom's Change/);
  await stay.getByRole('button', { name: 'Change' }).click();
  await name.fill("Aunt Yuki's flat");
  await name.press('Enter');
  await f.locator('.stay-ticket', { hasText: "Aunt Yuki's flat" }).waitFor();
  assert.deepEqual((({ name, booked, source }) => ({ name, booked, source }))((await view(id)).stays[0].chosen), { name: "Aunt Yuki's flat", booked: true, source: 'Own place' });
  // With a priced pick beside it, nothing is booked yet: friends are no booking without a price
  const flat = { trip_id: id, name: "Aunt Yuki's flat", booked: true, source: 'Own place', note: 'Key with the neighbour' };
  await call('save_activity', { trip_id: id, place: 'Paris', name: 'Seine cruise', price: 40, currency: 'EUR' });
  await call('choose_stay', { ...flat, stay_key: key });
  await stay.getByRole('button', { name: 'Find a hotel instead' }).waitFor();
  await p.close();
  // On new dates it is theirs still: one tap keeps it, with its note, and there is no hotel to call
  await call('update_trip', { trip_id: id, start: addDays(START, 27) });
  const [q, g] = await open(id, { full: true }), row = g.locator('.ch-row'), at = g.locator('.detail .stay');
  assert.match(await text(g.locator('.changes')), /^1 change to sort Your dates moved, so this was saved for the old ones\. Aunt Yuki's flat, Paris Saved for .* · now .* Keep it for /);
  await g.locator('.row.stop', { hasText: 'Paris' }).click();
  assert.match(await text(at), /Aunt Yuki's flat was saved for .*, before the dates moved\. Choose a place for the new dates\. Remove it/);
  await toTrip(g);
  await row.getByRole('button', { name: /^Keep it for/ }).click();
  await row.waitFor({ state: 'detached' });
  await g.locator('.row.stop', { hasText: 'Paris' }).click();
  await at.locator('.pill.done', { hasText: 'Settled' }).waitFor();
  assert.deepEqual((({ name, booked, source, note }) => ({ name, booked, source, note }))((await view(id)).stays[0].chosen), { name: flat.name, booked: true, source: 'Own place', note: flat.note });
  await toTrip(g);
  await g.locator('#budget-open').click();
  assert.match(await text(g.locator('.budget-head')), /€40 €20 per person · nothing booked yet/);
  await toTrip(g);
  await g.locator('.row.stop', { hasText: 'Paris' }).click();
  await at.getByRole('button', { name: 'Find a hotel instead' }).click();
  await at.getByRole('button', { name: 'I have a place' }).waitFor();
  await q.close();
});

test('a confirmation number is told from the rest of a note', () => {
  assert.deepEqual(['Confirmation 4471.220.918, free cancellation until 6 Mar', 'Booking reference 12GO-77', 'free cancellation until 6 Mar', '', null].map((n) => [refOf(n), noteRest(n)]),
    [['4471.220.918', 'free cancellation until 6 Mar'], ['12GO-77', null], [null, 'free cancellation until 6 Mar'], [null, null], [null, null]]);
  assert.equal(withRef('On the canal, free cancellation until 21 May', 'AB 12', 160), 'Confirmation AB 12, On the canal, free cancellation until 21 May');
  assert.equal(withRef('Confirmation old, breakfast', 'new', 160), 'Confirmation new, breakfast');
  // Two rooms, two numbers: read back as typed, however often they are saved
  const two = withRef('Confirmation 4417720391, free cancellation until 1 Mar', '4417720391, 4417720392', 160);
  assert.deepEqual([refOf(two), noteRest(two), withRef(two, refOf(two), 160)], ['4417720391 + 4417720392', 'free cancellation until 1 Mar', two]);
  // Saved with a comma, by hand or by Claude: both are shown, and saved once
  const listed = 'Booking reference ABC123, DEF456, 2 rooms, free cancellation until 1 Mar';
  assert.deepEqual([refOf(listed), noteRest(listed)], ['ABC123 + DEF456', '2 rooms, free cancellation until 1 Mar']);
  assert.equal(withRef(listed, 'ABC123, DEF456', 160), 'Confirmation ABC123 + DEF456, 2 rooms, free cancellation until 1 Mar');
  // However it is worded
  for (const n of ['Confirmation: ABC123', 'Confirmation number ABC123', 'confirmation code: ABC123', 'Booking reference: ABC123', 'Booking number #ABC123', 'Reservation code ABC123', 'PNR ABC123']) assert.equal(refOf(`${n}, breakfast`), 'ABC123', n);
  const single = ['4417, 14:30', '4417-20-391, 2027-03-01', '4417, breakfast', 'XK7P2Q, LH772', 'XK7P2Q, 2 rooms', '4417720391, 015112345678', '4417720391, room214', '4417720391, PIN1234', '4417720391, 80331'];
  assert.deepEqual(single.map((x) => refOf(`Confirmation ${x}`)), single.map((x) => x.split(', ')[0]), 'a time, a date, a word, a flight, a phone number, a room or a postcode are no second number');
  assert.deepEqual(single.map((x) => noteRest(`Confirmation ${x}`)), single.map((x) => x.split(', ')[1]), 'and they stay in the note');
  assert.equal(withRef('x'.repeat(160), 'new', 120).length, 120, 'never longer than a note may be');
});

// Two become one: flights, a hotel and a train saved for two
test('someone drops out: a price keeps the number it was found for, and the trip says once which to check', { skip }, async () => {
  const id = (await call('create_trip', { name: 'Portugal', start: addDays(START, 20), adults: 2, home_airport: 'ORD', stops: PORTUGAL })).trip.id;
  const v = await view(id), out = v.legs.find((l) => l.kind === 'out').key, hop = v.legs.find((l) => l.kind === 'transfer' || l.mode === 'train').key;
  await call('choose_flight', { trip_id: id, leg_key: out, summary: 'TAP TP 220, 18:05 ORD → 07:55 LIS (+1)', price: 1180, currency: 'USD', source: 'Kiwi.com' });
  await call('choose_stay', { trip_id: id, stay_key: v.stays[0].key, name: 'Casa Amora', price: 420, currency: 'USD' });
  await call('save_transport_options', { trip_id: id, leg_key: hop, options: [{ mode: 'train', operator: 'CP', depart: '09:39', arrive: '12:58', price: 35, currency: 'USD' }] });
  await call('choose_transport', { trip_id: id, leg_key: hop, option: 0 });
  for (const phone of [false, true]) {
    await call('update_trip', { trip_id: id, adults: 2 });
    const [p, f] = await open(id, { phone, full: true });
    await f.locator('#trip-menu').click();
    await f.getByRole('menuitem', { name: 'Rename and details…' }).click();
    await f.locator('#ed-adults').fill('1');
    await f.getByRole('button', { name: 'Save', exact: true }).click();
    const toast = f.locator('.toast');
    await toast.waitFor();
    assert.equal(await text(toast), 'Now 1 traveller 2 prices are for 2 travellers See');
    await toast.getByRole('button', { name: 'See' }).click();
    const note = f.locator('.budget-head .note.party');
    await note.waitFor();
    assert.equal(await text(note), '2 prices are for 2 travellers; the trip has 1. Check them before you book.');
    assert.match(await text(f.locator('.bline', { hasText: 'Casa Amora' })), /Chosen · price for 2/);
    assert.doesNotMatch(await text(f.locator('.bline.done', { hasText: 'Lisbon → Porto' })), /price for/, 'the train is counted for one now');
    // The flight still says it is for two, with one tap to have it checked for one
    await f.locator('.bline', { hasText: 'ORD → LIS' }).click();
    await f.locator('.ticket').first().waitFor();
    assert.match(await text(f.locator('.ticket').first()), /US\$1,180 for 2/);
    assert.match(await text(f.locator('.fare-age')), /^This price is for 2 travellers; the trip has 1\. Check it before you book\. Check the price again$/);
    await f.getByRole('button', { name: 'Check the price again' }).click();
    await p.waitForFunction(() => window.__messages.length);
    assert.match((await said(p)).at(-1), /I saved this flight: TAP.*US\$1,180 for 2 travellers on Kiwi\.com\. Now we are 1 adult: tell me first what it costs today for everyone\./);
    await p.close();
  }
  // Booked, it is a booking for two: nothing to check before booking, but with the airline
  await call('mark_leg', { trip_id: id, leg_key: out, booked: true });
  const [p, f] = await open(id, { full: true });
  await f.locator('.rl-leg').first().click();
  assert.equal(await text(f.locator('.note.party')), 'Saved for 2 travellers; the trip has 1. Check with the airline whether the booking has to change.');
  await p.close();
  // Three of them now: what two of them pay is no share of what each one will
  await call('update_trip', { trip_id: id, adults: 3 });
  const [q, g] = await open(id, { full: true });
  assert.doesNotMatch(await text(g.locator('#budget-open')) + await text(g.locator('#status')), /each/);
  await g.locator('#budget-open').click();
  assert.match(await text(g.locator('.budget-head')), /US\$1,\d{3} US\$1,180 booked/);
  assert.doesNotMatch(await text(g.locator('.budget-head')), /per person/);
  await q.close();
});

test('a trip priced in several currencies shows one sum, what each pays for, and never a final "left" while one has no rate', { skip }, async () => {
  const id = await paris({ name: 'Around the Andes', budget: 16000, budget_currency: 'AUD' }), key = (await view(id)).stays[0].key;
  await call('choose_stay', { trip_id: id, stay_key: key, name: 'Casa', price: 2952, currency: 'PEN' });
  for (const [name, price, currency] of [['Uyuni salt flats', 3690, 'BOB'], ['Atacama stars', 590000, 'CLP'], ['Tango show', 937150, 'ARS'], ['Machu Picchu', 2856, 'USD'], ['Sydney airport hotel', 270, 'AUD']]) await call('save_activity', { trip_id: id, place: 'Paris', name, price, currency });
  const sum = (await view(id)).budget.sum;
  assert.ok(sum.total > 6000 && sum.total < 10000 && !sum.uncounted, `every one of them has a rate: ${JSON.stringify(sum)}`);
  const say = (n) => `A$${n.toLocaleString('en-GB')}`;
  let [p, f] = await open(id, { full: true });
  assert.match(await text(f.locator('#status')), new RegExp(`About ${say(sum.total).replace('$', '\\$')} so far · ${say(sum.perPerson).replace('$', '\\$')} each`));
  assert.equal(await text(f.locator('#budget-open .small')), `About ${say(sum.total)} · ${say(sum.perPerson)} each`);
  await f.locator('#budget-open').click();
  assert.equal(await text(f.locator('.bmix')), `About ${say(sum.total)}`);
  assert.equal(await f.locator('.btotals.mixed .small').count(), 6);
  assert.match(await text(f.locator('.budget-head')), new RegExp(`About ${say(16000 - sum.total).replace('$', '\\$')} left of your A\\$16,000 budget`));
  await p.close();
  await call('save_activity', { trip_id: id, place: 'Paris', name: 'Havana jazz', price: 9000, currency: 'CUP' });
  [p, f] = await open(id, { full: true });
  await f.locator('#budget-open').click();
  assert.match(await text(f.locator('.bmix')), /^About A\$[\d,]+ \+ CUP\s?9,000$/);
  const head = await text(f.locator('.budget-head'));
  assert.match(head, /At least A\$[\d,]+ of your A\$16,000 budget is spent, and CUP\s?9,000 on top/);
  assert.doesNotMatch(head, / left of your/);
  await p.close();
});

test('an airport is named only at the stops a flight of the trip uses', { skip }, async () => {
  const VEGAS = { place: 'Las Vegas', nights: 2, airport: 'LAS', lat: 36.17, lon: -115.14 }, ZION = { place: 'Zion National Park', nights: 2, airport: 'SGU', lat: 37.3, lon: -113.03 };
  const id = (await call('create_trip', { name: 'Desert loop', start: addDays(START, 20), adults: 2, home_airport: 'ORD', getting_there: 'fly', getting_around: 'car', stops: [VEGAS, ZION, { ...VEGAS, nights: 1 }] })).trip.id;
  const [p, f] = await open(id, { full: true });
  await f.locator('.row.stop', { hasText: 'Las Vegas' }).first().click();
  await f.locator('.detail h2', { hasText: 'Las Vegas' }).waitFor();
  assert.match(await text(f.locator('.detail')), /nearest airport LAS/);
  await toTrip(f);
  await f.locator('.row.stop', { hasText: 'Zion' }).click();
  await f.locator('.detail h2', { hasText: 'Zion' }).waitFor();
  assert.doesNotMatch(await text(f.locator('.detail')), /nearest airport/);
  await p.close();
});

test('a hotel on the card says what its price covers, a ring at 100% holds its number, and a date to sort is read in full', { skip }, async () => {
  const id = await paris({ name: 'Paris settled' }), v = await view(id), st = v.stays[0];
  await call('save_local_picks', { place: 'Paris', picks: [{ name: 'Louvre Museum', kind: 'view', why: 'x', source_url: 'https://www.louvre.fr', lat: 48.8606, lon: 2.3376 }] });
  await call('plan_local_picks', { trip_id: id, place: 'Paris', choices: [{ name: 'Louvre Museum', status: 'keep' }] });
  await call('save_stay_options', { trip_id: id, stay_key: st.key, options: [{ name: 'Hôtel Caron', price: 640, currency: 'EUR', score: 8.6, lat: 48.8559, lon: 2.3585 }, { name: 'Hôtel Jeanne d\'Arc', price: 720, currency: 'EUR', score: 8.9, lat: 48.855, lon: 2.362 }] });
  let [p, f] = await open(id);
  assert.match(await text(f.locator('.see', { hasText: 'Hôtel Caron' })), /€640 for 4 nights · rated\s8\.6/);
  await p.close();
  await call('choose_stay', { trip_id: id, stay_key: st.key, name: 'Hôtel Caron', price: 640, currency: 'EUR' });
  for (const phone of [false, true]) {
    [p, f] = await open(id, { phone, full: true });
    const ring = await f.locator('.pring').evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el.querySelector('.pct')); const t = r.getBoundingClientRect(), b = el.getBoundingClientRect(), half = b.width / 2 - 4; return { text: el.textContent, corner: Math.hypot(t.width / 2, 4), half }; });
    assert.equal(ring.text, '100%');
    assert.ok(ring.corner <= ring.half - 1, `the number stays inside the ring: ${JSON.stringify(ring)}`);
    await p.close();
  }
  // The dates move: the row is about the new one
  await call('update_trip', { trip_id: id, start: addDays(v.trip.start, 3) });
  p = await browser.newPage({ viewport: { width: 820, height: 1180 } });
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, a]) => window.startHost(u, a, 'light', { inline: [760, 420], full: [820, 1180] }), [srv.url, { trip_id: id }]);
  f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).click();
  const sub = f.locator('.ch-main .small').first();
  await sub.waitFor();
  assert.match(await text(sub), /^Saved for .* · now /);
  assert.ok(await sub.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1), 'nothing of it is cut off');
  await p.close();
});

test('a trip that is over is a keepsake: nothing to settle, no questions, no new route', { skip }, async () => {
  const today = new Date().toISOString().slice(0, 10);
  const id = (await call('create_trip', { name: 'Portugal last week', start: addDays(today, -9), adults: 2, home_airport: 'FRA', stops: PORTUGAL })).trip.id;
  for (const phone of [true, false]) {
    const [p, f] = await open(id, { phone });
    assert.match(await text(f.locator('.next')), /Nothing left to settle/);
    await f.getByRole('button', { name: 'Open planner' }).click();
    await f.locator('.row.leg').first().waitFor({ state: 'attached' });
    for (const gone of ['.pring', '.plabel', '.pchip', '.fill-all', '.fill-go', '.taste', '#redo-open', '.row.leg .state', '.up-badge', '.guide']) assert.equal(await f.locator(gone).filter({ visible: true }).count(), 0, gone);
    await f.locator('.row.stop').first().click();
    await f.locator('.detail #page-t', { hasText: PORTUGAL[0].place }).waitFor();
    assert.equal(await f.locator('.detail .stay').count(), 0, 'no hotel to look for, as none was saved');
    assert.equal(await f.getByRole('button', { name: /Find hotels|I have a place/ }).count(), 0);
    await toTrip(f);
    await f.locator('.trip-menu > button').last().click();
    assert.equal(await f.getByText('Redo route planning').count(), 0);
    await p.close();
  }
  // On its last day it is still under way: the flight home comes next
  const last = (await call('create_trip', { name: 'Portugal until today', start: addDays(today, -7), adults: 2, home_airport: 'FRA', stops: PORTUGAL })).trip.id;
  const [p, f] = await open(last);
  assert.match(await text(f.locator('.next')), /Choose flight: Porto → Frankfurt/);
  // and nothing that is over is still to pick, on the bookings screen or in the line read out for the header
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#budget-open').click();
  assert.match(await text(f.locator('.budget-head')), /Not in the total yet: 1 flight to pick\./);
  const chips = await f.locator('.pchip').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label').replace(/\..*/, '')));
  assert.deepEqual(chips.slice(0, 2), ['Flights chosen: 1 of 2', 'Train chosen: 1 of 1']);
  assert.match(await f.locator('#status').textContent(), /^1 of 2 flights chosen · 1 of 1 train chosen/);
  await p.close();
});

test('only a bus was found where the map drew a train: the leg, the step, the toast and the header all speak of a bus', { skip }, async () => {
  const stops = [{ place: 'Lyon', airport: 'LYS', lat: 45.764, lon: 4.8357, nights: 2 }, { place: 'Annecy', airport: 'GVA', lat: 45.8992, lon: 6.1294, nights: 3 }, { place: 'Geneva', airport: 'GVA', lat: 46.2044, lon: 6.1432, nights: 2 }];
  const t = await call('create_trip', { name: 'Around the lake', start: addDays(START, 20), adults: 2, stops }), leg = t.legs.find((l) => l.toName === 'Geneva'), id = t.trip.id;
  assert.equal(leg.mode, 'train');
  await call('save_transport_options', { trip_id: id, leg_key: leg.key, options: [{ mode: 'bus', operator: 'Transalis T72', depart: '10:00', arrive: '11:15', price: 12, currency: 'CHF', per_person: true }] });
  const [p, f] = await open(id, { full: true });
  await f.locator(`button[data-leg="${leg.key}"]`).getByText('Bus to Geneva').waitFor();
  await f.locator(`button[data-leg="${leg.key}"]`).click();
  await f.getByRole('button', { name: 'Choose', exact: true }).click();
  await f.locator('.toast', { hasText: 'Bus chosen: Annecy → Geneva' }).waitFor();
  await f.getByRole('button', { name: 'Mark booked' }).click();
  await f.locator('.toast', { hasText: 'Bus booked: Annecy → Geneva' }).waitFor();
  assert.match(await text(f.locator('.leg-hero')), /Bus · /);
  assert.equal(await f.locator('.pchip[aria-label^="Trains and buses chosen"]').count(), 1, 'a train and a bus, no ship');
  assert.equal(await f.locator('.pchip[aria-label^="Trains and buses chosen"] .lucide-ship').count(), 0);
  await p.close();
});

test('a booking site\'s button promises what its link does: the route on Omio, only the front page of Ferryhopper', { skip }, async () => {
  const stops = [{ place: 'Rome', airport: 'FCO', lat: 41.9028, lon: 12.4964, nights: 2 }, { place: 'Naples', airport: 'NAP', lat: 40.8518, lon: 14.2681, nights: 2 }, { place: 'Capri', airport: 'NAP', lat: 40.5507, lon: 14.2426, nights: 2, island: true }];
  const t = await call('create_trip', { name: 'Down to Capri', start: addDays(START, 40), adults: 2, stops }), at = (to) => t.legs.find((l) => l.toName === to);
  assert.equal(at('Capri').mode, 'ferry');
  const [p, f] = await open(t.trip.id, { full: true });
  await f.locator(`button[data-leg="${at('Naples').key}"]`).click();
  await f.getByRole('button', { name: 'This route on Omio' }).waitFor();
  await toTrip(f);
  await f.locator(`button[data-leg="${at('Capri').key}"]`).click();
  await f.getByRole('button', { name: 'Open Ferryhopper' }).waitFor();
  assert.equal(await f.getByRole('button', { name: /^Search Ferryhopper/ }).count(), 0, 'its link has no ports and no day in it');
  await p.close();
});

test('an island whose airport is across the water: the flight says that a ferry comes after it, and one before the way home', { skip }, async () => {
  const stops = [{ place: 'Capri', airport: 'NAP', lat: 40.5507, lon: 14.2426, nights: 3, island: true }];
  const t = await call('create_trip', { name: 'A few days on Capri', start: addDays(START, 40), adults: 2, home_airport: 'MUC', stops }), [out, home] = [t.legs[0], t.legs.at(-1)];
  const [p, f] = await open(t.trip.id, { full: true });
  await f.locator(`button[data-leg="${out.key}"]`).getByText('Then ferry to Capri').waitFor();
  await f.locator(`button[data-leg="${home.key}"]`).getByText('Ferry to NAP first').waitFor();
  await f.locator(`button[data-leg="${out.key}"]`).click();
  await f.getByText('Capri is across the water from Naples (NAP): the ferry, 38 km, after the flight. Look up the last one of the day: a late landing can miss it.').waitFor();
  await p.close();
});
