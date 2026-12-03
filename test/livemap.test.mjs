// The real map's data: every stop and route option carries longitude and latitude for the planner's tile map, a flight
// bends away from the straight line, and the host is told which server the map may load from.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tripMap } from '../src/map.mjs';
import { arc } from '../ui/arc.js';
import { startServer, connect } from './helpers.mjs';

test('a trip map carries each stop as longitude and latitude, and none for a stop without a place', () => {
  const m = tripMap([{ lat: 48.8566, lon: 2.3522 }, { lat: 52.52, lon: 13.405 }, { lat: NaN, lon: 1 }]);
  assert.deepEqual(m.lonlat.slice(0, 2), [[2.3522, 48.8566], [13.405, 52.52]]);
  assert.equal(m.lonlat[2], null);
  assert.equal(m.lonlat.length, m.points.length);
});

test('a flight curves between its two places and keeps both ends', () => {
  const a = [2.35, 48.86], b = [16.37, 48.21], pts = arc(a, b);
  assert.deepEqual(pts[0], a);
  assert.ok(Math.abs(pts.at(-1)[0] - b[0]) < 1e-9 && Math.abs(pts.at(-1)[1] - b[1]) < 1e-9);
  const mid = pts[Math.floor(pts.length / 2)], straight = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  assert.ok(Math.hypot(mid[0] - straight[0], mid[1] - straight[1]) > 0.5, 'bent away from the straight line');
});

test('the planner names the tile server for the map, as a place to connect to and to load from', async () => {
  const srv = await startServer(null, { PUBLIC_URL: 'http://localhost:3000', MAP_TILES: 'on' }), client = await connect(srv.url);
  try {
    const csp = (await client.readResource({ uri: 'ui://pinroute/planner' })).contents[0]._meta.ui.csp;
    assert.deepEqual(csp.connectDomains, ['https://tiles.openfreemap.org']);
    assert.ok(csp.resourceDomains.includes('https://tiles.openfreemap.org'));
  } finally { await client.close(); srv.server.close(); }
});

test('with the tile map switched off the planner gets no positions for it and no tile server in its rules', async () => {
  const srv = await startServer(null, { PUBLIC_URL: 'http://localhost:3000', MAP_TILES: 'off' }), client = await connect(srv.url);
  try {
    const csp = (await client.readResource({ uri: 'ui://pinroute/planner' })).contents[0]._meta.ui.csp;
    assert.deepEqual(csp.connectDomains ?? [], []);
    assert.ok(!csp.resourceDomains.includes('https://tiles.openfreemap.org'));
  } finally { await client.close(); srv.server.close(); }
});

test('the privacy policy names OpenFreeMap, which sees the traveller\'s address and the map areas viewed', async () => {
  const srv = await startServer(), text = await (await fetch(`${srv.base}/privacy`)).text();
  srv.server.close();
  assert.match(text, /OpenFreeMap/);
});
