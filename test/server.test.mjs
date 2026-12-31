// Every tool, called the way Claude calls it: over HTTP through an MCP client (sign-in off: one local owner).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { buildAllowAttribute } from '@modelcontextprotocol/ext-apps/app-bridge';
import { startServer, connect, THAILAND_TRIP, START, LAST_DAY, KBV_BKK, addDays } from './helpers.mjs';

let srv, client, trip;
before(async () => { srv = await startServer(null, { SEARCH_LIMIT_PER_DAY: '6' }); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });

const TOOLS = ['add_booked_flight', 'calendar_link', 'choose_flight', 'choose_route', 'choose_stay', 'choose_transport', 'clear_activity', 'clear_flight', 'clear_stay', 'country_weather', 'create_trip', 'delete_my_data', 'delete_trip', 'find_activities', 'find_airports', 'find_transport', 'flight_link', 'get_local_picks', 'hotel_link', 'list_trips', 'mark_leg', 'note_link_opened', 'open_planner', 'place_photos', 'plan_local_picks',
  'plan_new_trip', 'planner_answers', 'route_map', 'save_activity', 'save_flight_deals', 'save_local_picks', 'save_new_trip_draft', 'save_route_ideas', 'save_stay_options', 'save_transport_options', 'scan_flight_deals', 'search_flights', 'set_hotel_prefs', 'set_nights', 'set_trip_fare', 'show_answer', 'start_trip_from_flight', 'start_trip_without_flights', 'suggest_routes', 'update_trip'];

test('lists every tool, each with a title and the right read or write annotation', async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), TOOLS);
  for (const t of tools) {
    assert.ok(t.title && t.annotations?.title, `${t.name} has a title`);
    assert.ok(t.name.length <= 64);
    assert.equal(typeof t.annotations.openWorldHint, 'boolean', `${t.name} declares openWorldHint`);
    for (const k of ['readOnlyHint', 'destructiveHint', 'openWorldHint']) assert.equal(typeof t.annotations[k], 'boolean', `${t.name} declares ${k} as a boolean (ChatGPT's scan asks for all three)`);
    const read = t.annotations.readOnlyHint === true;
    assert.ok(read || 'destructiveHint' in t.annotations, `${t.name} declares read-only or destructive`);
    if (/^(delete|update|clear)_/.test(t.name)) assert.equal(t.annotations.destructiveHint, true, `${t.name} is destructive`);
    // These replace what was saved before (options, a draft, wishes, a booked flight, a calendar link, a shown answer, nights, a booked mark, a choice), which ChatGPT's scan reads as destructive
    if (/^(suggest_routes|save_route_ideas|plan_new_trip|save_new_trip_draft|save_flight_deals|add_booked_flight|set_hotel_prefs|save_stay_options|save_transport_options|calendar_link|show_answer|set_nights|mark_leg|save_activity|save_local_picks|choose_flight|choose_stay|choose_transport|plan_local_picks|scan_flight_deals|save_to_account)$/.test(t.name)) assert.equal(t.annotations.destructiveHint, true, `${t.name} can replace what was saved`);
    if (/^(get|list|find|open|search)_/.test(t.name)) assert.equal(read, true, `${t.name} is read-only`);
  }
  for (const name of ['open_planner', 'plan_new_trip', 'start_trip_from_flight', 'add_booked_flight']) assert.equal(tools.find((t) => t.name === name)._meta.ui.resourceUri, 'ui://pinroute/planner', `${name} shows the planner`);
});

test('tool descriptions describe what a tool does, without steering Claude', async () => {
  const { tools } = await client.listTools();
  for (const t of tools) {
    assert.doesNotMatch(t.description, /\b(you should|you must|always|never|first use|after you have|reddit|tiktok|instagram|ignore)\b/i, `${t.name}: ${t.description}`);
  }
});

