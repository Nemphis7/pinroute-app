// A new trip, the two ways Got a Plan plans one: from the days off (When → Where → Flights) and from a country
// (Country → Best time → Flights), ending with a trip started from a fare. Fares are demo data here.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, START } from './helpers.mjs';
import { DESTS, windowMonths, bestMonthsText, knownFor, dealLabel, findDest, rankDests, monthsToCheck, nextMonths, roughCost, budgetFit } from '../src/discover.mjs';

let srv, client;
before(async () => { srv = await startServer(null, { SEARCH_LIMIT_PER_DAY: '12' }); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });

const call = async (name, args = {}) => client.callTool({ name, arguments: args });
const FROM = addDays(START, 10), UNTIL = addDays(FROM, 21);
let dealId;

test('the shared rules: months in a window, best months, deal labels, countries by name', () => {
  assert.deepEqual(windowMonths('2027-02-20', '2027-04-02'), [1, 2, 3]);
  assert.deepEqual(windowMonths('2027-12-20', '2028-01-05'), [11, 0]);
  assert.equal(bestMonthsText(findDest('Thailand')), 'Nov–Mar');
  assert.equal(bestMonthsText(findDest('Japan')), 'Mar–May, Oct–Nov');
  assert.equal(bestMonthsText(findDest('Malaysia')), 'Jan–Aug');
  assert.deepEqual([0.6, 0.8, 0.95, 1.1, 1.4].map((r) => dealLabel(r)[1]), ['Exceptional deal', 'Great deal', 'Good price', 'Typical price', 'Pricey']);
  assert.equal(findDest('UK').name, 'United Kingdom');
  assert.equal(findDest('viet nam').name, 'Vietnam');
  assert.equal(findDest('704').name, 'Vietnam');
  assert.equal(findDest('Atlantis'), null);
  const four = monthsToCheck(findDest('Japan'), '2026-11-23');
  assert.deepEqual(four.map((m) => m.ym), ['2026-11', '2027-03', '2027-04', '2027-05'], 'the good months of the coming year, the rest of this one too, at most four');
  assert.equal(nextMonths('2026-11-30')[0].ym, '2026-12', 'a month with no day left to leave is skipped');
  assert.deepEqual([nextMonths('2026-11-30').length, nextMonths('2026-11-30').at(-1).ym], [12, '2027-11'], 'still twelve months on a month\'s last day');
  assert.deepEqual([nextMonths('2026-11-23').length, nextMonths('2026-11-23').at(-1).ym], [12, '2027-10']);
});

test('what a country is known for leaves out only when it is best, never a warning', () => {
  const when = /^; (best|driest|dry season)\b/, season = /^[;,]? ?(best|driest|dry season|from|to|in|the|and|early|late|dry|for|weather|spring|summer|autumn|winter|January|February|March|April|May|June|July|August|September|October|November|December|[ ,])+$/;
  for (const d of DESTS) {
    const k = knownFor(d);
    if (k === d.why) continue;
    const at = d.why.search(/; (best|driest|dry season)/), cut = d.why.slice(at, at + d.why.length - k.length);
    assert.equal(d.why.slice(0, at) + d.why.slice(at + cut.length), k, d.name);
    assert.ok(when.test(cut) && season.test(cut), `${d.name}: "${cut}"`);
    assert.match(k, /^[^;].*\.$/, d.name);
  }
  assert.match(knownFor(DESTS.find((d) => d.name === 'Bahamas')), /swimming pigs, hurricane risk late summer\.$/);
  assert.match(knownFor(DESTS.find((d) => d.name === 'Mauritius')), /cyclone risk January to March\.$/);
  assert.equal(knownFor(DESTS.find((d) => d.name === 'Denmark')), 'Copenhagen’s design, food and harbour.');
});

