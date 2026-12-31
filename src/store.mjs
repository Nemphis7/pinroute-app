// Trips, chosen flights, the new-trip draft, local picks and search counts in one SQLite file on the server's disk (the Railway volume).
// Every row belongs to an owner: the signed-in person's id, or "local" while sign-in is off (one person, or Claude
// Desktop on your own computer). Callers always pass the owner, so one person never reads another's rows.
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { repairStop, placeKey, oldPlaceKey } from './geo.mjs';
import { noteVisits, settle } from './trips.mjs';
import { movedPick } from '../ui/days.js';   // pure, and the planner's own rule for a plan it moves

export { placeKey };

export const LOCAL = 'local';

// DATA_DIR if set; on a host with a volume (Railway sets RAILWAY_VOLUME_MOUNT_PATH) that volume; otherwise data/.
// Worked out on first use, after .env has been read.
export const dataDir = () => resolve(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || new URL('../data', import.meta.url).pathname);

let db = null, whole = false, made = false, sound = false;   // whole: every table is there and an old store.json is in; made: there was no database before this process; sound: every page was read
function open(again = false) {
  if (db && !again) return db;
  const dir = dataDir(), file = join(dir, 'pinroute.db');
  mkdirSync(dir, { recursive: true });
  if (!db) { made = !existsSync(file) || !statSync(file).size; db = new DatabaseSync(file); }
  whole = false;
  // busy_timeout first: a passing lock, such as the server before this one closing, is waited for instead of an error
  db.exec(`
    PRAGMA busy_timeout = 3000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS trips (id TEXT PRIMARY KEY, owner TEXT NOT NULL, data TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS trips_by_owner ON trips (owner, updated);
    CREATE TABLE IF NOT EXISTS picks (owner TEXT NOT NULL, place TEXT NOT NULL, data TEXT NOT NULL, updated TEXT NOT NULL, PRIMARY KEY (owner, place));
    CREATE TABLE IF NOT EXISTS usage (owner TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (owner, day, kind));
    CREATE TABLE IF NOT EXISTS funnel (week TEXT NOT NULL, step TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (week, step));
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS drafts (owner TEXT PRIMARY KEY, data TEXT NOT NULL, updated TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS answers (owner TEXT NOT NULL, key TEXT NOT NULL, data TEXT NOT NULL, updated TEXT NOT NULL, PRIMARY KEY (owner, key));
    CREATE TABLE IF NOT EXISTS shared (key TEXT PRIMARY KEY, data TEXT NOT NULL, updated TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS identities (id TEXT PRIMARY KEY, account TEXT, device TEXT, created TEXT NOT NULL, seen TEXT NOT NULL, firsts TEXT NOT NULL DEFAULT '');
    CREATE INDEX IF NOT EXISTS identities_by_device ON identities (device);
    CREATE TABLE IF NOT EXISTS oauth_clients (id TEXT PRIMARY KEY, data TEXT NOT NULL, created TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS oauth_grants (hash TEXT PRIMARY KEY, kind TEXT NOT NULL, client TEXT NOT NULL, identity TEXT NOT NULL, data TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS grants_by_identity ON oauth_grants (identity);
  `);
  // A shared page or calendar is found by its token, with no sign-in: by index, not by reading every trip. Only rows
  // that hold valid JSON are in it, so one damaged row can neither stop the index nor break other people's links.
  try {
    db.exec(`CREATE INDEX IF NOT EXISTS trips_by_calendar ON trips (json_extract(data, '$.calendar.token')) WHERE json_valid(data);
      CREATE INDEX IF NOT EXISTS usage_by_day ON usage (day);`);
  } catch (e) { console.error('Could not make the look-up indexes:', e.message); }
  // Databases made before the once-per-person counts have no firsts column yet
  if (!db.prepare('PRAGMA table_info(identities)').all().some((c) => c.name === 'firsts')) db.exec("ALTER TABLE identities ADD COLUMN firsts TEXT NOT NULL DEFAULT ''");
  try { importJson(dir); } catch (e) { throw new Error(`store.json cannot be imported (${e.syscall ? `${e.syscall} ${e.code}` : e.message})`); }   // no path in it: /status shows it to everyone
  whole = true;
  return db;
}

// When the server stops: moves what is still in pinroute.db-wal into pinroute.db, which is whole by itself again
export function closeDb() { const d = db; db = null; d?.close(); }

