// What the traveller wants from a trip: stay or travel around, what to do and how they eat, saved on the trip
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, THAILAND_TRIP } from './helpers.mjs';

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
