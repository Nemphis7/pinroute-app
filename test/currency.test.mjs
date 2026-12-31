// A traveller who doesn't pay in euros: fares are told in their own currency, and the trip budget counts in it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, START } from './helpers.mjs';
import { dealRatio, dealPPeur } from '../src/discover.mjs';
import { tripBudget } from '../src/budget.mjs';
const Y = new Date().getUTCFullYear() + 1; // next year: always ahead of the server's clock

let srv, client;
before(async () => { srv = await startServer(undefined, { FLIGHT_PROVIDER: '' }); client = await connect(srv.url); });
after(async () => { await client?.close(); srv?.server.close(); });
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };

test('fares saved in pounds are told in pounds, not euros', async () => {
  await call('plan_new_trip', { way: 'where', country: 'Spain', free_from: Y + '-07-17', free_until: Y + '-08-01', min_nights: 7, max_nights: 7, adults: 4, home_airports: ['MAN'] });
  const r = await call('save_flight_deals', { country: 'Spain', deals: [{ from: 'MAN', to: 'PMI', depart: Y + '-07-19', return: Y + '-07-26', price: 589, currency: 'GBP', adults: 4, airline: 'Jet2', stops: 0, source: 'kiwi' }] });
  assert.match(r.content[0].text, /£147 pp \(£589 for 4\)/);
  assert.doesNotMatch(r.content[0].text, /€147/);
});

test('a fare in another currency is rated and ordered against euros roughly', () => {
  const gbp = { price: 142, adults: 1, currency: 'GBP', km: 1500 }, eur = { price: 118, adults: 1, currency: 'EUR', km: 1500 };
  assert.ok(dealRatio(gbp) > dealRatio(eur), '£142 is more than €118');
  assert.ok(dealPPeur(gbp) > dealPPeur(eur));
  assert.equal(dealRatio({ price: 100, adults: 1, currency: 'XYZ', km: 1500 }), null, 'an unknown currency is not rated');
});

test('the trip budget counts in its own currency', async () => {
  const t = (await call('create_trip', { name: 'Ireland', start: '2027-05-13', adults: 2, home_airport: 'ORD', budget: 9000, budget_currency: 'usd',
    stops: [{ place: 'Dublin', nights: 3, airport: 'DUB', lat: 53.35, lon: -6.26 }, { place: 'Galway', nights: 3, airport: 'SNN', lat: 53.27, lon: -9.06 }] })).structuredContent;
  const id = t.trip.id;
  const r = await call('save_activity', { trip_id: id, place: 'Dublin', name: 'Guinness Storehouse', date: '2027-05-14', price: 3000, currency: 'USD' });
  assert.match(r.content[0].text, /Budget USD 9,000: USD 6,000 left/);
  assert.equal(r.structuredContent.budget.target.currency, 'USD');
  assert.equal(r.structuredContent.budget.target.left, 6000);
  // A new amount keeps the budget's currency; a currency alone changes it
  const u = await call('update_trip', { trip_id: id, budget: 5000 });
  assert.match(u.content[0].text, /USD 2,000 left/);
  const g = await call('update_trip', { trip_id: id, budget_currency: 'gbp' });
  assert.equal(g.structuredContent.budget.target.currency, 'GBP');
  assert.equal(g.structuredContent.budget.target.left, 2690, 'USD 3,000 counts as about GBP 2,310');
  assert.match(g.content[0].text, /about GBP 2,690 left/);
});

test('a trip with no budget offers the currency most of it is priced in, euros on a tie', () => {
  const leg = (c, p) => ({ key: c + p, mode: 'road', fromName: 'A', toName: 'B', chosen: { price: p, currency: c } });
  assert.equal(tripBudget({ legs: [leg('USD', 10), leg('USD', 20), leg('EUR', 5)] }).currency, 'USD');
  assert.equal(tripBudget({ legs: [leg('USD', 10), leg('EUR', 5)] }).currency, 'EUR');
  assert.equal(tripBudget({}).currency, 'EUR');
});

