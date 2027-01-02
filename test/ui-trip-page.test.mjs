// The trip's own page: the whole holiday day by day beside its map (on a phone below it), from the way there to the way
// home. The map goes where the list is read, the bar on it goes to any day, and a plan is moved, kept or removed on its
// card. Runs in the stand-in host; skipped where Playwright or WebGL is missing. The tile server is never reached.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, START, addDays } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
let skip = !chromium && 'Playwright not installed';

let srv, client, browser;
const call = async (name, args) => (await client.callTool({ name, arguments: args })).structuredContent;
const thing = (name, lat, lon, kind = 'activity') => ({ name, kind, area: 'Centre', why: `${name}, worth it.`, source_url: 'https://example.com/a', lat, lon });
const until = async (p, ok) => { for (let i = 0; i < 60 && !(await ok()); i++) await p.waitForTimeout(100); return ok(); };
const SPAIN = [{ place: 'Seville', nights: 3 }, { place: 'Granada', nights: 2 }, { place: 'Madrid', nights: 4 }];
const SEE = {
  Seville: [thing('Alcázar', 37.3831, -5.9902), thing('Triana', 37.3828, -6.0035), thing('Plaza de España', 37.3772, -5.9869, 'view'), thing('Metropol Parasol', 37.3933, -5.9917, 'view')],
  Granada: [thing('Alhambra', 37.176, -3.5881), thing('Albaicín', 37.1822, -3.5937), thing('Sacromonte', 37.1826, -3.5836)],
  Madrid: [thing('Prado', 40.4138, -3.6921), thing('Retiro', 40.4153, -3.6845), thing('Royal Palace', 40.4179, -3.7143, 'view'), thing('El Rastro', 40.4087, -3.7075, 'shop')] };
const trip = async (name, { start = addDays(START, 40), see = SEE, keep = ['Seville', 'Granada'], stops = SPAIN, email } = {}) => {
  const id = (await call('create_trip', { name, start, adults: 2, home_airport: 'CGN', stops })).trip.id;
  for (const [place, picks] of Object.entries(see)) { await call('save_local_picks', { trip_id: id, place, picks }); if (keep.includes(place)) await call('plan_local_picks', { trip_id: id, place, choices: picks.map((x) => ({ name: x.name, status: 'keep' })) }); }
  return id;
};
// Places belong to a town, not to a trip, so a trip with nothing found yet goes somewhere else
const BARE = [{ place: 'Rome', nights: 3 }, { place: 'Florence', nights: 2 }, { place: 'Venice', nights: 2 }];

before(async () => {
  if (skip) return;
  const hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  }, { MAP_TILES: 'on' });
  client = await connect(srv.url);
  browser = await chromium.launch();
  const p = await browser.newPage();
  if (!(await p.evaluate(() => !!document.createElement('canvas').getContext('webgl2')))) skip = 'no WebGL here';
  await p.close();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