function tx(fn) {
  const d = open();
  d.exec('BEGIN IMMEDIATE');
  try { const r = fn(d); d.exec('COMMIT'); return r; } catch (e) { d.exec('ROLLBACK'); throw e; }
}

// Version 0.1 kept everything in store.json. Its trips and picks move in once, as the local owner's,
// and the file is kept beside the database as store.json.imported.
function importJson(dir) {
  const file = join(dir, 'store.json');
  if (!existsSync(file)) return;
  let old;
  const text = readFileSync(file, 'utf8');
  try { old = JSON.parse(text); } catch { throw new Error('it is not JSON'); }   // JSON's own words quote the file
  tx((d) => {
    const putT = d.prepare('INSERT OR IGNORE INTO trips (id, owner, data, created, updated) VALUES (?, ?, ?, ?, ?)');
    for (const t of Object.values(old.trips || {})) {
      const now = t.updated || new Date().toISOString();
      putT.run(t.id, LOCAL, JSON.stringify(t), t.created || now, now);
    }
    const putP = d.prepare('INSERT OR IGNORE INTO picks (owner, place, data, updated) VALUES (?, ?, ?, ?)');
    for (const [place, list] of Object.entries(old.picks || {})) putP.run(LOCAL, place, JSON.stringify(list), new Date().toISOString());
  });
  renameSync(file, `${file}.imported`);
}

export const newId = (p) => `${p}_${randomBytes(6).toString('base64url')}`;

// Stops saved before a place match was tightened are put right as they are read (see repairStop), and each hotel gets the
// visit it is for, so that it is saved with the hotel by whatever changes the dates next. What is saved for the legs is put
// with the leg it is for (settle in trips.mjs)
function repairTrip(t) {
  if (Array.isArray(t.stops)) t.stops = t.stops.map(repairStop);
  if (t.stops?.length && Date.parse(t.start)) { if (t.stays) noteVisits(t); Object.assign(t, settle(t, { read: true })); }
  if (Array.isArray(t.options)) t.options = t.options.map((o) => (Array.isArray(o?.stops) ? { ...o, stops: o.stops.map(repairStop) } : o));
  return t;
}
// A row that cannot be read (damaged on disk) counts as not there, and the log says which: one such row must not
// take the list of its owner's other trips with it
function row2trip(r) {
  if (!r) return null;
  let data;
  try { data = JSON.parse(r.data); } catch { console.error(`Trip ${r.id} cannot be read: its saved data is damaged.`); return null; }
  return repairTrip({ ...data, id: r.id, updated: r.updated });
}

// ---- trips
export function getTrip(owner, id) {
  return row2trip(open().prepare('SELECT id, data, updated FROM trips WHERE id = ? AND owner = ?').get(id, owner));
}
export function listTrips(owner) {
  return open().prepare('SELECT id, data, updated FROM trips WHERE owner = ? ORDER BY updated DESC, id').all(owner).map(row2trip).filter(Boolean);
}
export function countTrips(owner) {
  return open().prepare('SELECT COUNT(*) AS n FROM trips WHERE owner = ?').get(owner).n;
}
export function putTrip(owner, trip) {
  const now = new Date().toISOString();
  const data = { ...trip, updated: now };
  delete data.owner;
  // ON CONFLICT only updates the owner's own row: an id that belongs to someone else changes nothing
  const r = open().prepare(`INSERT INTO trips (id, owner, data, created, updated) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET data = excluded.data, updated = excluded.updated WHERE trips.owner = excluded.owner`)
    .run(trip.id, owner, JSON.stringify(data), trip.created || now, now);
  if (!r.changes) throw new Error(`Trip ${trip.id} could not be saved.`);
  return getTrip(owner, trip.id);
}
// The trip behind a calendar link, with its owner: the link's secret token is the only key
export function tripByCalendar(token) {
  const r = open().prepare("SELECT id, owner, data, updated FROM trips WHERE json_valid(data) AND json_extract(data, '$.calendar.token') = ?").get(String(token));
  const trip = row2trip(r);
  return trip ? { owner: r.owner, trip } : null;
}
export function deleteTrip(owner, id) {
  return open().prepare('DELETE FROM trips WHERE id = ? AND owner = ?').run(id, owner).changes > 0;
}