test('the new-trip budget is in the currency of the country the traveller flies from, or the one they name', async () => {
  const { draftCurrency, budgetEur, rankDests } = await import('../src/discover.mjs');
  const { airport } = await import('../src/geo.mjs');
  assert.equal(draftCurrency({}, 'United States'), 'USD');
  assert.equal(draftCurrency({}, 'United Kingdom'), 'GBP');
  assert.equal(draftCurrency({}, 'Germany'), 'EUR');
  assert.equal(draftCurrency({ budgetCurrency: 'CHF' }, 'Germany'), 'CHF', 'a named currency wins');
  assert.ok(Math.abs(budgetEur({ budget: 1000, budgetCurrency: 'GBP' }) - 1195) < 1, 'at the rate in data/rates.json');
  // 6,000 of a small currency is a tiny budget, 6,000 euros is not: the ranking sees the difference
  const draft = { from: '2027-03-01', until: '2027-03-22', minNights: 9, maxNights: 12, adults: 2, regions: [], interests: [] };
  const jp = airport('NRT'), score = (d) => rankDests(d, jp).find((r) => r.d.name === 'Thailand').score;
  assert.ok(score({ ...draft, budget: 6000, budgetCurrency: 'JPY' }) < score({ ...draft, budget: 6000, budgetCurrency: 'EUR' }));
  const r = await call('plan_new_trip', { way: 'where', free_from: Y + '-03-01', free_until: Y + '-03-22', min_nights: 9, max_nights: 12, adults: 2, home_airports: ['JFK'], budget: 5000 });
  assert.equal(r.structuredContent.draft.budgetCurrency, 'USD');
  assert.match(r.content[0].text, /budget \$5,000|budget US\$5,000/);
  const r2 = await call('plan_new_trip', { budget: 5000, budget_currency: 'cad' });
  assert.equal(r2.structuredContent.draft.budgetCurrency, 'CAD');
});

test('a saved budget keeps its currency: old rows stay euros, the pin survives a new home, unpriced currencies give no verdict', async () => {
  const { draftCurrency, budgetEur } = await import('../src/discover.mjs');
  assert.equal(draftCurrency({ budget: 4000 }, 'Japan'), 'EUR', 'a budget saved before currencies existed was in euros');
  assert.equal(budgetEur({ budget: 500000, budgetCurrency: 'IRR' }, 'Germany'), 0, 'not priced: no verdict');
  assert.ok(budgetEur({ budget: 500000, budgetCurrency: 'ISK' }, 'Germany') > 1000, 'a currency with a rate is counted');
  assert.equal(budgetEur({ budget: 500000, budgetCurrency: 'XYZ' }, 'Germany'), 0);
  for (const c of ['CUP', 'MMK', 'MWK']) assert.equal(budgetEur({ budget: 500000, budgetCurrency: c }, 'Germany'), 0, `${c}: the official rate is far from what a visitor pays, so it is not counted`);
  const a = await call('plan_new_trip', { reset: true, way: 'where', free_from: Y + '-03-01', free_until: Y + '-03-22', min_nights: 9, max_nights: 12, adults: 2, home_airports: ['NRT'], budget: 600000 });
  assert.equal(a.structuredContent.draft.budgetCurrency, 'JPY');
  const b = await call('plan_new_trip', { home_airports: ['FRA'] });
  assert.equal(b.structuredContent.draft.budgetCurrency, 'JPY', 'a new first airport does not change the budget\'s currency');
});

