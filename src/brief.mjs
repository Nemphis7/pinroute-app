// Reads a traveller's own words ("warm in February, 10 days, from Berlin, about €1,000") into the new-trip draft's fields,
// so the planner can answer at once instead of waiting for Claude. It only takes what the words clearly say; anything it
// cannot read is left for Claude (the traveller's words are kept as the wishes either way). Pure: no clock, no network.
import { destByName, DESTS, MONTHS, MON, addDays, INTERESTS, INTEREST_NAME } from './discover.mjs';

const NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, couple: 2, few: 3 };
const n = (s) => (/^\d+$/.test(s) ? Number(s) : NUM[s] ?? null);
const NUMW = '\\d{1,3}|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve';
const SEASONS = { spring: [2, 4], summer: [5, 7], autumn: [8, 10], fall: [8, 10], winter: [11, 1] };
const MONTH_RE = new RegExp(`\\b(${MONTHS.map((m) => m.toLowerCase()).join('|')}|${MON.map((m) => m.toLowerCase()).join('|')}|sept)\\b`, 'g');
const monthIdx = (w) => { const k = w === 'sept' ? 8 : MON.findIndex((m) => m.toLowerCase() === w.slice(0, 3)); return k; };
const CUR = { '€': 'EUR', eur: 'EUR', euro: 'EUR', euros: 'EUR', '£': 'GBP', gbp: 'GBP', pounds: 'GBP', '$': 'USD', usd: 'USD', dollars: 'USD' };
const INTEREST_WORDS = { beach: /\b(beach|beaches|diving|snorkell?ing|surf(?:ing)?)\b/, hiking: /\b(hik(?:e|es|ing)|trek(?:king)?|trails?)\b/, city: /\b(city|cities|city breaks?|nightlife)\b/,
  culture: /\b(culture|museums?|history|historic|temples?)\b/, nature: /\b(nature|wildlife|national parks?|safari)\b/, food: /\b(food|foodie|street food|cuisine|restaurants?)\b/ };

const lastDay = (y, m) => new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);
const first = (y, m) => new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);

// The next time a month (or a run of months) comes round, from today: a window of whole months
function window(m1, m2, today) {
  const ty = Number(today.slice(0, 4)), tm = Number(today.slice(5, 7)) - 1;
  let y = ty;
  const span = (m2 - m1 + 12) % 12;
  // the run ends on or after this month; a run already over this year is next year's
  const endMonthAbs = m1 + span;
  if (endMonthAbs < tm && !(m1 > m2 && tm <= m2)) y = ty + 1;
  let from = first(y, m1), until = lastDay(y + (m2 < m1 ? 1 : 0), m2);
  if (until < today) { from = first(y + 1, m1); until = lastDay(y + 1 + (m2 < m1 ? 1 : 0), m2); }
  if (from < today) from = today;
  return { from, until };
}

export function readBrief(words, today) {
  const t = ` ${String(words || '').toLowerCase().replace(/[“”"]/g, ' ')} `;
  const f = {}, say = [];

  // months and seasons
  const ms = [...t.matchAll(MONTH_RE)].map((x) => monthIdx(x[1])).filter((x) => x >= 0);
  const season = Object.keys(SEASONS).find((k) => new RegExp(`\\b${k}\\b`).test(t));
  if (ms.length) {
    const a = ms[0], b = ms.length > 1 && (ms[1] - a + 12) % 12 <= 3 ? ms[1] : a;
    Object.assign(f, window(a, b, today));
    say.push(a === b ? MONTHS[a] : `${MONTHS[a]} to ${MONTHS[b]}`);
  } else if (season) {
    const [a, b] = SEASONS[season];
    Object.assign(f, window(a, b, today));
    say.push(season === 'fall' ? 'Autumn' : season[0].toUpperCase() + season.slice(1));
  }

  // trip length
  let m;
  if ((m = t.match(new RegExp(`\\b(${NUMW}) ?(?:-| to | or )?(?:(${NUMW}) )?weeks?\\b`)))) {
    const a = n(m[1]), b = m[2] ? n(m[2]) : null;
    if (a) { f.minNights = 7 * a - 1; f.maxNights = 7 * (b || a) + 2; say.push(`${b ? `${a}–${b}` : a} week${(b || a) > 1 ? 's' : ''}`); }
  } else if ((m = t.match(/\b(\d{1,2}) ?(?:-|–| to )? ?(\d{1,2})? ?(?:days?|nights?)\b/))) {
    const a = Number(m[1]), b = m[2] ? Number(m[2]) : null;
    if (a >= 2 && a <= 60 && (!b || (b > a && b <= 60))) { f.minNights = Math.max(1, (b ? a : a - 1)); f.maxNights = b ? b : a + 1; say.push(b ? `${a}–${b} days` : `${a} days`); }
  } else if (/\b(long )?weekend\b/.test(t)) { f.minNights = 2; f.maxNights = 3; say.push('Weekend'); }
  if (f.minNights && f.from) {   // the free window must hold the trip
    const need = addDays(f.from, f.maxNights + 3);
    if (f.until < need) f.until = need;
  }

  // who is travelling
  const kids = t.match(/\b(?:kids?|children|child|daughters?|sons?)\b[^.,;]*?\b(?:aged?|are|is|of)\b ?((?:\d{1,2}(?:\s*(?:,|and|&)\s*)?)+)/);
  if (kids) { const ages = kids[1].match(/\d{1,2}/g).map(Number).filter((a) => a <= 17); if (ages.length && ages.length <= 8) { f.children = ages; say.push(`${ages.length} ${ages.length > 1 ? 'children' : 'child'}`); } }
  if ((m = t.match(new RegExp(`\\b(${NUMW}) (?:adults?|people|travell?ers|of us|persons)\\b`))) && n(m[1]) >= 1 && n(m[1]) <= 9) { f.adults = n(m[1]); say.push(`${f.adults} adult${f.adults > 1 ? 's' : ''}`); }
  else if (/\b(solo|on my own|by myself|alone)\b/.test(t)) { f.adults = 1; say.push('Solo'); }
  else if (/\b(couple|honeymoon|my partner|my wife|my husband|my girlfriend|my boyfriend|us two|the two of us)\b/.test(t) || /\bfor two\b(?! (?:weeks?|days?|nights?|months?))/.test(t)) { f.adults = 2; say.push('2 adults'); }

  // budget: only with a currency sign or word, or the word "budget"
  const bm = t.match(/([€£$]) ?(\d[\d,. ]*\d|\d)(k)?/) || t.match(/\b(\d[\d,.]*\d|\d)(k)? ?(eur|euros?|gbp|pounds|usd|dollars)\b/) || t.match(/\bbudget\b[^\d€£$]{0,18}(\d[\d,.]*\d|\d)(k)?\b/);
  if (bm) {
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
    if (d) { if (!ids.includes(d.id)) ids.push(d.id); i += len - 1; break; }
  }
  if (ids.length === 1) { f.country = ids[0]; say.unshift(DESTS.find((d) => d.id === ids[0]).name); }
  else if (ids.length > 1 && ids.length <= 8) { f.compare = ids; say.unshift(ids.map((id) => DESTS.find((d) => d.id === id).name).join(', ')); }

  const interests = INTERESTS.filter((k) => INTEREST_WORDS[k].test(t));
  if (interests.length) { f.interests = interests; say.push(...interests.map((k) => INTEREST_NAME[k])); }

  return { fields: f, understood: say, found: say.length > 0, dated: !!f.from, placed: !!(f.country || f.compare) };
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
