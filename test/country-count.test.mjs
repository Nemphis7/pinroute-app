// The country count comes from the data: static texts that name it must agree, and code must not hard-code it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const count = Object.keys(JSON.parse(readFileSync(new URL('src/data/destinations.json', root), 'utf8')).dests).length;

test('README texts name the real number of countries', () => {
  for (const f of ['README.md', 'listing/README.md']) {
    const found = [...readFileSync(new URL(f, root), 'utf8').matchAll(/\b(\d+) countries\b/g)];
    assert.ok(found.length > 0, f);
    for (const m of found) assert.equal(Number(m[1]), count, `${f}: "${m[0]}"`);
  }
});

test('no server module hard-codes the country count', () => {
  for (const f of readdirSync(new URL('src/', root)).filter((n) => n.endsWith('.mjs'))) {
    assert.doesNotMatch(readFileSync(new URL(`src/${f}`, root), 'utf8'), /\b\d{2,3} countries\b/, `src/${f}`);
  }
});
