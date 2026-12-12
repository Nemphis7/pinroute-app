// The price calendar on the Flights step puts every fare in one currency before it compares days: fares saved from
// sites in dollars or pounds next to fares in euros, so the cheapest day is the cheapest in money, not in digits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inOneCurrency, toEur } from '../src/discover.mjs';

const f = (depart, pp, currency) => ({ depart, return: '2027-03-20', pp, currency });

test('fares that share one currency stay as they are, whatever the traveller\'s currency', () => {
  const fares = [f('2027-03-01', 400, 'USD'), f('2027-03-02', 380, 'usd')];
  const r = inOneCurrency(fares, 'EUR');
  assert.equal(r.currency, 'USD');
  assert.equal(r.rough, false);
  assert.deepEqual(r.fares.map((x) => x.pp), [400, 380]);
});

test('mixed currencies go into the traveller\'s currency at the rough rate, and say so', () => {
  // £130 per person looks cheaper than €150 by its number, but is about €155
  const r = inOneCurrency([f('2027-03-01', 150, 'EUR'), f('2027-03-02', 130, 'GBP')], 'EUR');
  assert.equal(r.currency, 'EUR');
  assert.equal(r.rough, true);
  const [eur, gbp] = r.fares;
  assert.equal(eur.pp, 150);
  assert.equal(eur.was, undefined, 'a fare already in the traveller\'s currency is not converted');
  assert.ok(Math.abs(gbp.pp - toEur(130, 'GBP')) < 1e-9);
  assert.ok(gbp.pp > eur.pp, 'the pound fare is the dearer one');
  assert.deepEqual(gbp.was, { pp: 130, currency: 'GBP' });
  assert.equal(gbp.currency, 'EUR');
});

test('a traveller who thinks in pounds sees the euro fares in pounds', () => {
  const r = inOneCurrency([f('2027-03-01', 100, 'EUR'), f('2027-03-02', 90, 'GBP')], 'GBP');
  assert.equal(r.currency, 'GBP');
  assert.equal(r.fares[1].pp, 90);
  assert.ok(Math.abs(r.fares[0].pp - 83.67) < 0.01);
});

test('a currency without a rate is left out of a mixed calendar; an unknown traveller currency falls back to euros', () => {
  const r = inOneCurrency([f('2027-03-01', 150, 'EUR'), f('2027-03-02', 9, 'XYZ'), f('2027-03-03', 160, 'USD')], 'QQQ');
  assert.equal(r.currency, 'EUR');
  assert.deepEqual(r.fares.map((x) => x.depart), ['2027-03-01', '2027-03-03']);
});

test('no fares: the traveller\'s currency, nothing rough', () => {
  assert.deepEqual(inOneCurrency([], 'gbp'), { fares: [], currency: 'GBP', rough: false });
  assert.deepEqual(inOneCurrency(undefined), { fares: [], currency: 'EUR', rough: false });
});
