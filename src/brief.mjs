// Reads a traveller's own words ("warm in February, 10 days, from Berlin, about €1,000") into the new-trip draft's fields,
// so the planner can answer at once instead of waiting for Claude. It only takes what the words clearly say; anything it
// cannot read is left for Claude (the traveller's words are kept as the wishes either way). Pure: no clock, no network.
import { destByName, DESTS, MONTHS, MON, addDays, INTERESTS, INTEREST_NAME } from './discover.mjs';

const NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, couple: 2, few: 3 };
const n = (s) => (/^\d+$/.test(s) ? Number(s) : NUM[s] ?? null);
const NUMW = '\\d{1,3}|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve';
const SEASONS = { spring: [2, 4], summer: [5, 7], autumn: [8, 10], fall: [8, 10], winter: [11, 1] };
const MONTH_RE = new RegExp(`\\b(${MONTHS.map((m) => m.toLowerCase()).join('|')}|${MON.map((m) => m.toLowerCase()).join('|')}|sept)\\b`, 'g');
// Words that are also ordinary English count as a month only after a cue ("in May", "next march", "to may"), or as the whole phrase
const PLAIN = /^(may|march|mar|jan|jun)$/;
const CUE = /(?:\b(?:in|during|next|this|early|mid|late|every|until|till|by|or|and|to|before|after)|[-–]) ?$/;
const monthIdx = (w) => { const k = w === 'sept' ? 8 : MON.findIndex((m) => m.toLowerCase() === w.slice(0, 3)); return k; };
const CUR = { '€': 'EUR', eur: 'EUR', euro: 'EUR', euros: 'EUR', '£': 'GBP', gbp: 'GBP', pounds: 'GBP', '$': 'USD', usd: 'USD', dollars: 'USD' };
const INTEREST_WORDS = { beach: /\b(beach|beaches|diving|snorkell?ing|surf(?:ing)?)\b/, hiking: /\b(hik(?:e|es|ing)|trek(?:king)?|trails?)\b/, city: /\b(city|cities|city breaks?|nightlife)\b/,
  culture: /\b(culture|museums?|history|historic|temples?)\b/, nature: /\b(nature|wildlife|national parks?|safari)\b/, food: /\b(food|foodie|street food|cuisine|restaurants?)\b/ };
// Children's ages follow "aged", "are" or "is". A number that counts or measures something else ends the list: "2 adults",
// "7 to 10 days", "4k", "1,500"
const CHILD = '(?:kids?|children|child|daughters?|sons?)';
const COUNTS = 'days?|nights?|weeks?|months?|hours?|adults?|people|persons?|travell?ers?|of us|grown[- ]?ups?|parents|grandparents|friends|(?:bed)?rooms?|stars?|km|euros?|eur|pounds|gbp|dollars|usd';
const AGE = `\\d{1,2}(?: ?(?:yo|years?(?: old)?))?\\b(?!,\\d{3}|\\.\\d| ?[€£$*]|(?: ?(?:-|–|to|or) ?\\d{1,2})?[ -](?:${COUNTS})\\b)`;
const AGES = new RegExp(`\\b${CHILD}\\b[^.,;]*?\\b(?:aged?|are|is|of)\\b ?(${AGE}(?:(?:\\s*(?:,|and|&))+\\s*${AGE})*)`);
const HOW_MANY = new RegExp(`\\b(${NUMW}) (?:(?:young|small|little|teenage|older|younger) )?${CHILD}\\b(?![- ]friendly)`, 'g');

const lastDay = (y, m) => new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);
const first = (y, m) => new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);

// The next time a month (or a run of months) comes round, as whole months: the run under way counts while a week or more of it is left
function window(m1, m2, today) {
  const ty = Number(today.slice(0, 4)), wrap = m2 < m1 ? 1 : 0, enough = addDays(today, 6);
  for (const y of [ty - 1, ty, ty + 1]) {
    const from = first(y, m1), until = lastDay(y + wrap, m2);
    if (until >= enough) return { from: from < today ? today : from, until };
  }
  return null;
}

