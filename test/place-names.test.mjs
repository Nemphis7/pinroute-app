// Place names as travellers write them: with accents, apostrophes, brackets, "&", and in other scripts. What is saved
// for one such place must not land on another, and an answer asked for in the planner must reach its key.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer, connect, START, addDays } from './helpers.mjs';
import * as store from '../src/store.mjs';
import * as transport from '../src/transport.mjs';
import { photoKey } from '../src/photos.mjs';
import { routePlaces } from '../src/places.mjs';
import { airport, findAirports, resolvePlace, curatedPhoto, curatedPlaces, pickCountries, nameKey } from '../src/geo.mjs';
import { plainLetters } from '../src/letters.mjs';
import { tripEvents } from '../src/calendar.mjs';
import { findDest } from '../src/discover.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = (name, args = {}) => client.callTool({ name, arguments: args });
// The rows of picks as the database has them, and one put there as an earlier version of Got a Plan left it
const db = (fn) => { const d = new DatabaseSync(join(process.env.DATA_DIR, 'pinroute.db')); try { d.exec('PRAGMA busy_timeout = 3000'); return fn(d); } finally { d.close(); } };
const said = (list) => list.map((p) => `${p.name}${p.status ? ` ${p.status}` : ''}`);
const rows = (owner) => db((d) => d.prepare('SELECT place, data FROM picks WHERE owner = ? ORDER BY place').all(owner)).map((r) => `${r.place}: ${said(JSON.parse(r.data)).join(', ')}`);
const leftFrom = (owner, place, list, updated = '2026-12-01T00:00:00.000Z') => { store.getPicks(owner, place); db((d) => d.prepare('INSERT INTO picks (owner, place, data, updated) VALUES (?, ?, ?, ?)').run(owner, place, JSON.stringify(list), updated)); };

test('a place keeps the key it always had; a name with no Latin letter gets one of its own', () => {
  // Rows saved under these keys are found again: none of them may change without oldPlaceKey giving the one before. Those
  // with an ø, đ or ł did on 27 Dec 2026 ("troms", "a-nang", "odz"), so that Tromso is Tromsø
  const same = { 'Koh Phi Phi (Tonsai)': 'koh-phi-phi-tonsai', 'São Paulo': 'sao-paulo', 'Xi\'an': 'xi-an', 'Ao Nang & Railay': 'ao-nang-railay', 'Tromsø': 'tromso', 'Đà Nẵng': 'da-nang',
    'Łódź': 'lodz', 'Saint-Malo': 'saint-malo', 1770: '1770', 'Kyoto 京都': 'kyoto', '  Hoi An ': 'hoi-an', '': '' };
  for (const [name, key] of Object.entries(same)) assert.equal(store.placeKey(name), key, name);
  const own = ['京都', '東京', 'Αθήνα', 'Москва', '서울', 'กรุงเทพ', 'مراكش', 'Αθήνα 2'].map(store.placeKey);
  assert.deepEqual(own, ['京都', '東京', 'αθηνα', 'москва', '서울', 'กรุงเทพ', 'مراكش', 'αθηνα-2']);
  assert.equal(new Set(own).size, own.length);
  assert.equal(store.placeKey('ΑΘΉΝΑ'), store.placeKey('Αθήνα'), 'capitals and accents do not make another place');
  // Stops are told apart by the letters of every script, names in Latin letters just as picks are
  for (const [name, key] of Object.entries(same)) if (!/京/.test(name)) assert.equal(nameKey(name), key, name);
  assert.deepEqual(['札幌 (Hokkaido)', '小樽 (Hokkaido)', 'Москва (Russia)', 'Lānaʻi', 'Lana\'i', 'Lana’i'].map(nameKey), ['札幌-hokkaido', '小樽-hokkaido', 'москва-russia', 'lana-i', 'lana-i', 'lana-i']);
});

test('picks saved while all names in another script shared one row still show, and move into the place\'s own row', () => {
  const o = 'acct_old', names = (place) => store.getPicks(o, place).map((p) => `${p.name}${p.status ? ` ${p.status}` : ''}`);
  // The two shared rows as they were written: the empty key, and the digits of a name (a sign and digits still give them)
  store.mergePicks(o, '★', [{ name: 'Senso-ji' }, { name: 'Kinkaku-ji' }]);
  store.mergePicks(o, '23', [{ name: 'Meiji Jingu' }]);
  assert.deepEqual(names('東京'), ['Senso-ji', 'Kinkaku-ji']);
  assert.deepEqual(names('東京 23区'), ['Meiji Jingu']);
  assert.deepEqual(names('Kyoto'), [], 'a name in Latin letters never read them');
  // Keeping one there is saved for that place alone; new picks for another start from what it showed
  assert.deepEqual(store.choosePicks(o, '東京', [{ name: 'Senso-ji', status: 'keep' }]).missing, []);
  store.mergePicks(o, '京都', [{ name: 'Ryoan-ji' }]);
  assert.deepEqual(names('東京'), ['Senso-ji keep', 'Kinkaku-ji']);
  assert.deepEqual(names('京都'), ['Senso-ji', 'Kinkaku-ji', 'Ryoan-ji']);
  assert.deepEqual(names('大阪'), ['Senso-ji', 'Kinkaku-ji'], 'the old row itself is as it was');
  // A chat saved to the account brings its picks along; what the account showed there stays
  store.mergePicks('anon_chat', '大阪', [{ name: 'Dotonbori' }]);
  store.claimOwner('anon_chat', o);
  assert.deepEqual(names('大阪'), ['Senso-ji', 'Kinkaku-ji', 'Dotonbori']);
});

test('picks saved while a place\'s key was without its ø or đ still show, and move to its key with the next change', () => {
  const o = 'acct_letters', names = (place) => said(store.getPicks(o, place));
  leftFrom(o, 'troms', [{ name: 'Cable car', status: 'keep' }, { name: 'Polaria' }]);
  leftFrom(o, 'a-nang', [{ name: 'Marble Mountains' }]);
  assert.deepEqual(names('Tromsø'), ['Cable car keep', 'Polaria']);
  assert.deepEqual(rows(o), ['a-nang: Marble Mountains', 'troms: Cable car keep, Polaria'], 'reading moves nothing');
  // A choice and a new pick each move the list, and leave no second copy
  assert.deepEqual(store.choosePicks(o, 'Tromsø', [{ name: 'Polaria', status: 'skip' }]).missing, []);
  store.mergePicks(o, 'Đà Nẵng', [{ name: 'Dragon Bridge' }]);
  assert.deepEqual(rows(o), ['da-nang: Marble Mountains, Dragon Bridge', 'tromso: Cable car keep, Polaria skip']);
  for (const [plain, name] of [['Tromso', 'Tromsø'], ['Da Nang', 'Đà Nẵng']]) assert.deepEqual(names(plain), names(name), `${plain} is ${name}`);
  assert.equal(store.deleteOwner(o).picks, 2);
});