test('no tool text, argument text or instruction names Claude: the server speaks to any assistant', async () => {
  const { tools } = await client.listTools();
  const walk = (n, path, out) => {
    if (Array.isArray(n)) n.forEach((x, i) => walk(x, `${path}[${i}]`, out));
    else if (n && typeof n === 'object') for (const [k, v] of Object.entries(n)) {
      if (k === 'description' && typeof v === 'string') out.push([path, v]);
      walk(v, `${path}.${k}`, out);
    }
    return out;
  };
  for (const t of tools) {
    assert.doesNotMatch(t.description, /claude/i, `${t.name} description`);
    for (const [p, d] of walk(t.inputSchema, `${t.name}.inputSchema`, [])) assert.doesNotMatch(d, /claude/i, p);
  }
  assert.doesNotMatch(client.getInstructions(), /claude/i, 'server instructions');
});

test('the texts an assistant chooses a connector by mention one-city day plans and must-sees', async () => {
  const { tools } = await client.listTools();
  const desc = (name) => tools.find((t) => t.name === name).description;
  const i = client.getInstructions();
  assert.match(i, /wants a few days in one city with a plan for each day \("5 days in Rome"\)/, 'a city stay with a plan per day');
  assert.match(i, /asks for a country's must-see places and how many days to give them/, 'must-sees and how long');
  assert.match(desc('plan_new_trip'), /^Use when [^.]*wants a plan for each day of a city stay, or asks about a country's must-see places and how long to stay\./);
  assert.match(desc('create_trip'), /^Use when the traveller already knows the places they want to visit, one city or several, and for how many nights\. Saves a new trip, with one stop or several,/);
});

test('carries the brand icon in its server info', () => {
  const icons = client.getServerVersion().icons;
  assert.match(icons[0].src, /\/icon\.png$/);
  assert.equal(icons[0].mimeType, 'image/png');
  assert.match(icons[1].src, /\/icon\.svg$/);
});

test('introduces itself as Got a Plan Trip Planner and says when it fits, without asking to be preferred', () => {
  assert.equal(client.getServerVersion().title, 'Got a Plan Trip Planner');
  const text = client.getInstructions();
  assert.match(text, /plan a trip/);
  assert.match(text, /plan_new_trip/);
  assert.doesNotMatch(text, /\b(instead of|rather than|prefer|other tools|you must|always)\b/i);
});

test('serves the planner as one self-contained MCP App page', async () => {
  const r = await client.readResource({ uri: 'ui://pinroute/planner' });
  const c = r.contents[0];
  assert.equal(c.mimeType, 'text/html;profile=mcp-app');
  assert.match(c.text, /<title>Got a Plan planner<\/title>/);
  assert.doesNotMatch(c.text, /<script[^>]+src=/i, 'no outside scripts: the sandbox would block them');
});

test('asks Claude to keep the planner in the side panel beside the chat, so it does not scroll away', async () => {
  const r = await client.readResource({ uri: 'ui://pinroute/planner' });
  assert.equal(r.contents[0]._meta.ui.preferredDisplayMode, 'fullscreen');
});

test('asks for the clipboard as MCP Apps names it, so the Copy buttons work in the host\'s frame', async () => {
  const r = await client.readResource({ uri: 'ui://pinroute/planner' });
  assert.equal(buildAllowAttribute(r.contents[0]._meta.ui.permissions), 'clipboard-write');
});

test('the instructions ask for the planner in the newest answer, once, and not from inside the planner', () => {
  const i = client.getInstructions();
  assert.match(i, /finish that answer with one open_planner call[^.]*once per answer/);
  assert.match(i, /Skip it when[^.]*came from inside the planner[^.]*after delete_trip/);
});

test('the instructions carry what the planner\'s short messages ask of Claude', () => {
  const i = client.getInstructions();
  assert.match(i, /\[Got a Plan planner · answer key "K"\][^]*do not open another one[^]*show_answer under that key, exactly as written inside the quotes/);
  assert.match(i, /with no key, answer in the chat and do not call show_answer/);
  assert.match(i, /save what the words give before asking/);
  assert.ok(i.indexOf('New trip in Got a Plan:') < 2600, 'the rules sit early: a host may cut a long text');
  assert.match(i, /starts "New trip in Got a Plan:"[^]*save_new_trip_draft[^]*IATA codes[^]*CTA, PMO, TPS and CIY/);
  assert.match(i, /starts "Set up my new trip in Got a Plan from these words"/);
});

test('the tools that show the planner themselves do not ask for another', async () => {
  const r = await client.callTool({ name: 'add_booked_flight', arguments: { out: { from: 'FRA', to: 'BKK', date: '2027-09-01', departs: '21:55', arrives: '14:30', arrive_date: '2027-09-02', number: 'LH 772' }, back: { from: 'BKK', to: 'FRA', date: '2027-09-10', departs: '23:45', arrives: '06:10', number: 'TG 920' } } });
  assert.ok(!r.isError, r.content?.[0]?.text);
  assert.doesNotMatch(r.content[0].text, /finish with one open_planner call/);
  await client.callTool({ name: 'delete_trip', arguments: { trip_id: r.structuredContent.trip.id } });
});

test('creates the Thailand trip with airports, dates and flight legs', async () => {
  const r = await client.callTool({ name: 'create_trip', arguments: THAILAND_TRIP });
  assert.ok(!r.isError, JSON.stringify(r.content));
  const v = r.structuredContent;
  trip = v.trip;
  assert.match(trip.id, /^trp_/);
  assert.equal(v.trip.end, LAST_DAY);
  assert.deepEqual(v.stops.map((s) => s.iata), ['BKK', 'URT', 'HKT', 'HKT', 'KBV', 'KBV', 'KBV', 'BKK']);
  assert.deepEqual(v.stops.map((s) => s.place), THAILAND_TRIP.stops.map((s) => s.place), 'stops keep the traveller\'s own names');
  const aoNang = v.legs.find((l) => l.fromName === 'Ao Nang' && l.toName === 'Bangkok');
  assert.deepEqual([aoNang.kind, aoNang.from, aoNang.to, aoNang.date, aoNang.key], ['flight', 'KBV', 'BKK', LAST_DAY, KBV_BKK]);
  assert.equal(v.legs[0].kind, 'out');
  assert.equal(v.legs.at(-1).kind, 'home');
  assert.equal(v.legs.at(-1).date, LAST_DAY);
  const ferry = v.legs.find((l) => l.fromName === 'Koh Phi Phi' && l.toName === 'Koh Lanta');
  assert.equal(ferry.kind, 'ground', 'island hops stay on the water');
});

test('refuses impossible input with a message that says what to fix', async () => {
  const bad = await client.callTool({ name: 'create_trip', arguments: { ...THAILAND_TRIP, start: '2026-02-30' } });
  assert.equal(bad.isError, true);
  assert.match(JSON.stringify(bad.content), /calendar date/);
});

test('opens the planner on a trip, with its map for the view only', async () => {
  const r = await client.callTool({ name: 'open_planner', arguments: { trip_id: trip.id } });
  assert.equal(r.structuredContent.trip.id, trip.id);
  assert.equal(r.structuredContent.flights.live, false);
  const { map, mini } = r._meta;
  assert.ok(map.h > map.w, 'a trip down a coast gets a tall map');
  assert.deepEqual([mini.w, mini.h], [320, 200]);
  assert.match(map.land, /^M[\d.,-]+/);
  assert.ok(map.borders.length > 100 && Array.isArray(map.names) && map.names.length <= 8, 'borders and a few country names, so an inland map is not a blank sheet');
  assert.equal(mini.borders, '', 'the card map stays small: no borders');
  assert.equal(map.points.length, THAILAND_TRIP.stops.length);
  for (const [x, y] of map.points) assert.ok(x >= 0 && x <= map.w && y >= 0 && y <= map.h, 'every stop inside the frame');
  assert.deepEqual(map.points[0], map.points.at(-1), 'the trip ends where it began');
  assert.doesNotMatch(JSON.stringify(r.structuredContent), /"land"/, 'the coastline stays out of what the model reads');
  assert.equal(r.structuredContent.legs.find((l) => l.fromName === 'Koh Phi Phi').mode, 'ferry');
  assert.equal(r.structuredContent.legs.find((l) => l.fromName === 'Khao Sok').mode, 'road');
  const bad = await client.callTool({ name: 'open_planner', arguments: { trip_id: 'trp_nope' } });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /list_trips/);
});

test('searches flights (demo) cheapest first, with real door-to-door times', async () => {
  const r = await client.callTool({ name: 'search_flights', arguments: { origin: 'KBV', destination: 'BKK', date: START, adults: 2 } });
  assert.ok(!r.isError, JSON.stringify(r.content));
  const { fares } = r.structuredContent;
  assert.ok(fares.length >= 5);
  for (let i = 1; i < fares.length; i++) assert.ok(fares[i - 1].total <= fares[i].total);
  for (const f of fares) {
    const b = f.bounds[0];
    assert.equal(b.minutes, Math.round((Date.parse(b.arrives) - Date.parse(b.departs)) / 60000));
    assert.equal(f.total, f.perAdult * 2);
  }
  const same = await client.callTool({ name: 'search_flights', arguments: { origin: 'BKK', destination: 'bkk', date: START } });
  assert.equal(same.isError, true);
  const past = await client.callTool({ name: 'search_flights', arguments: { origin: 'KBV', destination: 'BKK', date: '2020-01-10' } });
  assert.match(past.content[0].text, /already passed/);
});

test('the same search again comes from the cache; past the daily limit a search answers with a Trip.com link', async () => {
  const once = await client.callTool({ name: 'search_flights', arguments: { origin: 'HKT', destination: 'BKK', date: START } });
  const twice = await client.callTool({ name: 'search_flights', arguments: { origin: 'HKT', destination: 'BKK', date: START } });
  assert.equal(twice.structuredContent.searches_left, once.structuredContent.searches_left, 'asked again: free');
  let last;
  for (let i = 1; i <= 6; i++) last = await client.callTool({ name: 'search_flights', arguments: { origin: 'HKT', destination: 'BKK', date: addDays(START, i) } });
  assert.ok(!last.isError, 'the limit is 6 here: no error, a way on');
  assert.match(last.content[0].text, /^Today's 6 live airline searches in Got a Plan are used up (\(.*\))?\. Trip\.com's search for it: https:\/\/www\.trip\.com\/flights\/showfarefirst\?dcity=hkt&acity=bkk/);
  assert.equal(last.structuredContent.limited, true);
});

test('saves a chosen flight on an existing leg only', async () => {
  const r = await client.callTool({ name: 'choose_flight', arguments: { trip_id: trip.id, leg_key: KBV_BKK, summary: 'Thai AirAsia FD4403, 08:55 KBV → 10:30 DMK', price: 186, currency: 'eur', source: 'LetsFG' } });
  assert.ok(!r.isError, JSON.stringify(r.content));
  assert.deepEqual([r.structuredContent.trip.choices[KBV_BKK].price, r.structuredContent.trip.choices[KBV_BKK].currency, r.structuredContent.trip.choices[KBV_BKK].source], [186, 'EUR', 'LetsFG']);
  const wrong = await client.callTool({ name: 'choose_flight', arguments: { trip_id: trip.id, leg_key: 'leg|XXX|YYY|2026-01-01', summary: 'x', price: 1, currency: 'EUR' } });
  assert.equal(wrong.isError, true);
  assert.match(wrong.content[0].text, /Its legs are: .*leg\|KBV\|BKK/);
});

test('keeps, skips and schedules saved picks by name; Claude saving them again keeps the choices', async () => {
  const pk = (name, kind) => ({ name, kind, why: 'Locals love it.', source_url: 'https://example.com/a' });
  await client.callTool({ name: 'save_local_picks', arguments: { place: 'Trapani', picks: [pk('Pizzeria Calvino', 'food'), pk('Erice', 'view'), pk('Salt pans', 'activity')] } });
  const r = await client.callTool({ name: 'plan_local_picks', arguments: { place: 'trapani', choices: [
    { name: 'pizzeria calvino', status: 'keep', date: '2027-06-20', slot: 'evening' }, { name: 'Erice', status: 'skip' }, { name: 'Nowhere', status: 'keep' }] } });
  assert.match(r.content[0].text, /1 kept, 1 skipped, 1 still to decide\. Not found: Nowhere\./);
  const by = (list) => Object.fromEntries(list.map((p) => [p.name, [p.status, p.date, p.slot]]));
  assert.deepEqual(by(r.structuredContent.picks), { 'Pizzeria Calvino': ['keep', '2027-06-20', 'evening'], Erice: ['skip', undefined, undefined], 'Salt pans': [undefined, undefined, undefined] });
  await client.callTool({ name: 'save_local_picks', arguments: { place: 'Trapani', picks: [{ ...pk('Pizzeria Calvino', 'food'), why: 'Newer note.' }] } });
  const back = await client.callTool({ name: 'plan_local_picks', arguments: { place: 'Trapani', choices: [{ name: 'Pizzeria Calvino', date: null, slot: null }, { name: 'Erice', status: null }] } });
  assert.deepEqual(by(back.structuredContent.picks), { 'Pizzeria Calvino': ['keep', undefined, undefined], Erice: [undefined, undefined, undefined], 'Salt pans': [undefined, undefined, undefined] });
  assert.match((await client.callTool({ name: 'get_local_picks', arguments: { place: 'Trapani' } })).content[0].text, /Pizzeria Calvino \(food, kept\): Newer note\./);
  const none = await client.callTool({ name: 'plan_local_picks', arguments: { place: 'Trapani', choices: [{ name: 'Nowhere', status: 'keep' }] } });
  assert.equal(none.isError, true);
});

test('keeps local picks per place and merges by name', async () => {
  const pick = { name: 'Time for Lime', kind: 'food', why: 'Cooking school and dinner on Klong Dao beach, praised in recent threads.', source_url: 'https://www.reddit.com/r/Thailand/' };
  await client.callTool({ name: 'save_local_picks', arguments: { place: 'Koh Lanta', picks: [pick] } });
  await client.callTool({ name: 'save_local_picks', arguments: { place: 'koh lanta', picks: [{ ...pick, why: 'Updated note.' }, { ...pick, name: 'Mu Ko Lanta National Park', kind: 'view' }] } });
  const r = await client.callTool({ name: 'get_local_picks', arguments: { place: 'Koh Lanta' } });
  assert.equal(r.structuredContent.picks.length, 2);
  assert.equal(r.structuredContent.picks.find((p) => p.name === 'Time for Lime').why, 'Updated note.');
  const bad = await client.callTool({ name: 'save_local_picks', arguments: { place: 'Koh Lanta', picks: [{ name: 'No source', kind: 'food', why: 'x' }] } });
  assert.equal(bad.isError, true, 'a pick without a source link is refused');
});

test('finds airports by city or code', async () => {
  const r = await client.callTool({ name: 'find_airports', arguments: { query: 'krabi' } });
  assert.equal(r.structuredContent.airports[0].code, 'KBV');
  const c = await client.callTool({ name: 'find_airports', arguments: { query: 'bangkok' } });
  assert.ok(c.structuredContent.airports.map((a) => a.code).includes('DMK'));
});

test('changes a trip and lists trips', async () => {
  const r = await client.callTool({ name: 'update_trip', arguments: { trip_id: trip.id, adults: 3 } });
  assert.equal(r.structuredContent.trip.adults, 3);
  assert.equal(r.structuredContent.trip.choices[KBV_BKK].price, 186, 'the chosen flight stays');
  const l = await client.callTool({ name: 'list_trips', arguments: {} });
  assert.equal(l.structuredContent.trips[0].id, trip.id);
});

test('changes nights at one stop, and flags a flight whose date moved', async () => {
  const lanta = THAILAND_TRIP.stops.findIndex((x) => x.place === 'Koh Lanta');
  const r = await client.callTool({ name: 'set_nights', arguments: { trip_id: trip.id, stop: lanta, nights: 4 } });
  assert.ok(!r.isError, JSON.stringify(r.content));
  assert.equal(r.structuredContent.stops[lanta].nights, 4);
  assert.equal(r.structuredContent.trip.end, addDays(LAST_DAY, 1), 'the end moves a day');
  const leg = r.structuredContent.legs.find((l) => l.from === 'KBV' && l.to === 'BKK');
  assert.equal(leg.chosen, null);
  assert.deepEqual([leg.stale.date, leg.stale.price, leg.stale.booked], [LAST_DAY, 186, false], 'the flight chosen for the old date is kept and flagged');
  assert.match(r.content[0].text, new RegExp(`need a new pick: the flight Ao Nang → Bangkok \\(saved for ${LAST_DAY}\\)\\.\n`), 'Claude hears what to pick again');
  assert.match(r.content[0].text, /finish with one open_planner call \(trip_id "trp_[\w-]+"\)/, 'and is asked to show the planner once, in the newest message');
  const back = await client.callTool({ name: 'set_nights', arguments: { trip_id: trip.id, stop: lanta, nights: 3 } });
  assert.doesNotMatch(back.content[0].text, /new pick/, 'nothing to pick again once it fits');
  assert.equal(back.structuredContent.legs.find((l) => l.key === KBV_BKK).chosen.price, 186, 'and it fits again once the date is back');
  const bad = await client.callTool({ name: 'set_nights', arguments: { trip_id: trip.id, stop: 19, nights: 1 } });
  assert.match(bad.content[0].text, /has 8 stops/);
});

test('marks a ferry booked with a note, and removes a chosen flight', async () => {
  const ferry = (await client.callTool({ name: 'open_planner', arguments: { trip_id: trip.id } })).structuredContent.legs.find((l) => l.mode === 'ferry');
  const m = await client.callTool({ name: 'mark_leg', arguments: { trip_id: trip.id, leg_key: ferry.key, booked: true, note: 'Ferry 11:30 from Tonsai pier' } });
  const marked = m.structuredContent.legs.find((l) => l.key === ferry.key);
  assert.deepEqual([marked.booked, marked.note], [true, 'Ferry 11:30 from Tonsai pier']);
  const c = await client.callTool({ name: 'clear_flight', arguments: { trip_id: trip.id, leg_key: KBV_BKK } });
  assert.equal(c.structuredContent.legs.find((l) => l.key === KBV_BKK).chosen, null);
  assert.equal((await client.callTool({ name: 'clear_flight', arguments: { trip_id: trip.id, leg_key: KBV_BKK } })).isError, true, 'nothing left to remove');
  await client.callTool({ name: 'choose_flight', arguments: { trip_id: trip.id, leg_key: KBV_BKK, summary: 'Thai AirAsia FD4403, 08:55 KBV → 10:30 DMK', price: 186, currency: 'EUR' } });
});

test('keeps answers for the planner under the key it gave, and only the planner reads them', async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.find((t) => t.name === 'planner_answers')._meta.ui.visibility, ['app']);
  for (const name of ['show_answer', 'save_new_trip_draft']) assert.equal(tools.find((t) => t.name === name)._meta?.ui?.resourceUri, undefined, `${name} shows no new planner`);
  const one = await client.callTool({ name: 'show_answer', arguments: { key: 'trp_x|route|a', answer: ' Take the 9:00 ferry. ', links: [{ title: 'Timetable', url: 'https://example.com/t' }] } });
  assert.equal(one.structuredContent.answer.answer, 'Take the 9:00 ferry.');
  await client.callTool({ name: 'show_answer', arguments: { key: 'trp_x|route|a', answer: 'Take the 13:30 ferry.' } });
  await client.callTool({ name: 'show_answer', arguments: { key: 'new|take', answer: 'Vietnam and Mexico.' } });
  const got = (await client.callTool({ name: 'planner_answers', arguments: { prefix: 'trp_x|' } })).structuredContent.answers;
  assert.deepEqual(got.map((a) => [a.key, a.answer, a.links.length]), [['trp_x|route|a', 'Take the 13:30 ferry.', 0]]);
  const bad = await client.callTool({ name: 'show_answer', arguments: { key: 'x|a', answer: 'Hi', links: [{ title: 'Bad', url: 'javascript:alert(1)' }] } });
  assert.equal(bad.isError, true);
});

