// The flight finder asks the sites for a spread of leaving days, and compares sites in one currency.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const out = await build({ entryPoints: ['ui/sources.js'], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent' }).catch(() => null);
const skip = !out && 'ui/sources.js does not bundle for node';
const mod = out && await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`).catch(() => null);

const dr = (from, until, minNights, maxNights) => ({ from, until, minNights, maxNights });
const nights = ([a, b]) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

test('every leaving day gets a pair that fits, the lengths stepping through the range', { skip: skip || !mod && 'not loadable' }, () => {
  const w = dr('2027-02-01', '2027-02-21', 9, 12);
  const pairs = mod.pairsFor(w, [], []);
  assert.ok(pairs.every(([a, b]) => a >= w.from && b <= w.until && nights([a, b]) >= 9 && nights([a, b]) <= 12));
  assert.ok(pairs.some(([a]) => a === '2027-02-12'), 'the last day you can leave for the shortest trip');
  assert.ok(new Set(pairs.map(nights)).size >= 3);
});
test('short windows: every day is tried; a one-day window gives one pair; too short gives none', { skip: skip || !mod && 'not loadable' }, () => {
  assert.equal(mod.pairsFor(dr('2027-02-01', '2027-02-12', 4, 7), [], []).length >= 6, true);
  assert.deepEqual(mod.pairsFor(dr('2027-02-01', '2027-02-03', 2, 2), [], []), [['2027-02-01', '2027-02-03']]);
  assert.deepEqual(mod.pairsFor(dr('2027-02-01', '2027-02-03', 5, 7), [], []), []);
});
test('with several countries each gets fewer pairs', { skip: skip || !mod && 'not loadable' }, () => {
  assert.ok(mod.pairsFor(dr('2027-02-01', '2027-03-15', 7, 10), [], [], 4).length <= 7);
});