// ---- local picks, per owner and place
// A place whose key changed on 27 Dec 2026 (see oldPlaceKey) still reads what was saved under the old one, so nothing drops
// out of a plan. A key without its ø or ł ("troms") was the place's own: both rows are one list, and a pick in both is one,
// with what the row changed last says. The key all names in another script shared is read until the place has its own row.
const ownOldKey = (place) => { const old = oldPlaceKey(place); return /[a-z]/.test(old || '') ? old : null; };
const picksRow = (d, owner, key) => d.prepare('SELECT data, updated FROM picks WHERE owner = ? AND place = ?').get(owner, key);
// The picks saved for a place, null when there are none
function savedPicks(d, owner, place) {
  const own = picksRow(d, owner, placeKey(place)), old = own ? ownOldKey(place) : oldPlaceKey(place), was = old === null ? undefined : picksRow(d, owner, old);
  if (!own || !was) return own || was ? JSON.parse((own || was).data) : null;
  const byName = new Map();
  for (const r of was.updated > own.updated ? [own, was] : [was, own]) for (const p of JSON.parse(r.data)) byName.set(p.name.toLowerCase(), { ...byName.get(p.name.toLowerCase()), ...p });
  return [...byName.values()];
}
// What is written goes to the place's own key, and its old row goes with it, so that no second copy stays; but not while
// another stop of theirs reads that row ("Troms" itself, or Sæby next to Søby)
function writePicks(d, owner, place, list, now) {
  const key = placeKey(place), old = ownOldKey(place);
  d.prepare('INSERT INTO picks (owner, place, data, updated) VALUES (?, ?, ?, ?) ON CONFLICT (owner, place) DO UPDATE SET data = excluded.data, updated = excluded.updated')
    .run(owner, key, JSON.stringify(list), now);
  if (old === null || !picksRow(d, owner, old)) return;
  const others = listTrips(owner).flatMap((t) => t.stops || []).filter((s) => placeKey(s.place) !== key);
  if (!others.some((s) => [placeKey(s.place), oldPlaceKey(s.place)].includes(old))) d.prepare('DELETE FROM picks WHERE owner = ? AND place = ?').run(owner, old);
}
// The name to look a typed place up by: "Tromso" is their stop "Tromsø" when they have one, as only its own spelling leads
// to what was saved under its old key
export const picksPlace = (owner, place) => (listTrips(owner).flatMap((t) => t.stops || []).find((s) => ownOldKey(s.place) !== null && placeKey(s.place) === placeKey(place)) || { place }).place;
export function getPicks(owner, place) {
  return savedPicks(open(), owner, place) || [];
}
// Adds new picks and updates ones with the same name; never drops what was saved before. One put on another day keeps where it
// was (movedPick), and one saved again keeps when it was found.
export function mergePicks(owner, place, picks) {
  const now = new Date().toISOString();
  return tx((d) => {
    const byName = new Map((savedPicks(d, owner, place) || []).map((p) => [p.name.toLowerCase(), p]));
    for (const p of picks) {
      const id = p.name.toLowerCase(), was = byName.get(id);
      byName.set(id, { ...movedPick({ ...was, ...p }, was || p, now, [...byName.values()]), saved: now, ...(was?.saved && { found: was.found || was.saved }) });
    }
    const list = [...byName.values()];
    writePicks(d, owner, place, list, now);
    return list;
  });
}

// The traveller's choices on saved picks, by name: keep or skip (null: undecided again), and the day and part of the
// day it is planned for (null: back to Got a Plan's own plan). Returns the list and the names it did not find.
export function choosePicks(owner, place, choices) {
  const now = new Date().toISOString();
  return tx((d) => {
    const saved = savedPicks(d, owner, place), list = saved || [];
    const byName = new Map(list.map((p) => [p.name.toLowerCase(), p]));
    const missing = [];
    for (const c of choices) {
      const p = byName.get(c.name.toLowerCase());
      if (!p) { missing.push(c.name); continue; }
      const was = { ...p };
      for (const f of ['status', 'date', 'slot']) {
        if (c[f] === undefined) continue;
        if (c[f] === null) delete p[f]; else p[f] = c[f];
      }
      if (p.status === 'skip') { delete p.date; delete p.slot; }
      Object.assign(p, movedPick(p, was, now, list));
    }
    if (saved) writePicks(d, owner, place, list, now);
    return { picks: list, missing };
  });
}
// A trip without dates got its first day: the day a pick is on, and those it was on before, become the ones `to` gives for
// them. It stays on the same day of the stay, so none of this counts as a move.
export function shiftPicks(owner, place, to) {
  tx((d) => {
    const saved = savedPicks(d, owner, place);
    if (saved) writePicks(d, owner, place, saved.map((p) => ({ ...p, ...(p.date && { date: to(p.date) }), ...(p.was && { was: p.was.map((w) => (w.date ? { ...w, date: to(w.date) } : w)) }) })), new Date().toISOString());
  });
}