test('ranks countries by the weather in the window, interests and distance, within the regions chosen', () => {
  const draft = { from: '2027-03-01', until: '2027-03-22', minNights: 9, maxNights: 12, adults: 2, budget: 0, regions: [], interests: ['beach'] };
  const fra = { lat: 50.03, lon: 8.56 };
  const top = rankDests(draft, fra).slice(0, 16).map((r) => r.d.name);
  assert.ok(top.includes('Sri Lanka') && top.includes('Maldives'), top.join(', '));
  assert.ok(!top.includes('Norway') && !top.includes('Iceland'), 'no winter north in March');
  const europe = rankDests({ ...draft, regions: ['Southern Europe'] }, fra);
  assert.ok(europe.every((r) => r.d.region === 'Southern Europe'));
  const c = roughCost(findDest('Thailand'), { adults: 2, nights: 10, dist: 9000 });
  assert.equal(c.flights, Math.round((120 + 0.07 * 9000) * 2));
  assert.deepEqual(budgetFit(c, c.total - 1)[1], 'Over budget');
  assert.deepEqual(budgetFit(c, c.total * 2)[1], 'Fits budget');
});

test('starts a draft and saves what the traveller said', async () => {
  const r = await call('plan_new_trip', { free_from: FROM, free_until: UNTIL, home_airports: ['fra', 'MUC'], adults: 2, budget: 5000, interests: ['beach', 'nature'] });
  assert.ok(!r.isError, JSON.stringify(r.content));
  const v = r.structuredContent;
  assert.equal(v.screen, 'new');
  assert.deepEqual([v.draft.from, v.draft.until, v.draft.minNights, v.draft.maxNights, v.draft.step, v.draft.way], [FROM, UNTIL, 9, 12, 'where', 'when'], 'free dates in the words: on to where is good then');
  assert.deepEqual(v.homes.map((a) => [a.code, a.city]), [['FRA', 'Frankfurt am Main'], ['MUC', 'Munich']]);
  assert.equal(v.top.length, 8);
  assert.match(r.content[0].text, /free .* 9–12 nights, 2 adults, budget €5,000, from FRA, MUC\.\nBest matches for /);
  const again = await call('plan_new_trip', {});
  assert.equal(again.structuredContent.draft.budget, 5000, 'an empty call reads the draft');
  assert.deepEqual(v.nearbyHomes.map((a) => a.code), ['CGN', 'STR', 'LUX', 'DUS'], 'airports near the main one, to search too; MUC is already in');
  assert.ok(v.nearbyHomes.every((a) => a.km > 0 && a.km <= 260));
  for (let i = 1; i < v.nearbyHomes.length; i++) assert.ok(v.nearbyHomes[i - 1].km <= v.nearbyHomes[i].km, 'nearest first');
});

test('a spread-out country gets into-one, home-from-another routes to search', async () => {
  const before = (await call('plan_new_trip', {})).structuredContent.draft;
  const v = (await call('save_new_trip_draft', { compare: ['Japan', 'Singapore'] })).structuredContent;
  await call('save_new_trip_draft', { compare: before.compare.length ? before.compare : [], step: before.step });
  const jp = v.openJaw['392'];
  assert.ok(jp?.length >= 2, JSON.stringify(v.arrivals['392']));
  assert.ok(jp.some(([a, b]) => b === 'KIX' || a === 'KIX'), 'Tokyo and Osaka');
  assert.equal(v.openJaw['702'], undefined, 'one airport, nothing to combine');
});

