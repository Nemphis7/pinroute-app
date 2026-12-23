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

test('settling on one of the compared countries leaves only that one, also after "I know when"', async () => {
  await draft({ compare: ['Vietnam', 'Thailand'], step: 'flights', ...DATES });
  assert.deepEqual((await draft({ country: 'Thailand', step: 'flights' })).compare, [THAILAND]);
  // "What about Vietnam too?" and then "Thailand after all"
  assert.deepEqual((await draft({ compare: ['Vietnam', 'Thailand'], step: 'flights' })).compare, [VIETNAM, THAILAND]);
  assert.deepEqual((await draft({ country: 'Thailand', step: 'flights' })).compare, [THAILAND]);
  await draft({ way: 'when', step: 'when' });
  assert.equal((await draft({ step: 'flights' })).compare.length, 4, 'the best matches joined it');
  assert.deepEqual((await draft({ country: 'Thailand', step: 'flights' })).compare, [THAILAND]);
});

test('countries chosen after one was named are kept', async () => {
  // On the countries screen: Thailand taken out, two others ticked, then Next
  await draft({ country: 'Thailand', step: 'where', ...DATES });
  await draft({ compare: [] });
  await draft({ compare: ['Vietnam'] });
  await draft({ compare: ['Vietnam', 'Peru'] });
  assert.deepEqual((await draft({ step: 'flights' })).compare, [VIETNAM, PERU]);
  // "Compare Vietnam and Peru instead", and the dates after that
  await draft({ reset: true, country: 'Thailand' });
  await draft({ compare: ['Vietnam', 'Peru'] });
  assert.deepEqual((await draft({ step: 'flights', ...DATES })).compare, [VIETNAM, PERU]);
  assert.deepEqual((await draft({ step: 'flights', free_from: addDays(START, 25), free_until: addDays(START, 55) })).compare, [VIETNAM, PERU]);
});

test('naming the same country again keeps the ones compared with it', async () => {
  await draft({ country: 'Thailand', compare: ['Thailand', 'Vietnam'], step: 'flights', ...DATES });
  assert.deepEqual((await draft({ country: 'Thailand', min_nights: 7, step: 'flights' })).compare, [THAILAND, VIETNAM]);
});

test('a country looked at in between does not lose the comparison when the traveller goes back to it', async () => {
  await draft({ way: 'when', compare: ['Vietnam', 'Peru'], step: 'flights', ...DATES });
  await draft({ country: 'Thailand', way: 'where', step: 'season' });
  await draft({ way: 'when', step: 'when' });
  assert.deepEqual((await draft({ step: 'flights' })).compare, [VIETNAM, PERU]);
});

test('countries given to compare still win, and without a country the four best matches are compared', async () => {
  assert.deepEqual((await draft({ country: 'Thailand', compare: ['Thailand', 'Vietnam'], step: 'flights', ...DATES })).compare, [THAILAND, VIETNAM]);
  assert.deepEqual((await draft({ step: 'flights' })).compare, [THAILAND, VIETNAM], 'opening the flights again keeps them');
  assert.deepEqual((await draft({ reset: true, country: 'Thailand', compare: ['Thailand', 'Vietnam'], ...DATES })).compare, [THAILAND, VIETNAM], 'also from the traveller\'s words, without a screen');
  assert.deepEqual((await draft({ reset: true, compare: ['Peru'], step: 'flights', ...DATES })).compare, [PERU]);
  const r = await tool({ reset: true, step: 'flights', ...DATES });
  assert.deepEqual(r.structuredContent.draft.compare, r.structuredContent.top.slice(0, 4).map((t) => t.id));
});