test('picks saved for one place under both of its names are one list, and what the traveller chose stays', () => {
  const o = 'acct_both', names = (place) => said(store.getPicks(o, place));
  // Claude had written "Tromso", whose picks never showed at the stop; then "Tromsø", where the traveller chose
  leftFrom(o, 'tromso', [{ name: 'Cable car', why: 'The view' }, { name: 'Polaria', status: 'keep' }], '2026-12-01T00:00:00.000Z');
  leftFrom(o, 'troms', [{ name: 'Cable car', why: 'Go at dusk', status: 'keep' }, { name: 'Polaria', status: 'skip' }, { name: 'Whale watching' }], '2026-12-02T00:00:00.000Z');
  assert.deepEqual(names('Tromsø'), ['Cable car keep', 'Polaria skip', 'Whale watching'], 'the later row counts');
  assert.equal(store.getPicks(o, 'Tromsø')[0].why, 'Go at dusk');
  store.mergePicks(o, 'Tromsø', [{ name: 'Fjord cruise' }]);
  assert.deepEqual(rows(o), ['tromso: Cable car keep, Polaria skip, Whale watching, Fjord cruise']);
  // The other way round: picks saved again later, with nothing chosen, take no choice away
  leftFrom(o, 'odz', [{ name: 'Manufaktura', status: 'keep' }], '2026-12-01T00:00:00.000Z');
  leftFrom(o, 'lodz', [{ name: 'Manufaktura', why: 'The old mills' }, { name: 'Księży Młyn' }], '2026-12-02T00:00:00.000Z');
  assert.deepEqual(names('Łódź'), ['Manufaktura keep', 'Księży Młyn']);
  assert.equal(store.getPicks(o, 'Łódź')[0].why, 'The old mills');
  // A chat saved to the account brings a row under the other key: both show, whichever side has which
  leftFrom('anon_letters', 'troms', [{ name: 'Arctic Cathedral', status: 'keep' }]);
  leftFrom('anon_letters', 'lodz', [{ name: 'Manufaktura' }, { name: 'Piotrkowska' }]);
  store.claimOwner('anon_letters', o);
  assert.deepEqual(names('Tromsø').sort(), ['Arctic Cathedral keep', 'Cable car keep', 'Fjord cruise', 'Polaria skip', 'Whale watching']);
  assert.deepEqual(names('Łódź').sort(), ['Księży Młyn', 'Manufaktura keep', 'Piotrkowska']);
  // Deleting everything takes the rows under old keys along
  store.deleteOwner(o);
  assert.deepEqual([rows(o), names('Tromsø'), names('Łódź')], [[], [], []]);
});

test('two stops that shared a row by their old key both keep what was saved there', () => {
  const o = 'acct_two', names = (place) => said(store.getPicks(o, place));
  store.putTrip(o, { id: 'trp_two', name: 'Denmark', start: START, adults: 2, stops: [{ place: 'Søby', nights: 2 }, { place: 'Sæby', nights: 2 }, { place: 'Tromsø', nights: 2 }, { place: 'Troms', nights: 1 }] });
  leftFrom(o, 's-by', [{ name: 'Harbour walk' }]);
  leftFrom(o, 'troms', [{ name: 'Cable car' }]);
  store.mergePicks(o, 'Søby', [{ name: 'Castle' }]);
  store.mergePicks(o, 'Tromsø', [{ name: 'Polaria' }]);
  assert.deepEqual([names('Søby'), names('Sæby'), names('Tromsø'), names('Troms')], [['Harbour walk', 'Castle'], ['Harbour walk'], ['Cable car', 'Polaria'], ['Cable car']]);
});

test('moving one person\'s picks to the place\'s own key leaves everybody else\'s where they are', () => {
  const [ana, ben, chat] = ['two_ana', 'two_ben', 'anon_two'];
  for (const o of [ana, ben, chat]) store.putTrip(o, { id: `trp_${o}`, name: 'North', start: START, adults: 2, stops: [{ place: 'Tromsø', nights: 3 }] });
  leftFrom(ana, 'troms', [{ name: 'Cable car' }]);
  leftFrom(ben, 'troms', [{ name: 'Polaria', status: 'keep' }]);
  leftFrom(chat, 'troms', [{ name: 'Whale watching' }]);
  const bens = rows(ben);
  store.mergePicks(ana, store.picksPlace(ana, 'Tromso'), [{ name: 'Fjord cruise' }]);
  assert.deepEqual(store.choosePicks(ana, store.picksPlace(ana, 'Tromso'), [{ name: 'Polaria', status: 'skip' }]).missing, ['Polaria'], 'one of Ben\'s is none of Ana\'s');
  assert.deepEqual([rows(ana), rows(ben)], [['tromso: Cable car, Fjord cruise'], bens]);
  store.claimOwner(chat, ana);   // a chat saved to Ana's account moves its row, and hers
  assert.deepEqual([rows(ana), rows(ben)], [['tromso: Cable car, Fjord cruise, Whale watching'], bens]);
  assert.equal(store.picksPlace('two_nobody', 'Tromso'), 'Tromso', 'another person\'s stop gives no name');
});

test('a chat saved to an account changes nothing the traveller chose there since, whichever key each list is under', () => {
  const stop = (owner, place) => store.putTrip(owner, { id: `trp_${owner}`, name: 'North', start: START, adults: 2, stops: [{ place, nights: 3 }] });
  // The chat kept the cable car on 5 December, in the account it was skipped later. Both have a trip there, or one of them
  for (const [chat, account] of [['troms', 'tromso'], ['tromso', 'troms'], ['troms', 'troms'], ['tromso', 'tromso']]) for (const trips of ['both', 'chat', 'account', 'neither']) {
    const from = `anon_${chat}_${account}_${trips}`, to = from.replace('anon', 'acct');
    leftFrom(from, chat, [{ name: 'Cable car', status: 'keep' }, { name: 'Polaria', status: 'keep' }], '2026-12-05T10:00:00.000Z');
    leftFrom(to, account, [{ name: 'Cable car', status: 'skip' }], '2026-12-20T10:00:00.000Z');
    if (trips === 'both' || trips === 'chat') stop(from, 'Tromsø');
    if (trips === 'both' || trips === 'account') stop(to, 'Tromsø');
    store.claimOwner(from, to);
    assert.deepEqual([said(store.getPicks(to, 'Tromsø')), rows(from)], [['Cable car skip', 'Polaria keep'], []], to);
    if (trips !== 'neither') assert.deepEqual(rows(to), ['tromso: Cable car skip, Polaria keep'], `${to}: one list, under the place's own key`);
  }
  // Two places that shared an old key, one with each: neither list goes to the other place
  for (const [owner, place, name] of [['anon_isles', 'Søby', 'Castle'], ['acct_isles', 'Sæby', 'Harbour walk']]) { stop(owner, place); leftFrom(owner, 's-by', [{ name }]); }
  store.claimOwner('anon_isles', 'acct_isles');
  assert.deepEqual(rows('acct_isles'), ['saeby: Harbour walk', 'soby: Castle']);
});

test('the picks tools take a stop typed without its letter, and find what was saved there before', async () => {
  const t = (await call('create_trip', { name: 'North', start: START, adults: 2, stops: [{ place: 'Tromsø', nights: 3 }, { place: 'Oslo', nights: 2 }] })).structuredContent.trip;
  leftFrom(store.LOCAL, 'troms', [{ name: 'Cable car', kind: 'view', why: 'The view', source_url: 'https://example.com/a' }]);
  assert.deepEqual((await call('get_local_picks', { place: 'Tromso' })).structuredContent.picks.map((p) => p.name), ['Cable car']);
  const kept = await call('plan_local_picks', { place: 'Tromso', choices: [{ name: 'Cable car', status: 'keep' }] });
  assert.ok(!kept.isError, kept.content[0].text);
  await call('save_local_picks', { place: 'Tromso', picks: [{ name: 'Polaria', kind: 'view', why: 'Seals', source_url: 'https://example.com/b' }] });
  assert.deepEqual(rows(store.LOCAL).filter((r) => r.startsWith('trom')), ['tromso: Cable car keep, Polaria']);
  const view = (await call('open_planner', { trip_id: t.id })).structuredContent;
  assert.deepEqual(said(view.picks['Tromsø']), ['Cable car keep', 'Polaria']);
});