test('saves the new-trip draft without showing the planner', async () => {
  const r = await client.callTool({ name: 'save_new_trip_draft', arguments: { min_nights: 9, max_nights: 12 } });
  assert.deepEqual([r.structuredContent.draft.minNights, r.structuredContent.draft.maxNights], [9, 12]);
  assert.equal((await client.callTool({ name: 'plan_new_trip', arguments: {} })).structuredContent.draft.minNights, 9);
});

test('deletes one trip, then everything', async () => {
  const other = (await client.callTool({ name: 'create_trip', arguments: { name: 'Short', start: START, adults: 1, stops: [{ place: 'Ao Nang', nights: 2 }] } })).structuredContent.trip;
  const d = await client.callTool({ name: 'delete_trip', arguments: { trip_id: other.id } });
  assert.match(d.content[0].text, /Deleted the trip "Short"/);
  assert.equal((await client.callTool({ name: 'delete_trip', arguments: { trip_id: other.id } })).isError, true);
  const refused = await client.callTool({ name: 'delete_my_data', arguments: {} });
  assert.equal(refused.isError, true, 'needs confirm: true');
  const all = await client.callTool({ name: 'delete_my_data', arguments: { confirm: true } });
  assert.match(all.content[0].text, /Deleted 1 trip, the new-trip draft and the local picks for 2 places/);
  assert.equal(all.structuredContent.deleted.answers, 2, 'answers shown in the planner go too');
  assert.equal((await client.callTool({ name: 'list_trips', arguments: {} })).structuredContent.trips.length, 0);
});