test('ordinary prices in rupiah, dong and won are taken as they are, and the budget counts them', async () => {
  const v = (await call('create_trip', { name: 'Vietnam and Bali', start: START, adults: 2, children: [8], home_airport: 'FRA', budget: 4000, budget_currency: 'EUR', stops: [
    { place: 'Hanoi', nights: 3, airport: 'HAN', lat: 21.03, lon: 105.85 }, { place: 'Sapa', nights: 2, airport: 'HAN', lat: 22.336, lon: 103.844 }, { place: 'Ubud', nights: 4, airport: 'DPS', lat: -8.507, lon: 115.263 }] })).structuredContent;
  const trip_id = v.trip.id, stay = (place) => v.stays.find((x) => x.place === place).key, leg = (to) => v.legs.find((l) => l.toName === to).key;
  await call('choose_stay', { trip_id, stay_key: stay('Ubud'), name: 'Ubud Villa', price: 4500000, currency: 'IDR' });
  await call('save_stay_options', { trip_id, stay_key: stay('Hanoi'), options: [{ name: 'Old Quarter Hotel', price: 3600000, currency: 'VND' }] });
  await call('save_transport_options', { trip_id, leg_key: leg('Sapa'), options: [{ mode: 'bus', operator: 'Sapa Express', price: 350000, currency: 'VND' }] });
  await call('mark_leg', { trip_id, leg_key: leg('Sapa'), booked: true, price: 1050000, currency: 'VND' });
  await call('choose_flight', { trip_id, leg_key: leg('Ubud'), summary: 'VN 641, 10:00', price: 9800000, currency: 'IDR' });
  const b = (await call('save_activity', { trip_id, place: 'Hanoi', name: 'Ha Long Bay day cruise', price: 2400000, currency: 'VND' })).structuredContent.budget;
  assert.deepEqual(Object.fromEntries(b.totals.map((t) => [t.currency, t.total])), { IDR: 14300000, VND: 3450000 });
  assert.equal(b.target.uncounted, undefined, 'both have a rate');
  assert.ok(b.target.left > 2900 && b.target.left < 3400, `about €840 spent, not ${4000 - b.target.left}`);
  await call('save_local_picks', { place: 'Hanoi', picks: [{ name: 'Water puppets', kind: 'activity', why: 'An hour by the lake.', source_url: 'https://example.com/a', price_from: 150000, currency: 'VND' }] });
  const fare = (await call('save_flight_deals', { country: 'Vietnam', deals: [{ from: 'ICN', to: 'HAN', depart: START, return: addDays(START, 10), price: 3300000, currency: 'KRW', adults: 3, airline: 'Korean Air', source: 'Kiwi.com' }] })).content[0].text;
  assert.match(fare, /₩1,100,000 pp \(₩3,300,000 for 3\)/);
  const own = (await call('add_booked_flight', { out: { from: 'SGN', to: 'DPS', date: START }, back: { from: 'DPS', to: 'SGN', date: addDays(START, 6) }, adults: 2, price: 14500000, currency: 'VND' })).structuredContent;
  assert.equal(own.budget.totals[0].total, 14500000);
  // No price field of any tool is left with a limit made for euros (find_activities asks for one in euros a person)
  const low = (await client.listTools()).tools.flatMap((t) => { const out = [], walk = (x, at) => { for (const [k, y] of Object.entries(x?.properties || {})) { if (/price/.test(k) && y.maximum < 1e9) out.push(`${t.name}.${at}${k}`); walk(y, `${at}${k}.`); walk(y.items, `${at}${k}.`); } }; walk(t.inputSchema, ''); return out; });
  assert.deepEqual(low, ['find_activities.max_price']);
  // As many of the highest prices as a trip holds still add up exactly
  const most = tripBudget({ adults: 3, target: 4000, targetCurrency: 'EUR', outings: Array.from({ length: 100 }, (_, i) => ({ key: `a${i}`, place: 'Hanoi', name: `Tour ${i}`, price: 1e9 - 1, currency: 'VND', booked: true })) });
  assert.deepEqual([most.totals[0].total, most.totals[0].toPay, Number.isSafeInteger(most.target.left)], [1e11 - 100, 0, true]);
});
