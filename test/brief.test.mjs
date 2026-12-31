// Reading the traveller's own words into the new-trip draft, so the planner can answer at once
import test from 'node:test';
import assert from 'node:assert/strict';
import { readBrief, briefArgs, leftover, placeNames, departureName } from '../src/brief.mjs';

const TODAY = '2026-12-02';
const read = (w) => readBrief(w, TODAY);

test('a month, a length and a budget; "from Berlin" is the airport side, not a country to visit', () => {
  const b = read('warm in February, 10 days, from Berlin, about €1,000');
  assert.deepEqual(b.fields, { from: '2027-02-01', until: '2027-02-28', minNights: 9, maxNights: 11, budget: 1000, budgetCurrency: 'EUR' });
  assert.equal(b.dated, true);
  assert.equal(b.placed, false);
});

test('a country, a month, weeks and interests', () => {
  const b = read('I want to go on a trip to Japan in April for two weeks, cities and some hiking');
  assert.equal(b.fields.country, '392');
  assert.equal(b.fields.from, '2027-04-01');
  assert.equal([b.fields.minNights, b.fields.maxNights].join('-'), '13-16');
  assert.deepEqual(b.fields.interests, ['city', 'hiking']);
  assert.equal(b.fields.adults, undefined, '"for two weeks" is not two travellers');
});

test('a month already begun runs from today; a month that has passed this year is next year\'s', () => {
  assert.equal(read('in December').fields.from, TODAY);
  assert.equal(read('in March').fields.from, '2027-03-01');
  assert.equal(readBrief('in March', '2026-03-10').fields.from, '2026-03-10');
});

test('seasons, two months and a window that holds the trip', () => {
  assert.deepEqual([read('summer').fields.from, read('summer').fields.until], ['2027-06-01', '2027-08-31']);
  assert.equal(read('december to january').fields.until, '2027-01-31');
  const b = read('three weeks in July');
  assert.ok(b.fields.until >= '2027-07-31' && b.fields.maxNights === 23);
});

test('travellers: adults, children\'s ages, solo, a couple', () => {
  const b = read('2 adults and 2 kids aged 6 and 9, budget 4k');
  assert.equal(b.fields.adults, 2);
  assert.deepEqual(b.fields.children, [6, 9]);
  assert.equal(b.fields.budget, 4000);
  assert.equal(read('solo trip').fields.adults, 1);
  assert.equal(read('a honeymoon').fields.adults, 2);
});

test('children\'s ages end where another number starts: travellers, days, a budget', () => {
  for (const [w, children, adults, nights] of [
    ['Spain in July with our kids aged 5 and 8, 2 adults, 10 days', [5, 8], 2, 9], ['our son is 7, 10 days in Denmark in July', [7], undefined, 9], ['Greece in June, two kids aged 6 and 9, 2 weeks', [6, 9], undefined, 13],
    ['Two adults with children aged 6, 9 and 12, 12 nights, Croatia in June', [6, 9, 12], 2, 11], ['kids aged 5 and 8 and 2 adults to Spain in July', [5, 8], 2], ['kids aged 5 & 8. 7-10 days in Spain in July', [5, 8], undefined, 7],
    ['Italy in May, kids aged 5 years and 8 years, 7 to 10 days', [5, 8], undefined, 7], ['Italy in May, our kids are 5, 8, and 11, 4k budget', [5, 8, 11]], ['Italy in May, kids aged 5, 8 and 11, 1,500 euros', [5, 8, 11]], ['Italy in May with kids aged 5, 8 in one room, 3 rooms', [5, 8]],
    ['Greece with kids aged 5 and 8, 5* hotels, 10 days in June', [5, 8], undefined, 9],
    ['Italy in May, a son and two daughters aged 4, 7 and 9', [4, 7, 9]], ['Italy in May, a child-friendly hotel, our kids are 4, 7 and 9', [4, 7, 9]]]) {
    const b = read(w);
    assert.deepEqual([b.fields.children, b.fields.adults, b.fields.minNights], [children, adults, nights], w);
    assert.equal(b.dated && b.placed, true, `${w}: read at once`);
  }
});