// ---- the new-trip draft: one per owner, the trip being looked for before it exists
export function getDraft(owner) {
  const r = open().prepare('SELECT data, updated FROM drafts WHERE owner = ?').get(owner);
  return r ? { ...JSON.parse(r.data), updated: r.updated } : null;
}
// Read, change and write in one transaction, so the planner and Claude saving at the same moment don't lose a change
export function updateDraft(owner, fn, fresh) {
  return tx((d) => {
    const r = d.prepare('SELECT data FROM drafts WHERE owner = ?').get(owner);
    const next = fn(r ? JSON.parse(r.data) : fresh());
    const now = new Date().toISOString();
    delete next.updated;
    d.prepare('INSERT INTO drafts (owner, data, updated) VALUES (?, ?, ?) ON CONFLICT (owner) DO UPDATE SET data = excluded.data, updated = excluded.updated')
      .run(owner, JSON.stringify(next), now);
    return { ...next, updated: now };
  });
}

// ---- Claude's answers to questions asked in the planner, keyed by what was asked ("<trip id>|route|<leg key>").
// Each person keeps the latest ANSWERS_KEPT.
const ANSWERS_KEPT = 60;
export function putAnswer(owner, key, answer) {
  const now = new Date().toISOString();
  return tx((d) => {
    d.prepare('INSERT INTO answers (owner, key, data, updated) VALUES (?, ?, ?, ?) ON CONFLICT (owner, key) DO UPDATE SET data = excluded.data, updated = excluded.updated')
      .run(owner, key, JSON.stringify(answer), now);
    d.prepare('DELETE FROM answers WHERE owner = ? AND key NOT IN (SELECT key FROM answers WHERE owner = ? ORDER BY updated DESC LIMIT ?)').run(owner, owner, ANSWERS_KEPT);
    return { ...answer, key, at: now };
  });
}
export function getAnswers(owner, prefix) {
  return open().prepare("SELECT key, data, updated FROM answers WHERE owner = ? AND substr(key, 1, length(?)) = ? ORDER BY updated").all(owner, prefix, prefix)
    .map((r) => ({ ...JSON.parse(r.data), key: r.key, at: r.updated }));
}

// ---- public data kept for everyone, such as a country's weather by month: no owner, nothing personal
export function getShared(key) {
  const r = open().prepare('SELECT data, updated FROM shared WHERE key = ?').get(key);
  return r ? { data: JSON.parse(r.data), updated: r.updated } : null;
}
// Drops the kept rows under a prefix that are older than a time and hold exactly this data (an old "nothing found")
export function dropShared(prefix, before, data) {
  return open().prepare('DELETE FROM shared WHERE substr(key, 1, length(?)) = ? AND updated < ? AND data = ?').run(prefix, prefix, before, data).changes;
}
export function putShared(key, data) {
  open().prepare('INSERT INTO shared (key, data, updated) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET data = excluded.data, updated = excluded.updated')
    .run(key, JSON.stringify(data), new Date().toISOString());
}

