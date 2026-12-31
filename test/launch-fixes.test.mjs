// Fixes from the pre-launch review: tour searches are also limited for everyone together, and a Trip.com link is priced in
// the currency the traveller thinks in, even for a one-way flight.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { startServer, connect, addDays, START } from './helpers.mjs';
import { fakeAmadeus } from './fake-amadeus.mjs';
const Y = new Date().getUTCFullYear() + 1; // next year: always ahead of the server's clock

let am, srv, client;
before(async () => {
  am = await fakeAmadeus();
  srv = await startServer(null, { AMADEUS_ENABLED: 'on', AMADEUS_API_KEY: 'am-test', AMADEUS_GATEWAY_URL: am.url, ACTIVITY_LIMIT_ALL_PER_DAY: '2' });
  client = await connect(srv.url);
});
after(async () => { await client.close(); srv.server.close(); am.close(); });
const call = async (name, args = {}) => client.callTool({ name, arguments: args });

test('tour searches stop for everyone at the shared daily limit, with a plain answer', async () => {
  for (const place of ['Chiang Mai', 'Phuket']) assert.equal((await call('find_activities', { place })).isError, undefined, place);
  const r = await call('find_activities', { place: 'Krabi' });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /for everyone.*00:00 UTC.*GetYourGuide or Klook/);
});

test('a one-way Trip.com link follows the traveller\'s currency: euros with nothing known, pounds from a London draft', async () => {
  const args = { from: 'KIX', to: 'LHR', depart: START };
  assert.match((await call('flight_link', args)).structuredContent.url, /curr=EUR/);
  await call('plan_new_trip', { reset: true, home_airports: ['LHR'] });
  assert.match((await call('flight_link', args)).structuredContent.url, /curr=GBP/);
  assert.match((await call('flight_link', { ...args, return: addDays(START, 14) })).structuredContent.url, /curr=GBP/);
});

test('a deploy\'s SIGTERM closes the server, lets requests finish and exits cleanly, once', async () => {
  const { onShutdown } = await import('../src/server.mjs');
  const calls = []; let closed;
  const server = { close: (cb) => { calls.push('close'); closed = cb; }, closeIdleConnections: () => calls.push('idle') };
  const lines = [];
  const handler = onShutdown(server, { log: { log: (l) => lines.push(l) }, exit: (c) => calls.push(`exit ${c}`), signals: [], graceMs: 60_000 });
  handler('SIGTERM'); handler('SIGTERM');
  assert.deepEqual(calls, ['close', 'idle'], 'closing starts once and nothing exits while a request is under way');
  closed();
  assert.deepEqual(calls.at(-1), 'exit 0');
  assert.match(lines[0], /SIGTERM/);
});

test('a stop closes the database at the end, also when a request never finishes', async () => {
  const { onShutdown } = await import('../src/server.mjs');
  await call('plan_new_trip', { reset: true });
  const wal = join(process.env.DATA_DIR, 'pinroute.db-wal');   // where the newest changes are until the database is closed
  assert.ok(existsSync(wal));
  const code = await new Promise((exit) => onShutdown({ close() {} }, { log: { log() {} }, exit, signals: [], graceMs: 1 })('SIGTERM'));
  assert.deepEqual([code, existsSync(wal)], [0, false]);
});

test('after the dates move, the flight out does not show the old ticket\'s day as the day to be at the airport', async () => {
  await call('plan_new_trip', { reset: true, country: 'Japan', free_from: Y + '-04-01', free_until: Y + '-04-30', min_nights: 13, max_nights: 15, home_airports: ['LHR'], adults: 2 });
  const d = (await call('save_flight_deals', { country: 'Japan', deals: [{ from: 'LHR', to: 'HND', depart: Y + '-04-06', return: Y + '-04-20', price: 1180, currency: 'GBP', adults: 2, airline: 'ANA', out: 'NH212 11:30 LHR→07:40 HND', back: 'NH211 11:00 HND→15:40 LHR', stops: 0, source: 'Kiwi.com' }] })).structuredContent.deals[0];
  const trip = (await call('start_trip_from_flight', { deal_id: d.id })).structuredContent.trip;
  await call('update_trip', { trip_id: trip.id, start: Y + '-04-09' });
  const out = (await call('open_planner', { trip_id: trip.id })).structuredContent.legs.find((l) => l.kind === 'out');
  assert.equal(out.date, Y + '-04-09');
  assert.equal(out.leaves, undefined);
});

test('a flight that lands two days after it leaves still shows the day to be at the airport', async () => {
  await call('plan_new_trip', { reset: true, country: 'Australia', free_from: Y + '-04-01', free_until: Y + '-04-30', min_nights: 13, max_nights: 15, home_airports: ['LAX'], adults: 2 });
  const d = (await call('save_flight_deals', { country: 'Australia', deals: [{ from: 'LAX', to: 'SYD', depart: Y + '-04-01', arrive: Y + '-04-03', return: Y + '-04-16', price: 1500, currency: 'USD', adults: 2, airline: 'Qantas', out: 'QF12 22:30 LAX→06:20 SYD', back: 'QF11 11:00 SYD→06:00 LAX', stops: 0, source: 'Kiwi.com' }] })).structuredContent.deals[0];
  const trip = (await call('start_trip_from_flight', { deal_id: d.id })).structuredContent.trip;
  const out = (await call('open_planner', { trip_id: trip.id })).structuredContent.legs.find((l) => l.kind === 'out');
  assert.equal(out.date, Y + '-04-03');
  assert.equal(out.leaves, Y + '-04-01');
});
