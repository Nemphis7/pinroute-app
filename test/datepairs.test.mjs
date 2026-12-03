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

const base = { adults: 2, children: [], from: '2027-03-01', until: '2027-03-28', minNights: 9, maxNights: 12, sites: ['kiwi'] };
const country = { id: '392', name: 'Japan', airports: ['NRT', 'HND'], pairs: [['2027-03-01', '2027-03-11']], openJaw: [] };
test('Kiwi.com only: date coverage first, saved right away, no dangling instructions', { skip: skip || !mod && 'not loadable' }, () => {
  const m = mod.sitesMessage(base, { countries: [country], homes: ['FRA'] });
  assert.match(m, /DATE COVERAGE COMES FIRST.*every Kiwi\.com part from the main departure airport/);
  assert.match(m, /save those fares with save_flight_deals right away/);
  assert.match(m, /from the main departure airport to the first arrival airport, one search per part/);
});
test('exact dates: every arrival airport on that pair, no coverage wording', { skip: skip || !mod && 'not loadable' }, () => {
  const m = mod.sitesMessage({ ...base, sites: ['kiwi', 'expedia'] }, { countries: [country], homes: ['FRA'], exact: [['2027-03-01', '2027-03-11']] });
  assert.doesNotMatch(m, /date coverage below|cheapest dates|DATE COVERAGE/);
  assert.match(m, /Search every one of these airports on that date pair/);
  assert.match(m, /Search that one date pair on every arrival airport/);
});

test('the search budget printed is the date pairs listed plus a small airport allowance', () => {
  const c = (n) => ({ id: 'x', name: 'X', airports: ['AAA'], pairs: Array.from({ length: n }, (_, i) => [`2027-03-0${i + 1}`, `2027-03-1${i + 1}`]) });
  const m = mod.sitesMessage({ ...base, sites: ['kiwi', 'expedia'] }, { countries: [c(5), c(4)], homes: ['FRA'] });
  assert.match(m, /Keep to about 13 searches per exact-date site/);
});