const STYLE = { version: 8, sources: { land: { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[-179, -80], [179, -80], [179, 80], [-179, 80], [-179, -80]]] } } } },
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#cdddd8' } }, { id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': '#f4f1e8' } }] };
async function open(id, { phone = false, still = true, modes } = {}) {
  const [w, h] = phone ? [390, 780] : [1280, 860];
  const p = await browser.newPage({ viewport: { width: w, height: h }, hasTouch: phone, reducedMotion: still ? 'reduce' : 'no-preference' });
  p.on('pageerror', (e) => { console.error('page error:', e.message); p.failed = e.message; });
  p.photos = '';                                     // the names photos were looked up for
  p.on('request', (r) => { const b = r.postData() || ''; if (b.includes('"place_photos"')) p.photos += b; });
  await p.route('https://tiles.openfreemap.org/**', (r) => r.fulfill({ json: STYLE, headers: { 'access-control-allow-origin': '*' } }));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, t, o]) => window.startHost(u, { trip_id: t }, 'light', o), [srv.url, id, { inline: modes ? [w, 1600] : [phone ? w : 760, 700], full: [w, h], modes }]);
  const f = p.frameLocator('#planner');
  if (!modes) await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator(`#app[data-layout="${modes ? 'stacked' : 'app'}"] .stage.live:not(.bm)`).waitFor();
  return [p, f, phone ? '#screen' : '#panel'];
}
const view = (f) => f.locator('.stage-live').evaluate((e) => ({ zoom: e.__map.getZoom(), pitch: Math.round(e.__map.getPitch()), at: e.__map.getCenter().toArray() }));
const near = (a, b, deg = 0.1) => Math.abs(a[0] - b[0]) < deg && Math.abs(a[1] - b[1]) < deg;
const now = (f) => f.locator('#list .now').evaluateAll((l) => l.map((e) => e.dataset.mark).join());
const bar = (f) => f.locator('.trip-bar').evaluate((e) => ({ day: Number(e.getAttribute('aria-valuenow')), says: e.getAttribute('aria-valuetext'), days: Number(e.getAttribute('aria-valuemax')) }));
const top = (f, page) => f.locator(page).evaluate((e) => Math.round(e.scrollTop));
const box = (l) => l.evaluate((e) => { const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 }; });
// Scrolls the page by hand until that line is a little below the top of what shows of it
const read = async (p, f, page, sel) => {
  await f.locator(`#list ${sel}`).first().evaluate((e, q) => {
    const s = document.querySelector(q), map = q === '#screen' ? document.querySelector('.stage:not(.bm)').offsetHeight : 0;
    s.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 10 }));
    s.scrollTop += e.getBoundingClientRect().top - s.getBoundingClientRect().top - map - (map ? 40 : 80);      // where the reading is
  }, page);
  await p.waitForTimeout(500);
};

test('the whole trip is one page, day by day, with a part of the bar for every stop', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f] = await open(await trip('Spain by train'));
  assert.deepEqual(await f.locator('#list .rail .row').evaluateAll((l) => l.map((e) => e.querySelector('.place')?.textContent || e.querySelector('.main > span').textContent)),
    ['Flight to Seville', 'Seville', 'Train to Granada', 'Granada', 'Train to Madrid', 'Madrid', 'Flight home'], 'the way there, every stop, the rides, the way home');
  const days = await f.locator('#list .pday-date').allTextContents(), nums = days.map((x) => Number(x.split(' ')[1]));
  assert.ok(nums.every((n, i) => !i || n >= nums[i - 1]) && nums[0] === 1 && nums.at(-1) >= 9, `the days are counted through the trip: ${days}`);
  assert.ok((await f.locator('#list .plan-item').count()) >= 10, 'with what is planned on them');
  assert.deepEqual(await f.locator('.tb-part b').allTextContents(), ['Seville', 'Granada', 'Madrid']);
  const wide = await f.locator('.tb-part').evaluateAll((l) => l.map((e) => e.offsetWidth));
  assert.ok(Math.abs(wide[0] / wide[1] - 1.5) < 0.1 && wide[2] > wide[0], `as long as its days: ${wide}`);
  assert.deepEqual(await bar(f), { day: 0, says: 'Whole trip', days: 10 });
  const v = await view(f);
  assert.ok(v.zoom < 8, `the whole route first: ${v.zoom}`);
  assert.equal(await f.locator('#detail').isVisible(), false, 'nothing else beside it');
  assert.equal(p.failed, undefined);
  await p.close();
});

