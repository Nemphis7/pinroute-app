// What to see comes before where to stay: while a hotel is open the answers name things saved that the traveller never
// chose from, or say that nothing is saved, and stay quiet once there is an answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seeFirst } from '../src/hotels.mjs';
import { startServer, connect, START, addDays } from './helpers.mjs';

const pick = (name, extra = {}) => ({ name, kind: 'activity', ...extra });
const st = (place, extra = {}) => ({ place, chosen: null, ...extra });
const from = (m) => (p) => m[p] || [];

test('nothing saved, or saved and never chosen from: said for when sights or a hotel come up, with a way out', () => {
  const line = seeFirst([st('Paris')], from({}));
  assert.match(line, /^ Things to see come before the hotel, .*: nothing saved yet for Paris\. When sights or a hotel there come up, /);
  assert.match(line, /unless the chat already says so or they leave it to you/);
  assert.match(seeFirst([st('Paris')], from({ Paris: [pick('Bistro', { kind: 'food' })] })), /nothing saved yet for Paris/, 'food alone is nothing to see');
  const picks = from({ Paris: ['Louvre', 'Orsay', 'Marais', 'Montmartre'].map((n) => pick(n)) });
  assert.match(seeFirst([st('Paris'), st('Reims')], picks), /: 4 saved for Paris and none chosen yet \(Louvre, Orsay, Marais and 1 more\) and nothing saved yet for Reims\. /);
});

test('quiet once there is an answer: one kept, all skipped, or a hotel chosen', () => {
  assert.equal(seeFirst([st('Paris')], from({ Paris: [pick('Louvre', { status: 'keep' }), pick('Orsay')] })), '');
  assert.equal(seeFirst([st('Paris')], from({ Paris: [pick('Louvre', { status: 'skip' })] })), '', 'they want nothing of it: not asked again');
  assert.equal(seeFirst([st('Paris', { chosen: { name: 'Hotel' } })], from({ Paris: [pick('Louvre')] })), '');
  assert.equal(seeFirst([st('Paris')], () => undefined), '', 'not known: not said');
});

test('a place stopped at twice is named once, and a long trip names three places', () => {
  assert.equal(seeFirst([st('Paris'), st('Paris')], from({})).match(/Paris/g).length, 1);
  assert.match(seeFirst(['A', 'B', 'C', 'D', 'E'].map((p) => st(p)), from({})), /nothing saved yet for A, B, C and 2 more\./);
});

test('the answers carry it: a new trip, the planner, the hotel link and the saved picks', async () => {
  const srv = await startServer(), client = await connect(srv.url);
  const say = async (name, args) => { const r = await client.callTool({ name, arguments: args }); return [r.content[0].text, r.structuredContent]; };
  try {
    const [made, s] = await say('create_trip', { name: 'Paris', start: addDays(START, 20), adults: 2, stops: [{ place: 'Paris', nights: 4, airport: 'CDG', lat: 48.8566, lon: 2.3522 }] });
    assert.match(made, /What they want to see comes next, before any hotel\./);
    const trip_id = s.trip.id;
    assert.match((await say('open_planner', { trip_id }))[0], /Things to see come before the hotel.*nothing saved yet for Paris/);
    const [link] = await say('hotel_link', { trip_id });
    assert.ok(link.indexOf('Things to see come before') > 0 && link.indexOf('Things to see come before') < link.indexOf('Nothing is saved yet about what the traveller wants from a place to stay'), 'what to see is asked before the hotel wishes');
    const [saved] = await say('save_local_picks', { place: 'Paris', picks: [{ name: 'Louvre', kind: 'activity', why: 'Art.', source_url: 'https://example.com/a', lat: 48.8606, lon: 2.3376 }] });
    assert.match(saved, /shows the things to see as photos on the map of Paris, for the traveller to tap the ones they want/);
    const [other] = await say('save_local_picks', { place: 'Rome', picks: [{ name: 'Forum', kind: 'activity', why: 'Old.', source_url: 'https://example.com/c' }] });
    assert.doesNotMatch(other, /as photos on the map/, 'on no trip: no card shows it');
    const [food] = await say('save_local_picks', { place: 'Paris', picks: [{ name: 'Bistro', kind: 'food', why: 'Good.', source_url: 'https://example.com/b' }] });
    assert.doesNotMatch(food, /as photos on the map/);
    await say('plan_local_picks', { place: 'Paris', choices: [{ name: 'Louvre', status: 'keep' }] });
    assert.doesNotMatch((await say('open_planner', { trip_id }))[0], /Things to see come/);
    assert.doesNotMatch((await say('hotel_link', { trip_id }))[0], /Things to see come/);
  } finally { await client.close(); srv.server.close(); }
});