// ---- anonymous weekly counters of the journey's steps (see stats.mjs): a week and a step name, never an owner
export function bumpFunnel(week, step, n = 1) {
  open().prepare('INSERT INTO funnel (week, step, n) VALUES (?, ?, ?) ON CONFLICT (week, step) DO UPDATE SET n = n + excluded.n').run(week, step, n);
}
// The connection only remembers which of the once-per-person steps were already counted, so that the weekly count itself
// stays a week and a name. True the first time a name is marked, false after that (and for an unknown connection).
export function markFirst(id, name) {
  return tx((d) => {
    const r = d.prepare('SELECT firsts FROM identities WHERE id = ?').get(String(id));
    if (!r) return false;
    const have = r.firsts ? r.firsts.split(',') : [];
    if (have.includes(name)) return false;
    d.prepare('UPDATE identities SET firsts = ? WHERE id = ?').run([...have, name].join(','), String(id));
    return true;
  });
}
export function funnelWeeks(limit = 12) {
  const weeks = open().prepare('SELECT DISTINCT week FROM funnel ORDER BY week DESC LIMIT ?').all(limit).map((r) => r.week);
  const get = open().prepare('SELECT step, n FROM funnel WHERE week = ?');
  return weeks.map((week) => ({ week, counts: Object.fromEntries(get.all(week).map((r) => [r.step, r.n])) }));
}
export function funnelTotals(since = '') {
  return Object.fromEntries(open().prepare('SELECT step, SUM(n) AS n FROM funnel WHERE week >= ? GROUP BY step').all(since).map((r) => [r.step, r.n]));
}
// The first week any of these steps was counted, or null
export function funnelFirstWeek(steps) {
  return open().prepare(`SELECT MIN(week) AS w FROM funnel WHERE step IN (${steps.map(() => '?').join(',')})`).get(...steps)?.w || null;
}

// ---- small facts about the server itself (last backup outcome): a key and a text, never about a person
export function getMeta(key) { return open().prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null; }
export function setMeta(key, value) {
  open().prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, String(value));
}
// What is wrong with the database, or null when it opens and saves. is: in a few words, what: the error, read: not even one
// trip can be read. That is judged by reading one, not by all that open() does: a table that cannot be added on a full disk
// stops nobody from reading (every check tries it again). When the first trip cannot be read the last one is tried too: a
// damaged page takes the trips on it, not everyone's. A database that was not there is right on the very first start only:
// later it means a host that lost its volume, which looks as healthy as can be with everyone's trips gone.
export function databaseTrouble() {
  let part = null, any = null;
  const trip = (way) => open().prepare(`SELECT data FROM trips ORDER BY rowid ${way} LIMIT 1`).get();
  try { open(!whole); } catch (e) { part = e; }
  try { any = trip('ASC'); } catch (e) { part = e; try { trip('DESC'); } catch { return { read: true, is: 'cannot be opened', what: e.message }; } }
  try { setMeta('checked', new Date().toISOString()); } catch (e) { return { is: 'cannot save', what: e.message }; }
  // Every page is read once: a damaged index or last page stops everyone's saving, and none of the lines above sees it
  if (!part && !sound) try { sound = open().prepare('PRAGMA quick_check(1)').get().quick_check === 'ok'; if (!sound) part = new Error('some pages are damaged'); } catch (e) { part = e; }
  if (part) return { is: 'works only in part', what: part.message };
  return made && !any ? { is: 'was not there', what: 'a new, empty one was made', at: dataDir() } : null;
}
export function dbBytes() { return statSync(join(dataDir(), 'pinroute.db')).size; }

// ---- daily counters, for limits such as flight searches per person
export function bumpUsage(owner, kind, day = new Date().toISOString().slice(0, 10)) {
  return tx((d) => {
    d.prepare('INSERT INTO usage (owner, day, kind, n) VALUES (?, ?, ?, 1) ON CONFLICT (owner, day, kind) DO UPDATE SET n = n + 1').run(owner, day, kind);
    d.prepare('DELETE FROM usage WHERE day < ?').run(new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10));
    return d.prepare('SELECT n FROM usage WHERE owner = ? AND day = ? AND kind = ?').get(owner, day, kind).n;
  });
}
export function usage(owner, kind, day = new Date().toISOString().slice(0, 10)) {
  return open().prepare('SELECT n FROM usage WHERE owner = ? AND day = ? AND kind = ?').get(owner, day, kind)?.n || 0;
}

// ---- everything one person has saved
export function deleteOwner(owner) {
  return tx((d) => ({
    trips: d.prepare('DELETE FROM trips WHERE owner = ?').run(owner).changes,
    picks: d.prepare('DELETE FROM picks WHERE owner = ?').run(owner).changes,
    drafts: d.prepare('DELETE FROM drafts WHERE owner = ?').run(owner).changes,
    usage: d.prepare('DELETE FROM usage WHERE owner = ?').run(owner).changes,
    answers: d.prepare('DELETE FROM answers WHERE owner = ?').run(owner).changes,
    firsts: d.prepare("UPDATE identities SET firsts = '' WHERE (id = ? OR account = ?) AND firsts <> ''").run(owner, owner).changes,   // which once-per-person steps were counted goes too
  }));
}

