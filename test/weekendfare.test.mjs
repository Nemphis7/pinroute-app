// A Friday-to-Sunday fare counts as a better deal than the same price on other days.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weekendShaped } from '../src/discover.mjs';

test('a Friday-to-Sunday fare is weekend-shaped, a Monday-to-Thursday one is not', () => {
  assert.equal(weekendShaped({ depart: '2027-03-05', return: '2027-03-07' }), true);
  assert.equal(weekendShaped({ depart: '2027-03-01', return: '2027-03-04' }), false);
  assert.equal(weekendShaped({ depart: '2027-03-05', return: '2027-03-12' }), false);
});

test('the same fare ranks better as a Friday-to-Sunday trip than Monday to Thursday', async () => {
  const { dealScore, findDest } = await import('../src/discover.mjs');
  const d = findDest('Czechia');
  const mk = (depart, ret) => ({ depart, return: ret, price: 100, adults: 1, currency: 'EUR', km: 300 });
  assert.ok(dealScore(d, mk('2027-03-05', '2027-03-07')) < dealScore(d, mk('2027-03-01', '2027-03-04')));
});