for (const phone of [false, true]) test(`the map goes where the list is read, ${phone ? 'on a phone above it' : 'beside it'}`, { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f, page] = await open(await trip('Spain by train'), { phone });
  await read(p, f, page, '#row-stop-0');
  assert.ok(await until(p, async () => (await now(f)) === 'stop|0'), `the stop: ${await now(f)}`);
  assert.ok(await until(p, async () => { const v = await view(f); return v.zoom > 10 && near(v.at, [-5.99, 37.385]); }), 'its city, up close');
  await read(p, f, page, '[data-plan="Alhambra"]');
  assert.ok(await until(p, async () => /^spot\|1\|.*\|Alhambra$/.test(await now(f))), `a place on its day: ${await now(f)}`);
  assert.ok(await until(p, async () => { const v = await view(f); return v.zoom > 14 && v.pitch > 50; }), 'down among the houses');
  assert.equal(await f.locator('.lm-place.now b').textContent(), 'Alhambra', 'its pin stands out');
  const b = await bar(f);
  assert.ok(/· Granada$/.test(b.says) && b.day >= 4 && b.day <= 6, `the bar goes along: ${b.says}`);
  await read(p, f, page, '#row-leg-' + (await f.locator('#list .row.leg').nth(2).getAttribute('data-leg')).replace(/[^\w-]/g, (c) => `\\${c}`));
  assert.ok(await until(p, async () => /^leg\|/.test(await now(f)) && (await view(f)).zoom < 9), 'a ride shows both its ends');
  if (phone) { const m = await box(f.locator('.stage:not(.bm)')), s = await box(f.locator('#screen')); assert.ok(Math.abs(m.top - s.top) < 1, 'the map stays on top while the days go by'); }
  await f.locator(page).evaluate((e) => { e.scrollTop = 0; });
  assert.ok(await until(p, async () => (await now(f)) === '' && (await view(f)).zoom < 8 && (await bar(f)).day === 0), 'back at the top, the whole route');
  assert.equal(p.failed, undefined);
  await p.close();
});

test('the bar goes to any day: dragged, tapped or by the arrow keys, and the list with it', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f, page] = await open(await trip('Spain by train'), { still: false });
  await p.waitForTimeout(1200);
  const track = await box(f.locator('.tb-track')), knob = await box(f.locator('.tb-knob')), at = (day) => track.left + ((day - 1) / 10) * (track.right - track.left);
  await p.mouse.move(knob.x, knob.y);
  await p.mouse.down();
  for (let i = 1; i <= 10; i++) { await p.mouse.move(knob.x + ((at(6.1) - knob.x) * i) / 10, knob.y); await p.waitForTimeout(16); }
  const held = await box(f.locator('.tb-knob'));
  assert.ok(Math.abs(held.x - at(6.1)) < 3, `the knob stays under the hand: ${held.x} for ${at(6.1)}`);
  assert.ok(await f.locator('.tb-tip').evaluate((e) => getComputedStyle(e).opacity !== '0' && /^Day 6 · Madrid$/.test(e.textContent)), 'and says the day');
  assert.ok((await top(f, page)) > 300, 'the list has come along');
  await p.waitForTimeout(150);                       // held still: no flick
  await p.mouse.up();
  assert.ok(await until(p, async () => (await bar(f)).day === 6), `let go, it rests on a day: ${(await bar(f)).says}`);
  assert.ok(await until(p, async () => /\|/.test(await now(f)) && (await f.locator('#list .now').first().getAttribute('data-day')) === addDays(START, 45)), `the map shows that day: ${await now(f)}`);
  // a tap on it
  await p.mouse.click(at(2.5), knob.y);
  assert.ok(await until(p, async () => (await bar(f)).day === 2), 'a tap goes to the day under it');
  // and the keys
  await f.locator('.trip-bar').press('ArrowRight');
  assert.ok(await until(p, async () => (await bar(f)).day === 3));
  await f.locator('.trip-bar').press('PageUp');
  assert.ok(await until(p, async () => (await bar(f)).says === 'Day 4 · Granada'), `the next stop: ${(await bar(f)).says}`);
  await f.locator('.trip-bar').press('Home');
  assert.ok(await until(p, async () => (await bar(f)).says === 'Whole trip' && (await top(f, page)) === 0));
  // from the whole trip the first day is one press away, and quick presses all count
  await f.locator('.trip-bar').press('ArrowRight');
  assert.ok(await until(p, async () => (await bar(f)).says === 'Day 1 · Seville' && /^leg\|/.test(await now(f))), `the day they set off: ${(await bar(f)).says}, ${await now(f)}`);
  for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowRight');
  await p.waitForTimeout(900);
  assert.equal((await bar(f)).says, 'Day 4 · Granada', 'three more days');
  assert.equal(p.failed, undefined);
  await p.close();
});