// When sign-in is switched on, the trips saved before it belong to "local". With ADOPT_LOCAL_DATA=true the first
// signed-in person who has nothing saved takes them over (meant for the developer; switch it off afterwards).
export function adoptLocal(owner) {
  if (owner === LOCAL) return 0;
  return tx((d) => {
    if (d.prepare('SELECT 1 FROM trips WHERE owner = ? LIMIT 1').get(owner)) return 0;
    const n = d.prepare('UPDATE trips SET owner = ? WHERE owner = ?').run(owner, LOCAL).changes;
    d.prepare('UPDATE OR IGNORE picks SET owner = ? WHERE owner = ?').run(owner, LOCAL);
    d.prepare('UPDATE OR IGNORE drafts SET owner = ? WHERE owner = ?').run(owner, LOCAL);
    return n;
  });
}

// Everything one account saved, moved to another: for a change of sign-in service, where the same person gets a new
// account id (MOVE_ACCOUNT=<old id>:<new id>, see server.mjs). Trips join the new account's; a place's picks, the draft
// and answers the new account already has are kept, the old account's copies of those are left behind.
export function moveOwner(from, to) {
  if (!from || !to || from === to || from === LOCAL || to === LOCAL) return { trips: 0, picks: 0, drafts: 0, answers: 0 };
  return tx((d) => ({
    trips: d.prepare('UPDATE trips SET owner = ? WHERE owner = ?').run(to, from).changes,
    picks: d.prepare('UPDATE OR IGNORE picks SET owner = ? WHERE owner = ?').run(to, from).changes,
    drafts: d.prepare('UPDATE OR IGNORE drafts SET owner = ? WHERE owner = ?').run(to, from).changes,
    answers: d.prepare('UPDATE OR IGNORE answers SET owner = ? WHERE owner = ?').run(to, from).changes,
  }));
}

// Everything planned without an account, joined to the account it is saved to: trips move over, a place's picks are
// merged by name, the newer new-trip draft wins (it is the one being worked on), answers the account lacks move over.
// Search counts stay behind with the identity they were counted for.
export function claimOwner(from, to) {
  if (!from || !to || from === to || from === LOCAL || to === LOCAL) return { trips: 0 };
  return tx((d) => {
    // Rows still under an old key move to the place's own first, so that both lists meet there and the account's word counts.
    // Only the stops with such a key are looked up, each owner's own first: the old row of its Sæby is not the other's Søby's
    const now = new Date().toISOString(), changed = (o) => new Set(listTrips(o).flatMap((t) => t.stops || []).map((s) => s.place).filter((p) => ownOldKey(p) !== null));
    const [theirs, mine] = [changed(from), changed(to)];
    for (const [o, places] of [[from, [...theirs, ...mine]], [to, [...mine, ...theirs]]]) {
      for (const p of places) if (picksRow(d, o, ownOldKey(p))) writePicks(d, o, p, savedPicks(d, o, p), now);
    }
    const trips = d.prepare('UPDATE trips SET owner = ? WHERE owner = ?').run(to, from).changes;
    for (const r of d.prepare('SELECT place, data, updated FROM picks WHERE owner = ?').all(from)) {
      const own = picksRow(d, to, r.place)?.updated || '', byName = new Map((savedPicks(d, to, r.place) || []).map((p) => [p.name.toLowerCase(), p]));   // a place's key is its own key, so its name is not needed
      for (const p of JSON.parse(r.data)) if (!byName.has(p.name.toLowerCase())) byName.set(p.name.toLowerCase(), p);
      writePicks(d, to, r.place, [...byName.values()], own > r.updated ? own : r.updated);   // not today's date: a newer choice kept under the place's other key still counts
    }
    d.prepare('DELETE FROM picks WHERE owner = ?').run(from);
    const a = d.prepare('SELECT updated FROM drafts WHERE owner = ?').get(from), b = d.prepare('SELECT updated FROM drafts WHERE owner = ?').get(to);
    if (a && (!b || a.updated > b.updated)) {
      d.prepare('DELETE FROM drafts WHERE owner = ?').run(to);
      d.prepare('UPDATE drafts SET owner = ? WHERE owner = ?').run(to, from);
    } else d.prepare('DELETE FROM drafts WHERE owner = ?').run(from);
    d.prepare('UPDATE OR IGNORE answers SET owner = ? WHERE owner = ?').run(to, from);
    d.prepare('DELETE FROM answers WHERE owner = ?').run(from);
    return { trips };
  });
}