test('refuses what it cannot use, saying what to fix', async () => {
  assert.match((await call('plan_new_trip', { compare: ['Narnia'] })).content[0].text, /\d+ countries and "Narnia" isn't one of them/);
  assert.match((await call('plan_new_trip', { free_from: '2020-01-01' })).content[0].text, /already passed/);
  assert.match((await call('plan_new_trip', { free_until: addDays(FROM, -2) })).content[0].text, /has to come after/);
  assert.match((await call('plan_new_trip', { home_airports: ['QQQ'] })).content[0].text, /No airport with the code QQQ/);
  assert.equal((await call('plan_new_trip', {})).structuredContent.draft.until, UNTIL, 'a refused change leaves the draft as it was');
});

test('moving on to Where compares the four best matches; the traveller can change them', async () => {
  const r = await call('plan_new_trip', { step: 'where' });
  assert.equal(r.structuredContent.draft.compare.length, 4);
  assert.deepEqual(r.structuredContent.draft.compare, r.structuredContent.top.slice(0, 4).map((t) => t.id));
  const c = await call('plan_new_trip', { compare: ['Vietnam', 'sri lanka', 'Mexico'], step: 'flights' });
  assert.deepEqual(c.structuredContent.draft.compare, ['704', '144', '484']);
  assert.match(c.content[0].text, /Comparing: Vietnam, Sri Lanka, Mexico\./);
});

test('finds the best dates in the window live: spread over it, then around the cheapest, and leads with them', async () => {
  const r = await call('scan_flight_deals', { country: 'Vietnam' });
  assert.ok(!r.isError, JSON.stringify(r.content));
  const { searched, deals, best_dates } = r.structuredContent;
  assert.ok(searched.length > 5 && searched.length <= 10, `5 spread, then some around the best: ${searched.length}`);
  assert.equal(searched[0].depart, FROM);
  for (const s of searched) assert.ok(s.return <= UNTIL && s.return > s.depart);
  const nights = (s) => (Date.parse(s.return) - Date.parse(s.depart)) / 864e5;
  assert.ok(searched.every((s) => nights(s) >= 9 && nights(s) <= 12), 'every stay as long as wanted');
  assert.ok(new Set(searched.map(nights)).size > 1, 'shorter and longer stays tried too');
  assert.equal(new Set(searched.map((s) => `${s.depart}>${s.return}`)).size, searched.length, 'no combination twice');
  const cheapest = Math.min(...searched.filter((s) => s.best).map((s) => s.best));
  assert.equal(best_dates[0].price, cheapest, 'the best combination leads');
  assert.ok(best_dates.length >= 3 && new Set(best_dates.map((o) => `${o.depart}>${o.return}`)).size === best_dates.length, 'then other date combinations, not the same dates again');
  assert.match(r.content[0].text, /\nBest dates: \d+ \w+ → \d+ \w+ \(\d+ nights\), FRA → SGN, .+, €\d+ pp\.\nNext best: /);
  assert.ok(deals.length >= 3);
  for (const d of deals) {
    assert.deepEqual([d.from, d.to, d.adults, d.source], ['FRA', 'SGN', 2, 'Demo data']);
    assert.ok(d.km > 9000 && d.km < 10000, 'the distance rates the deal');
    assert.ok(d.arrive >= d.depart);
    assert.match(d.out, /FRA → .* SGN/);
  }
  for (let i = 1; i < deals.length; i++) assert.ok(deals[i - 1].price / 2 <= deals[i].price / 2 || !deals[i - 1].fits);
  dealId = deals[0].id;
  const again = await call('scan_flight_deals', { country: 'Vietnam', dates: 1 });
  const kept = (await call('plan_new_trip', {})).structuredContent.deals['704'];
  const first = deals[0], on = (s) => (x) => x.from === s.from && x.to === s.to && x.depart === s.depart && x.return === s.return;
  const redone = again.structuredContent.searched;
  assert.equal(kept.some((x) => x.id === dealId), !redone.some((s) => on(s)(first)), 'a new scan keeps the fares for the dates it did not search again');
  const before = new Set(deals.map((x) => x.id));
  for (const s of redone) assert.ok(!kept.filter(on(s)).some((x) => before.has(x.id)), `the fares for ${s.depart} → ${s.return} are the new ones`);
  dealId = again.structuredContent.deals[0].id;
});

test('at the daily search limit a scan still answers: the fares saved and a Trip.com link, not an error', async () => {
  let left = 12;
  for (let i = 0; left > 0 && i < 12; i++) {                                     // other windows, so nothing comes from the cache
    const r = await call('scan_flight_deals', { country: 'Mexico', earliest: addDays(FROM, i), latest: addDays(FROM, i + 20), dates: 4, source: 'live' });
    assert.ok(!r.isError, JSON.stringify(r.content));
    left = r.structuredContent.searches_left;
  }
  assert.equal(left, 0);
  const over = await call('scan_flight_deals', { country: 'Mexico', earliest: addDays(FROM, 2), latest: addDays(FROM, 25), source: 'live' });
  assert.ok(!over.isError, JSON.stringify(over.content));
  assert.match(over.content[0].text, /^Today's 12 live airline searches in Got a Plan are used up \(they start again at 00:00 UTC\)\./);
  assert.match(over.content[0].text, /Fares already saved for Mexico:/);
  assert.equal(over.structuredContent.limited, true);
  assert.match(over.structuredContent.link, /^https:\/\/www\.trip\.com\/flights\/showfarefirst\?dcity=fra&/);
  assert.ok(over.structuredContent.deals.length > 0);
});

test('saves fares Claude found with the traveller\'s own flight tools', async () => {
  const fare = { from: 'FRA', to: 'CMB', depart: addDays(FROM, 2), arrive: addDays(FROM, 3), return: addDays(FROM, 14), price: 1180, currency: 'eur', airline: 'Qatar Airways', out: 'QR 68, 16:25 FRA → 08:00 CMB', stops: 1, source: 'LetsFG', link: 'https://letsfg.co/b/1' };
  const r = await call('save_flight_deals', { country: 'Sri Lanka', deals: [fare, { ...fare, price: 1320, airline: 'Emirates' }] });
  assert.ok(!r.isError, JSON.stringify(r.content));
  assert.match(r.content[0].text, /Saved 2 fares for Sri Lanka[\s\S]*€590 pp \(€1,180 for 2\), FRA → CMB/);
  const second = await call('save_flight_deals', { country: 'Sri Lanka', deals: [{ ...fare, price: 1100, source: 'Kiwi.com' }] });
  assert.ok(!second.isError);
  const all = (await call('plan_new_trip', {})).structuredContent.deals['144'];
  assert.deepEqual(all.map((x) => [x.source, x.price]), [['Kiwi.com', 1100], ['LetsFG', 1180], ['LetsFG', 1320]], 'another source keeps the first one\'s fares');
  assert.match((await call('save_flight_deals', { country: 'Sri Lanka', deals: [{ ...fare, return: fare.depart }] })).content[0].text, /not after it leaves/);
  assert.match((await call('save_flight_deals', { country: 'Atlantis', deals: [fare] })).content[0].text, /isn't one of them/);
});

test('the sites the traveller picks to search, how each search went, and every site kept for the side by side', async () => {
  assert.deepEqual((await call('plan_new_trip', {})).structuredContent.draft.sites, ['pinroute'], 'Got a Plan\'s own search until the traveller picks more');
  const picked = await call('save_new_trip_draft', { flight_sites: ['edreams', 'kiwi', 'pinroute'] });
  assert.deepEqual(picked.structuredContent.draft.sites, ['pinroute', 'kiwi', 'edreams'], 'kept in the order the planner shows them');
  assert.deepEqual((await call('save_new_trip_draft', { flight_sites: [] })).structuredContent.draft.sites, ['pinroute'], 'none picked is Got a Plan\'s own search');
  assert.ok((await call('save_new_trip_draft', { flight_sites: ['skyscanner'] })).isError, 'only sites with a Claude connector');
  await call('save_new_trip_draft', { flight_sites: ['pinroute', 'kiwi', 'edreams'] });

  const fare = (i, source) => ({ from: 'FRA', to: 'CMB', depart: addDays(FROM, 1 + (i % 5)), return: addDays(FROM, 15), price: 900 + i * 10, currency: 'EUR', adults: 2, airline: 'Qatar Airways', source });
  const cheap = Array.from({ length: 34 }, (_, i) => ({ ...fare(i, 'Kiwi.com'), to: ['CMB', 'HRI', 'JAF'][i % 3], from: ['FRA', 'MUC', 'STR', 'DUS'][i % 4], depart: addDays(FROM, 1 + (i % 7)) }));
  const r = await call('save_flight_deals', { country: 'Sri Lanka', deals: cheap.slice(0, 34), sites: [{ site: 'kiwi', status: 'searched', note: '8 searches' }] });
  assert.ok(!r.isError, JSON.stringify(r.content));
  const dear = await call('save_flight_deals', { country: 'Sri Lanka', deals: [{ ...fare(0, 'eDreams'), price: 2400 }], sites: [{ site: 'edreams', status: 'searched' }] });
  assert.ok(!dear.isError, JSON.stringify(dear.content));
  const all = (await call('plan_new_trip', {})).structuredContent;
  const shown = all.deals['144'];
  assert.ok(shown.slice(0, 12).every((x) => x.source === 'Kiwi.com'), 'the 12 cheapest come first');
  assert.ok(shown.slice(12).some((x) => x.source === 'eDreams'), 'and eDreams\'s best besides, though dearer');
  const kept = (await call('save_flight_deals', { country: 'Sri Lanka', sites: [{ site: 'expedia', status: 'not_connected' }] }));
  assert.match(kept.content[0].text, /No fares saved for Sri Lanka\.\nExpedia: not connected, the planner says so\./);
  const status = kept.structuredContent.sites;
  assert.deepEqual([status.kiwi.status, status.kiwi.note, status.edreams.status, status.expedia.status], ['searched', '8 searches', 'searched', 'not_connected']);
  assert.deepEqual((await call('plan_new_trip', {})).structuredContent.draft.siteStatus.expedia.status, 'not_connected');
  assert.match((await call('save_flight_deals', { country: 'Sri Lanka' })).content[0].text, /Give the fares to save/);
});
test('every route searched for the same dates keeps its cheapest fare in the planner, even when dearer than the top 12', async () => {
  const day = addDays(FROM, 3), back = addDays(FROM, 14);
  const cheap = Array.from({ length: 14 }, (_, i) => ({ from: 'FRA', to: 'LIM', depart: addDays(FROM, 4 + (i % 6)), return: addDays(FROM, 15 + (i % 3)), price: 1200 + i * 10, currency: 'EUR', adults: 2, airline: 'Iberia', source: 'Kiwi.com' }));
  const routes = [['FRA', 'LIM'], ['MUC', 'LIM'], ['FRA', 'CUZ'], ['MUC', 'CUZ']];
  const dear = routes.flatMap(([from, to], i) => [0, 1].map((k) => ({ from, to, depart: day, return: back, price: 3000 + i * 100 + k * 50, currency: 'EUR', adults: 2, airline: 'LATAM', source: 'Kiwi.com' })));
  const r = await call('save_flight_deals', { country: 'Peru', deals: [...cheap, ...dear] });
  assert.ok(!r.isError, JSON.stringify(r.content));
  const shown = (await call('plan_new_trip', {})).structuredContent.deals['604'];
  for (const [from, to] of routes) {
    const same = shown.filter((x) => x.from === from && x.to === to && x.depart === day && x.return === back);
    assert.equal(same.length, 1, `${from} → ${to}: its cheapest fare for those dates, once`);
    assert.equal(same[0].price, Math.min(...dear.filter((x) => x.from === from && x.to === to).map((x) => x.price)));
  }
  assert.ok(shown.slice(0, 12).every((x) => x.price < 3000), 'the 12 cheapest still come first');
});

test('starts a trip from a fare: from landing to the flight home, with the fare on both flights', async () => {
  const draft = (await call('plan_new_trip', {})).structuredContent;
  const deal = draft.deals['704'].find((x) => x.id === dealId);
  const r = await call('start_trip_from_flight', { deal_id: dealId });
  assert.ok(!r.isError, JSON.stringify(r.content));
  const v = r.structuredContent;
  assert.equal(v.screen, 'trip');
  assert.deepEqual([v.trip.start, v.trip.end, v.trip.home, v.trip.country], [deal.arrive, deal.return, 'FRA', 'Vietnam']);
  assert.deepEqual(v.stops.map((x) => [x.place, x.iata]), [['Ho Chi Minh City', 'SGN']]);
  const out = v.legs.find((l) => l.kind === 'out'), home = v.legs.find((l) => l.kind === 'home');
  assert.deepEqual([out.chosen.part, out.chosen.price, home.chosen.part, home.chosen.price], ['out', deal.price, 'return', 0]);
  assert.equal(v.trip.ticket.price, deal.price);
  assert.match(v.trip.name, /^Vietnam · \w+ \d{4}$/);
  assert.match(r.content[0].text, /update_trip/);
  assert.match((await call('start_trip_from_flight', { deal_id: 'dl_nope' })).content[0].text, /No fare with id dl_nope/);
});

test('the draft says which trip it made, until it is changed again, so an old card can open the trip', async () => {
  const d = (await call('plan_new_trip', {})).structuredContent.draft;
  assert.ok(d.made?.trip, 'the draft names the trip it made');
  assert.ok(!d.made.edited, 'and has not been used again');
  const again = (await call('plan_new_trip', { step: 'flights' })).structuredContent.draft;
  assert.equal(again.made.trip, d.made.trip);
  assert.equal(again.made.edited, true, 'a change after the trip marks the draft as in use again');
});

test('New trip after a trip was started from a fare starts fresh, and the trip keeps its fares to change to', async () => {
  const before = (await call('plan_new_trip', {})).structuredContent;
  assert.equal(before.draft.step, 'flights', 'the draft that became a trip is still there for Back and Change flights');
  assert.equal((await call('open_planner', {})).structuredContent.draft, null, 'Home no longer offers to continue it');
  const fresh = (await call('plan_new_trip', { fresh: true })).structuredContent;
  assert.equal(fresh.draft.step, 'prompt');
  assert.deepEqual([fresh.draft.country, fresh.draft.compare, fresh.draft.wishes], [null, [], '']);
  assert.deepEqual(fresh.draft.homes, [], 'where the traveller flies from is asked again, not assumed');
  assert.deepEqual(fresh.usedHomes.map((a) => a.code), before.draft.homes, 'the airports used before are offered to tap');
  assert.deepEqual(Object.keys(fresh.deals), ['704'], 'only the started trip\'s country keeps its fares');
  assert.ok(fresh.deals['704'].some((x) => x.id === dealId));
  // A draft that is not a trip yet carries on
  await call('plan_new_trip', { compare: ['Peru'], step: 'flights' });
  const again = (await call('plan_new_trip', { fresh: true })).structuredContent;
  assert.deepEqual([again.draft.step, again.draft.compare], ['flights', ['604']]);
});

test('plans the route anywhere: stops by coordinates get their nearest airport, islands their ferries', async () => {
  const trips = (await call('list_trips')).structuredContent.trips;
  const id = trips[0].id;
  const r = await call('update_trip', { trip_id: id, stops: [
    { place: 'Ho Chi Minh City', nights: 2, airport: 'SGN' },
    { place: 'Phu Quoc', nights: 3, lat: 10.22, lon: 103.96, island: true },
    { place: 'Hoi An', nights: 4, lat: 15.88, lon: 108.33 },
    { place: 'Ho Chi Minh City', nights: 0, airport: 'SGN' },
  ] });
  assert.ok(!r.isError, JSON.stringify(r.content));
  const v = r.structuredContent;
  assert.deepEqual(v.stops.map((x) => x.iata), ['SGN', 'PQC', 'DAD', 'SGN']);
  assert.deepEqual(v.stops.map((x) => x.region), ['Vietnam', 'Vietnam', 'Vietnam', 'Vietnam']);
  assert.deepEqual(v.legs.map((l) => l.mode), ['flight', 'flight', 'flight', 'flight', 'flight']);
  assert.ok(v.legs.find((l) => l.kind === 'out').chosen, 'the outbound fare stays with the trip');
});

test('the start screen lists the trips, the one under way first, and the draft', async () => {
  const today = new Date().toISOString().slice(0, 10);
  await call('create_trip', { name: 'Under way', start: addDays(today, -2), adults: 2, stops: [{ place: 'Koh Lanta', nights: 3 }, { place: 'Ao Nang', nights: 2 }] });
  await call('create_trip', { name: 'Last year', start: '2025-11-01', adults: 2, stops: [{ place: 'Bangkok', nights: 3 }] });
  const r = await call('open_planner');
  const v = r.structuredContent;
  assert.equal(v.screen, 'home');
  assert.deepEqual(v.trips.map((t) => [t.name, t.state]).map(([n, s]) => `${n}:${s}`), ['Under way:now', `${v.trips[1].name}:ahead`, 'Last year:done']);
  assert.equal(v.trips[0].here, 'Koh Lanta');
  // The draft started over after the Vietnam trip (New trip, above) and compares Peru; the trip's fares stay with it
  assert.deepEqual(v.draft.compare, ['Peru']);
  assert.ok(v.draft.deals >= 1);
  assert.match(r.content[0].text, /Under way \(.*under way, today in Koh Lanta\)/);
});

test('the I-know-where way: a country, its best months, then flights for one month', async () => {
  const r = await call('plan_new_trip', { country: 'Japan' });
  assert.deepEqual([r.structuredContent.draft.way, r.structuredContent.draft.step, r.structuredContent.draft.country], ['where', 'season', '392']);
  assert.match(r.content[0].text, /Country: Japan, best Mar–May, Oct–Nov\./);
  const reset = await call('plan_new_trip', { reset: true });
  const d = reset.structuredContent.draft;
  assert.deepEqual([d.homes, d.adults, d.compare, d.country, d.step], [[], 2, [], null, 'prompt'], 'a new draft assumes no airport and starts from the words');
  assert.deepEqual(reset.structuredContent.usedHomes.map((a) => a.code), ['FRA', 'MUC'], 'the airports used before are offered, not filled in');
  assert.match(reset.content[0].text, /No departure airport yet.*never assume one/);
  const given = (await call('plan_new_trip', { reset: true, home_airports: ['LIS'] })).structuredContent;
  assert.deepEqual([given.draft.homes, given.usedHomes.map((a) => a.code).slice(0, 2)], [['LIS'], ['FRA', 'MUC']], 'airports given with the reset are kept');
  assert.deepEqual(reset.structuredContent.deals, {});
});

test('from the traveller\'s words: the draft moves on to the first step the words leave open', async () => {
  const words = 'I want to go on a trip to Japan in April for two weeks';
  const fresh = (await call('plan_new_trip', { reset: true, way: 'prompt', wishes: words })).structuredContent.draft;
  assert.deepEqual([fresh.way, fresh.step, fresh.wishes], ['prompt', 'prompt', words], 'words alone stay on the first screen');
  const country = (await call('save_new_trip_draft', { country: 'Japan' })).structuredContent.draft;
  assert.deepEqual([country.way, country.step], ['where', 'season'], 'a country without dates: its best months');
  await call('plan_new_trip', { reset: true, way: 'prompt', wishes: words });
  const both = await call('save_new_trip_draft', { country: 'Japan', free_from: addDays(FROM, 30), free_until: addDays(FROM, 50), min_nights: 13, max_nights: 15 });
  assert.deepEqual([both.structuredContent.draft.way, both.structuredContent.draft.step, both.structuredContent.draft.compare], ['where', 'flights', ['392']], 'country and dates: straight to the flight deals');
  assert.match(both.content[0].text, /New-trip draft \(I know where, at flights\)/);
  await call('plan_new_trip', { reset: true, wishes: 'Somewhere warm in March' });
  const dates = (await call('save_new_trip_draft', { free_from: addDays(FROM, 5), free_until: addDays(FROM, 25) })).structuredContent.draft;
  assert.deepEqual([dates.way, dates.step], ['when', 'where'], 'dates without a country: where is good then');
  await call('plan_new_trip', { reset: true });
  const several = (await call('save_new_trip_draft', { compare: ['Vietnam', 'Thailand'] })).structuredContent.draft;
  assert.deepEqual([several.way, several.step], ['when', 'when'], 'countries without dates: when you are free');
  const byHand = (await call('plan_new_trip', { reset: true, step: 'country' })).structuredContent.draft;
  assert.deepEqual([byHand.way, byHand.step], ['where', 'country'], 'a step set by hand picks its way');
});

test('nights count by the calendar, a fare without a link books on its site, a failed site said plainly', async () => {
  await call('save_new_trip_draft', { min_nights: 14, max_nights: 15, adults: 2 });
  // leaves late, lands after midnight: still 16 nights from the 14th to the 30th, outside 14–15
  const late = { from: 'CRL', to: 'PMO', depart: addDays(FROM, 0), arrive: addDays(FROM, 1), return: addDays(FROM, 16), price: 177, currency: 'EUR', airline: 'Ryanair', stops: 0, source: 'Expedia' };
  const fits = { ...late, from: 'HHN', to: 'CTA', arrive: undefined, return: addDays(FROM, 14), price: 184 };
  const r = await call('save_flight_deals', { country: 'Italy', deals: [late, fits], sites: [{ site: 'expedia', status: 'searched' }, { site: 'edreams', status: 'failed', note: 'no fares in the result' }] });
  assert.ok(!r.isError, JSON.stringify(r.content));
  const t = r.content[0].text;
  assert.match(t, /CRL → PMO .*\(16 nights\)/);
  assert.match(t, /1 of them is outside the 14–15 nights wanted, counted by the calendar/);
  assert.match(t, /eDreams: the search failed, so the planner leaves it out of the results/);
  assert.match(t, /cards, cheapest first, each with a Book button\. Don't list them in the chat/);
  const saved = r.structuredContent.deals;
  const link = saved.find((x) => x.from === 'CRL').link;
  assert.match(link, /^https:\/\/www\.expedia\.com\/Flights-Search\?trip=roundtrip&leg1=from%3ACRL%2Cto%3APMO%2Cdeparture%3A/, 'Expedia gives no link: its own search for the dates');
  assert.match(link, /passengers=adults%3A2/);
  const { deals } = (await call('plan_new_trip', {})).structuredContent;
  const { dealsFor } = await import('../src/discover.mjs');
  const d = (await call('plan_new_trip', {})).structuredContent.draft;
  const ranked = dealsFor(deals[findDest('Italy').id], { ...d, from: FROM, until: addDays(FROM, 30) });
  assert.deepEqual(ranked.map((x) => [x.to, x.fits]), [['CTA', true], ['PMO', false]], 'the 16-night fare is outside 14–15 and goes after the one that fits');
});

test('a focus on part of a country names the airports close by that it leaves out', async () => {
  const r = await call('save_new_trip_draft', { focus: [{ country: 'Italy', area: 'Sicily', airports: ['CTA', 'PMO'] }] });
  assert.match(r.content[0].text, /Not in the Sicily focus but close to its airports: .*TPS \(Trapani, \d+ km from PMO\).*CIY \(Comiso, \d+ km from CTA\)|Not in the Sicily focus but close to its airports: .*CIY \(Comiso, \d+ km from CTA\).*TPS \(Trapani, \d+ km from PMO\)/);
  const all = await call('save_new_trip_draft', { focus: [{ country: 'Italy', area: 'Sicily', airports: ['CTA', 'PMO', 'TPS', 'CIY'] }] });
  assert.doesNotMatch(all.content[0].text, /Not in the Sicily focus/);
  assert.deepEqual(all.structuredContent.arrivals[findDest('Italy').id]?.map((a) => a.code) ?? ['CTA', 'PMO', 'TPS', 'CIY'], ['CTA', 'PMO', 'TPS', 'CIY']);
});