test('a day with nothing on it is one at the place they are in by then', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f] = await open(await trip('Vienna and Prague', { see: {}, stops: [{ place: 'Vienna', nights: 4 }, { place: 'Prague', nights: 3 }] }));
  await f.locator('.trip-bar').focus();
  const say = async (presses) => { for (let i = 0; i < presses; i++) await p.keyboard.press('ArrowRight'); await p.waitForTimeout(600); return [(await bar(f)).says, (await now(f)).split('|').slice(0, 2).join('|')]; };
  assert.deepEqual(await say(3), ['Day 3 · Vienna', 'stop|0']);
  assert.ok(await until(p, async () => { const v = await view(f); return v.zoom > 9 && near(v.at, [16.37, 48.21], 0.3); }), `the map is in Vienna, not on the way on: ${JSON.stringify(await view(f))}`);
  assert.deepEqual(await say(1), ['Day 4 · Vienna', 'stop|0']);
  assert.match((await say(1)).join(), /^Day 5 · Prague,leg\|/, 'the day they move on');
  assert.deepEqual(await say(1), ['Day 6 · Prague', 'stop|1']);
  assert.equal(p.failed, undefined);
  await p.close();
});

test('a plan is kept, moved and taken out on its card, and the page stays where it is', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const id = await trip('Madrid and more');
  await call('save_activity', { trip_id: id, place: 'Madrid', name: 'Dinner with Anna', date: addDays(START, 46), time: '20:00' });
  const [p, f, page] = await open(id), card = (name) => f.locator(`#list .plan-item[data-plan="${name}"]`);
  await card('Prado').scrollIntoViewIfNeeded();
  assert.match(await card('Prado').locator('.when').textContent(), /Suggested/);
  const was = await top(f, page);
  await card('Prado').getByRole('button', { name: 'Keep Prado' }).click();
  assert.ok(await until(p, async () => !/Suggested/.test(await card('Prado').locator('.when').textContent())), 'kept with one tap');
  assert.ok(Math.abs((await top(f, page)) - was) < 3, 'nothing jumps');
  const from = await card('Prado').getAttribute('data-day');
  await card('Prado').locator('.pi-main').click();
  assert.equal(await card('Prado').evaluate((e) => e.classList.contains('now')), true, 'a card tapped is what the map shows');
  assert.equal(await card('Prado').locator('.pi-main').evaluate(async (e) => { await Promise.all(e.getAnimations().map((a) => a.finished)); return getComputedStyle(e).backgroundColor; }), 'rgba(0, 0, 0, 0)', 'the mouse is on it still, and it reads as before');
  assert.equal(await f.locator('#detail').isVisible(), false, 'on the same page');
  await card('Prado').locator('.pi-edit .chip').filter({ hasText: /^Day 9/ }).click();
  assert.ok(await until(p, async () => (await card('Prado').getAttribute('data-day')) === addDays(START, 48)), `moved from ${from}`);
  assert.equal((await call('get_local_picks', { place: 'Madrid' })).picks.find((x) => x.name === 'Prado').date, addDays(START, 48), 'and saved');
  await card('Retiro').locator('.pi-main').click();
  const left = await card('Retiro').getAttribute('data-day');
  await card('Retiro').getByRole('button', { name: 'Remove' }).click();
  assert.ok(await until(p, async () => (await card('Retiro').count()) === 0));
  await p.waitForTimeout(300);
  assert.equal(await now(f), `day|2|${left}`, 'the map is on its day still');
  assert.ok((await view(f)).zoom > 10, `and in the city: ${(await view(f)).zoom}`);
  assert.equal(await card('Dinner with Anna').count(), 1);
  assert.ok(/Alhambra/.test(p.photos) && !/Anna/.test(p.photos), 'no photo is looked up for what they called a booking of their own');
  assert.equal(p.failed, undefined);
  await p.close();
});

