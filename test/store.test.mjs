// The database: rows belong to one owner, version 0.1's store.json moves in once, and the developer can take over
// the trips saved before sign-in. Runs in child processes where a fresh data folder matters.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const STORE = new URL('../src/store.mjs', import.meta.url).href;
const run = (dir, code) => JSON.parse(execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e',
  `const s = await import(${JSON.stringify(STORE)}); const out = await (async () => { ${code} })(); console.log(JSON.stringify(out));`],
{ env: { ...process.env, DATA_DIR: dir, RAILWAY_VOLUME_MOUNT_PATH: '' } }).toString());

test('moves version 0.1\'s store.json in once, as the local owner\'s', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pinroute-old-'));
  writeFileSync(join(dir, 'store.json'), JSON.stringify({
    trips: { trp_old: { id: 'trp_old', name: 'Plan B', start: '2026-11-14', adults: 2, stops: [{ place: 'Bangkok', nights: 1, iata: 'BKK' }], choices: {}, created: '2026-11-22T14:00:00.000Z', updated: '2026-11-22T14:00:00.000Z' } },
    picks: { 'koh-lanta': [{ name: 'Time for Lime', kind: 'food', why: 'x', source_url: 'https://example.com' }] },
  }));
  const first = run(dir, 'return { trips: s.listTrips(s.LOCAL).map((t) => t.name), picks: s.getPicks(s.LOCAL, "Koh Lanta").length };');
  assert.deepEqual(first, { trips: ['Plan B'], picks: 1 });
  assert.ok(!existsSync(join(dir, 'store.json')) && existsSync(join(dir, 'store.json.imported')), 'the old file is set aside');
  assert.deepEqual(run(dir, 'return s.listTrips(s.LOCAL).length;'), 1, 'not imported twice');
});

test('what could not be done on opening is said on every check, stops nobody from reading, and is done once it can be', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pinroute-part-'));
  const out = run(dir, `
    const { DatabaseSync } = await import('node:sqlite'), { writeFileSync } = await import('node:fs');
    const trip = (id) => ({ id, name: id, start: '2027-05-01', adults: 2, stops: [] }), old = (trips) => writeFileSync(${JSON.stringify(join(dir, 'store.json'))}, JSON.stringify({ trips }));
    s.putTrip('ana', trip('trp_a')); s.closeDb();
    const db = new DatabaseSync(${JSON.stringify(join(dir, 'pinroute.db'))});
    db.exec('DROP TABLE shared; CREATE INDEX shared ON trips (created)');   // as good as no room for the table: it cannot be added
    old([trip()]);
    const checks = [s.databaseTrouble(), s.databaseTrouble()], read = s.listTrips('ana').length;
    db.exec('DROP INDEX shared'); db.close();
    checks.push(s.databaseTrouble());
    old([trip('trp_old')]);
    checks.push(s.databaseTrouble());
    s.putShared('weather', 'dry');
    return { checks: checks.map((c) => c && c.is + ': ' + c.what), read, shared: s.getShared('weather').data, old: s.listTrips(s.LOCAL).map((t) => t.id) };`);
  const table = 'works only in part: there is already an index named shared';
  assert.deepEqual(out, { checks: [table, table, 'works only in part: store.json cannot be imported (Provided value cannot be bound to SQLite parameter 1.)', null], read: 1, shared: 'dry', old: ['trp_old'] });
  assert.ok(!existsSync(join(dir, 'store.json')));
});

test('never lets one owner read, overwrite or delete another\'s trip', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pinroute-own-'));
  const out = run(dir, `
    s.putTrip('ana', { id: 'trp_1', name: 'Ana', start: '2026-12-01', adults: 1, stops: [] });
    let overwrite = 'saved';
    try { s.putTrip('ben', { id: 'trp_1', name: 'Ben', start: '2026-12-01', adults: 1, stops: [] }); } catch { overwrite = 'refused'; }
    return { benSees: s.getTrip('ben', 'trp_1'), overwrite, benDeletes: s.deleteTrip('ben', 'trp_1'), anaName: s.getTrip('ana', 'trp_1').name };`);
  assert.deepEqual(out, { benSees: null, overwrite: 'refused', benDeletes: false, anaName: 'Ana' });
});