test('ages that don\'t fit the children named are left to Claude', () => {
  for (const w of ['two kids aged 5, 8 and 11', 'three kids aged 5 and 8', 'two young kids aged 5', 'our kids are 5 to 8', 'kids aged 5 or 6', 'kids aged 2 and 8 months', 'our son is 18 months', 'our kids are 16 and 19', 'kids aged 5 and 8, 2 dogs']) {
    const b = read(`Italy in May, ${w}`); assert.equal(b.dated || b.placed, false, `${w}: ${JSON.stringify(b.fields)}`);
  }
});

test('several countries are compared; a plain number is not a budget', () => {
  const b = read('Italy or Spain in sept for a long weekend');
  assert.deepEqual(b.fields.compare, ['380', '724']);
  assert.equal(b.fields.minNights, 2);
  assert.equal(read('10 days in Peru').fields.budget, undefined);
  assert.equal(read('$2,500 for us two').fields.budgetCurrency, 'USD');
});

test('words it cannot read give nothing to go on, so Claude is asked', () => {
  for (const w of ['we want to relax', 'somewhere with good food and no crowds', '']) { const b = read(w); assert.equal(b.dated || b.placed, false, w); }
});

test('the arguments for plan_new_trip keep the words as the wishes', () => {
  const words = 'Peru in May, 2 weeks';
  const a = briefArgs(read(words), words);
  assert.equal(a.reset, true);
  assert.equal(a.wishes, words);
  assert.equal(a.country, '604');
  assert.equal(a.free_from, '2027-05-01');
  assert.equal(a.min_nights, 13);
});

test('ordinary words that look like months, seasons or countries are not read as such', () => {
  for (const w of ['I may go somewhere warm', 'we may travel with my son who is 4', 'march through the mountains', 'I want to fall in love with a place',
    'I live in Germany and want sun', 'based in Germany, 10 days in May', 'not Turkey, somewhere else', 'anywhere but Spain', 'New Mexico in June', 'turkey dinner and good food']) {
    const b = read(w); assert.equal(b.dated || b.placed, false, `${w}: ${JSON.stringify(b.fields)}`);
  }
  assert.equal(read('in May').fields.from, '2027-05-01', 'after a cue, May is the month');
});

test('numbers and dates it cannot hold are left to Claude', () => {
  for (const w of ['12 weeks in Asia', '100 days in Asia', 'a week or two in Italy', 'my son is 30 days old in Italy', 'Italy in July 2028', 'Italy from October to February',
    'Italy, December 20 to January 5', 'Italy with my daughter who is 12 and my son who is 8', 'Italy with kids in May']) {
    const b = read(w); assert.equal(b.dated || b.placed, false, `${w}: ${JSON.stringify(b.fields)}`);
  }
});

test('a month or season nearly over rolls on, one under way starts today', () => {
  assert.deepEqual(readBrief('in December', '2026-12-31').fields, { from: '2027-12-01', until: '2027-12-31' });
  assert.equal(readBrief('spring', '2026-05-31').fields.from, '2027-03-01');
  assert.deepEqual([readBrief('winter', '2026-01-15').fields.from, readBrief('winter', '2026-01-15').fields.until], ['2026-01-15', '2026-02-28']);
  for (const [w, today] of [['august', '2026-08-31'], ['summer', '2026-08-30'], ['in December', '2026-12-31']]) { const f = readBrief(w, today).fields; assert.ok(f.until > f.from, w); }
});

test('names it could not read are noticed, so Claude is asked for them too', () => {
  assert.equal(leftover('Sicily in May from Berlin with my wife'), true);
  assert.equal(leftover('I want to go to Japan in April'), false);
  assert.equal(leftover('Two weeks in Peru from Frankfurt'), true, 'a departure place is set by Claude: nothing here reads it');
  assert.equal(leftover('Japan in April, 2 weeks, from Tokyo'), true);
  assert.equal(leftover('Spain from June to August'), false, 'from a month is not a place');
});