for (const phone of [true, false]) test(`a plan opened at the edge of the list comes into view whole${phone ? ', on a phone' : ', on a computer'}`, { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f, page] = await open(await trip(`Spain at the edge ${phone}`), { phone }), card = f.locator('#list .plan-item[data-plan="Albaicín"]');
  const room = await f.locator(page).evaluate((e, map) => { const b = e.getBoundingClientRect(); return { top: b.top + (map ? document.querySelector('.stage:not(.bm)').offsetHeight : 0), bottom: b.bottom }; }, phone);
  // by hand, until the card begins at this line of the screen
  const put = async (line) => { await card.evaluate((e, [q, y]) => { const s = document.querySelector(q); s.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 10 })); s.scrollTop += e.getBoundingClientRect().top - y; }, [page, line]); await p.waitForTimeout(500); };
  const whole = async () => { const c = await box(card); return c.top >= room.top && c.bottom <= room.bottom; };
  for (const [where, line, y] of [['its last part is below the screen', room.bottom - 50, 20], ['its name is out of sight above', room.top - 50, 80]]) {
    await put(line);
    assert.equal(await whole(), false);
    await card.locator('.pi-main').click({ position: { x: 120, y } });
    assert.equal(await card.locator('.pi-edit').isVisible(), true);
    assert.ok(await until(p, whole), `${where}: ${JSON.stringify([await box(card), room])}`);
    assert.match(await now(f), /^spot\|1\|.*Albaicín$/, 'and it is what the map shows');
    await card.locator('.pi-main').click();
    await card.locator('.pi-edit').waitFor({ state: 'detached' });
  }
  assert.equal(p.failed, undefined);
  await p.close();
});

test('on a phone the places of a day stand clear of the buttons on the map, with room for the photos over them', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  // Side by side along the river, so it is the width of the map that they fill
  const [p, f] = await open(await trip('By the river', { see: { Lisbon: [thing('Belém Tower', 38.6916, -9.216), thing('Jerónimos Monastery', 38.6979, -9.2068), thing('MAAT', 38.6959, -9.1958)] }, keep: ['Lisbon'], stops: [{ place: 'Lisbon', nights: 2 }, { place: 'Porto', nights: 2 }] }), { phone: true });
  const day = await f.locator('#list .pday').evaluateAll((l) => Number(l.find((e) => e.querySelectorAll('.plan-item').length > 1)?.querySelector('.pday-date').textContent.slice(4)));
  await f.locator('.trip-bar').focus();
  for (let i = 0; i < day; i++) await p.keyboard.press('ArrowRight');
  assert.ok(await until(p, async () => (await now(f)).startsWith('day|0|')), await now(f));
  const ctl = await box(f.locator('.stage:not(.bm) .stage-ctl')), half = 25;
  const at = () => f.locator('.lm-place.n').evaluateAll((l) => l.map((e) => { const b = e.getBoundingClientRect(); return Math.round((b.left + b.right) / 2); }));
  assert.ok(await until(p, async () => { const xs = await at(); return xs.length > 1 && Math.min(...xs) >= half && Math.max(...xs) + half <= ctl.left; }), `${await at()} left of ${ctl.left}`);
  assert.equal(p.failed, undefined);
  await p.close();
});

test('a pin takes the list to it; a stop opens its own page and gives the list back as it was', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f, page] = await open(await trip('Spain by train'), { phone: true });
  await f.locator('.lm-pin').nth(1).click();
  assert.ok(await until(p, async () => (await now(f)) === 'stop|1'), `the pin of the second stop: ${await now(f)}`);
  const map = await box(f.locator('.stage:not(.bm)')), row = await box(f.locator('#row-stop-1'));
  assert.ok(row.top >= map.bottom - 2 && row.top < map.bottom + 60, `its row stands under the map: ${row.top} below ${map.bottom}`);
  const was = await top(f, page);
  await f.locator('#row-stop-1').click();
  await f.locator('.stop-hero').waitFor();
  assert.equal(await f.locator('#list .row').count(), 0, 'one page at a time');
  assert.equal(await top(f, page), 0, 'from its top');
  await f.getByRole('button', { name: 'Back', exact: true }).click();
  await f.locator('#row-stop-1').waitFor();
  assert.ok(Math.abs((await top(f, page)) - was) < 3, 'the list is where it was');
  assert.equal(p.failed, undefined);
  await p.close();
});