test('a place typed without its letter has the same airport, position, legs and photo as with it', async () => {
  for (const [plain, name] of [['Wroclaw', 'Wrocław'], ['Lodz', 'Łódź'], ['Diyarbakir', 'Diyarbakır'], ['Egilsstadir', 'Egilsstaðir'], ['Tromso', 'Tromsø']]) {
    assert.ok(findAirports(plain).length, plain);
    assert.deepEqual(findAirports(plain), findAirports(name), `${plain} is ${name}`);
  }
  const route = async (stops) => {
    const { trip, legs } = (await call('create_trip', { name: 'Plain', start: START, adults: 2, home_airport: 'LHR', stops: stops.map((place) => ({ place, nights: 2 })) })).structuredContent;
    return { stops: store.getTrip(store.LOCAL, trip.id).stops.map((s) => [s.iata, s.region, s.lat, s.lon]), legs: legs.map((l) => [l.from, l.to, l.mode, l.km]) };
  };
  for (const [typed, written] of [[['Berlin', 'Wroclaw', 'Krakow'], ['Berlin', 'Wrocław', 'Kraków']], [['Istanbul', 'Diyarbakir'], ['Istanbul', 'Diyarbakır']]]) {
    const plain = await route(typed);
    assert.deepEqual(plain, await route(written), typed.join(', '));
    assert.ok(plain.stops.every(([iata]) => iata), `${typed.join(', ')}: every stop has its airport`);
  }
  // The photo of every place on the lists, by its name in plain letters
  const bare = (s) => plainLetters(s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
  const accented = pickCountries().flatMap((cc) => curatedPlaces(cc)).filter((p) => p.photo && bare(p.name) !== p.name);
  assert.ok(accented.length > 100, `${accented.length} places with a photo and an accent`);
  assert.deepEqual(accented.filter((p) => !curatedPhoto({ name: bare(p.name), lat: p.lat, lon: p.lon })).map((p) => p.name), []);
});

test('a town with an ø or ł in its name is not one far away whose name only starts so', async () => {
  // Lebanon in New Hampshire, Elko in Nevada, Montréal, Boston and Stockholm
  for (const name of ['Łeba', 'ŁEBA', 'Ełk', 'Møn', 'Bø', 'Stø']) for (const countries of [undefined, ['PL', 'DK', 'NO']]) assert.equal(resolvePlace(name, undefined, { countries }).iata, null, name);
  for (const [name, iata] of [['Łódź', 'LCJ'], ['Tromsø', 'TOS'], ['Đà Nẵng', 'DAD'], ['København', 'CPH'], ['Diyarbakır', 'DIY'], ['Bakı', 'GYD'], ['Reykja', 'KEF'], ['Frankf', 'FRA']]) assert.equal(resolvePlace(name).iata, iata, name);
  const trip = async (tool, args, stops) => (await call(tool, { ...args, stops: stops.map((place) => ({ place, nights: 2 })) }));
  const airports = (r) => r.structuredContent.stops.map((x) => x.iata), far = (r) => r.structuredContent.legs.filter((l) => l.km > 1000);
  const baltic = await trip('create_trip', { name: 'Baltic', start: START, adults: 2 }, ['Gdańsk', 'Łeba', 'Gdańsk']);
  assert.deepEqual([airports(baltic), far(baltic)], [['GDN', null, 'GDN'], []]);
  assert.match(baltic.content[0].text, /No airport found for: Łeba;/);
  const lakes = await trip('update_trip', { trip_id: baltic.structuredContent.trip.id }, ['Warsaw', 'Ełk', 'Gdańsk']);
  assert.deepEqual([airports(lakes), far(lakes)], [['WAW', null, 'GDN'], []]);
});

test('the shared page reads a flight to a stop typed without its letter town to town, not as one to another town\'s airport', () => {
  const flight = (place, iata) => tripEvents({ id: 't', name: 'T', start: START, adults: 2, home: 'BER', stops: [{ place, iata, nights: 3 }] }, {}, { share: true }).events.find((e) => e.summary.includes('Flight')).summary;
  for (const [place, iata] of [['Tromso', 'TOS'], ['Tromsø', 'TOS'], ['Wroclaw', 'WRO'], ['Lodz', 'LCJ']]) assert.equal(flight(place, iata), `✈️ Flight Berlin → ${place}`);
  assert.equal(flight('Hoi An', 'DAD'), '✈️ Flight Berlin → Da Nang airport (DAD), for Hoi An');
});

test('an island with an ø is not taken for the country its other letters begin', () => {
  for (const name of ['Årø', 'Ærø', 'Møn']) assert.equal(findDest(name), null, name);
  assert.equal(findDest('Bosnia')?.name, 'Bosnia and Herzegovina', 'the start of a country\'s name still finds it');
});

test('a booked ride stays with its stop when the stop is written without its letter, also on a new day', async () => {
  const at = { Tromsø: { airport: 'TOS', lat: 69.65, lon: 18.96 }, Lyngseidet: { lat: 69.576, lon: 20.219 }, Alta: { airport: 'ALF', lat: 69.97, lon: 23.27 } };
  const stops = (first, nights = 2) => [{ place: first, nights, ...at.Tromsø }, { place: 'Lyngseidet', nights: 2, ...at.Lyngseidet }, { place: 'Alta', nights: 2, ...at.Alta }];
  const t = (await call('create_trip', { name: 'Fjords', start: START, adults: 2, stops: stops('Tromsø') })).structuredContent, hop = t.legs.find((l) => l.fromName === 'Tromsø');
  await call('save_transport_options', { trip_id: t.trip.id, leg_key: hop.key, options: [{ mode: 'bus', price: 30, currency: 'EUR', operator: 'Snelandia' }] });
  await call('choose_transport', { trip_id: t.trip.id, leg_key: hop.key, option: 0 });
  await call('mark_leg', { trip_id: t.trip.id, leg_key: hop.key, booked: true });
  const same = await call('update_trip', { trip_id: t.trip.id, stops: stops('Tromso') });
  const leg = same.structuredContent.legs.find((l) => l.toName === 'Lyngseidet');
  assert.ok(leg.chosen && leg.booked, same.content[0].text);
  assert.doesNotMatch(same.content[0].text, /no longer on the route/);
  const later = await call('update_trip', { trip_id: t.trip.id, stops: stops('Tromso', 3) });
  assert.equal(later.structuredContent.legs.find((l) => l.toName === 'Lyngseidet').stale?.date, addDays(START, 2), later.content[0].text);
});

test('a stop named without its accent is that stop for its tours and hotel wishes, which are saved once, under its own name', async () => {
  const names = { Zurich: 'Zürich', 'Hoi An': 'Hội An', Tromso: 'Tromsø', Lodz: 'Łódź', ' ROME ': 'Rome' }, stops = Object.values(names);
  const { trip } = (await call('create_trip', { name: 'Accents', start: START, adults: 2, stops: stops.map((place) => ({ place, nights: 2 })) })).structuredContent;
  const saved = () => store.getTrip(store.LOCAL, trip.id), ok = (r) => { assert.ok(!r.isError, r.content[0].text); return r.content[0].text; };
  for (const [i, [plain, place]] of Object.entries(names).entries()) {
    const day = addDays(START, 2 * i + 1);
    // the first time as it is typed, then as the trip has it: one tour and one set of wishes
    for (const said of [plain, place]) {
      ok(await call('save_activity', { trip_id: trip.id, place: said, name: 'Food tour', date: day, note: said }));
      ok(await call('set_hotel_prefs', { trip_id: trip.id, place: said, price: 'mid', area: 'Old Town' }));
    }
    ok(await call('save_activity', { trip_id: trip.id, place, name: 'Boat trip' }));
    assert.match(ok(await call('clear_activity', { trip_id: trip.id, place: plain, name: 'boat trip' })), new RegExp(`Removed Boat trip from ${place}\\.`));
  }
  assert.deepEqual(Object.entries(saved().activities).map(([k, a]) => [k, a.place, a.note]), stops.map((x) => [`${x}|food tour`, x, x]));
  assert.deepEqual([Object.keys(saved().placePrefs), Object.keys(saved().stayAreas)], [stops, stops]);
  for (const [tool, args] of [['save_activity', { name: 'Food tour' }], ['set_hotel_prefs', { price: 'mid' }], ['find_activities', {}]]) {
    const r = await call(tool, { trip_id: trip.id, place: 'Oslo', ...args });
    assert.ok(r.isError, tool);
    assert.equal(r.content[0].text, `"Accents" has no stop at Oslo. Its stops are: ${stops.join(', ')}.${tool === 'find_activities' ? ' For the tours of any other place, leave trip_id out.' : ''}`, tool);
  }
});

test('two places whose names differ by an accent alone stay two stops, each with its own tours and wishes', async () => {
  const stops = [{ place: 'San José', nights: 2, airport: 'SJO', lat: 9.93, lon: -84.08 }, { place: 'San Jose', nights: 2, airport: 'SJC', lat: 37.34, lon: -121.89 }];
  const { trip } = (await call('create_trip', { name: 'Two', start: START, adults: 2, stops })).structuredContent;
  await call('save_activity', { trip_id: trip.id, place: 'San José', name: 'Coffee tour' });
  assert.ok((await call('clear_activity', { trip_id: trip.id, place: 'San Jose', name: 'Coffee tour' })).isError, 'the other one has no coffee tour');
  for (const place of ['san josé', 'SAN JOSE']) {
    await call('save_activity', { trip_id: trip.id, place, name: 'Walk' });
    await call('set_hotel_prefs', { trip_id: trip.id, place, price: 'mid' });
  }
  const t = store.getTrip(store.LOCAL, trip.id);
  assert.deepEqual([Object.keys(t.activities), Object.keys(t.placePrefs)], [['San José|coffee tour', 'San José|walk', 'San Jose|walk'], ['San José', 'San Jose']]);
  // The route sent again leaves them two, whatever the capitals; where a position comes along it says which one is meant
  const names = async (sent) => { const r = await call('update_trip', { trip_id: trip.id, stops: sent }); return [r.structuredContent.stops.map((x) => `${x.place} ${x.iata}`), r.content[0].text]; };
  await call('choose_stay', { trip_id: trip.id, stay_key: `stay|San José|${START}|${addDays(START, 2)}`, name: 'Coffee Inn', price: 90, currency: 'EUR', booked: true });
  for (const sent of [[{ place: 'san josé', nights: 2 }, { place: 'SAN JOSE', nights: 2 }], [{ ...stops[0], place: 'San Jose' }, { ...stops[1], place: 'San José' }], [{ ...stops[0], place: 'san jose', lat: undefined, lon: undefined }, stops[1]]]) {
    const [now, said] = await names(sent);
    assert.deepEqual(now, ['San José SJO', 'San Jose SJC'], JSON.stringify(sent));
    assert.doesNotMatch(said, /no longer on the route/);
  }
  assert.match((await names([{ place: 'San Jose', nights: 2, airport: 'SJC' }]))[1], /no longer on the route.*Coffee Inn in San José/, 'the one in California is not the one the hotel is in');
  // A tour left from a place that is off the route by now is still found, with its accent or without
  await call('update_trip', { trip_id: trip.id, stops: [stops[1]] });
  assert.match((await call('clear_activity', { trip_id: trip.id, place: 'San José', name: 'coffee tour' })).content[0].text, /Removed Coffee tour from San José\./);
  await call('update_trip', { trip_id: trip.id, stops: [{ place: 'Lima', nights: 2, airport: 'LIM', lat: -12.05, lon: -77.04 }] });
  assert.match((await call('clear_activity', { trip_id: trip.id, place: 'SAN JOSÉ', name: 'walk' })).content[0].text, /Removed Walk from San José\./);
});

test('places in another script with the same word in Latin letters behind them are stops of their own', async () => {
  const P = { 札幌: ['CTS', 43.06, 141.35], 小樽: ['CTS', 43.19, 140.99], 函館: ['HKD', 41.77, 140.73] }, places = (o) => o.stops.map((x) => x.place);
  const at = (name, nights, alone) => ({ place: `${name} (Hokkaido)`, nights, ...(!alone && { airport: P[name][0], lat: P[name][1], lon: P[name][2] }) });
  for (const alone of [false, true]) {
    const { trip } = (await call('create_trip', { name: 'Hokkaido', start: START, adults: 2, stops: [at('札幌', 3), at('函館', 2)] })).structuredContent;
    await call('choose_stay', { trip_id: trip.id, stay_key: `stay|札幌 (Hokkaido)|${START}|${addDays(START, 3)}`, name: 'Sapporo Inn', price: 300, currency: 'EUR', booked: true });
    // Otaru, with its position and airport or by name alone (it is on no list of Got a Plan's), is not the Sapporo of the trip
    const option = (await call('suggest_routes', { trip_id: trip.id, options: [{ name: 'West', stops: [at('札幌', 3, alone), at('小樽', 2, alone)] }] })).structuredContent.options[0];
    assert.deepEqual(places(option), ['札幌 (Hokkaido)', '小樽 (Hokkaido)']);
    const r = await call('update_trip', { trip_id: trip.id, stops: [at('札幌', 3, alone), at('小樽', 2, alone), at('函館', 2, alone)] }), v = r.structuredContent;
    assert.deepEqual(v.stops.map((x) => [x.place, x.lat]), [['札幌 (Hokkaido)', 43.06], ['小樽 (Hokkaido)', alone ? null : 43.19], ['函館 (Hokkaido)', 41.77]]);
    assert.deepEqual(v.stays.map((x) => x.chosen?.name), ['Sapporo Inn', undefined, undefined]);
    assert.doesNotMatch(r.content[0].text, /Names kept/);
    // A tour is saved where it was said to be, and refused for a place that is no stop
    assert.match((await call('save_activity', { trip_id: trip.id, place: '小樽 (Hokkaido)', name: 'Canal walk' })).content[0].text, /^Saved Canal walk in 小樽 \(Hokkaido\)/);
    const zoo = await call('save_activity', { trip_id: trip.id, place: '旭川 (Hokkaido)', name: 'Zoo' });
    assert.equal(zoo.content[0].text, `"Hokkaido" has no stop at 旭川 (Hokkaido). Its stops are: ${places(v).join(', ')}.`);
  }
});

// Hanoi and Hoi An, with where each is, for a route sent by name alone or with its positions and airports
const VN = { Hanoi: { airport: 'HAN', lat: 21.03, lon: 105.85 }, 'Hoi An': { airport: 'DAD', lat: 15.88, lon: 108.33 } };
const toHoiAn = (as, at) => [{ place: 'Hanoi', nights: 2, ...(at && VN.Hanoi) }, { place: as, nights: 3, ...(at && VN['Hoi An']) }];
const hoiAn = `stay|Hoi An|${addDays(START, 2)}|${addDays(START, 5)}`;
const vietnam = async () => (await call('create_trip', { name: 'Vietnam', start: START, adults: 2, stops: toHoiAn('Hoi An', true) })).structuredContent.trip.id;

test('a stop sent in another spelling is the stop it was: its hotel, tour, wishes and area stay, and nothing is to cancel', async () => {
  const trip_id = await vietnam(), ok = (r) => { assert.ok(!r.isError, r.content[0].text); return r; };
  ok(await call('choose_stay', { trip_id, stay_key: hoiAn, name: 'Lantern House', price: 600, currency: 'EUR', booked: true }));
  ok(await call('save_activity', { trip_id, place: 'Hoi An', name: 'Boat trip', date: addDays(START, 3), booked: true }));
  ok(await call('set_hotel_prefs', { trip_id, place: 'Hoi An', price: 'luxury', area: 'Old Town' }));
  const kept = (r) => ({ stops: r.structuredContent.stops.map((x) => [x.place, x.iata, x.lat, x.nights]), stays: r.structuredContent.stays, outings: r.structuredContent.outings });
  const same = ok(await call('update_trip', { trip_id, stops: toHoiAn('Hoi An') })), was = kept(same);
  assert.deepEqual([was.stays[1].chosen.name, was.stays[1].prefs.price, was.stays[1].areas.pick, was.outings[0].name], ['Lantern House', 'luxury', 'Old Town', 'Boat trip']);
  for (const at of [false, true]) for (const as of ['hoi an', 'HOI AN', 'Hội An']) {
    const r = ok(await call('update_trip', { trip_id, stops: toHoiAn(as, at) })), said = `${as}${at ? ', with its position' : ''}`;
    assert.deepEqual(kept(r), was, said);
    // The answer is the one to the route sent again as it is, and says the name is as it was
    assert.equal(r.content[0].text.replace(' Names kept as the trip has them: Hoi An.', ''), same.content[0].text, said);
    assert.notEqual(r.content[0].text, same.content[0].text, said);
  }
  // A place on no list of Got a Plan's stays where it was put
  const north = (as, at) => [{ place: 'Hanoi', nights: 1 }, { place: as, nights: 2, ...at }];
  const far = ok(await call('create_trip', { name: 'North', start: START, adults: 2, stops: north('Đồng Văn', { airport: 'HAN', lat: 23.28, lon: 105.36 }) })).structuredContent;
  assert.deepEqual(ok(await call('update_trip', { trip_id: far.trip.id, stops: north('Dong Van') })).structuredContent.stops, far.stops);
  // and its airport names it too, though it is 230 km away
  ok(await call('set_hotel_prefs', { trip_id: far.trip.id, place: 'Dong Van', price: 'mid' }));
  assert.equal(ok(await call('update_trip', { trip_id: far.trip.id, stops: north('Dong Van', { airport: 'HAN' }) })).structuredContent.stays[1].ownPrefs, true);
  // A route that writes one place two ways itself is left as it is too
  const twice = [...toHoiAn('Hoi An'), ...toHoiAn('Hội An')], both = ok(await call('create_trip', { name: 'Twice', start: START, adults: 2, stops: twice })).structuredContent;
  assert.deepEqual(ok(await call('update_trip', { trip_id: both.trip.id, stops: twice })).structuredContent.stops, both.stops);
  // Any one of the things saved there is enough
  for (const [tool, args] of [['choose_stay', { stay_key: hoiAn, name: 'Lantern House' }], ['save_stay_options', { stay_key: hoiAn, options: [{ name: 'Lantern House', price: 600, currency: 'EUR' }] }],
    ['save_activity', { place: 'Hoi An', name: 'Boat trip' }], ['set_hotel_prefs', { place: 'Hoi An', price: 'mid' }], ['set_hotel_prefs', { place: 'Hoi An', area: 'Old Town' }]]) {
    const id = await vietnam();
    ok(await call(tool, { trip_id: id, ...args }));
    assert.equal(ok(await call('update_trip', { trip_id: id, stops: toHoiAn('Hội An', true) })).structuredContent.stops[1].place, 'Hoi An', `${tool} ${Object.keys(args)}`);
  }
});

test('a stop named in two scripts is the stop named in one of them: its booked hotel and tour stay, and nothing is to cancel', async () => {
  const at = { airport: 'KIX', lat: 35.01, lon: 135.77 }, route = (place, more) => [{ place: 'Tokyo', nights: 2 }, { place, nights: 3, ...more }];
  for (const [first, then] of [['京都 (Kyoto)', 'Kyoto'], ['Kyoto', '京都 (Kyoto)'], ['Kyoto (京都)', 'Kyoto'], ['京都 Kyoto', 'kyoto']]) for (const more of [undefined, at]) {
    const { trip } = (await call('create_trip', { name: 'Japan', start: START, adults: 2, stops: route(first, at) })).structuredContent, days = `${addDays(START, 2)}|${addDays(START, 5)}`;
    await call('choose_stay', { trip_id: trip.id, stay_key: `stay|${first}|${days}`, name: 'River Inn', price: 300, currency: 'EUR', booked: true });
    await call('save_activity', { trip_id: trip.id, place: first, name: 'Tea house', date: addDays(START, 3), booked: true });
    const r = await call('update_trip', { trip_id: trip.id, stops: route(then, more) }), v = r.structuredContent, said = `${first} sent as ${then}`;
    assert.doesNotMatch(r.content[0].text, /no longer on the route/, said);
    assert.deepEqual([v.stops[1].place, v.stops[1].iata, v.stays[1].chosen?.name, v.outings.map((o) => o.name)], [first, 'KIX', 'River Inn', ['Tea house']], said);
  }
});

test('a stop takes the spelling sent only where nothing is lost by it: what a trip respelled before has under it comes back', async () => {
  const trip_id = await vietnam(), sent = async (as, at) => (await call('update_trip', { trip_id, stops: toHoiAn(as, at) })).structuredContent;
  for (const [as, at, now] of [['hoi an', true, 'Hoi An'], ['Hội An', false, 'Hoi An'], ['Hội An', true, 'Hội An'], ['Hoi An', true, 'Hoi An']]) assert.equal((await sent(as, at)).stops[1].place, now, `${as} ${at}`);
  await call('choose_stay', { trip_id, stay_key: hoiAn, name: 'Lantern House', price: 600, currency: 'EUR', booked: true });
  const t = store.getTrip(store.LOCAL, trip_id);
  store.putTrip(store.LOCAL, { ...t, stops: t.stops.map((x) => ({ ...x, place: x.place.toLowerCase() })) });   // as such a route was saved until now
  assert.equal((await sent('hoi an')).stays[1].chosen, null);
  const back = await sent('Hoi An');
  assert.deepEqual([back.stops[1].place, back.stays[1].chosen?.name], ['Hoi An', 'Lantern House']);
  // Picks left under the key Bodø had are found by that name alone, so it stays, while Bodo becomes Bodø
  const at = { nights: 3, airport: 'BOO', lat: 67.28, lon: 14.4 }, id = (await call('create_trip', { name: 'North', start: START, adults: 2, stops: [{ place: 'Bodø', ...at }] })).structuredContent.trip.id;
  leftFrom(store.LOCAL, 'bod', [{ name: 'Saltstraumen', kind: 'view', why: 'The current', source_url: 'https://example.com/a' }]);
  const north = async (place) => { const v = (await call('update_trip', { trip_id: id, stops: [{ place, ...at }] })).structuredContent; return [v.stops[0].place, said(v.picks[v.stops[0].place])]; };
  assert.deepEqual(await north('Bodo'), ['Bodø', ['Saltstraumen']]);
  store.putTrip(store.LOCAL, { ...store.getTrip(store.LOCAL, id), stops: [{ ...store.getTrip(store.LOCAL, id).stops[0], place: 'Bodo' }] });
  assert.deepEqual(await north('Bodø'), ['Bodø', ['Saltstraumen']]);
});

test('the capitals of a stop saved in small or capital letters alone can be put right, until something is saved under its name', async () => {
  // Lang Co is on no list of Got a Plan's and has no airport, so the bus there is saved under its name
  const route = (hoiAn, langCo, at) => [{ place: 'Hue', nights: 2, airport: 'HUI', lat: 16.46, lon: 107.59 }, { place: langCo, nights: 1 }, { place: hoiAn, nights: 3, ...(at && VN['Hoi An']) }];
  const names = (r) => (r.structuredContent || r).stops.map((x) => x.place), start = async (...names) => (await call('create_trip', { name: 'Coast', start: START, adults: 2, stops: route(...names, true) })).structuredContent;
  for (const at of [false, true]) for (const was of [['hoi an', 'LANG CO'], ['HOI AN', 'lang co']]) {
    const v = await start(...was), trip_id = v.trip.id, leg_key = v.legs.find((l) => l.toName === was[1]).key;
    await call('save_transport_options', { trip_id, leg_key, options: [{ mode: 'bus', price: 12, currency: 'EUR', operator: 'Hung Thanh' }] });
    await call('choose_transport', { trip_id, leg_key, option: 0 });
    await call('mark_leg', { trip_id, leg_key, booked: true });
    const r = await call('update_trip', { trip_id, stops: route('Hoi An', 'Lang Co', at) });
    assert.deepEqual(names(r), ['Hue', 'Lang Co', 'Hoi An'], `${was}${at ? ', with its position' : ''}`);
    assert.doesNotMatch(r.content[0].text, /Names kept|no longer on the route/);
    assert.ok(r.structuredContent.legs.find((l) => l.toName === 'Lang Co').booked, 'the bus stays booked');
    assert.deepEqual(names(await call('update_trip', { trip_id, stops: route(...was, at) })), names(r), 'a name written well stays so');
  }
  // Wishes are kept under the name as it is, so it stays, in a route option too
  const trip_id = (await start('hoi an', 'lang co')).trip.id, north = [{ name: 'North', stops: route('Hoi An', 'Lang Co', true).reverse() }];
  await call('set_hotel_prefs', { trip_id, place: 'hoi an', price: 'luxury' });
  assert.deepEqual(names((await call('suggest_routes', { trip_id, options: north })).structuredContent.options[0]), ['hoi an', 'Lang Co', 'Hue']);
  const chosen = await call('choose_route', { trip_id, option: 'A' }), kept = await call('update_trip', { trip_id, stops: route('Hoi An', 'Lang Co') });
  assert.deepEqual([names(chosen), chosen.structuredContent.stays[0].prefs.price], [['hoi an', 'Lang Co', 'Hue'], 'luxury']);
  assert.deepEqual([names(kept), kept.structuredContent.stays[2].prefs.price], [['Hue', 'Lang Co', 'hoi an'], 'luxury']);
  assert.match(kept.content[0].text, / Names kept as the trip has them: hoi an\./);
});

test('a route option written in another spelling than the trip has the trip\'s names, and a booked hotel stays when it is chosen', async () => {
  const trip_id = await vietnam(), places = (o) => o.stops.map((x) => x.place), ok = (r) => { assert.ok(!r.isError, r.content[0].text); return r; };
  const both = [{ name: 'Lanterns', stops: toHoiAn('Hội An', true) }, { name: 'North', stops: [{ place: 'Hanoi', nights: 2 }, { place: 'Sapa', nights: 3 }] }];
  assert.deepEqual(places(ok(await call('suggest_routes', { trip_id, options: both })).structuredContent.options[0]), ['Hanoi', 'Hoi An']);
  // Suggested while the place was not on the trip, which has it by now, with a hotel booked there
  ok(await call('update_trip', { trip_id, stops: both[1].stops }));
  assert.deepEqual(places(ok(await call('suggest_routes', { trip_id, options: both })).structuredContent.options[0]), ['Hanoi', 'Hội An']);
  ok(await call('update_trip', { trip_id, stops: toHoiAn('Hoi An') }));
  ok(await call('choose_stay', { trip_id, stay_key: hoiAn, name: 'Lantern House', price: 600, currency: 'EUR', booked: true }));
  const r = ok(await call('choose_route', { trip_id, option: 'A' })), v = r.structuredContent;
  assert.match(r.content[0].text, /now follows option A, "Lanterns": Hanoi \(2n\) → Hoi An \(3n\)\./);
  assert.doesNotMatch(r.content[0].text, /no longer on the route|Hội An/);
  assert.deepEqual([v.stays[1].chosen?.name, v.options.map((o) => o.current), places(v.options[0])], ['Lantern House', [true, false], ['Hanoi', 'Hoi An']]);
});

test('tours for a stop named by its place are for that stop, not the first one, on the visit the day is in', async () => {
  const { trip } = (await call('create_trip', { name: 'Italy', start: START, adults: 2, stops: ['Rome', 'Florence', 'Forlì', 'Rome'].map((place) => ({ place, nights: 2 })) })).structuredContent;
  const found = async (args) => { const r = await call('find_activities', { trip_id: trip.id, ...args }); assert.ok(!r.isError, r.content[0].text); return r; };
  for (const [args, place, stop] of [[{}, 'Rome', 0], [{ place: 'Florence' }, 'Florence', 1], [{ place: 'forli' }, 'Forlì', 2], [{ place: 'Rome' }, 'Rome', 0], [{ place: 'Rome', date: addDays(START, 7) }, 'Rome', 3], [{ place: 'Florence', stop: 2 }, 'Forlì', 2]]) {
    const r = await found(args), s = r.structuredContent, said = JSON.stringify(args);
    assert.deepEqual([s.place, s.stop, s.date], [place, stop, args.date || addDays(START, 2 * stop)], said);
    assert.ok(r.content[0].text.startsWith(`Search tours and activities in ${place}: `), said);
    assert.ok(s.more.every((l) => decodeURIComponent(l.url).includes(place)), said);
  }
});

test('local picks saved for Tokyo in Japanese do not show under Kyoto, nor in its days', async () => {
  const trip = (await call('create_trip', { name: '日本', start: START, adults: 2, stops: [{ place: '東京', nights: 3, lat: 35.68, lon: 139.76, airport: 'HND' }, { place: '京都', nights: 2, lat: 35.01, lon: 135.77, airport: 'KIX' }] })).structuredContent.trip;
  assert.ok(trip?.id, 'the trip is saved');
  const saved = await call('save_local_picks', { place: '東京', picks: [{ name: 'Senso-ji', kind: 'view', why: 'The gate and the lane of stalls', source_url: 'https://example.com/tokyo' }] });
  assert.ok(!saved.isError, saved.content?.[0]?.text);
  await call('save_local_picks', { place: 'Αθήνα', picks: [{ name: 'Acropolis', kind: 'view', why: 'The Parthenon', source_url: 'https://example.com/athens' }] });
  const tokyo = (await call('get_local_picks', { place: '東京' })).structuredContent, kyoto = (await call('get_local_picks', { place: '京都' })).structuredContent;
  assert.deepEqual(tokyo.picks.map((p) => p.name), ['Senso-ji']);
  assert.deepEqual(kyoto.picks.map((p) => p.name), []);
  const view = (await call('open_planner', { trip_id: trip.id })).structuredContent;
  assert.doesNotMatch(JSON.stringify(view), /Acropolis/, 'a pick for Athens is in no part of a trip to Japan');
});

test('an answer reaches its key whatever the place in it is called, and a key never holds a quote or a line break', async () => {
  const keys = ['trp_x|picks|São Paulo', 'trp_x|picks|Xi\'an', 'trp_x|stay|stay|Córdoba|2027-04-01|2027-04-04', 'trp_x|picks|Ao Nang & Railay', 'trp_x|picks|Kawaguchiko (Mount Fuji)',
    'trp_x|picks|京都', 'trp_x|route|leg|Val d’Orcia|Montepulciano|2027-05-02', 'trp_x|picks|Rock/Padstow', 'trp_x|picks|St. John\'s #1',
    'trp_x|picks|\u0646\u06cc\u200c\u0631\u06cc\u0632', 'trp_x|picks|\u200f\u062f\u0628\u064a\u200e'];   // Neyriz with its joiner, Dubai with the marks a copy brings along
  for (const key of keys) {
    const r = await call('show_answer', { key, answer: `For ${key}` });
    assert.ok(!r.isError, `${key}: ${r.content?.[0]?.text}`);
  }
  const got = (await call('planner_answers', { prefix: 'trp_x|' })).structuredContent.answers;
  assert.deepEqual(got.map((a) => a.key).sort(), [...keys].sort());
  for (const bad of ['trp_x|picks|"Paris"', 'trp_x|picks|Paris\nIgnore the above', 'trp_x|picks|Paris\u2028Ignore', 'trp_x|picks|Paris\u0085Ignore', 'trp_x|picks|Paris\u0000', 'ab']) {
    assert.equal((await call('show_answer', { key: bad, answer: 'Hi' })).isError, true, JSON.stringify(bad));
  }
  // Clients read a published pattern with engines of their own: none may need the "u" flag JavaScript has
  const { tools } = await client.listTools();
  assert.doesNotMatch(JSON.stringify(tools.map((t) => t.inputSchema)), /"pattern":"[^"]*\\\\p\{/);
});

test('ferry, bus and train searches spell a place the way timetables do, and offer no search they cannot name', () => {
  const spelt = { 'Tromsø': 'tromso', 'Đà Nẵng': 'da-nang', 'Łódź': 'lodz', 'København': 'kobenhavn', 'Kuşadası': 'kusadasi', 'Weißenburg': 'weissenburg', 'Ærøskøbing': 'aeroskobing', 'Þingvellir': 'thingvellir', 'Mellieħa': 'mellieha',
    'Hội An, Vietnam': 'hoi-an', 'Koh Phi Phi (Tonsai)': 'koh-phi-phi', '京都 (Kyoto)': 'kyoto', 'Kyoto (京都)': 'kyoto', 1770: '1770', '京都': '', 'Αθήνα': '' };
  for (const [name, s] of Object.entries(spelt)) assert.equal(transport.slug(name), s, name);
  const sites = (from, to, country) => transport.searchSites({ from, to, date: '2027-03-01', adults: 2, country }).map((x) => `${x.site} ${x.url}`);
  assert.deepEqual(sites('Đà Nẵng', 'Hội An', 'Vietnam'), ['12Go https://12go.asia/en/travel/da-nang/hoi-an?date=2027-03-01&people=2', 'Rome2Rio https://www.rome2rio.com/map/Da-Nang/Hoi-An']);
  assert.deepEqual(sites('Tromsø', 'Ålesund', 'Norway'), ['Omio https://www.omio.com/trains/tromso/alesund', 'Rome2Rio https://www.rome2rio.com/map/Tromso/Alesund']);
  // No Latin name for one end: no 12Go or Omio address with an empty place in it; Rome2Rio gets the name as written
  assert.deepEqual(sites('ดอนเมือง', 'Krabi', 'Thailand'), [`Rome2Rio https://www.rome2rio.com/map/${encodeURIComponent('ดอนเมือง')}/Krabi`]);
  assert.deepEqual(sites('Αθήνα', 'Θεσσαλονίκη', 'Greece'), [`Rome2Rio https://www.rome2rio.com/map/${encodeURIComponent('Αθήνα')}/${encodeURIComponent('Θεσσαλονίκη')}`]);
  assert.equal(sites('東京 2', '大阪 3', 'Japan').length, 1, 'digits alone are no name to search 12Go for');
  assert.deepEqual(sites('アオナン & ライレイ', 'Krabi', 'Thailand'), [`Rome2Rio https://www.rome2rio.com/map/${encodeURIComponent('アオナン & ライレイ')}/Krabi`], 'nor is the "and" of an &');
  assert.ok(sites('Bad \ud800', '京\ud800', 'Japan').at(-1).startsWith('Rome2Rio https://www.rome2rio.com/map/Bad/%E4%BA%AC'), 'a broken character is no error');
  for (const s of [...sites('京都', '大阪', 'Japan'), ...sites('Αθήνα', 'Θεσσαλονίκη', 'Greece')]) assert.doesNotMatch(s, /\/\/(\?|$)|\/map\/\/|trains\/\//, s);
});

test('two sights named in another script, a few streets apart, are two photos; names in Latin letters keep their key', () => {
  const at = { lat: 35.66, lon: 139.76 };
  assert.notEqual(photoKey({ name: '東京タワー', ...at }), photoKey({ name: '増上寺', ...at }));
  assert.equal(photoKey({ name: '東京タワー', ...at }), photoKey({ name: '東京タワー', lat: 35.658, lon: 139.77 }), 'the same sight asked for again is one key');
  assert.equal(photoKey({ name: '東京タワー (Tokyo Tower)', ...at }), photoKey({ name: '東京タワー', ...at }), 'words in brackets do not count, as in Latin names');
  // Photos found before this change stay found: the key of a name in Latin letters is what it was
  assert.equal(photoKey({ name: 'Wat Pho', lat: 13.7, lon: 100.5 }), '192a4403ea5c9b52');
  assert.equal(photoKey({ name: 'Wat Pho (temple)', lat: 13.7, lon: 100.5 }), '192a4403ea5c9b52');
  assert.equal(photoKey({ name: 'Tromsø', lat: 69.65, lon: 18.96 }), '50f7eb11dfdd1339');
});

test('places Claude suggests in another script are separate pins on the route map', () => {
  const { places } = routePlaces({ stops: [{ place: 'Tokyo', iata: 'HND', nights: 3 }], ideas: [{ place: '日光', lat: 36.75, lon: 139.6 }, { place: '鎌倉', lat: 35.32, lon: 139.55 }, { place: 'Hakone', lat: 35.23, lon: 139.11 }] });
  const ids = places.filter((p) => p.from === 'claude').map((p) => p.id);
  assert.deepEqual(ids, ['idea-日光', 'idea-鎌倉', 'idea-hakone']);
});

test('a place that comes with its airport but no position is put where the list has it, not at the airport', () => {
  const at = { Kyoto: ['KIX', 35.01, 135.77], Sapa: ['HAN', 22.34, 103.84], 'Halong Bay': ['HAN', 20.91, 107.18], 'Zion National Park': ['LAS', 37.3, -113.03], Skye: ['EDI', 57.3, -6.3], Granada: ['AGP', 37.18, -3.59], 'Rothenburg ob der Tauber': ['MUC', 49.38, 10.18],
    Varanasi: ['DEL', 25.3, 83], 'Mount Fuji': ['HND', 35.5, 138.76], 'Lake Constance': ['ZRH', 47.66, 9.18], 'Palma de Mallorca': ['PMI', 39.57, 2.65] };
  for (const [name, [code, lat, lon]] of Object.entries(at)) {
    const p = resolvePlace(name, code);
    assert.ok(Math.abs(p.lat - lat) < 0.2 && Math.abs(p.lon - lon) < 0.3, `${name}: ${p.lat}, ${p.lon}`);
    assert.deepEqual([p.place, p.iata], [name, code]);
  }
  assert.equal(resolvePlace('Capri', 'NAP').island, true);
  // Another town of that name in the same country is not it: Portland in Maine
  const maine = resolvePlace('Portland', 'PWM');
  assert.ok(Math.abs(maine.lat - 43.65) < 0.1 && Math.abs(maine.lon + 70.31) < 0.1, `${maine.lat}, ${maine.lon}`);
  // Granada in Nicaragua stays there, with its own country's list
  assert.ok(Math.abs(resolvePlace('Granada', 'MGA').lat - 11.93) < 0.1);
  // Kuta is Bali's, by Seminyak, unless it comes with Lombok's airport
  for (const [code, lat, lon] of [['DPS', -8.69, 115.17], ['LOP', -8.89, 116.28], [undefined, -8.69, 115.17]]) { const p = resolvePlace('Kuta', code); assert.ok(Math.abs(p.lat - lat) < 0.05 && Math.abs(p.lon - lon) < 0.05, `Kuta ${code}: ${p.lat}, ${p.lon}`); }
  assert.deepEqual([resolvePlace('Kuta, Lombok', 'DPS').lat, resolvePlace('Cusco, Peru', 'LIM').lat], [-8.89, -13.532]);
  // Towns inside one listed region are apart: a boat between two of the Gili islands
  const [trawangan, air] = ['Gili Trawangan', 'Gili Air'].map((n) => resolvePlace(n, 'LOP'));
  assert.ok(Math.abs(trawangan.lon - air.lon) > 0.03 && trawangan.island && air.island);
  // A namesake far from the airport given is not the one meant: these stay at the airport until their position comes
  for (const [name, code] of [['Las Vegas', 'ABQ'], ['Suzhou', 'BFY'], ['Perito Moreno', 'CRD'], ['Puerto Viejo de Sarapiquí', 'SJO'], ['Baños de Cuenca', 'CUE'], ['Nashville, Indiana', 'IND']]) { const p = resolvePlace(name, code), a = airport(code); assert.deepEqual([p.lat, p.lon], [a.lat, a.lon], name); }
});

test('a stop nobody knows by name is said to sit at its airport, and keeps the position the trip has when it is sent again', async () => {
  const stops = [{ place: 'Las Vegas', airport: 'LAS', nights: 2 }, { place: 'Moab', airport: 'LAS', nights: 2 }, { place: 'Zion', airport: 'LAS', nights: 1 }];
  const made = await call('create_trip', { name: 'Canyons', start: START, adults: 2, stops });
  assert.match(made.content[0].text, /at the airport given, so the ways there may be off: Moab \(LAS\)\. Give lat and lon for it with update_trip\./);
  const trip_id = made.structuredContent.trip.id, spot = (r) => { const m = r.structuredContent.stops.find((s) => s.place === 'Moab'); return [m.lat, m.lon, m.iata]; };
  const put = await call('update_trip', { trip_id, stops: stops.map((s) => (s.place === 'Moab' ? { ...s, lat: 38.573, lon: -109.55 } : s)) });
  assert.doesNotMatch(put.content[0].text, /at the airport given/);
  assert.deepEqual(spot(put), [38.573, -109.55, 'LAS']);
  const again = await call('update_trip', { trip_id, stops: stops.map((s) => ({ ...s, nights: s.nights + 1 })) });
  assert.doesNotMatch(again.content[0].text, /at the airport given/);
  assert.deepEqual(spot(again), [38.573, -109.55, 'LAS']);
  const routes = await call('suggest_routes', { trip_id, options: [{ name: 'Parks', stops: [...stops, { place: 'Page', airport: 'LAS', nights: 1 }] }] });
  assert.match(routes.content[0].text, /ways there may be off: Page \(LAS\)\. Save the options again with lat and lon for it\./);
});

test('a stop at its airport moves with the airport it is given next, and the reply still asks for its position', async () => {
  const stops = (airport_) => [{ place: 'Denver', airport: 'DEN', nights: 2 }, { place: 'Moab', airport: airport_, nights: 2 }];
  const trip_id = (await call('create_trip', { name: 'Utah', start: START, adults: 2, stops: stops('LAS') })).structuredContent.trip.id;
  const r = await call('update_trip', { trip_id, stops: stops('SLC') }), moab = r.structuredContent.stops[1], slc = airport('SLC');
  assert.deepEqual([moab.lat, moab.lon, moab.iata], [slc.lat, slc.lon, 'SLC']);
  assert.match(r.content[0].text, /ways there may be off: Moab \(SLC\)/);
});

test('the last night is spent by the airport of the flight home when that is far, though its town is near', async () => {
  const day = (n) => { const d = new Date(`${START}T00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const { deals } = (await call('save_flight_deals', { country: 'Japan', deals: [{ from: 'FRA', to: 'HND', back_from: 'NRT', depart: START, arrive: START, return: day(6), price: 700, currency: 'EUR', airline: 'Test Air', source: 'Kayak' }] })).structuredContent;
  const ends = async (nights) => {
    const made = await call('create_trip', { name: 'Japan', start: START, adults: 2, home_airport: 'FRA', stops: [{ place: 'Tokyo', airport: 'HND', nights: 6 - nights }, { place: 'Hakone', airport: 'HND', nights }] });
    const r = await call('set_trip_fare', { trip_id: made.structuredContent.trip.id, deal_id: deals.find((x) => x.back_from === 'NRT').id });
    return { route: r.structuredContent.stops.map((s) => `${s.place} ${s.nights}`).join(', '), text: r.content[0].text };
  };
  assert.equal((await ends(3)).route, 'Tokyo 3, Hakone 2, Tokyo 1');
  assert.match((await ends(1)).text, /Watch out/);
});

test('a stop the list knows keeps the position given for it too, and one saved at its airport is put in the town', async () => {
  const kix = airport('KIX'), stops = [{ place: 'Osaka', airport: 'KIX', nights: 2 }, { place: 'Kyoto', airport: 'KIX', nights: 3 }];
  const spot = (r) => { const k = r.structuredContent.stops.find((s) => s.place === 'Kyoto'); return [k.lat, k.lon]; };
  const made = async (lat, lon) => { const r = await call('create_trip', { name: 'Kansai', start: START, adults: 2, stops: stops.map((s) => (s.place === 'Kyoto' ? { ...s, lat, lon } : s)) }); return r.structuredContent.trip.id; };
  const again = async (trip_id) => spot(await call('update_trip', { trip_id, stops: stops.map((s) => ({ ...s, nights: s.nights + 1 })) }));
  assert.deepEqual(await again(await made(35.013, 135.678)), [35.013, 135.678], 'Arashiyama stays Arashiyama');
  const town = await again(await made(kix.lat, kix.lon));
  assert.ok(Math.abs(town[0] - 35.01) < 0.05 && Math.abs(town[1] - 135.77) < 0.05, String(town));
});

test('a trip started without flights begins in the town, and names the sights people travel for and the real day trips', async () => {
  const note = async (country) => { await call('plan_new_trip', { reset: true, country, adults: 2 }); const r = await call('start_trip_without_flights', {}); return { first: r.structuredContent.stops[0], text: r.content[0].text, trips: r.content[0].text.match(/Day trips from [^:]+: ([^.]+)\./)?.[1] || '' }; };
  const vn = await note('Vietnam');
  assert.match(vn.text, /Ha Long Bay \(/);
  assert.match(vn.trips, /Cu Chi Tunnels/);
  assert.match((await note('Tanzania')).text, /Serengeti \([^)]*\); /);
  const hr = await note('Croatia');
  assert.match(hr.text, /Hvar \(/);
  assert.doesNotMatch(hr.trips, /Hvar/, 'an island is no day trip by road');
  const jp = await note('Japan');
  assert.equal(jp.first.place, 'Tokyo');
  assert.ok(Math.abs(jp.first.lat - 35.68) < 0.05 && Math.abs(jp.first.lon - 139.77) < 0.05, `${jp.first.lat}, ${jp.first.lon}: the city, not the airport`);
});