test('a wish with a "not", a range, a lead time, a region or two stays is left to Claude', () => {
  for (const w of ['Italy but not August', 'anytime except August, Greece', 'before June, Portugal', 'March to May Japan', 'may-june Italy', 'in 3 weeks, Portugal for 5 days',
    'Off to Thailand in two weeks for 10 days', 'Greece in three weeks for ten days', 'Portugal in a week', 'in about a month to Malta', 'Portugal in May, a week in Lisbon and one week in Porto', 'Italy in May, two weeks in Rome, 5 days in Bari',
    'South America in March', 'North Korea', 'Northern Ireland in June', 'Spain jul 10-20', 'Spain 1-15 Aug', 'Japan, May', 'I have been to Japan, now Korea', 'summer or autumn Greece',
    '1,5k euros Italy in May', '€500-800 Italy in May', '3 nights Rome, 4 nights Florence, Italy', 'Italy 10 days then Greece 5 days', 'skip Thailand, Vietnam instead']) {
    const b = read(w); assert.equal(b.dated || b.placed, false, `${w}: ${JSON.stringify(b.fields)}`);
  }
  for (const w of ['10 days in Vietnam in February', 'Portugal in May, a week']) assert.equal(read(w).dated, true, w);
  assert.equal(read('60 days in Peru').fields.maxNights, 60, 'never above what the server takes');
});

test('a budget that is a rate (per person, a day) is left to Claude; length in words is read', () => {
  for (const w of ['2 adults 1500 euros per person Greece June 10 days', 'Japan 2 weeks April, €100 a day', '€1000 each, Portugal, May']) { const b = read(w); assert.equal(b.fields.budget, undefined, w); assert.equal(b.dated || b.placed, false, w); }
  assert.deepEqual([read('ten days in Japan in April').fields.minNights, read('ten days in Japan in April').fields.maxNights], [9, 11]);
  assert.deepEqual([read('a fortnight in Greece in July').fields.minNights, read('a couple of weeks in Mexico in June').fields.minNights], [13, 13]);
});

test('review fixes: a budget stops at its number; ordinary "from" phrases are not departure places', () => {
  for (const w of ['Portugal in May, €1500, ten days', 'Portugal in May, €1500, 10 days', '€1500 two nights in Portugal in May']) assert.equal(read(w).fields.budget, 1500, w);
  for (const w of ['Japan in April, 3 weeks, €500 a week', '€1000 p.p., 2 adults, Italy in May']) assert.equal(read(w).fields.budget, undefined, w);
  assert.equal(read('a week in Portugal €1500').fields.budget, 1500);
  for (const w of ['Greece in June, away from crowds', 'Portugal in May, a week, out of season', 'Japan from Dec to Feb, 2 weeks', 'Italy in June, anything from beaches to hiking', 'escape from work, Portugal in May', 'from mid-April, Spain']) assert.equal(leftover(w), false, w);
});

test('ground travel, holidays and "a few days" are read; a road trip alone is only shown', () => {
  for (const [w, label] of [['Portugal in September, 10 days, by car from Porto', 'By car'], ['a few days over new year by train or car from Cologne to Austria', 'By train or car'], ['Italy in May, no flights, 1 week', 'No flights'], ['Spain in May, without flying, 10 days', 'No flights'], ['interrail from Cologne through Italy in July 2 weeks', 'By train']]) {
    const b = read(w); assert.equal(b.fields.ground, true, w); assert.ok(b.understood.includes(label), `${w}: ${b.understood}`); assert.equal(b.dated && b.placed, true, w);
  }
  for (const w of ['road trip in Iceland in August 7 days', 'fly to Japan then trains in April', 'Japan in April, flights and trains']) assert.notEqual(read(w).fields.ground, true, w);
  assert.equal(read('Germany by train in May, not Berlin').dated, false, 'a "not" still goes to Claude');
  assert.deepEqual([read('a few days in Prague in March').fields.minNights, read('a few days in Prague in March').fields.maxNights], [2, 4]);
  assert.equal(read('a few weeks in Peru').ambiguous, true);
  const ny = read('New Year in Prague', '2026-12-02'.slice(0)).fields; assert.deepEqual([ny.from, ny.until], ['2026-12-28', '2027-01-02']);
  const xm = read('Christmas in Vienna by train 4 days').fields; assert.deepEqual([xm.from, xm.until], ['2026-12-22', '2026-12-30']);
  assert.deepEqual(read('island hopping in Greece in June, ferries').understood.slice(-2), ['Ferries', 'Island hopping']);
  assert.deepEqual(placeNames('Sicily in May from Berlin with my wife'), ['Sicily']);
  assert.equal(departureName('Sicily in May from Berlin'), 'Berlin');
  assert.equal(read('Italy in May').open, true); assert.equal(read('New Year in Prague').open, false);
});