test('one tap has the days of every stop filled, and the trip is seen to grow stop by stop', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const id = await trip('Italy', { see: {}, stops: BARE });
  const [p, f] = await open(id, { phone: true });
  const all = f.locator('.fill-all');
  assert.match(await all.textContent(), /Rome, Florence and Venice/);
  await all.getByRole('button', { name: 'Culture' }).click();
  assert.ok(await until(p, async () => (await call('open_planner', { trip_id: id })).trip.interests?.includes('Culture')), 'what they like is saved');
  await all.getByRole('button', { name: 'Fill my days' }).click();
  const msg = (await p.evaluate(() => window.__messages.map((m) => m.content.map((c) => c.text).join(' ')))).at(-1);
  for (const want of [/Rome.*3 nights.*Florence.*2 nights.*Venice.*2 nights/, /Culture/, /save_local_picks/]) assert.match(msg, want);
  assert.match(await f.locator('.fill-all.busy').textContent(), /Filling your days/);
  assert.equal(await f.locator('#list .fill.wait').count(), 3, 'every stop shows that something is on its way');
  await call('save_local_picks', { trip_id: id, place: 'Rome', picks: [thing('Pantheon', 41.8986, 12.4769), thing('Trastevere', 41.8867, 12.4692)] });
  await f.locator('#list [data-plan="Pantheon"]').waitFor({ timeout: 15000 });
  assert.ok(await until(p, async () => (await now(f)) === 'stop|0' && near((await view(f)).at, [12.473, 41.893])), 'the map is there when a stop fills');
  assert.match(await f.locator('.fill-all.busy').textContent(), /1 of 3 stops is on your map\. Still to come: Florence and Venice\./);
  // Read on to the last stop: what comes in above it moves nothing, and the map stays there
  await read(p, f, '#screen', '#row-stop-2');
  const fill = (place, lat, lon) => call('save_local_picks', { trip_id: id, place, picks: [thing(`${place} square`, lat, lon)] }), row = async () => (await box(f.locator('#row-stop-2'))).top, was = await row();
  await fill('Florence', 43.7731, 11.256);
  const busy = setInterval(() => f.locator('#screen').evaluate((e) => e.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))).catch(() => {}), 1000);      // still reading there
  await f.locator('#list [data-plan="Florence square"]').waitFor({ state: 'attached', timeout: 15000 });
  clearInterval(busy);
  await p.waitForTimeout(400);
  assert.ok(Math.abs((await row()) - was) < 2, `Venice stays where it is: ${was} and ${await row()}`);
  assert.equal(await now(f), 'stop|2');
  await fill('Venice', 45.4341, 12.3388);
  assert.ok(await until(p, async () => (await all.count()) === 0) || await until(p, async () => (await all.count()) === 0), 'done, and the block is gone');
  assert.equal(await f.locator('#list .fill').count(), 0);
  assert.equal(p.failed, undefined);
  await p.close();
});

test('opened again, from the chat or from Home, or with the phone turned, the list is where the map is', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f, page] = await open(await trip('Spain once more'), { phone: true }), card = f.locator('#list [data-plan="Alhambra"]');
  const there = async (what) => {
    assert.ok(await until(p, async () => /\|Alhambra$/.test(await now(f))), `${what}: ${await now(f)}`);
    const c = await box(card), m = await box(f.locator('.stage:not(.bm)')), beside = m.left > c.right - 1;
    assert.ok(c.top >= (beside ? 0 : m.bottom - 2) && c.top < (beside ? 200 : m.bottom + 80), `${what}: the card is in sight, at ${c.top} with the map to ${m.bottom}`);
  };
  await read(p, f, page, '[data-plan="Alhambra"]');
  await there('read');
  await f.getByRole('button', { name: 'Back to chat' }).click();
  await f.getByRole('button', { name: 'Open planner' }).click();
  await card.waitFor();
  await there('from the chat');
  await f.locator('#tabs').getByRole('button', { name: 'Home' }).click();
  await f.locator('.home').waitFor();
  await f.locator('#tabs').getByRole('button', { name: 'Planner' }).click();
  await f.locator('#trips-menu [role=menuitem]', { hasText: 'Spain once more' }).click();
  await card.waitFor();
  await there('from Home');
  const turn = (w, h) => p.evaluate((s) => { const e = document.getElementById('planner').style; e.width = `${s[0]}px`; e.height = `${s[1]}px`; }, [w, h]);
  await p.setViewportSize({ width: 860, height: 780 });
  await turn(860, 430);
  await f.locator('#app[data-narrow="false"]').waitFor();
  await there('turned');
  await turn(390, 780);
  await f.locator('#app[data-narrow="true"]').waitFor();
  await there('and back');
  assert.equal(p.failed, undefined);
  await p.close();
});