test('hands the trips saved before sign-in to the first signed-in person with none', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pinroute-adopt-'));
  const out = run(dir, `
    s.putTrip(s.LOCAL, { id: 'trp_a', name: 'Plan B', start: '2026-11-14', adults: 2, stops: [] });
    s.mergePicks(s.LOCAL, 'Koh Lanta', [{ name: 'Time for Lime', kind: 'food', why: 'x', source_url: 'https://example.com' }]);
    const moved = s.adoptLocal('user_dev');
    return { moved, again: s.adoptLocal('user_other'), dev: s.listTrips('user_dev').map((t) => t.id), picks: s.getPicks('user_dev', 'Koh Lanta').length, local: s.listTrips(s.LOCAL).length };`);
  assert.deepEqual(out, { moved: 1, again: 0, dev: ['trp_a'], picks: 1, local: 0 });
});

test('moves one account\'s trips, picks and draft to a new account id, and nobody else\'s', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pinroute-move-'));
  const out = run(dir, `
    s.putTrip('user_old', { id: 'trp_o', name: 'Japan', start: '2027-04-01', adults: 2, stops: [] });
    s.putTrip('user_ben', { id: 'trp_b', name: 'Ben', start: '2027-04-01', adults: 1, stops: [] });
    s.mergePicks('user_old', 'Kyoto', [{ name: 'Nishiki', kind: 'food', why: 'x', source_url: 'https://example.com' }]);
    s.updateDraft('user_old', (d) => ({ ...d, wishes: 'Japan in April' }), () => ({}));
    const moved = s.moveOwner('user_old', 'user_new');
    return { moved, again: s.moveOwner('user_old', 'user_new').trips, mine: s.listTrips('user_new').map((t) => t.id), ben: s.listTrips('user_ben').length,
      picks: s.getPicks('user_new', 'Kyoto').length, wishes: s.getDraft('user_new')?.wishes, old: s.listTrips('user_old').length, local: s.moveOwner('user_ben', s.LOCAL).trips };`);
  assert.deepEqual(out, { moved: { trips: 1, picks: 1, drafts: 1, answers: 0 }, again: 0, mine: ['trp_o'], ben: 1, picks: 1, wishes: 'Japan in April', old: 0, local: 0 });
});

test('counts searches per owner and day', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pinroute-use-'));
  assert.deepEqual(run(dir, `s.bumpUsage('ana', 'search'); s.bumpUsage('ana', 'search'); s.bumpUsage('ben', 'search');
    return [s.usage('ana', 'search'), s.usage('ben', 'search'), s.usage('cat', 'search')];`), [2, 1, 0]);
});

// The look-up as src/store.mjs writes it, so that the plan below is the plan of the statement that runs
const BY_TOKEN = readFileSync(new URL('../src/store.mjs', import.meta.url), 'utf8').match(/prepare\("(SELECT id, owner, data, updated FROM trips WHERE [^"]+)"\)/)[1];

test('a shared page is found by its token through an index, and a damaged row breaks nobody else\'s link or list', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pinroute-idx-'));
  const out = run(dir, `
    const { DatabaseSync } = await import('node:sqlite');
    const trip = (id, token) => ({ id, name: id, start: '2027-05-01', adults: 2, stops: [{ place: 'Lisbon', nights: 2 }], ...(token && { calendar: { token } }) });
    s.putTrip('ana', trip('trp_a1', 'tok-ana-0000000000000001'));
    s.putTrip('ana', trip('trp_a2'));
    s.putTrip('ben', trip('trp_b1', 'tok-ben-0000000000000001'));
    const db = new DatabaseSync(${JSON.stringify(join(dir, 'pinroute.db'))});
    const plan = db.prepare('EXPLAIN QUERY PLAN ' + ${JSON.stringify(BY_TOKEN)}).all('x').map((r) => r.detail).join(' | ');
    db.prepare("UPDATE trips SET data = substr(data, 1, 40) WHERE id = 'trp_a2'").run();
    db.close();
    const log = console.error; console.error = () => {};
    const result = { plan, ben: s.tripByCalendar('tok-ben-0000000000000001')?.trip.id, ana: s.tripByCalendar('tok-ana-0000000000000001')?.owner, none: s.tripByCalendar('tok-nobody-000000000001'),
      list: s.listTrips('ana').map((t) => t.id), broken: s.getTrip('ana', 'trp_a2'), deleted: s.deleteTrip('ana', 'trp_a2') };
    console.error = log;
    return result;`);
  assert.match(out.plan, /USING INDEX trips_by_calendar/);
  assert.deepEqual([out.ben, out.ana, out.none], ['trp_b1', 'ana', null]);
  assert.deepEqual(out.list, ['trp_a1']);
  assert.equal(out.broken, null);
  assert.equal(out.deleted, true, 'a damaged trip can still be deleted');
});