// ---- identities: who Claude's Got a Plan token stands for. One is made when Claude connects, with no sign-up; it is
// anonymous (account null) until the traveller saves it to an account with an emailed code. The data's owner is the
// account once there is one, the identity's own id until then.
export function makeIdentity(device = null) {
  const id = `anon_${randomBytes(16).toString('base64url')}`, now = new Date().toISOString();
  open().prepare('INSERT INTO identities (id, account, device, created, seen) VALUES (?, NULL, ?, ?, ?)').run(id, device, now, now);
  return { id, account: null };
}
export function getIdentity(id) {
  const r = open().prepare('SELECT id, account, device, created, seen FROM identities WHERE id = ?').get(String(id));
  return r || null;
}
export function identityByDevice(device) {
  return open().prepare('SELECT id, account, device, created, seen FROM identities WHERE device = ?').get(String(device)) || null;
}
export const ownerOf = (identity) => identity.account || identity.id;
// Last use, at most once an hour per identity, so a busy planner doesn't write on every call
export function touchIdentity(identity, now = Date.now()) {
  if (now - Date.parse(identity.seen) < 3600_000) return;
  open().prepare('UPDATE identities SET seen = ? WHERE id = ?').run(new Date(now).toISOString(), identity.id);
}
export function setDevice(id, device) { open().prepare('UPDATE identities SET device = ? WHERE id = ?').run(device, id); }
// Saves the identity to an account: what it planned joins the account, and from now on it stands for the account
export function linkIdentity(id, account) {
  const who = getIdentity(id);
  if (!who) throw new Error('This Got a Plan connection is no longer known. Connect Got a Plan again.');
  // An identity is saved once: a second save (two people holding one sign-in link) never moves it to another account
  if (who.account) return { trips: 0, was: who.account };
  const moved = claimOwner(who.id, account);
  open().prepare('UPDATE identities SET account = ? WHERE id = ?').run(account, id);
  return { ...moved, was: null };
}
// "Delete my data" for an account: every chat connected to it is signed out (its connection and keys go, so it starts
// afresh, unsaved, if it connects again), except the chat that asked, which stays connected but no longer stands for
// the account. Returns how many other connections were signed out.
export function signOutAccount(account, keep = null) {
  if (!account || account === LOCAL) return 0;
  return tx((d) => {
    const ids = d.prepare('SELECT id FROM identities WHERE account = ?').all(account).map((r) => r.id).filter((id) => id !== keep);
    for (const id of ids) {
      d.prepare('DELETE FROM oauth_grants WHERE identity = ?').run(id);
      d.prepare('DELETE FROM identities WHERE id = ?').run(id);
    }
    if (keep) d.prepare('UPDATE identities SET account = NULL WHERE id = ? AND account = ?').run(keep, account);
    return ids.length;
  });
}
// What an account already holds in Got a Plan: before another chat joins it, the save page asks when there is anything
export function accountHolds(account) {
  const d = open(), has = (t) => !!d.prepare(`SELECT 1 FROM ${t} WHERE owner = ? LIMIT 1`).get(account);
  return {
    trips: d.prepare('SELECT COUNT(*) AS n FROM trips WHERE owner = ?').get(account).n,
    chats: d.prepare('SELECT COUNT(*) AS n FROM identities WHERE account = ?').get(account).n,
    plans: has('drafts') || has('picks') || has('answers'),
  };
}
export function countIdentitiesSince(iso) {
  return open().prepare('SELECT COUNT(*) AS n FROM identities WHERE created >= ?').get(iso).n;
}