test('only a host without full screen, whose page has no bar, plays the trip', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f] = await open(await trip('Spain by train'), { modes: ['inline'] });
  assert.equal(await f.getByRole('button', { name: 'Play your trip' }).count(), 1);
  assert.equal(await f.locator('.trip-bar').isVisible(), false);
  assert.equal(p.failed, undefined);
  await p.close();
});

test('a trip under way opens on today', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const today = new Date().toISOString().slice(0, 10);
  const [p, f, page] = await open(await trip('Spain now', { start: addDays(today, -4) }), { phone: true });
  assert.ok(await until(p, async () => (await top(f, page)) > 200), 'past the days gone by');
  assert.match((await bar(f)).says, /^Day 5 · Granada$/);
  const head = await box(f.locator('.pday-now')), map = await box(f.locator('.stage:not(.bm)'));
  assert.ok(head.top >= map.bottom && head.top < map.bottom + 200, 'today is what is seen first');
  await p.close();
});

for (const phone of [false, true]) test(`with the keyboard, ${phone ? 'on a phone' : 'on a computer'}: a stop opens with the focus on its name, and the way back leads to its row`, { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f] = await open(await trip('Spain by train'), { phone }), on = () => f.locator('body').evaluate(() => { const a = document.activeElement; return a.id === 'page-t' ? a.textContent : a.id; });
  // Read on from there, the page stays where it is when it is drawn anew
  let dark = false;
  const page = f.locator(phone ? '#screen' : '#panel'), readOn = async () => {
    const at = await page.evaluate((el) => { el.scrollTop = el.scrollHeight; return el.scrollTop; });
    dark = !dark;
    await p.evaluate((theme) => window.__bridge.sendHostContextChange({ theme }), dark ? 'dark' : 'light');
    await f.locator(`html[data-theme="${dark ? 'dark' : 'light'}"]`).waitFor();
    await p.waitForTimeout(300);
    return [at > 300, await page.evaluate((el) => el.scrollTop) - at];
  };
  await f.locator('#row-stop-1').press('Enter');
  await f.locator('.detail h2').waitFor();
  assert.equal(await on(), 'Granada');
  assert.deepEqual(await readOn(), [true, 0]);
  assert.equal(await on(), 'Granada');
  await f.locator('#bar').getByRole('button', { name: 'Back', exact: true }).press('Enter');
  await f.locator('#row-stop-1').waitFor();
  assert.equal(await on(), 'row-stop-1');
  assert.deepEqual(await readOn(), [true, 0]);
  const leg = await f.locator('#list .row.leg').nth(1).getAttribute('id');
  await f.locator('#list .row.leg').nth(1).press('Enter');
  await f.locator('.detail h2').waitFor();
  assert.match(await on(), /Seville → Granada|Granada → /);
  assert.equal(await f.getByRole('button', { name: 'Play your trip' }).count(), 0, 'no film of it: any day is a tap away');
  await (phone ? f.locator('#bar').getByRole('button', { name: 'Back', exact: true }) : f.getByRole('button', { name: 'All days' })).press('Enter');
  await f.locator('#row-stop-1').waitFor();
  assert.equal(await on(), leg);
  assert.equal(p.failed, undefined);
  await p.close();
});

test('how the trip is set up waits at the end of the page, and in its menu', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f] = await open(await trip('Spain by train'));
  const more = f.getByRole('region', { name: 'More for this trip' });
  for (const id of ['#budget-open', '#build-open', '#redo-open']) assert.equal(await more.locator(id).count(), 1, id);
  assert.ok((await box(more)).top > (await box(f.locator('#list .rail'))).bottom - 1, 'after the days');
  await f.getByRole('button', { name: 'Trip', exact: true }).click();
  await f.getByRole('menuitem', { name: /Change the route on the map/ }).click();
  await f.locator('.bm').waitFor();
  assert.equal(await f.locator('#list .rail').isVisible(), false, 'the builder has the page');
  const title = await f.locator('.trip-head h1').boundingBox();
  assert.ok(title.width <= 1 && title.height <= 1, 'the trip\'s title makes room');
  assert.equal(p.failed, undefined);
  await p.close();
});
