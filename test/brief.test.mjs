// Reading the traveller's own words into the new-trip draft, so the planner can answer at once
import test from 'node:test';
import assert from 'node:assert/strict';
import { readBrief, briefArgs } from '../src/brief.mjs';

const TODAY = '2026-12-02';
const read = (w) => readBrief(w, TODAY);

test('a month, a length and a budget; "from Berlin" is the airport side, not a country to visit', () => {
  const b = read('warm in February, 10 days, from Berlin, about €1,000');
  assert.deepEqual(b.fields, { from: '2027-02-01', until: '2027-02-28', minNights: 9, maxNights: 11, budget: 1000, budgetCurrency: 'EUR' });
  assert.equal(b.dated, true);
  assert.equal(b.placed, false);
});

test('a country, a month, weeks and interests', () => {
  const b = read('I want to go on a trip to Japan in April for two weeks, cities and some hiking');
  assert.equal(b.fields.country, '392');
  assert.equal(b.fields.from, '2027-04-01');
  assert.equal([b.fields.minNights, b.fields.maxNights].join('-'), '13-16');
  assert.deepEqual(b.fields.interests, ['city', 'hiking']);
  assert.equal(b.fields.adults, undefined, '"for two weeks" is not two travellers');
});

test('a month already begun runs from today; a month that has passed this year is next year\'s', () => {
  assert.equal(read('in December').fields.from, TODAY);
  assert.equal(read('in March').fields.from, '2027-03-01');
  assert.equal(readBrief('in March', '2026-03-10').fields.from, '2026-03-10');
});

test('seasons, two months and a window that holds the trip', () => {
  assert.deepEqual([read('summer').fields.from, read('summer').fields.until], ['2027-06-01', '2027-08-31']);
  assert.equal(read('december to january').fields.until, '2027-01-31');
  const b = read('three weeks in July');
  assert.ok(b.fields.until >= '2027-07-31' && b.fields.maxNights === 23);
});

test('travellers: adults, children\'s ages, solo, a couple', () => {
  const b = read('2 adults and 2 kids aged 6 and 9, budget 4k');
  assert.equal(b.fields.adults, 2);
  assert.deepEqual(b.fields.children, [6, 9]);
  assert.equal(b.fields.budget, 4000);
  assert.equal(read('solo trip').fields.adults, 1);
  assert.equal(read('a honeymoon').fields.adults, 2);
});

test('several countries are compared; a plain number is not a budget', () => {
  const b = read('Italy or Spain in sept for a long weekend');
  assert.deepEqual(b.fields.compare, ['380', '724']);
  assert.equal(b.fields.minNights, 2);
  assert.equal(read('10 days in Peru').fields.budget, undefined);
  assert.equal(read('$2,500 for us two').fields.budgetCurrency, 'USD');
});

test('words it cannot read give nothing to go on, so Claude is asked', () => {
  for (const w of ['we want to relax', 'somewhere with good food and no crowds', '']) { const b = read(w); assert.equal(b.dated || b.placed, false, w); }
});

test('the arguments for plan_new_trip keep the words as the wishes', () => {
  const words = 'Peru in May, 2 weeks';
  const a = briefArgs(read(words), words);
  assert.equal(a.reset, true);
  assert.equal(a.wishes, words);
  assert.equal(a.country, '604');
  assert.equal(a.free_from, '2027-05-01');
  assert.equal(a.min_nights, 13);
});
