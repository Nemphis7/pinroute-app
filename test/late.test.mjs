// Which answer the planner may show (ui/late.js): answers that come late, or in another order than their calls set off.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

let late;
let n = 0;
beforeEach(async () => { late = await import(`../ui/late.js?${n += 1}`); });          // each test starts with nothing on its way
// A call whose answer comes when come() is called: the trip's plan, or a place's picks
function send(name, args, content = { trip: { id: args.trip_id } }) {
  let come;
  const r = { structuredContent: content }, done = late.track({ name, arguments: args }, () => new Promise((z) => { come = () => z(r); }));
  return { r, done, come: async () => { await tick(); come(); return done; } };
}
const tick = () => new Promise((z) => setImmediate(z));
const look = (id = 'A') => send('open_planner', { trip_id: id }), nights = (id = 'A') => send('set_nights', { trip_id: id, stop: 0, nights: 4 });

test('a look that set off before a tap is not shown, whether the tap is answered by then or not', async () => {
  const a = look(), tap = nights();
  await a.come();
  assert.equal(late.mayShow(a.r, 'A'), false, 'the tap is still on its way');
  await tap.come();
  assert.equal(late.mayShow(tap.r, 'A'), true);
  assert.equal(late.mayShow(a.r, 'A'), false, 'nor after it');
  const more = nights(), c = look();
  await more.come(); late.mayShow(more.r, 'A'); await c.come();
  assert.equal(late.mayShow(c.r, 'A'), false, 'nor one that set off while the tap was on its way: the server may have answered it first');
  const b = look(); await b.come();
  assert.equal(late.mayShow(b.r, 'A'), true, 'a look from after the tap knows of it');
});

test('of two taps answered in the wrong order the later one stays, and one look sets off when both are in', async () => {
  let looks = 0; late.onMixed(() => { looks += 1; });
  const one = nights(), two = nights();
  await two.come();
  assert.equal(late.mayShow(two.r, 'A'), true);
  assert.equal(looks, 0, 'not while one is on its way');
  await one.come();
  assert.equal(late.mayShow(one.r, 'A'), false);
  assert.equal(looks, 1);
  const alone = nights(); await alone.come();
  assert.equal(looks, 1, 'a tap alone needs no look');
});

test('an answer about a trip that was left is not shown, and opening a trip always is', async () => {
  const a = look('A'), saved = nights('A'), b = look('B');
  await b.come();
  assert.equal(late.mayShow(b.r, 'A', true), true, 'the traveller asked for B');
  await a.come(); await saved.come();
  assert.equal(late.mayShow(a.r, 'B'), false);
  assert.equal(late.mayShow(saved.r, 'B'), false);
  assert.equal(late.mayShow(saved.r, null), false, 'nor on the start screen');
});

test('a change of a plan the host handed over waits for the first look, and is held back when the plan is another one by now', async () => {
  const plan = (nights) => ({ trip: { id: 'A' }, stops: [{ place: 'Lisbon', nights }] });
  const shown = [], sent = [];
  const tap = (args) => late.track({ name: 'set_nights', arguments: args }, async () => { sent.push(args.trip_id); return { structuredContent: plan(3) }; });
  const handed = (now) => late.handedOver({ ...plan(3), note: 'only in the first answer' }, async () => ({ structuredContent: plan(now) }), (r) => shown.push(r.structuredContent.stops[0].nights));
  handed(3); await tap({ trip_id: 'A' });
  assert.deepEqual([sent, shown], [['A'], []], 'the same plan: the tap goes out, nothing is drawn');
  handed(6);
  await tap({ trip_id: 'B' });
  assert.deepEqual(sent, ['A', 'B'], 'another trip has nothing to do with it');
  await assert.rejects(tap({ trip_id: 'A' }), { message: late.OLD_PLAN });
  assert.deepEqual([sent, shown], [['A', 'B'], [6]], 'the tap stays here, the plan as it is now is shown');
  await tap({ trip_id: 'A' });
  assert.equal(sent.length, 3, 'the next tap is made on that plan');
});

test('a first look that fails lets no change out, and the next tap asks again', async () => {
  let up = false; const sent = [];
  late.handedOver({ trip: { id: 'A' } }, async () => { if (!up) throw new Error('down'); return { structuredContent: { trip: { id: 'A' } } }; }, () => {});
  const tap = () => late.track({ name: 'set_nights', arguments: { trip_id: 'A' } }, async () => { sent.push(1); return {}; });
  await assert.rejects(tap(), { message: 'down' });
  up = true; await tap();
  assert.equal(sent.length, 1);
});
