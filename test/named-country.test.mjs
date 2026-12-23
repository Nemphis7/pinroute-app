// A country the traveller named is the one whose flights are looked up, whichever screen the assistant opens with it.
// Before, a call that gave the screen too ("Thailand in April, show me flights") compared the four best matches instead.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, START, addDays } from './helpers.mjs';

const THAILAND = '764', VIETNAM = '704', PERU = '604';
const DATES = { free_from: addDays(START, 20), free_until: addDays(START, 50), min_nights: 10, max_nights: 14, home_airports: ['FRA'] };
let srv, client;
const tool = (args, name = 'plan_new_trip') => client.callTool({ name, arguments: args });
const draft = async (args, name) => { const r = await tool(args, name); assert.ok(!r.isError, r.content?.[0]?.text); return r.structuredContent.draft; };

before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client?.close(); srv?.server.close(); });
beforeEach(() => draft({ reset: true }));

test('a country given together with the flights screen is the only one compared', async () => {
  for (const name of ['plan_new_trip', 'save_new_trip_draft']) {
    const r = await tool({ reset: true, country: 'Thailand', step: 'flights', ...DATES }, name);
    assert.deepEqual(r.structuredContent.draft.compare, [THAILAND], name);
    assert.equal(r.structuredContent.draft.step, 'flights');
    assert.match(r.content[0].text, /\nComparing: Thailand\./);
    assert.ok(r.structuredContent.arrivals[THAILAND].length, 'its airports are there to search');
  }
  assert.deepEqual((await draft({ reset: true, way: 'when', country: 'Thailand', step: 'flights', ...DATES })).compare, [THAILAND], 'also with "I know when"');
  assert.deepEqual((await draft({ reset: true, country: 'Thailand', step: 'where', ...DATES })).compare, [THAILAND], 'and on the countries screen');
});

test('a country named first and the flights opened in a later message', async () => {
  assert.equal((await draft({ country: 'Thailand' })).step, 'season');
  assert.deepEqual((await draft({ step: 'flights', ...DATES })).compare, [THAILAND]);
});

test('settling on a country replaces the ones compared before', async () => {
  await draft({ compare: ['Vietnam', 'Peru'], step: 'flights', ...DATES });
  assert.deepEqual((await draft({ country: 'Thailand', step: 'flights' })).compare, [THAILAND]);
  // The same in two messages
  await draft({ reset: true, compare: ['Vietnam', 'Peru'], step: 'flights', ...DATES });
  await draft({ country: 'Thailand' });
  assert.deepEqual((await draft({ step: 'flights' })).compare, [THAILAND]);
});

test('countries given to compare still win, and without a country the four best matches are compared', async () => {
  assert.deepEqual((await draft({ country: 'Thailand', compare: ['Thailand', 'Vietnam'], step: 'flights', ...DATES })).compare, [THAILAND, VIETNAM]);
  assert.deepEqual((await draft({ step: 'flights' })).compare, [THAILAND, VIETNAM], 'opening the flights again keeps them');
  assert.deepEqual((await draft({ reset: true, compare: ['Peru'], step: 'flights', ...DATES })).compare, [PERU]);
  const r = await tool({ reset: true, step: 'flights', ...DATES });
  assert.deepEqual(r.structuredContent.draft.compare, r.structuredContent.top.slice(0, 4).map((t) => t.id));
});