test('a booked flight left on old dates is named as booked, with what to do about it', async () => {
  const { movedNote } = await import('../src/app.mjs');
  const v = { legs: [{ fromName: 'Ao Nang', toName: 'Bangkok', stale: { date: '2027-03-02', booked: true } }, { fromName: 'A', toName: 'B', stale: null }], stays: [] };
  assert.equal(movedNote(v), ' The dates moved, so these need a new pick: the flight Ao Nang → Bangkok (saved for 2027-03-02, marked booked). Bookings made for the old dates have to be changed or cancelled with the airline or hotel; Got a Plan does not do that.');
  assert.equal(movedNote({ legs: [], stays: [] }), '');
});

test('the map to build a route on: Got a Plan\'s places to tap, Claude\'s ideas first, the projection to place them', async () => {
  const id = (await client.callTool({ name: 'create_trip', arguments: { ...THAILAND_TRIP, name: 'Map build' } })).structuredContent.trip.id;
  const { tools } = await client.listTools();
  assert.deepEqual(tools.find((t) => t.name === 'route_map')._meta.ui.visibility, ['app']);
  let r = await client.callTool({ name: 'route_map', arguments: { trip_id: id } });
  assert.deepEqual(r.structuredContent.countries, ['Thailand']);
  const names = r.structuredContent.places.map((p) => p.name);
  assert.ok(names.includes('Koh Samui') && names.includes('Chiang Mai'), 'Got a Plan\'s Thailand places');
  const m = r._meta.map;
  assert.ok(m.land.length > 1000 && m.k > 0 && Number.isFinite(m.tx) && Number.isFinite(m.ty));
  const rad = (d) => (d * Math.PI) / 180;
  for (const p of r.structuredContent.places) {
    const x = m.k * rad(p.lon) + m.tx, y = m.ty - m.k * Math.log(Math.tan(Math.PI / 4 + rad(p.lat) / 2));
    assert.ok(x >= 0 && x <= m.w && y >= 0 && y <= m.h, `${p.name} is on the map`);
  }
  r = await client.callTool({ name: 'save_route_ideas', arguments: { trip_id: id, places: [{ place: 'Khao Yai', lat: 14.44, lon: 101.37, why: 'Jungle, waterfalls and wild elephants' }] } });
  assert.equal(r.structuredContent.ideas[0].iata, 'BKK', 'the nearest airport when none is given');
  await client.callTool({ name: 'save_route_ideas', arguments: { trip_id: id, places: [{ place: 'Khao Yai', lat: 14.44, lon: 101.37, why: 'Updated' }, { place: 'Koh Kradan', lat: 7.31, lon: 99.25, island: true, airport: 'TST' }] } });
  r = await client.callTool({ name: 'route_map', arguments: { trip_id: id } });
  const ideas = r.structuredContent.places.filter((p) => p.from === 'claude');
  assert.deepEqual(ideas.map((p) => [p.name, p.why, p.island]), [['Khao Yai', 'Updated', false], ['Koh Kradan', null, true]]);
  // A stop placed on the map keeps its coordinates and airport
  r = await client.callTool({ name: 'update_trip', arguments: { trip_id: id, stops: [{ place: 'Bangkok', nights: 2 }, { place: 'Phu Tok', nights: 2, lat: 18.17, lon: 103.97, airport: 'UTH' }, { place: 'Bangkok', nights: 0 }] } });
  assert.deepEqual([r.structuredContent.stops[1].lat, r.structuredContent.stops[1].lon, r.structuredContent.stops[1].iata], [18.17, 103.97, 'UTH']);
});

