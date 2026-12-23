// A hotel's price is the total for its stay. The replies say it back with the nights and what one night comes to, so a
// price looked up for fewer nights stands out, and one carried over to a stay of another length is named.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, START } from './helpers.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };
const text = (r) => r.content[0].text;
const paris = async (nights, extra = {}) => (await call('create_trip', { name: 'Paris', start: START, adults: 2, stops: [{ place: 'Paris', nights }], ...extra })).structuredContent;

test('a chosen hotel is said back with its nights and the price of one', async () => {
  const v = await paris(4), at = { trip_id: v.trip.id, stay_key: v.stays[0].key };
  assert.match(text(await call('choose_stay', { ...at, name: 'Hôtel A', price: 540, currency: 'eur' })), /: Hôtel A \(EUR 540 for all 4 nights, EUR 135 a night\)\./);
  assert.match(text(await call('choose_stay', { ...at, name: 'Hôtel A' })), /: Hôtel A\./, 'no price, nothing made up');
  const one = await paris(1);
  assert.match(text(await call('choose_stay', { trip_id: one.trip.id, stay_key: one.stays[0].key, name: 'Hôtel A', price: 120, currency: 'EUR' })), /\(EUR 120 for the 1 night\)/);
});

test('hotel options are said back the same way, with what to do about a price for fewer nights', async () => {
  const v = await paris(4), at = { trip_id: v.trip.id, stay_key: v.stays[0].key };
  const r = await call('save_stay_options', { ...at, options: [{ name: 'Hôtel A', price: 540, currency: 'EUR' }, { name: 'Hôtel B', price: 130, currency: 'EUR' }, { name: 'Hôtel C' }] });
  assert.match(text(r), /Prices as saved: Hôtel A EUR 540 for all 4 nights, EUR 135 a night; Hôtel B EUR 130 for all 4 nights, EUR 33 a night\. One that covers fewer than 4 nights needs its total/);
  assert.doesNotMatch(text(await call('save_stay_options', { ...at, options: [{ name: 'Hôtel C' }] })), /Prices/);
});

test('after a night is added, the old price is said to be for fewer nights, and saving it again is caught', async () => {
  const v = await paris(3);
  await call('choose_stay', { trip_id: v.trip.id, stay_key: v.stays[0].key, name: 'Hôtel A', price: 420, currency: 'EUR' });
  const more = await call('set_nights', { trip_id: v.trip.id, stop: 0, nights: 4 });
  assert.match(text(more), /Hôtel A in Paris \(saved for .+; its EUR 420 was for 3 nights, the stay has 4 now\)/);
  const at = { trip_id: v.trip.id, stay_key: more.structuredContent.stays[0].key, name: 'Hôtel A', currency: 'EUR' };
  const same = text(await call('choose_stay', { ...at, price: 420 }));
  assert.match(same, /That is the price saved for 3 nights, and this stay has 4 now: look up the total for all 4 and save it again\./);
  assert.doesNotMatch(text(await call('choose_stay', { ...at, price: 560 })), /price saved for/);
});

test('the same nights on other days: the price still fits, so nothing is said about it', async () => {
  const v = await paris(3);
  await call('choose_stay', { trip_id: v.trip.id, stay_key: v.stays[0].key, name: 'Hôtel A', price: 420, currency: 'EUR' });
  const moved = await call('update_trip', { trip_id: v.trip.id, start: v.stays[0].checkout });
  assert.match(text(moved), /Hôtel A in Paris \(saved for [^;]+\)/);
  assert.doesNotMatch(text(await call('choose_stay', { trip_id: v.trip.id, stay_key: moved.structuredContent.stays[0].key, name: 'Hôtel A', price: 420, currency: 'EUR' })), /price saved for/);
});
