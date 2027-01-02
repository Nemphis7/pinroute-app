// Official travel advice: nothing is kept in the app. Whenever a country joins the plan, the reply tells the assistant to look up
// what the traveller's own government says about it today, and never about the country they set off from
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, START } from './helpers.mjs';
import { adviceNote } from '../src/app.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const say = async (name, args) => (await client.callTool({ name, arguments: args })).content[0].text;

test('the note names each country once, but not the one they set off from', () => {
  assert.match(adviceNote(['SA', 'JO', 'SA', 'DE'], 'DE'), /travelling to Saudi Arabia and Jordan\./);
  assert.equal(adviceNote(['DE', null, undefined], 'DE'), '');
  assert.equal(adviceNote([]), '');
});

test('a country named for a new trip gets the note once, and a change of nights does not repeat it', async () => {
  assert.match(await say('save_new_trip_draft', { country: 'Saudi Arabia' }), /Travel advice: .*Saudi Arabia/);
  assert.doesNotMatch(await say('save_new_trip_draft', { min_nights: 9 }), /Travel advice/);
  assert.doesNotMatch(await say('save_new_trip_draft', { country: 'Saudi Arabia', max_nights: 12 }), /Travel advice/);
  assert.match(await say('save_new_trip_draft', { compare: ['Saudi Arabia', 'Jordan', 'Oman'] }), /travelling to Jordan and Oman\./);
  assert.doesNotMatch(await say('save_new_trip_draft', { compare: ['Saudi Arabia', 'Jordan'] }), /Travel advice/);
});

test('a trip gets it when it is made and when its route enters another country', async () => {
  const made = await say('create_trip', { name: 'Desert', start: START, adults: 2, stops: [{ place: 'Amman', airport: 'AMM', nights: 3 }] });
  assert.match(made, /travelling to Jordan\./);
  const id = made.match(/trp_[\w-]+/)[0], stops = [{ place: 'Amman', airport: 'AMM', nights: 2 }, { place: 'Petra', airport: 'AMM', nights: 2 }];
  assert.doesNotMatch(await say('update_trip', { trip_id: id, stops }), /Travel advice/);
  assert.match(await say('update_trip', { trip_id: id, stops: [...stops, { place: 'Riyadh', airport: 'RUH', nights: 2 }] }), /travelling to Saudi Arabia\./);
});

test('a trip started without flights carries it, for the planner too', async () => {
  const r = await client.callTool({ name: 'start_trip_without_flights', arguments: { country: 'Saudi Arabia' } });
  assert.match(r.content[0].text, /travelling to Saudi Arabia\./);
  assert.match(r.structuredContent.advice, /^Travel advice: .*Saudi Arabia/);
});

test('a route option through another country gets it, the country they set off from does not', async () => {
  const made = await say('create_trip', { name: 'By car', start: START, adults: 2, stops: [{ place: 'Munich', airport: 'MUC', nights: 0 }, { place: 'Verona', airport: 'VRN', nights: 4 }, { place: 'Munich', airport: 'MUC', nights: 0 }] });
  assert.match(made, /travelling to Italy\./);
  const id = made.match(/trp_[\w-]+/)[0];
  const route = (name, extra) => ({ name, stops: [{ place: 'Verona', airport: 'VRN', nights: 2 }, { place: extra[0], airport: extra[1], nights: 2 }] });
  assert.match(await say('suggest_routes', { trip_id: id, options: [route('Lakes', ['Milan', 'MXP']), route('Coast', ['Split', 'SPU'])] }), /travelling to Croatia\./);
});