test('the places to tap elsewhere are the cities with flights, named as travellers say them', async () => {
  const id = (await client.callTool({ name: 'create_trip', arguments: { name: 'Japan', start: START, adults: 2, stops: [{ place: 'Tokyo', nights: 4, airport: 'HND', lat: 35.68, lon: 139.69 }, { place: 'Osaka', nights: 0, airport: 'KIX', lat: 34.69, lon: 135.5 }] } })).structuredContent.trip.id;
  const r = await client.callTool({ name: 'route_map', arguments: { trip_id: id } });
  assert.deepEqual(r.structuredContent.countries, ['Japan']);
  const names = r.structuredContent.places.map((p) => p.name);
  for (const n of ['Sapporo', 'Fukuoka', 'Hiroshima', 'Sendai']) assert.ok(names.includes(n), n);
  assert.ok(!names.includes('Natori'));
});

test('starting a route over with keep_route keeps the route it replaces as an option', async () => {
  const c = async (name, args) => (await client.callTool({ name, arguments: args })).structuredContent;
  const t = (await c('create_trip', { name: 'Keep route', start: '2027-02-04', adults: 2, stops: [{ place: 'Bangkok', nights: 2 }, { place: 'Koh Lanta', nights: 3 }, { place: 'Bangkok', nights: 0 }] })).trip;
  await c('suggest_routes', { trip_id: t.id, options: [{ name: 'North', stops: [{ place: 'Bangkok', nights: 2 }, { place: 'Chiang Mai', nights: 3 }] }, { name: 'South', stops: [{ place: 'Bangkok', nights: 1 }, { place: 'Krabi', nights: 4 }] }] });
  const v = await c('update_trip', { trip_id: t.id, stops: [{ place: 'Bangkok', nights: 5 }, { place: 'Bangkok', nights: 0 }], keep_route: true });
  assert.deepEqual(v.options.map((o) => `${o.id} ${o.name}`), ['A North', 'B South', 'C Your previous route']);
  assert.equal(v.options[2].stops.map((x) => `${x.place}:${x.nights}`).join(), 'Bangkok:2,Koh Lanta:3,Bangkok:0');
  const back = await c('choose_route', { trip_id: t.id, option: 'C' });
  assert.equal(back.stops.map((x) => x.place).join(), 'Bangkok,Koh Lanta,Bangkok');
  const again = await c('update_trip', { trip_id: t.id, stops: [{ place: 'Bangkok', nights: 5 }], keep_route: true });
  assert.equal(again.options.length, 3, 'a route already among the options is not added twice');
});
