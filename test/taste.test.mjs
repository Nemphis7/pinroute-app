// What the traveller wants from a trip: stay or travel around, what to do and how they eat, saved on the trip
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, THAILAND_TRIP } from './helpers.mjs';
const Y = new Date().getUTCFullYear() + 1; // next year: always ahead of the server's clock

let srv, client, id;
const call = async (name, args) => client.callTool({ name, arguments: args });
before(async () => {
  srv = await startServer();
  client = await connect(srv.url);
  id = (await call('create_trip', THAILAND_TRIP)).structuredContent.trip.id;
});
after(async () => { await client.close(); srv.server.close(); });

test('a new trip has no wishes yet', async () => {
  const t = (await call('open_planner', { trip_id: id })).structuredContent.trip;
  assert.equal(t.style, null);
  assert.deepEqual(t.interests, []);
  assert.deepEqual(t.diet, []);
});

test('style, interests and diet are saved, tidied and can be cleared', async () => {
  let t = (await call('update_trip', { trip_id: id, style: 'around', interests: ['Hiking', ' hiking ', 'temples'], diet: ['Vegetarian'] })).structuredContent.trip;
  assert.equal(t.style, 'around');
  assert.deepEqual(t.interests, ['Hiking', 'temples']);
  assert.deepEqual(t.diet, ['Vegetarian']);
  t = (await call('update_trip', { trip_id: id, name: 'Thailand' })).structuredContent.trip;
  assert.deepEqual(t.interests, ['Hiking', 'temples'], 'fields left out stay');
  t = (await call('update_trip', { trip_id: id, interests: [], diet: [] })).structuredContent.trip;
  assert.deepEqual(t.interests, []);
  assert.deepEqual(t.diet, []);
});

test('style can be cleared, and more than eight interests are accepted', async () => {
  let t = (await call('update_trip', { trip_id: id, style: 'base', interests: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'] })).structuredContent.trip;
  assert.equal(t.style, 'base');
  assert.equal(t.interests.length, 9);
  t = (await call('update_trip', { trip_id: id, style: 'none' })).structuredContent.trip;
  assert.equal(t.style, null);
});

test('interests from the new-trip draft reach the trip, by their names', async () => {
  await call('save_new_trip_draft', { country: 'TH', free_from: Y + '-03-01', free_until: Y + '-03-20', min_nights: 5, max_nights: 7, home_airports: ['FRA'], interests: ['city', 'hiking'] });
  const r = await call('start_trip_without_flights', {});
  assert.ok(!r.isError, r.content?.[0]?.text);
  assert.deepEqual(r.structuredContent.trip.interests, ['Cities', 'Hiking']);
});

test('places on the route map say which wishes they fit', async () => {
  await call('update_trip', { trip_id: id, interests: ['Beaches', 'Hiking'] });
  const r = (await call('route_map', { trip_id: id })).structuredContent;
  const fit = r.places.filter((p) => p.fit?.length);
  assert.ok(fit.length > 0 && fit.length < r.places.length, 'some places fit, not all');
  assert.ok(fit.every((p) => p.fit.every((w) => ['Beaches', 'Hiking'].includes(w))));
});