export function readBrief(words, today) {
  const W2D = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fourteen: 14 };
  // "ten days", "a fortnight" and "a couple of weeks" say a length like the digits do
  const t = ` ${String(words || '').toLowerCase().replace(/[“”"]/g, ' ')} `.replace(/\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen) (days?|nights?)\b/g, (_, w, u) => `${W2D[w]} ${u}`)
    .replace(/\b(?:a|one) fortnight\b|\b(?:a )?couple of weeks\b/g, '2 weeks');
  const f = {}, say = [];
  let amb = false;
  // Not flying: "no flights", "without flying". Said plainly, it is a reading of its own, not a "not" that Claude must weigh
  const NEGFLY = /\b(?:no flights?|no flying|without (?:a )?flights?|without flying|don'?t want to fly|won'?t fly|not (?:to )?fly(?:ing)?)(?=\s*(?:[,.;!]|$|please\b|needed\b|necessary\b|required\b))/g;
  const noFly = NEGFLY.test(t), tu = t.replace(NEGFLY, ' ');

  // months and seasons
  const all = [...t.matchAll(MONTH_RE)], kept = all.filter((x) => !PLAIN.test(x[1]) || CUE.test(t.slice(0, x.index).trimEnd() + ' ') || t.trim() === x[1]);
  const ms = kept.map((x) => monthIdx(x[1])).filter((x) => x >= 0);
  if (kept.length < all.length) amb = true;   // a month word that may be an ordinary word, in a spot with no cue: Claude reads it
  const season = Object.keys(SEASONS).find((k) => (k === 'fall' ? /\b(?:in|this|next|the|during) fall\b/ : new RegExp(`\\b${k}\\b`)).test(t));
  // Things that read like a number or a date but are not what the planner needs: left to Claude
  const unclear = /\b(?:not|no|never|except|but|avoid|avoiding|skip|instead|before|after|via|been|home|live|living|lived|based|then|already|again|without|can'?t|cannot|don'?t|won'?t)\b|n't/.test(tu)   // a wish with a "not", a "before" or a "then" says more than a reader of fields can hold
    || /\b(?:north|northern|south|southern|central|latin|east|eastern|west|western)\b/.test(t)   // part of a region, or a continent, is not a country
    || new RegExp(`\\bin (?:about |around )?(?:${NUMW}) (?:weeks?|days?|months?)\\b|\\bfrom now\\b`).test(t)   // a lead time is not a trip length
    || (t.match(new RegExp(`\\b(?:\\d{1,3} ?(?:days?|nights?|weeks?)|(?:${NUMW}) weeks?)\\b`, 'g')) || []).length > 1   // two stays
    || (Object.keys(SEASONS).filter((k) => k !== 'fall' && new RegExp(`\\b${k}\\b`).test(t)).length > 1)
    || /\d[.,]\d{1,2}k\b|\d ?[-–] ?\d{3,}/.test(t)   // 1,5k or €500-800
    || new RegExp(`\\b(?:${MON.map((m) => m.toLowerCase()).join('|')}|sept)\\.? ?\\d{1,2}(?:st|nd|rd|th)?\\b(?! ?(?:days?|nights?|weeks?|adults?|people))|\\b\\d{1,2}(?:st|nd|rd|th)? ?(?:of )?(?:${MON.map((m) => m.toLowerCase()).join('|')}|sept)\\b`).test(t)
    || /\b(?:week or two|few weeks|(?:days?|weeks?|months?|years?) old)\b/.test(t) || /\d{3,} ?(?:days?|nights?|weeks?)/.test(t) || /\b20\d\d\b/.test(t)
    || new RegExp(`\\b(?:${MONTHS.map((m) => m.toLowerCase()).join('|')}) \\d{1,2}(?:st|nd|rd|th)?\\b(?! ?(?:days?|nights?|weeks?))`).test(t) || /\b\d{1,2}(?:st|nd|rd|th)? (?:of )?(?:january|february|march|april|may|june|july|august|september|october|november|december)\b/.test(t);
  if (ms.length) {
    const a = ms[0], far = ms.length > 1 && (ms[1] - a + 12) % 12 > 3, b = ms.length > 1 && !far ? ms[1] : a;
    Object.assign(f, window(a, b, today));
    if (far) amb = true;
    say.push(a === b ? MONTHS[a] : `${MONTHS[a]} to ${MONTHS[b]}`);
  } else if (season) {
    const [a, b] = SEASONS[season];
    Object.assign(f, window(a, b, today));
    say.push(season === 'fall' ? 'Autumn' : season[0].toUpperCase() + season.slice(1));
  } else if (/\b(?:chinese|lunar|thai|persian|jewish|islamic|vietnamese|orthodox|tet|songkran|nowruz)\b|\b(?:christmas|xmas) markets?\b/.test(t) && /\b(?:new year|christmas|xmas|tet|songkran|nowruz)\b/.test(t)) {
    amb = true;   // another new year, or the markets: not 22 December to 2 January
  } else if (/\b(?:new year'?s?|christmas|xmas)\b/.test(t)) {
    // The days around it, this year or the next: Christmas 22 to 27 December, New Year 28 December to 2 January
    const xmas = /\b(?:christmas|xmas)\b/.test(t), ny = /\bnew year'?s?\b/.test(t), ty = Number(today.slice(0, 4));
    for (const y of [ty, ty + 1]) {
      const from = `${y}-12-${xmas ? 22 : 28}`, until = `${y + (ny ? 1 : 0)}-${ny ? '01-02' : '12-27'}`;
      if (until >= addDays(today, 1)) { f.from = from < today ? today : from; f.until = until; break; }
    }
    say.push(xmas && ny ? 'Christmas and New Year' : xmas ? 'Christmas' : 'New Year');
  }

  // trip length
  let m;
  if ((m = t.match(new RegExp(`\\b(${NUMW}) ?(?:-| to | or )?(?:(${NUMW}) )?weeks?\\b`)))) {
    const a = n(m[1]), b = m[2] ? n(m[2]) : null;
    if (a > 8 || (b && b > 8)) amb = true;
    else if (a) { f.minNights = 7 * a - 1; f.maxNights = 7 * (b || a) + 2; say.push(`${b ? `${a}–${b}` : a} week${(b || a) > 1 ? 's' : ''}`); }
  } else if ((m = t.match(/\b(\d{1,2}) ?(?:-|–| to )? ?(\d{1,2})? ?(?:days?|nights?)\b/))) {
    const a = Number(m[1]), b = m[2] ? Number(m[2]) : null;
    if (a >= 2 && a <= 60 && (!b || (b > a && b <= 60))) { f.minNights = Math.max(1, (b ? a : a - 1)); f.maxNights = Math.min(60, b ? b : a + 1); say.push(b ? `${a}–${b} days` : `${a} days`); }
  } else if (/\b(?:a )?few days\b/.test(t)) { f.minNights = 2; f.maxNights = 4; say.push('A few days');
  } else if (/\b(long )?weekend\b/.test(t)) { f.minNights = 2; f.maxNights = 3; say.push('Weekend'); }
  if (f.minNights && f.from) {   // the free window must hold the trip
    const need = addDays(f.from, f.maxNights + 3);
    if (f.until < need) f.until = need;
  }

  // who is travelling
  const kids = t.match(AGES);
  const mentions = (t.match(/\b(?:kids?|children|child|daughters?|sons?|babies|baby|toddlers?|teens?)\b/g) || []).length;
  if (kids) {
    const all = kids[1].match(/\d{1,2}/g).map(Number), ages = all.filter((a) => a <= 17), rest = t.slice(kids.index + kids[0].length);
    const told = [...t.matchAll(HOW_MANY)].map((x) => n(x[1])), sum = told.reduce((a, b) => a + b, 0);
    if (ages.length && ages.length <= 8) { f.children = ages; say.push(`${ages.length} ${ages.length > 1 ? 'children' : 'child'}`); }
    // Not as many ages as children named ("two kids"), ages from one to another, a baby's in months, or a last number that may
    // count what follows (", 2 dogs"): Claude reads them
    if (ages.length < Math.max(mentions, all.length, sum) || (sum && ages.length > sum + mentions - told.length) || /^ ?(?:-|–|to|or) ?\d|^(?:\s*(?:,|and|&))+\s*\d{1,2} months?\b/.test(rest)
      || (/,\s*\d{1,2}$/.test(kids[1]) && /^ (?!(?:and|in|to|from|for|with|who|we|on|at|by|this|next)\b)[a-z]/.test(rest))) amb = true;
  } else if (mentions) amb = true;   // children, but no ages: Claude asks
  if ((m = t.match(new RegExp(`\\b(${NUMW}) (?:adults?|people|travell?ers|of us|persons)\\b`))) && n(m[1]) >= 1 && n(m[1]) <= 9) { f.adults = n(m[1]); say.push(`${f.adults} adult${f.adults > 1 ? 's' : ''}`); }
  else if (/\b(solo|on my own|by myself|alone)\b/.test(t)) { f.adults = 1; say.push('Solo'); }
  else if (/\b(couple(?! of (?:weeks?|days?|nights?))|honeymoon|my partner|my wife|my husband|my girlfriend|my boyfriend|us two|the two of us)\b/.test(t) || /\bfor two\b(?! (?:weeks?|days?|nights?|months?))/.test(t)) { f.adults = 2; say.push('2 adults'); }

  // budget: only with a currency sign or word, or the word "budget"
  const bm = t.match(/([€£$]) ?(\d{1,3}(?:[ ,.]\d{3})+|\d+)(k)?/) || t.match(/\b(\d[\d,.]*\d|\d)(k)? ?(eur|euros?|gbp|pounds|usd|dollars)\b/) || t.match(/\bbudget\b[^\d€£$]{0,18}(\d[\d,.]*\d|\d)(k)?\b/);
  // "per person", "each" or "a day" make the number a rate, not the trip's total: Claude reads it
  if (bm && /\b(?:per|each|every) ?(?:person|head|adult|traveller|traveler|day|night|week)\b|\b(?:each|pp|daily|a day|a night)\b|\bp\.p\.?(?!\w)|\/ ?(?:day|night|week|person|pp)\b|[\d€£$k] ?a week\b/.test(t)) amb = true;
  else if (bm) {
    const sym = bm[1] && CUR[bm[1]] ? bm[1] : bm[3] && CUR[bm[3]] ? bm[3] : null;
    const raw = (sym && CUR[bm[1]] ? bm[2] : bm[1]).replace(/[ ,]/g, '').replace(/\.(?=\d{3}\b)/g, '');
    const k = sym && CUR[bm[1]] ? bm[3] : bm[2];
    const val = Math.round(Number(raw) * (k === 'k' ? 1000 : 1));
    if (Number.isFinite(val) && val >= 100 && val <= 1e6) { f.budget = val; if (sym) f.budgetCurrency = CUR[sym]; say.push(`${sym && CUR[sym] ? { EUR: '€', GBP: '£', USD: '$' }[CUR[sym]] : ''}${val.toLocaleString('en-GB')}`); }
  }

  // countries: exact names and common other names, up to three words
  const toks = t.replace(/[^a-z0-9À-ɏ ]+/g, ' ').split(/\s+/).filter(Boolean), ids = [];
  for (let i = 0; i < toks.length; i++) for (const len of [3, 2, 1]) {
    const gram = toks.slice(i, i + len).join(' ');
    if (gram.length < 4 && !/^(usa|uae)$/.test(gram)) continue;
    if (/^(from|leaving|departing|out of|flying from)$/.test(toks.slice(Math.max(0, i - 2), i).join(' ')) || /^(from|leaving)$/.test(toks[i - 1] || '')) continue;   // where they fly from is not where they go
    const d = destByName(gram);
    if (d && /^(not|but|except|avoid|avoiding|without|live|living|lived|based|been|new)$/.test(toks[i - 1] || '') || (d && /^(live|living|based|lived) in$/.test(toks.slice(Math.max(0, i - 2), i).join(' '))) || (d && /^(dinner|sandwich|recipe|meat)$/.test(toks[i + len] || ''))) { if (d && !/^(dinner|sandwich|recipe|meat)$/.test(toks[i + len] || '')) amb = true; continue; }
    if (d) { if (!ids.includes(d.id)) ids.push(d.id); i += len - 1; break; }
  }
  if (ids.length === 1) { f.country = ids[0]; say.unshift(DESTS.find((d) => d.id === ids[0]).name); }
  else if (ids.length > 1 && ids.length <= 8) { f.compare = ids; say.unshift(ids.map((id) => DESTS.find((d) => d.id === id).name).join(', ')); }

  const interests = INTERESTS.filter((k) => INTEREST_WORDS[k].test(t));
  if (interests.length) { f.interests = interests; say.push(...interests.map((k) => INTEREST_NAME[k])); }

  // How they get there: by car, by train, no flights. A trip that needs no flight skips the flights step; a road trip or a
  // campervan alone does not (people fly to those), it is only shown as a way
  const by = [...new Set([...(tu.match(/\bby ((?:car|train|bus|coach|bike|bicycle|rail)(?:(?:,| or| and) (?:by )?(?:car|train|bus|coach|bike|bicycle|rail))*)/)?.[1] || '').matchAll(/car|train|bus|coach|bike|bicycle|rail/g)].map((x) => x[0]))];
  const flyWord = /\b(?:fly|flying|flights?|airports?|flew|plane|planes|air|airline|airlines|land|landing|lands|jet)\b/.test(tu);
  // "by train" alone may be how they get around once there: it starts a no-flight trip only with a named town they travel from
  const around = /\b(?:around|explore|exploring|see it|tour|touring|get about|travel(?:l?ing)? (?:through|across|in))\b/.test(tu);
  if (((by.length || /\b(?:interrail|eurail)\b/.test(tu)) && !flyWord && !around && !!departureName(String(words || ''))) || noFly) {
    f.ground = true;
    const nm = { car: 'car', train: 'train', rail: 'train', bus: 'bus', coach: 'bus', bike: 'bike', bicycle: 'bike' };
    const ways = [...new Set(by.map((x) => nm[x]))];
    if (ways.length === 1 && ways[0] === 'car' && byCarOnly(tu)) f.drive = true;   // the trip is made as one they drive
    say.push(ways.length ? `By ${ways.join(' or ')}` : noFly ? 'No flights' : 'By train');
    // by train or bus alone: the trip's way there and back (a car is f.drive)
    if (ways.length && ways.every((w) => w === 'train' || w === 'bus') && !/\bnot by\b/.test(tu)) f.there = 'train';
  }
  if (!f.ground && by.length && !flyWord) { const nm2 = { car: 'car', train: 'train', rail: 'train', bus: 'bus', coach: 'bus', bike: 'bike', bicycle: 'bike' }; say.push(`By ${[...new Set(by.map((x) => nm2[x]))].join(' or ')}`); }
  const ways = [/\bferr(?:y|ies)\b/.test(t) ? 'Ferries' : null, /\bisland[- ]hopping\b/.test(t) ? 'Island hopping' : null, /\b(?:road ?trip|camper ?van|motorhome|self-drive)\b/.test(t) ? 'Road trip' : null].filter(Boolean);
  say.push(...ways);

  if (unclear || !f.from && ms.length) amb = true;
  return { fields: f, open: !!(ms.length || season), understood: say, found: say.length > 0, dated: !amb && !!f.from, placed: !amb && !!(f.country || f.compare), ambiguous: amb || unclear };
}

// "By car" said plainly: no other way named anywhere, not turned down in its own clause ("not by car", "we can't go by
// car", "rather than by car"), and not a shared car. Anything less is left for the assistant to ask, since the trip is
// saved as driven with nothing to book
const OTHER_WAY = /\b(?:trains?|rail|interrail|eurail|bus|buses|coach|coaches|bikes?|bicycles?|ferry|ferries|boats?)\b/;
const NOT_BY_CAR = /(?:\b(?:not|no|never|without|rather|instead|cannot|cant|dont|wont)\b|n['\u2019]t\b)[^.,;!?\n]*\bby car\b|\bby car[- ]?(?:shar|pool)/;
const byCarOnly = (t) => !OTHER_WAY.test(t) && !NOT_BY_CAR.test(t);

// Names the words carry that were not read (an island, a region, a town): Claude is asked for those after the instant start
export function leftover(words) {
  // Nothing here reads where they fly from, so a named departure place goes to Claude, who sets the airports
  const dep = [...String(words || '').toLowerCase().matchAll(/(\S+ )?\b(?:from|leaving|departing|out of)\s+([\p{L}][\p{L}'.-]*)(?:\s+(\S+))?/gu)];
  const NOT = new RegExp(`^(${[...MONTHS, ...MON, 'sept'].map((m) => m.toLowerCase()).join('|')}|the|my|our|home|now|today|tomorrow|next|early|mid|late|about|around|this|that|last|monday|tuesday|wednesday|thursday|friday|saturday|sunday|spring|summer|autumn|fall|winter|crowds?|work|season|office|everything|anything|beaches|nothing|scratch)$`);
  if (dep.some(([, before, w, after]) => w.length > 2 && !NOT.test(w.replace(/^(mid|early|late)-/, '')) && !/^(away|far|apart|aside|different|escape|break|anything|all)\b/.test((before || '').trim()) && !/^(to|work|season|office)$/.test(after || ''))) return true;
  const toks = String(words || '').replace(/[^\p{L}\p{N}' -]+/gu, ' ').split(/\s+/).filter(Boolean);
  const STARTER = /^(i|we|a|an|the|my|our|us|one|two|three|four|five|six|seven|eight|nine|ten|some|somewhere|anywhere|warm|cold|hot|looking|planning|thinking|trip|holiday|vacation|weekend|week|long|short|quick|family|couple|solo|beach|city|summer|winter|spring|autumn|fall|christmas|easter)$/i;
  return toks.some((w, i) => (i > 0 || !STARTER.test(w)) && /^\p{Lu}\p{Ll}{2,}$/u.test(w) && !MONTHS.includes(w) && !MON.includes(w) && !/^(from|leaving)$/i.test(toks[i - 1] || '') && !destByName(w) && !/^(Christmas|Easter|January|Spring|Summer|Autumn|Winter|Fall)$/.test(w)
    && !(i > 1 && /^(from|leaving)$/i.test(toks[i - 2] || '')));
}

// The place names and the town they start from, as the words give them, for the summary line while Claude sets them
const NOTNAME = /^(i|we|a|an|the|my|our|us|one|two|three|four|five|six|seven|eight|nine|ten|some|somewhere|anywhere|warm|cold|hot|looking|planning|thinking|trip|holiday|vacation|weekend|week|long|short|quick|family|couple|solo|beach|city|summer|winter|spring|autumn|fall|christmas|easter|new|year|years|island|islands|road|train|car|by|ferry|ferries|with|kids|children|staying|near|for|and|in|to|at|of|on|away|from|crowds?|work|season|office|everything|anything|nothing|please|then|but|not|no)$/i;
// A capital at the start of a sentence says nothing by itself: "Old towns, the coast and good food." names no place.
// There, a word that describes or is something to do is not a name; any other word still is ("Sicily road trip").
const OPENER = /^(old|quiet|small|big|little|good|great|nice|lovely|beautiful|pretty|local|historic|ancient|sandy|wild|hidden|charming|cheap|cosy|cozy|lots|plenty|mostly|mainly|also|just|only|maybe|ideally|preferably|something|somewhere|nothing|everything|hiking|walking|trekking|swimming|snorkell?ing|diving|surfing|cycling|biking|skiing|sailing|kayaking|eating|shopping|relaxing|sightseeing|camping|climbing|exploring|food|wine|museums?|beaches|mountains|nature|culture|history|temples|markets|nightlife|street|art|architecture|villages|towns|cities|budget|flying|driving|leaving|travelling|traveling|ideal|best|preferably|must|want|would|could|can|should|let|lets|please|thanks|hello|dear|there|then|after|before|about|around|ideally|probably|possibly|perhaps|not|more|less|few|many|all|both|each|every|any|its|his|her|their|what|where|when|which|how|who|why|they|she|you|open)$/i;
const PARTICLE = /^(de|do|da|dos|del|di|du)$/;
export function placeNames(words) {
  // "South Africa's Garden Route": the country's name ends at the 's, or its first word would read as a place
  const text = String(words || '').replace(/((?:\p{Lu}\p{L}+ ){0,2}\p{Lu}\p{L}+)['’]s\b/gu, (all, n) => { const w = n.split(' '), k = w.findIndex((_, i) => destByName(w.slice(i).join(' '))); return k < 0 ? all : `${w.slice(0, k).join(' ')}, `; }), found = [...text.matchAll(/[\p{L}\p{N}'-]+/gu)], toks = found.map((m) => m[0]), out = [];
  const opens = (i) => i === 0 || /[.!?;:\n…]\s*$/.test(text.slice(found[i - 1].index + toks[i - 1].length, found[i].index));
  // Where they set out from is no place of the trip: "from Munich", "from Rio de Janeiro". Once that is said, a later "from
  // Cape Town to Port Elizabeth" is the route itself
  const away = toks.map((w, i) => i).filter((i) => /^(from|leaving|departing)$/i.test(toks[i]) && /^\p{Lu}/u.test(toks[i + 1] || ''));
  const route = (i) => away.indexOf(i) > 0 && !/^(or|fly|flies|flying|leave|leaves|leaving|depart|departs|departing)$/i.test(toks[i - 1] || '') && toks.slice(i + 2, i + 5).some((w) => w === 'to');
  const sets = (i) => away.includes(i) && !route(i);
  const ok = (w, i) => /^\p{Lu}\p{Ll}{2,}$/u.test(w) && !(opens(i) && OPENER.test(w)) && !NOTNAME.test(w) && !MONTHS.includes(w) && !MON.includes(w) && !destByName(w) && !sets(i - 1) && !(i > 1 && sets(i - 2))
    && !(i > 2 && PARTICLE.test(toks[i - 1]) && sets(i - 3));      // from Rio de Janeiro
  // The words of one name have a space between them (Lake Como, Costa Brava); a comma starts the next one. A short first
  // word is part of the name after it: St. Louis, La Paz, Da Nang
  const gap = (i) => text.slice(found[i].index + toks[i].length, found[i + 1]?.index ?? text.length);
  const leads = (i) => i + 1 < toks.length && ok(toks[i + 1], i + 1) && (/^(St|Ste|Mt)$/.test(toks[i]) ? /^\.? ?$/ : /^(El|La|Le|Lo|Al|Ko|Da|Ho|Rio)$/.test(toks[i]) ? /^ $/ : /^\b$/).test(gap(i));
  for (let i = 0; i < toks.length; i++) {
    if (!ok(toks[i], i) && !leads(i)) continue;
    let name = toks[i];
    if (!ok(toks[i], i)) name += `${gap(i) || ' '}${toks[++i]}`;
    for (;;) {
      const at = PARTICLE.test(toks[i + 1] || '') && gap(i) === ' ' ? i + 2 : i + 1;   // Rio de Janeiro, Playa del Carmen
      if (at >= toks.length || !ok(toks[at], at) || !/^[ \t-]+$/.test(gap(at - 1)) || !/^[ \t-]+$/.test(gap(i))) break;
      name += ` ${toks.slice(i + 1, at + 1).join(' ')}`; i = at;
    }
    if (!out.includes(name) && !destByName(name) && !/^(North|South|East|West|Central)$/.test(name)) out.push(name);
  }
  return out.slice(0, 6);
}
export function departureName(words) {
  const m = String(words || '').match(/(\S+ )?\b(?:from|leaving|departing)\s+(\p{Lu}[\p{L}'.-]+(?:\s+\p{Lu}[\p{L}'.-]+)?)/u);
  if (!m || /^(away|far|apart|aside|different|escape|break|out)\b/i.test((m[1] || '').trim()) || NOTNAME.test(m[2].split(' ')[0]) || MONTHS.includes(m[2]) || MON.includes(m[2])) return null;
  return m[2];
}

// The arguments for plan_new_trip, from what readBrief found
export function briefArgs(brief, words) {
  const f = brief.fields, a = { reset: true, way: 'prompt', wishes: String(words).slice(0, 500) };
  if (f.from) { a.free_from = f.from; a.free_until = f.until; }
  if (f.minNights) { a.min_nights = f.minNights; a.max_nights = f.maxNights; }
  if (f.adults) a.adults = f.adults;
  if (f.children) a.children = f.children;
  if (f.budget) { a.budget = f.budget; if (f.budgetCurrency) a.budget_currency = f.budgetCurrency; }
  if (f.country) a.country = f.country;
  if (f.compare) a.compare = f.compare;
  if (f.interests) a.interests = f.interests;
  return a;
}
