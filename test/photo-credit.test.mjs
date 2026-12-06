// A photo whose licence needs the author is never shown without one; public domain and CC0 stay. Also the look-up callback.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePhotos, photoKey } from '../src/photos.mjs';
import { needsAuthor, creditOk } from '../src/credit.mjs';
import { curatedPlaces, curatedPhoto } from '../src/geo.mjs';
import { readFileSync } from 'node:fs';

const IMG = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/';

test('needsAuthor and creditOk', () => {
  assert.equal(needsAuthor('CC BY-SA 4.0'), true);
  assert.equal(needsAuthor('CC BY 2.0'), true);
  assert.equal(needsAuthor('CC0'), false);
  assert.equal(needsAuthor('Public domain'), false);
  assert.equal(needsAuthor('PD-old'), false);
  assert.equal(creditOk({ by: 'Wikimedia Commons', lic: 'CC BY-SA 4.0' }), false);
  assert.equal(creditOk({ by: '', lic: 'CC BY 2.0' }), false);
  assert.equal(creditOk({ by: 'Mali', lic: 'CC BY 2.0' }), true);
  assert.equal(creditOk({ by: 'Wikimedia Commons', lic: 'Public domain' }), true);
  assert.equal(creditOk({ by: '', lic: 'CC0' }), true);
  for (const by of ['Own work', 'self-made', 'Unknown', 'Unknown photographer', 'Anonymous', 'Self-photographed', 'Flickr', 'Wikipedia', 'n/a', '?']) assert.equal(creditOk({ by, lic: 'CC BY-SA 4.0' }), false, `${by} names nobody`);
  for (const by of ['松岡明芳', 'Марсело Кампи', 'זאב שטיין']) assert.equal(creditOk({ by, lic: 'CC BY-SA 4.0' }), true, 'a name in any script is a name');
  assert.equal(creditOk({ by: 'Unknown Mortal', lic: 'CC BY-SA 4.0' }), false, 'reads as a placeholder; better left out than wrong');
});

test('no curated photo credits Wikimedia Commons under a licence that needs an author', () => {
  const stored = JSON.parse(readFileSync(new URL('../src/data/photos.json', import.meta.url), 'utf8'));
  const picks = JSON.parse(readFileSync(new URL('../src/data/places.json', import.meta.url), 'utf8'));
  let shown = 0;
  for (const cc of Object.keys(picks)) for (const p of curatedPlaces(cc)) {
    if (!p.photo) continue;
    shown += 1;
    assert.ok(creditOk(p.credit), `${p.id}: ${p.credit.by} / ${p.credit.lic}`);
    const c = curatedPhoto({ name: p.name, lat: p.lat, lon: p.lon });
    if (c) assert.ok(creditOk(c.credit), p.id);
  }
  assert.ok(shown > 0 || Object.keys(stored).length === 0);
});

function world(artist, lic) {
  const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
  const fetchImpl = async (url) => {
    const u = new URL(url), q = Object.fromEntries(u.searchParams);
    if (u.hostname === 'commons.wikimedia.org') return json({ query: { pages: [{ title: q.titles, imageinfo: [{ thumburl: `${IMG}X.jpg/500px-X.jpg`, url: `${IMG}X.jpg`, extmetadata: { LicenseShortName: { value: lic }, Artist: { value: artist } } }] }] } });
    if (q.titles) return json({ query: { pages: [{ pageid: 1, title: 'Wat Pho', pageimage: 'X.jpg', coordinates: [{ lat: 13.746, lon: 100.493 }], pageprops: { wikibase_item: 'Q1' } }] } });
    return json({ query: { pages: [] } });
  };
  const kept = new Map(), seen = [];
  const store = { getShared: (k) => kept.get(k) || null, putShared: (k, data) => kept.set(k, { data, updated: new Date().toISOString() }) };
  return { kept, seen, store, photos: makePhotos({ store, env: { PLACE_PHOTOS_GAP_MS: '0', PLACE_PHOTOS_LOG: 'off' }, fetchImpl, onLookup: (r, k) => seen.push([r, k]) }) };
}
const Q = { name: 'Wat Pho', lat: 13.75, lon: 100.49, wiki: 'Wat Pho' };

test('a CC BY-SA file with boilerplate or unknown author gives no photo; public domain gives one', async () => {
  assert.equal(await world('This file is in the public domain... please upload', 'CC BY-SA 4.0').photos.find(Q), null);
  assert.equal(await world('', 'CC BY 2.0').photos.find(Q), null);
  const pd = await world('Unknown author', 'Public domain').photos.find(Q);
  assert.ok(pd?.photo);
  assert.equal((await world('Mali', 'CC BY-SA 4.0').photos.find(Q)).credit.by, 'Mali');
});

test('a look-up kept before the credit rule that fails it is looked up afresh', async () => {
  const w = world('Mali', 'CC BY 2.0');
  w.store.putShared(`photo|${photoKey(Q)}`, { u: `${IMG}X.jpg`, s: `${IMG}X.jpg`, by: 'Wikimedia Commons', lic: 'CC BY-SA 4.0', src: 'x' });
  const again = await w.photos.find(Q);
  assert.equal(again?.credit.by, 'Mali', 'the old entry is not shown; the place is looked up again');
  assert.equal(w.store.getShared(`photo|${photoKey(Q)}`).data.by, 'Mali', 'and the stored entry is replaced');
});

test('onLookup gets the result and the kind; the kind is not part of the key', async () => {
  const w = world('Mali', 'CC BY 2.0');
  assert.ok(await w.photos.find({ ...Q, kind: 'stop' }));
  assert.deepEqual(w.seen, [['found', 'stop']]);
  assert.equal(photoKey({ ...Q, kind: 'stop' }), photoKey({ ...Q, kind: 'todo' }));
  const n = world('Mali', 'CC BY 2.0');
  await n.photos.find({ name: 'Nowhere', lat: 1, lon: 1, kind: 'bogus' });
  assert.deepEqual(n.seen, [['none', 'other']]);
});