// ---- Got a Plan's own sign-in records (src/oauth.mjs): registered clients (Claude) and the codes and tokens issued.
// Codes and tokens are kept only as a SHA-256 hash, so a copy of the database can't be used to sign in.
export function putClient(client) {
  open().prepare('INSERT INTO oauth_clients (id, data, created) VALUES (?, ?, ?)').run(client.client_id, JSON.stringify(client), new Date().toISOString());
  return client;
}
export function getClient(id) {
  const r = open().prepare('SELECT data FROM oauth_clients WHERE id = ?').get(String(id));
  return r ? JSON.parse(r.data) : undefined;
}
export function putGrant(hash, kind, client, identity, data, expires) {
  open().prepare('INSERT INTO oauth_grants (hash, kind, client, identity, data, expires) VALUES (?, ?, ?, ?, ?, ?)').run(hash, kind, client, identity, JSON.stringify(data), expires);
}
export function getGrant(hash, kind) {
  const r = open().prepare('SELECT hash, kind, client, identity, data, expires FROM oauth_grants WHERE hash = ? AND kind = ?').get(hash, kind);
  return r ? { ...r, data: JSON.parse(r.data) } : null;
}
// Takes a grant out as it is used (a code or refresh token works once); null if it was already used or never existed
export function takeGrant(hash, kind) {
  return tx((d) => {
    const r = d.prepare('SELECT hash, kind, client, identity, data, expires FROM oauth_grants WHERE hash = ? AND kind = ?').get(hash, kind);
    if (r) d.prepare('DELETE FROM oauth_grants WHERE hash = ?').run(hash);
    return r ? { ...r, data: JSON.parse(r.data) } : null;
  });
}
export function dropGrants(identity, kind) { open().prepare('DELETE FROM oauth_grants WHERE identity = ? AND kind = ?').run(identity, kind); }
export function dropGrant(hash) { open().prepare('DELETE FROM oauth_grants WHERE hash = ?').run(hash); }

// Clears out what is no longer needed: expired codes and tokens; anonymous identities not used for keepDays, with
// everything they planned (never one saved to an account); clients that hold no token, 30 days after they registered
// when they never had one, else 400 days after the last one. An AI app goes on using the id it registered, so someone
// whose unused connection went can still connect again with it.
// An identity that never planned anything goes after emptyDays (60) already.
export function sweepIdentities(keepDays, now = Date.now(), emptyDays = Math.min(60, keepDays)) {
  const ago = (days) => new Date(now - days * 864e5).toISOString(), cutoff = ago(keepDays), early = ago(emptyDays);
  // When a client last held a token, to the month, kept in its row as "used": '' for never, null for a damaged row
  const used = "CASE WHEN json_valid(data) THEN COALESCE(json_extract(data, '$.used'), '') END";
  const planned = ['trips', 'picks', 'drafts', 'answers'].map((t) => `NOT EXISTS (SELECT 1 FROM ${t} WHERE owner = identities.id)`).join(' AND ');
  return tx((d) => {
    d.prepare(`UPDATE oauth_clients SET data = json_set(data, '$.used', ?) WHERE id IN (SELECT client FROM oauth_grants WHERE kind = 'refresh') AND ${used} < ?`).run(ago(0), ago(30));
    const grants = d.prepare('DELETE FROM oauth_grants WHERE expires < ?').run(now).changes;
    const gone = d.prepare(`SELECT id FROM identities WHERE account IS NULL AND (seen < ? OR (seen < ? AND ${planned}))`).all(cutoff, early).map((r) => r.id);
    for (const id of gone) {
      for (const t of ['trips', 'picks', 'drafts', 'usage', 'answers']) d.prepare(`DELETE FROM ${t} WHERE owner = ?`).run(id);
      d.prepare('DELETE FROM oauth_grants WHERE identity = ?').run(id);
      d.prepare('DELETE FROM identities WHERE id = ?').run(id);
    }
    const clients = d.prepare(`DELETE FROM oauth_clients WHERE created < ? AND id NOT IN (SELECT DISTINCT client FROM oauth_grants) AND COALESCE(${used}, '') < ?`).run(ago(30), ago(400)).changes;
    return { identities: gone.length, grants, clients };
  });
}

// For tests: start from an empty store
export function _reset() { open().exec('DELETE FROM trips; DELETE FROM picks; DELETE FROM usage; DELETE FROM drafts; DELETE FROM answers; DELETE FROM identities; DELETE FROM oauth_clients; DELETE FROM oauth_grants;'); }

// ---- backups
// A consistent copy of the whole database in one file, taken while it is in use (SQLite's VACUUM INTO)
export function copyTo(file) {
  open().exec(`VACUUM INTO '${String(file).replace(/'/g, "''")}'`);
}