test('review fixes: qualified no-flights, getting around, other new years, late December, names', () => {
  for (const w of ['Italy in May, no flights over 300 euros', 'Japan in April, no flights with stopovers', 'Italy in May, not flying Ryanair', "Italy in May, i don't want to fly with a layover"]) assert.notEqual(read(w).fields.ground, true, w);
  for (const w of ['Japan in April by train', 'Italy in May, get around by train', 'Portugal in June by car from Porto, we land in Lisbon', 'Norway in July by car from Bergen, taking a plane to Oslo', 'Thailand in March by bus', 'Portugal in September by car']) assert.notEqual(read(w).fields.ground, true, w);
  assert.equal(read('Portugal in September by car').understood.includes('By car'), true, 'shown as a way');
  // By train or bus alone is the trip's way there; a car, or either one, is not
  assert.equal(read('Austria in May by train from Munich, 7 days').fields.there, 'train');
  for (const w of ['a few days over new year by train or car from Cologne to Austria', 'Portugal in September, 10 days, by car from Porto', 'Italy in May, no flights, 1 week']) assert.equal(read(w).fields.there, undefined, w);
  // By car alone makes the trip one they drive; by train or car leaves it open
  assert.equal(read('Portugal in September, 10 days, by car from Porto').fields.drive, true);
  assert.notEqual(read('a few days over new year by train or car from Cologne to Austria').fields.drive, true);
  assert.equal(read('Portugal in September, 10 days, no flights, by car from Porto').fields.drive, true);
  assert.equal(read('We want to go to Italy in May by car from Munich, 7 days').fields.drive, true);
  for (const w of ['Portugal in September, 10 days, not by car, from Porto', 'Portugal in September, 10 days from Porto, not by car but by train', 'Italy in May, 7 days from Munich, we do not want to go by car',
    "Italy in May, 7 days from Munich, we can't go by car", 'Italy in May, 7 days from Munich, rather than by car we take the train', 'Italy in May, 7 days from Munich, no flights, not by car either',
    'Italy in May, 7 days, by car or the train from Munich', 'Italy in May, 7 days, by car, or by train from Munich', 'Italy in May, 7 days, by car to Verona then by train to Rome, from Munich',
    'Italy in May, 7 days, by car and ferry from Munich', 'Italy in May, 7 days, by car sharing from Munich']) assert.notEqual(read(w).fields.drive, true, w);
  for (const w of ['Vietnam for Chinese New Year by train', 'Germany christmas markets by train']) assert.equal(read(w).dated, false, w);
  assert.deepEqual([readBrief('Italy for Christmas', '2026-12-24').fields.from, readBrief('Italy for New Year', '2026-12-30').fields.until], ['2026-12-24', '2027-01-02']);
  assert.deepEqual(placeNames('Italy in May by train from Cologne, Staying near Lake Como With Kids'), ['Lake Como']);
  assert.equal(departureName('Away from Crowds in Italy'), null);
});

test('a capital that only opens a sentence is not a place name on the summary line', () => {
  assert.deepEqual(placeNames('Ten days in Portugal, two of us. Old towns, the coast and good food.'), []);
  assert.deepEqual(placeNames('Greece in June. Quiet beaches and good food'), []);
  assert.deepEqual(placeNames('Two weeks in Italy!\nSmall villages, Lake Como and the Dolomites'), ['Lake Como', 'Dolomites']);
  // A place that opens a sentence is still one: before a comma, a joining word, another name, or the end
  assert.deepEqual(placeNames('Two weeks. Palermo and Catania, then Rome'), ['Palermo', 'Catania', 'Rome']);
  assert.deepEqual(placeNames('Madeira would be nice. Good food too'), ['Madeira']);
  assert.deepEqual(placeNames('A week in Portugal. Lagos'), ['Lagos']);
  assert.deepEqual(placeNames('Lake Como in June'), ['Lake Como']);
  // and so is one before an ordinary word, in any language
  for (const [w, names] of [['Sicily road trip in May', ['Sicily']], ['Tuscany wine tour', ['Tuscany']], ['Sardinia beaches in June', ['Sardinia']], ['Madeira hiking week', ['Madeira']],
    ['Two of us. Sicily road trip', ['Sicily']], ['Sicilia en mayo', ['Sicilia']], ['Puglia sometime in September', ['Puglia']], ['Amalfi coast in May', ['Amalfi']]]) assert.deepEqual(placeNames(w), names, w);
  assert.deepEqual(placeNames('Hiking in the Dolomites. Good food, small villages'), ['Dolomites']);
});
