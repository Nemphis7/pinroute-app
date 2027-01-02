// Finding the next trip, the way Got a Plan's artifact did it: when the traveller is free, which countries have good
// weather then, roughly what a trip there costs, and whether a fare is a deal. Plain functions with no Node imports,
// so the server (for Claude) and the planner (bundled, for instant answers while the traveller clicks) share them.
import { km } from './hop.mjs';
import DATA from './data/destinations.json' with { type: 'json' };
import RATES from './data/rates.json' with { type: 'json' };
import { hardChanges, hhmmOf } from '../ui/flightline.js';
import { plainLetters } from './letters.mjs';

// One entry per country. months is January to December: G good season, o mixed or shoulder, x poor (monsoon, hurricanes,
// extreme heat or deep winter). gw is the main gateway airport, tier the price level on the ground (1 cheap to 4).
export const REGIONS = DATA.regions;
export const DESTS = DATA.dests;
export const COUNTRY_COUNT = Object.keys(DATA.dests).length;
// A trip this many nights or fewer is one base: no route to plan between its flights
export const SHORT_TRIP_NIGHTS = 4;
export const INTERESTS = ['city', 'culture', 'nature', 'beach', 'hiking', 'food'];
export const INTEREST_NAME = { city: 'Cities', culture: 'Culture', nature: 'Nature', beach: 'Beaches', hiking: 'Hiking', food: 'Food' };
export const LENGTHS = [[5, 8, 'About a week'], [9, 12, '10 days or so'], [13, 16, 'About two weeks'], [18, 23, 'Three weeks']];
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MON = MONTHS.map((m) => m.slice(0, 3));

const BY_ID = new Map(DESTS.map((d) => [d.id, d]));
export const destById = (id) => BY_ID.get(String(id)) || null;
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const ALIAS = {
  usa: '840', us: '840', 'united states of america': '840', america: '840', uk: '826', britain: '826', 'great britain': '826',
  england: '826', scotland: '826', wales: '826', uae: '784', emirates: '784', dubai: '784', 'viet nam': '704', korea: '410',
  'republic of korea': '410', turkiye: '792', 'cabo verde': '132', bali: '360', zanzibar: '834', 'dominican rep': '214',
  'czech republic': '203', czech: '203', prague: '203', vienna: '040', berlin: '276', deutschland: '276', holland: '528', 'the netherlands': '528', amsterdam: '528',
  budapest: '348', zurich: '756', swiss: '756', copenhagen: '208', brussels: '056', krakow: '616', munich: '276',
};
// A country by its name, a common other name, its ISO numeric code or its two-letter code ("ES" is Spain, never the
// start of Estonia), or the first words of its name when no other country starts so: "Bosnia" is one, "Dominica" is not
// the Dominican Republic, and "United" is nobody.
const BY_CC = new Map(DESTS.map((d) => [d.cc, d]));
export function findDest(q) {
  const k = norm(q);
  if (!k) return null;
  const direct = BY_ID.get(String(q)) || BY_ID.get(ALIAS[k]) || DESTS.find((d) => norm(d.name) === k);
  if (direct || plainLetters(String(q)) !== String(q)) return direct || null;   // no country's name has an ø or ł: the island Årø is not Argentina ("ar"), nor is Møn Montenegro
  if (/^[a-z]{2}$/.test(k)) return BY_CC.get(k.toUpperCase()) || null;
  const starts = DESTS.filter((d) => norm(d.name).startsWith(`${k} `));
  return starts.length === 1 ? starts[0] : null;
}

// Countries to begin with on a first visit, from all over the world: the ones at their best in a month (0 to 11)
const FIRST = ['392', '764', '380', '484', '710', '504', '604', '554', '352', '124', '360', '834', '300', '620', '076', '032', '840', '704', '036', '188', '400', '578', '724', '144', '410', '792', '818', '152', '191', '826'];
export const atBest = (month) => FIRST.map(destById).filter((d) => d.months[month] === 'G');

// A country only when the words are exactly its name or a common other name (no prefix matches): for reading free text
export const destByName = (q) => { const k = norm(q); return k ? BY_ID.get(ALIAS[k]) || DESTS.find((d) => norm(d.name) === k) || null : null; };

// ---- dates, as YYYY-MM-DD strings in UTC
export const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
export const diffDays = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
export const monthOf = (iso) => Number(String(iso).slice(5, 7)) - 1;
export const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

// The months a window touches, in order
export function windowMonths(from, until) {
  if (!isDate(from)) return [];
  const out = [];
  let d = `${from.slice(0, 8)}01`;
  const end = isDate(until) && until >= from ? until : from;
  while (d <= end && out.length < 12) { out.push(monthOf(d)); d = `${addDays(d, 32).slice(0, 8)}01`; }
  return out;
}

const SEASON_W = { G: 1, o: 0.5, x: 0 };
export const seasonFit = (d, months) => (months.length ? months.reduce((a, m) => a + SEASON_W[d.months[m]], 0) / months.length : 0.5);
export const fitLabel = (f) => (f >= 0.85 ? ['G', 'Great time to go'] : f >= 0.6 ? ['G', 'Good time'] : f >= 0.4 ? ['o', 'Mixed weather'] : ['x', 'Off season']);

// The good months as runs: "Nov–Apr", "May, Sep–Oct"
export function bestMonthsText(d) {
  const g = d.months.split('').map((c) => c === 'G');
  if (g.every(Boolean)) return 'all year';
  if (!g.some(Boolean)) return 'no clear season';
  const start = g.findIndex((v, i) => v && !g[(i + 11) % 12]);
  const runs = [];
  for (let k = 0; k < 12; k++) {
    const i = (start + k) % 12;
    if (g[i] && !g[(i + 11) % 12]) runs.push([i, i]);
    else if (g[i] && runs.length) runs[runs.length - 1][1] = i;
  }
  return runs.map(([a, b]) => (a === b ? MON[a] : `${MON[a]}–${MON[b]}`)).join(', ');
}

// What a country is known for, for a place that says itself when it is best: a clause that says only that is left out. What
// else comes after it, such as the heat of the summer or a cyclone risk, stays
const WHEN = new RegExp(`; (?:best|driest|dry season)(?:,? (?:${[...MONTHS, 'spring', 'summer', 'autumn', 'winter', 'from', 'to', 'in', 'the', 'and', 'early', 'late', 'dry', 'for', 'weather'].join('|')})\\b)+`);
export const knownFor = (d) => d.why.replace(WHEN, '');

// The next twelve months from today: { ym, m, year, from, to }, leaving tomorrow at the earliest. On a month's last
// day that month has no day left to leave, so the twelve run on one month further.
export function nextMonths(today) {
  const tomorrow = addDays(today, 1), out = [];
  let first = `${today.slice(0, 8)}01`;
  for (let i = 0; i < 13 && out.length < 12; i++) {
    const next = `${addDays(first, 32).slice(0, 8)}01`;
    const last = addDays(next, -1);
    if ((first < tomorrow ? tomorrow : first) <= last) out.push({ ym: first.slice(0, 7), m: monthOf(first), year: first.slice(0, 4), from: first < tomorrow ? tomorrow : first, to: last });
    first = next;
  }
  return out;
}
// The months worth pricing for a country: its good ones in the coming year, topped up with mixed ones, at most four
export function monthsToCheck(d, today) {
  const ms = nextMonths(today);
  let pick = ms.filter((x) => d.months[x.m] === 'G');
  if (pick.length < 3) pick = pick.concat(ms.filter((x) => d.months[x.m] === 'o')).slice(0, 4).sort((a, b) => a.ym.localeCompare(b.ym));
  return pick.slice(0, 4);
}

// ---- flight time and money
// Rough hours in the air one way, with a change on long trips
export const flightHours = (k) => (k == null ? null : Math.round((k / 800 + (k > 4000 ? 2.5 : 0.7)) * 2) / 2);
// A rough return economy fare per person for the distance. Used only to call out deals; never shown as a price.
export const typicalFare = (k) => 120 + 0.07 * k;
export function dealLabel(ratio) {
  if (ratio == null) return null;
  return ratio < 0.7 ? ['deal3', 'Exceptional deal'] : ratio < 0.85 ? ['deal2', 'Great deal'] : ratio < 1 ? ['deal1', 'Good price']
    : ratio < 1.25 ? ['deal0', 'Typical price'] : ['dealx', 'Pricey'];
}

// Per price tier: a double room a night (simple, clean, mid-budget), food and local costs and trips per person a day
export const TIER = { 1: { room: 35, daily: 22, act: 12 }, 2: { room: 60, daily: 35, act: 18 }, 3: { room: 110, daily: 60, act: 28 }, 4: { room: 180, daily: 90, act: 40 } };
export function roughCost(d, { adults = 2, nights = 10, flightTotal = null, dist = null } = {}) {
  const t = TIER[d.tier] || TIER[2], n = Math.max(1, adults), rooms = Math.ceil(n / 2);
  const flights = flightTotal != null ? flightTotal : dist != null ? typicalFare(dist) * n : null;
  const ground = Math.round(nights * t.room * rooms + (nights + 1) * (t.daily + t.act) * n + (nights / 3) * 25 * n);
  return { flights: flights == null ? null : Math.round(flights), ground, total: flights == null ? null : Math.round(flights + ground), nights, perDay: Math.round(ground / (nights + 1)) };
}
export function budgetFit(cost, budget) {
  if (!budget || cost?.total == null) return null;
  const left = budget - cost.total;
  return left < 0 ? ['x', 'Over budget'] : left < budget * 0.1 ? ['o', 'Just fits budget'] : ['G', 'Fits budget'];
}

// ---- ranking the countries for a draft: weather in the window, interests, time in the air and budget
export function scoreDest(d, draft, home) {
  const fit = seasonFit(d, windowMonths(draft.from, draft.until));
  const tags = draft.interests || [];
  const tagFit = tags.length ? tags.filter((t) => d.tags.includes(t)).length / tags.length : 0.6;
  const dist = home ? km(home, d) : null;
  const hours = flightHours(dist);
  let travel = 0;
  if (hours != null) {
    const shortTrip = draft.maxNights <= 9;
    travel = hours > 13 ? (shortTrip ? 0.3 : 0.12) : hours > 9 ? (shortTrip ? 0.15 : 0.04) : 0;
    // A weekend loses most of its days to a long flight: past two hours each way every extra hour counts heavily, so Egypt,
    // Dubai or Seoul for two nights fall below the cities an hour or two away (they stay in the list, further down). The weight eases off from a 4-night to an 8-night trip.
    const mid = (draft.minNights + draft.maxNights) / 2, w = Math.max(0, Math.min(1, (8 - mid) / 4));
    if (w > 0 && hours > 3.5) travel = Math.max(travel, w * Math.min(1.6, 0.18 * (hours - 3.5)));
    // ...and for a weekend even the 3 to 4 hour places (Egypt, Morocco, Jordan) fall behind the cities an hour or two away:
    // a step from 2½ to 4 hours that eases with the trip's length, and is never more than a few days' worth of weather
    const near = Math.max(0, Math.min(1, (hours - 2.5) / 1.5));
    travel = Math.max(travel, w ** 3 * 0.7 * near * near * (3 - 2 * near));
  }
  const cost = roughCost(d, { adults: draft.adults + (draft.children?.length || 0), nights: Math.round((draft.minNights + draft.maxNights) / 2), dist });
  let money = 0;
  const budget = budgetEur(draft, home?.country);
  if (budget && cost.total != null && cost.total > budget) money = Math.min(0.35, (0.35 * (cost.total - budget)) / budget + 0.1);
  return { d, fit, dist, hours, cost, score: fit * 0.7 + tagFit * 0.3 - travel - money };
}
const COUNTRY_ALIAS = { 'Czech Republic': 'Czechia' };   // the airport list's name for a country, where it differs from ours
// The country the traveller flies from is not a place to "go" (Poland first for a Warsaw trip, the United States for New York),
// unless they picked it to compare
export const rankDests = (draft, home) => DESTS.filter((d) => !draft.regions?.length || draft.regions.includes(d.region))
  .filter((d) => !(home?.country && (COUNTRY_ALIAS[home.country] || home.country) === d.name) || draft.compare?.includes(d.id))
  .map((d) => scoreDest(d, draft, home)).sort((a, b) => b.score - a.score);

// ---- deals: return fares saved for a country, from Got a Plan's own search or from the traveller's flight tools
// Everyone a fare's price covers
export const dealHeads = (x) => Math.max(1, (x.adults || 1) + (x.children || 0));
export const barePP = (x) => x.price / dealHeads(x);           // as the site sells it
// What a traveller compares: with what a suitcase adds, once they said they bring one (withBag)
export const dealPP = (x) => barePP(x) + (x.bag || 0);
export const dealTotal = (x) => dealPP(x) * dealHeads(x);
// Roughly what one unit of a currency is in euros: enough to rate a fare against the typical one and to order fares in
// mixed currencies, never shown as a price. A currency not listed is not converted (null).
// What one unit of a currency is worth in euros, from the fixed approximate rates in data/rates.json (nothing is fetched)
const EUR_PER = Object.fromEntries(Object.entries(RATES.perEuro).map(([c, v]) => [c, 1 / v]));
export const toEur = (n, cur) => (EUR_PER[String(cur || 'EUR').toUpperCase()] != null ? n * EUR_PER[String(cur || 'EUR').toUpperCase()] : null);
export const cash = (n, c) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: c || 'EUR', maximumFractionDigits: 0 }).format(n);
// What a checked bag adds to a fare without one when the site didn't say: about €40 a flight on shorter routes and €75 on
// long ones, there and back (the airlines' own price lists, December 2026), in the fare's currency. null without a rate
const bagGuess = (x) => { const rate = toEur(1, x.currency); return rate == null ? null : Number(((x.km > 4000 ? 150 : 80) / rate).toPrecision(2)); };
// A fare as this traveller pays it. suitcase: true when each of them brings one to check in, false when none does, else not
// said, and the fare stays as it is. bag: what it adds per person; bagSays: in (the fare has one), exact (the site's or the
// airline's price), about (the guess above) or open (the site doesn't state its bags: the guess counts too, or it would pass
// for the cheapest on a price that may not be the whole one)
export function withBag({ bag, bagSays, ...x }, suitcase) {
  if (suitcase == null) return x;
  if (!suitcase) return { ...x, bag: 0, bagSays: 'none' };
  if (x.bags > 0 || x.bag_price === 0) return { ...x, bag: 0, bagSays: 'in' };
  if (x.bag_price != null) return { ...x, bag: x.bag_price, bagSays: 'exact' };
  const guess = bagGuess(x);
  return guess == null ? { ...x, bag: 0, bagSays: null } : { ...x, bag: guess, bagSays: x.bags === 0 ? 'about' : 'open' };
}
// What a price per person covers, in words
export const perPerson = (x) => `per person${x.bagSays && x.bagSays !== 'none' ? ' with a suitcase' : ''}`;
// The currency a traveller most likely thinks in, from the country of the airport they fly from: only currencies priced above,
// else euros. The draft's budget is in it unless the traveller (or Claude) names another.
const CURRENCY_OF = { 'United Kingdom': 'GBP', 'United States': 'USD', Canada: 'CAD', Australia: 'AUD', 'New Zealand': 'NZD', Switzerland: 'CHF', Sweden: 'SEK', Norway: 'NOK',
  Denmark: 'DKK', Poland: 'PLN', 'Czech Republic': 'CZK', Czechia: 'CZK', Hungary: 'HUF', Romania: 'RON', Japan: 'JPY', China: 'CNY', 'Hong Kong': 'HKD', Singapore: 'SGD',
  Thailand: 'THB', India: 'INR', 'South Korea': 'KRW', Mexico: 'MXN', Brazil: 'BRL', 'South Africa': 'ZAR', 'United Arab Emirates': 'AED', Turkey: 'TRY' };
// A budget saved without a currency (before currencies were pinned) was in euros.
export const draftCurrency = (draft, homeCountry) => draft?.budgetCurrency || (draft?.budget ? 'EUR' : CURRENCY_OF[homeCountry] || 'EUR');
// The same for a trip without a price or a budget yet: by the airport they fly from, else by where the trip starts
export const tripCurrency = (homeCountry, firstCountry) => CURRENCY_OF[homeCountry] || (homeCountry ? 'EUR' : CURRENCY_OF[firstCountry] || 'EUR');
// The draft's budget in euros, the unit the rough costs are in; 0 (no verdict) for a currency that is not priced
export const budgetEur = (draft, homeCountry) => (draft?.budget ? toEur(draft.budget, draftCurrency(draft, homeCountry)) ?? 0 : 0);
// The trip length wanted, as it is said: "10–14 nights", "14 nights", "1 night"
export const nightsWanted = (min, max) => (min === max ? `${min} night${min === 1 ? '' : 's'}` : `${min}–${max} nights`);
// A rough cost, worked out in euros, in the currency of the budget it stands beside: { amount, currency }; euros without a
// budget, or for a currency that is not priced
export function inBudgetCurrency(eur, draft, homeCountry) {
  const cur = draft?.budget ? draftCurrency(draft, homeCountry) : 'EUR', rate = toEur(1, cur);
  return rate == null ? { amount: eur, currency: 'EUR' } : { amount: Math.round(eur / rate), currency: String(cur).toUpperCase() };
}
export const dealPPeur = (x) => toEur(dealPP(x), x.currency) ?? dealPP(x);
// Prices per person ({ pp, currency }) to draw side by side, as the price calendar does: all in one currency, so the
// cheapest day really is the cheapest. Fares that share one currency stay as they are; mixed ones go into the
// traveller's currency (else euros) at the fixed rough rates, and `rough` says so. A fare in a currency without a rate
// can't be compared and is left out.
export function inOneCurrency(fares, currency = 'EUR') {
  const code = (f) => String(f.currency || 'EUR').toUpperCase();
  const all = new Set((fares || []).map(code));
  if (all.size <= 1) return { fares: fares || [], currency: [...all][0] || (toEur(1, currency) != null ? String(currency).toUpperCase() : 'EUR'), rough: false };
  const cur = toEur(1, currency) != null ? String(currency).toUpperCase() : 'EUR', rate = toEur(1, cur);
  const out = [];
  for (const f of fares) {
    if (code(f) === cur) { out.push(f); continue; }
    const eur = toEur(f.pp, code(f));
    if (eur != null) out.push({ ...f, pp: eur / rate, currency: cur, was: { pp: f.pp, currency: code(f) } });
  }
  return { fares: out, currency: cur, rough: out.some((f) => f.was) };
}
// Nights away by the calendar: the day the flight leaves to the day the flight home leaves (14 → 30 June is 16 nights),
// whatever time the flights leave or land. The traveller counts so, and so does every screen and message.
export const dealNights = (x) => diffDays(x.depart, x.return);
export const dealFits = (x, draft) => dealNights(x) >= draft.minNights && dealNights(x) <= draft.maxNights;
// Most of the trip's nights fall in the month the flight leaves: a fare out on the 31st is really next month's trip
export const mostlyInMonth = (x) => [x.depart, x.return].every((s) => isDate(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))) && diffDays(x.depart, `${addDays(`${x.depart.slice(0, 7)}-28`, 7).slice(0, 7)}-01`) * 2 >= dealNights(x);
export const dealRatio = (x) => (x.km && toEur(barePP(x), x.currency) != null ? toEur(barePP(x), x.currency) / typicalFare(x.km) : null);
// The fares for a window, cheapest first, a suitcase counted in for who brings one; fares outside the trip length go last
export function dealsFor(list, draft) {
  return (list || []).filter((x) => x.depart >= draft.from && x.depart <= draft.until)
    .map((x) => ({ ...withBag(x, draft.suitcase), fits: dealFits(x, draft) }))
    .sort((a, b) => (b.fits - a.fits) || dealPPeur(a) - dealPPeur(b));
}

// A fare already found for a few days either side of the trip's dates that costs less per person: same airports and
// same number of nights, never a new search. It is weighed against the fares found for the trip's own dates, else
// against the fare the trip's flights were saved with.
export function cheaperNearby(trip, end, list, today, { days = 3, least = 0.05 } = {}) {
  const t = trip.ticket;
  if (!t || t.own || !trip.start || !end) return null;
  if ((t.arrive || t.depart) === trip.start && t.return === end) return null;          // the dates have not moved
  const lands = (x) => x.arrive || x.depart;
  const same = (x) => x.from === t.from && x.to === t.to && (x.back_from || x.to) === (t.back_from || t.to);
  const pool = [...(list || []), { ...t, adults: t.adults || trip.adults + (trip.children?.length || 0), children: t.adults ? t.children : 0 }].filter(same);
  const exact = pool.filter((x) => lands(x) === trip.start && x.return === end), base = exact.length ? exact : [pool.at(-1)];
  const now = Math.min(...base.map(dealPPeur)), nights = diffDays(trip.start, end);
  const best = pool.filter((x) => x.id && x.depart >= today && lands(x) !== trip.start && diffDays(lands(x), x.return) === nights && Math.abs(diffDays(trip.start, lands(x))) <= days)
    .sort((a, b) => dealPPeur(a) - dealPPeur(b))[0];
  if (!best || dealPPeur(best) > now * (1 - least)) return null;
  const was = base.filter((x) => x.currency === best.currency).map(dealPP);
  const less = was.length ? Math.round(Math.min(...was) - dealPP(best)) : 0;
  return { id: best.id, arrive: lands(best), return: best.return, shift: diffDays(trip.start, lands(best)), pp: dealPP(best), currency: best.currency, saves: less > 0 ? less : null, basis: exact.length ? 'dates' : 'saved', source: best.source || null };
}

// Whether the flights there and back can still become another return: not once one is booked, or picked on its own
export const returnOpen = (trip, ls) => {
  const ends = ls.filter((l) => l.kind === 'out' || l.kind === 'home');
  return !trip.undated && !trip.ticket?.own && ends.length === 2 && !ends.some((l) => l.booked || (l.chosen && !l.chosen.part));
};

// The trip's own dates from another airport the traveller can leave from (trip.alsoFrom): a return fare already saved
// that costs at least 5% less a person than the trip's flights, or than the cheapest one saved from its main airport
// while the flights are still open. With no fare from there to compare, the only one there is counts too.
// `ls`: the trip's legs as shown, with what is chosen and booked.
export function cheaperFrom(trip, ls, list, today, { least = 0.05 } = {}) {
  const t = trip.ticket, out = ls.find((l) => l.kind === 'out'), home = ls.find((l) => l.kind === 'home');
  if (!trip.alsoFrom?.length || !returnOpen(trip, ls)) return null;
  const lands = (x) => x.arrive || x.depart, onDates = (x) => lands(x) === out.date && x.return === home.date && x.to === out.to && (x.back_from || x.to) === home.from;
  const pool = (list || []).filter((x) => x.id && x.price > 0 && x.depart >= today && onDates(x));
  const cheapest = (l) => l.sort((a, b) => dealPPeur(a) - dealPPeur(b))[0];
  const best = cheapest(pool.filter((x) => trip.alsoFrom.includes(x.from)));
  const base = cheapest([...(t && onDates(t) ? [{ ...t, id: null, adults: t.adults || trip.adults + (trip.children?.length || 0), children: t.adults ? t.children : 0 }] : []), ...pool.filter((x) => x.from === out.from)]);
  if (!best || (base && dealPPeur(best) > dealPPeur(base) * (1 - least))) return null;
  const less = base?.currency === best.currency ? Math.round(dealPP(base) - dealPP(best)) : 0;
  return { id: best.id, from: best.from, depart: best.depart, return: best.return, pp: dealPP(best), currency: best.currency, saves: less > 0 ? less : null, basis: !base ? null : base.id ? 'saved' : 'trip', source: best.source || null, at: best.at || null };
}

// ---- times of year that change a trip: a sight worth going for (cherry blossom) or a holiday that fills trains, planes
// and hotels (Golden Week). Days are month-day, about the same each year; words are what a traveller says wanting it.
const LIGHTS = { from: '09-15', to: '03-31', name: 'Northern lights', words: ['northern lights', 'aurora', 'polar lights', 'nordlicht', 'polarlicht'] };
const SUN = { from: '05-20', to: '07-22', name: 'Midnight sun', words: ['midnight sun', 'mitternachtssonne'] };
const FOLIAGE = { from: '09-25', to: '10-25', name: 'Autumn colours', words: ['autumn colour', 'autumn color', 'fall colour', 'fall color', 'foliage', 'indian summer'] };
const XMAS = { from: '11-25', to: '12-23', name: 'Christmas markets', as: 'the Christmas markets', words: ['christmas market', 'weihnachtsmarkt', 'christkindl', 'advent market'] };
// A season that runs over New Year has `from` after `to` (northern lights, the southern summer holidays). Only holidays
// that fill the whole country are `busy`; one city's festival (Oktoberfest, San Fermín) is something to wish for, not a
// mark against every fare to the country. `as` is how a missed one reads when its name is not a plain noun.
export const EVENTS = {
  392: [
    { from: '03-22', to: '04-10', name: 'Cherry blossom', words: ['cherry', 'blossom', 'sakura', 'hanami'] },
    { from: '04-29', to: '05-05', name: 'Golden Week', busy: 'Japan’s busiest holiday: trains, hotels and sights are full and dearer' },
    { from: '08-11', to: '08-16', name: 'Obon', busy: 'Japan’s summer holiday: trains and hotels are full and dearer' },
    { from: '11-10', to: '12-05', name: 'Autumn colours', words: ['autumn colour', 'autumn color', 'fall colour', 'fall color', 'foliage', 'koyo', 'maple'] },
    { from: '12-28', to: '01-04', name: 'New Year', busy: 'many sights, shops and restaurants in Japan close and trains are full' },
  ],
  410: [
    { from: '03-28', to: '04-12', name: 'Cherry blossom', words: ['cherry', 'blossom', 'beotkkot'] },
    { from: '07-25', to: '08-15', name: 'Summer holidays', busy: 'Koreans take their summer holiday: beach towns, Jeju and the east coast are full and dearer' },
    { from: '10-20', to: '11-10', name: 'Autumn colours', words: ['autumn colour', 'autumn color', 'fall colour', 'fall color', 'foliage'] },
  ],
  156: [
    { from: '05-01', to: '05-05', name: 'Labour Day holiday', busy: 'China’s May holiday: trains, hotels and sights are full and dearer' },
    { from: '10-01', to: '10-07', name: 'Golden Week', busy: 'China’s national holiday: trains, hotels and sights are full and dearer' },
    { from: '12-20', to: '02-15', name: 'Harbin ice festival', as: 'the Harbin ice festival', words: ['harbin ice', 'ice festival', 'ice and snow', 'snow festival', 'ice sculpture'] },
  ],
  158: [{ from: '04-03', to: '04-06', name: 'Tomb Sweeping holiday', busy: 'Taiwan’s spring long weekend: trains fill up, motorways jam and hotels are fuller and dearer' }],
  764: [
    { from: '04-12', to: '04-16', name: 'Songkran', as: 'Songkran', words: ['songkran', 'water festival', 'thai new year'], busy: 'trains, buses and flights inside Thailand sell out over Thai New Year' },
    { from: '12-27', to: '01-03', name: 'New Year', busy: 'beach hotels are at peak prices, and buses, trains and flights inside Thailand sell out' },
  ],
  704: [{ from: '04-29', to: '05-03', name: 'Reunification and Labour Day', busy: 'Vietnam’s long holiday weekend: domestic flights, trains and beach and mountain hotels are full and dearer' }],
  116: [{ from: '04-13', to: '04-16', name: 'Khmer New Year', as: 'Khmer New Year', words: ['khmer new year'], busy: 'buses and coast hotels in Cambodia sell out, and many shops and restaurants close' }],
  458: [{ from: '12-04', to: '01-03', name: 'Year-end holidays', busy: 'Malaysia’s school and New Year holidays: hotels in Penang, Langkawi and the hill towns are full and dearer' }],
  360: [{ from: '12-18', to: '01-04', name: 'Christmas and New Year', busy: 'Indonesia’s year-end holidays: trains and flights on Java sell out, and Bali, Yogyakarta and Bromo are crowded and dearer' }],
  608: [
    { from: '10-30', to: '11-03', name: 'All Saints’ Day', busy: 'buses, ferries and flights inside the Philippines are full as families travel home' },
    { from: '12-18', to: '01-05', name: 'Christmas and New Year', busy: 'flights, ferries and buses inside the Philippines are full as families travel home' },
  ],
  356: [{ from: '12-20', to: '01-04', name: 'Christmas and New Year', busy: 'hotels and flights in Goa, Kerala and Rajasthan fill up and cost far more than usual' }],
  144: [
    { from: '04-11', to: '04-16', name: 'Sinhala and Tamil New Year', busy: 'many shops and restaurants in Sri Lanka close, and buses and trains are packed' },
    { from: '12-20', to: '01-04', name: 'Christmas and New Year', busy: 'hotels on Sri Lanka’s south coast and in the hills are full, far dearer and often want a stay of several nights' },
  ],
  784: [
    { from: '12-04', to: '01-17', name: 'Dubai Shopping Festival', as: 'the Dubai Shopping Festival', words: ['shopping festival'] },
    { from: '12-20', to: '01-05', name: 'Christmas and New Year', busy: 'hotels in Dubai are nearly full and much dearer, above all on 31 December' },
  ],
  818: [{ from: '12-20', to: '01-04', name: 'Christmas and New Year', busy: 'Nile cruises, hotels in Luxor and Aswan and flights inside Egypt sell out months ahead and are dearer' }],
  504: [{ from: '12-20', to: '01-04', name: 'Christmas and New Year', busy: 'the busiest and dearest weeks in Marrakesh and the Sahara camps: riads and camps sell out months ahead' }],
  792: [{ from: '04-24', to: '04-25', name: 'Anzac Day', as: 'Anzac Day', words: ['anzac', 'dawn service'] }],
  380: [
    { from: '04-25', to: '05-01', name: 'Spring holidays', busy: 'Italy has public holidays on 25 April and 1 May: its art cities, trains and coast are full, most of all when they make a long weekend' },
    { from: '08-10', to: '08-20', name: 'Ferragosto', busy: 'Italy’s own summer holiday: beaches and hotels are full and dearer, and many city shops and restaurants close' },
    { from: '12-24', to: '01-06', name: 'Christmas and New Year', busy: 'the big sights in Italy close on 25 December and some, such as the Vatican Museums and the Uffizi, on 1 January too, and cities and ski resorts are full and dearer until 6 January' },
  ],
  300: [{ from: '08-11', to: '08-18', name: 'Mid-August holiday', busy: 'Greece’s own summer holiday: ferries and island rooms sell out weeks ahead and cost more' }],
  191: [
    { from: '07-15', to: '08-25', name: 'High summer', busy: 'Croatia’s coast is at its fullest and dearest: book rooms and car ferries to the islands well ahead' },
    { ...XMAS, from: '11-28', to: '01-06' },
  ],
  470: [{ from: '08-11', to: '08-18', name: 'Santa Marija week', busy: 'Malta’s own summer holiday: hotels on Gozo and the car ferries are full, and many local businesses close' }],
  196: [{ from: '08-10', to: '08-20', name: 'Mid-August holiday', busy: 'Cyprus’s own summer holiday: beach and mountain hotels are full and dearer, and many small city shops close' }],
  840: [
    { from: '07-01', to: '07-06', name: 'Fourth of July week', busy: 'flights, hire cars and rooms near beaches and national parks in the US fill up and are dearer' },
    { from: '11-21', to: '11-30', name: 'Thanksgiving week', busy: 'the busiest days to fly inside the US, and fares are dearer' },
    { from: '12-20', to: '01-02', name: 'Christmas and New Year', busy: 'flights inside the US are full and at their dearest, and New York is at its most crowded' },
    FOLIAGE,
  ],
  124: [{ from: '12-20', to: '01-02', name: 'Christmas and New Year', busy: 'flights inside Canada are full, and hotels in the ski resorts are at their dearest' }, FOLIAGE],
  36: [
    { from: '06-26', to: '07-19', name: 'Winter school holidays', busy: 'flights and rooms in Australia’s tropical north (Cairns, the Whitsundays, Broome) are full and dearer' },
    { from: '12-20', to: '01-26', name: 'Summer school holidays', busy: 'flights, coast hotels and campervans in Australia are full and dearer' },
  ],
  554: [
    { ...FOLIAGE, from: '04-10', to: '05-05' },
    { from: '11-15', to: '12-31', name: 'Lupin season', words: ['lupin'] },
    { from: '12-20', to: '01-31', name: 'Summer school holidays', busy: 'flights, holiday parks and campervans in New Zealand are full and dearer' },
  ],
  352: [
    LIGHTS, SUN,
    { from: '07-30', to: '08-07', name: 'August long weekend', busy: 'Iceland’s busiest holiday weekend: country hotels, campsites and ferries fill months ahead' },
  ],
  578: [
    LIGHTS, SUN,
    { from: '05-17', to: '05-17', name: 'Constitution Day', busy: 'Norway’s national day: parades fill every town, and shops and many museums close' },
    { from: '07-06', to: '08-01', name: 'Summer holidays', busy: 'Norway’s own holiday weeks: cabins, coast hotels and car ferries in the fjords and Lofoten fill up' },
  ],
  752: [
    LIGHTS,
    { from: '06-19', to: '06-26', name: 'Midsummer', as: 'Midsummer', words: ['midsummer', 'midsommar', 'mittsommer'], busy: 'one of Sweden’s biggest holidays: many shops, museums and restaurants close, and trains and ferries out of the cities are full' },
    { from: '07-05', to: '08-10', name: 'Summer holidays', busy: 'Sweden’s own holiday weeks: Gotland’s ferries, Öland, the west coast and the archipelagos fill up' },
  ],
  246: [
    LIGHTS,
    { from: '06-19', to: '06-26', name: 'Midsummer', as: 'Midsummer', words: ['midsummer', 'juhannus'], busy: 'Finland all but shuts for its biggest summer holiday: many shops and museums close from Friday noon through Saturday, and few buses and trains run' },
    { from: '12-20', to: '01-04', name: 'Christmas and New Year', busy: 'Rovaniemi and the resorts in Lapland are at their fullest and dearest, and trains stop on the evening of 24 December' },
  ],
  208: [
    { from: '06-26', to: '08-08', name: 'Summer school holidays', busy: 'summer houses, coast hotels and car ferries to the islands in Denmark are full and dearer, most of all in July' },
    { from: '12-24', to: '12-26', name: 'Christmas', busy: 'shops in Denmark close for three days, and most museums and sights on the 24th and 25th' },
  ],
  528: [
    { from: '04-05', to: '05-05', name: 'Tulip season', words: ['tulip', 'tulp', 'keukenhof', 'bulb field', 'flower field'] },
    { from: '04-26', to: '04-27', name: 'King’s Day', as: 'King’s Day', words: ['king’s day', 'kings day', 'koningsdag', 'king’s night'], busy: 'street parties fill Amsterdam and every Dutch city, hotels are dearer and some sights close' },
  ],
  56: [
    { from: '04-12', to: '04-30', name: 'Bluebell season', words: ['bluebell', 'hallerbos', 'blue forest'] },
    { ...XMAS, from: '11-27', to: '01-03' },
  ],
  276: [
    { from: '09-18', to: '10-04', name: 'Oktoberfest', as: 'Oktoberfest', words: ['oktoberfest', 'wiesn'] }, XMAS,
    { from: '12-24', to: '12-26', name: 'Christmas', busy: 'shops in Germany shut from the afternoon of the 24th to the 26th, most Christmas markets are over and many sights close' },
  ],
  40: [
    { ...XMAS, from: '11-13', to: '01-01' },
    { from: '12-24', to: '01-06', name: 'Christmas and New Year', busy: 'Austria’s ski resorts and Vienna are full and at their dearest, and shops close on the public holidays' },
  ],
  756: [{ ...XMAS, from: '11-19', to: '12-24' }],
  203: [{ ...XMAS, from: '11-28', to: '01-06' }],
  348: [
    { from: '08-19', to: '08-20', name: 'St Stephen’s Day', busy: 'Hungary’s national holiday: central Budapest is packed, Danube bridges close for the evening show and most shops shut' },
    { ...XMAS, from: '11-15', to: '01-01' },
  ],
  616: [
    { from: '04-30', to: '05-03', name: 'May holiday', busy: 'Poland’s long May weekend: trains, Zakopane and the coast are crowded, and most shops close on 1 and 3 May' },
    { ...XMAS, from: '11-21', to: '01-01' },
  ],
  250: [
    { from: '06-20', to: '07-20', name: 'Lavender season', words: ['lavender', 'lavande', 'lavendel'] },
    { from: '07-14', to: '08-20', name: 'Summer holidays', busy: 'France’s own summer holidays: coast and mountain hotels and trains are full and dearer, and many small Paris restaurants close in August' },
    { ...XMAS, from: '11-20', to: '12-30' },
  ],
  724: [
    { from: '03-15', to: '03-19', name: 'Las Fallas', as: 'Las Fallas', words: ['fallas'] },
    { from: '07-06', to: '07-14', name: 'San Fermín', as: 'San Fermín', words: ['san fermin', 'sanfermin', 'pamplona', 'running of the bulls'] },
    { from: '08-01', to: '08-31', name: 'August holidays', busy: 'Spain’s own holiday month: coasts and islands are full and dearer, and many city shops and restaurants close' },
    { from: '12-05', to: '12-08', name: 'December long weekend', busy: 'two public holidays in Spain: city hotels are dearer and trains fill up' },
  ],
  620: [
    { from: '06-23', to: '06-24', name: 'São João', as: 'São João', words: ['são joão', 'st john', 'saint john'] },
    { from: '10-15', to: '03-15', name: 'Big-wave season', words: ['big wave', 'giant wave', 'nazaré wave', 'waves of nazaré', 'waves at nazaré', 'waves in nazaré'] },
  ],
  372: [
    { from: '03-13', to: '03-17', name: 'St Patrick’s Festival', as: 'St Patrick’s Festival', words: ['st patrick', 'saint patrick', 'st. patrick', 'paddy’s day', 'paddys day'] },
    { from: '12-24', to: '12-26', name: 'Christmas', busy: 'no trains run in Ireland on 25 and 26 December, no buses on the 25th, and most sights are closed' },
  ],
  826: [
    { from: '08-06', to: '08-29', name: 'Edinburgh festivals', as: 'the Edinburgh festivals', words: ['edinburgh festival', 'fringe', 'military tattoo'] },
    { from: '12-24', to: '12-26', name: 'Christmas', busy: 'no trains run in Britain on 25 December and few on the 26th, and most sights are closed' },
  ],
  484: [
    { from: '10-31', to: '11-02', name: 'Day of the Dead', as: 'the Day of the Dead', words: ['day of the dead', 'dia de muertos', 'dia de los muertos'] },
    { from: '12-20', to: '01-06', name: 'Christmas and New Year', busy: 'Mexico’s own holiday peak: beach resorts and domestic flights are full and at their dearest' },
  ],
  188: [
    { from: '07-01', to: '10-31', name: 'Turtle season', words: ['turtle', 'schildkröte'] },
    { from: '12-20', to: '01-03', name: 'Christmas and New Year', busy: 'beach hotels, hire cars and shuttles in Costa Rica sell out and cost the most' },
  ],
  214: [
    { from: '01-15', to: '03-31', name: 'Whale season', words: ['whale', 'humpback', 'ballena', 'buckelwal', 'walbeobachtung'] },
    { from: '12-20', to: '01-03', name: 'Christmas and New Year', busy: 'beach hotels and flights are full and at their dearest, and many Dominicans living abroad fly home' },
  ],
  170: [
    { from: '07-30', to: '08-09', name: 'Medellín Flower Festival', as: 'the Medellín Flower Festival', words: ['feria de las flores', 'flower festival', 'flower fair', 'silleteros'] },
    { from: '12-15', to: '01-15', name: 'Christmas and New Year', busy: 'Colombia’s main holiday season: the Caribbean coast, the islands and domestic flights are at their busiest and dearest' },
  ],
  604: [
    { from: '06-24', to: '06-24', name: 'Inti Raymi', as: 'Inti Raymi', words: ['inti raymi'] },
    { from: '07-25', to: '07-31', name: 'Fiestas Patrias', busy: 'Peru’s national holiday: buses, flights, hotels and Machu Picchu tickets sell out and are dearer' },
  ],
  76: [
    { from: '06-24', to: '07-31', name: 'July school holidays', busy: 'flights and hotels in Brazil are full and dearer, most of all at Lençóis Maranhenses and in the mountain towns (in 2027 also in the host cities of the Women’s World Cup, 24 June to 25 July)' },
    { from: '12-20', to: '01-31', name: 'Summer school holidays', busy: 'beach hotels and flights in Brazil are full and much dearer, most of all around New Year' },
  ],
  32: [
    { from: '07-05', to: '07-31', name: 'Winter school holidays', busy: 'flights and hotels in Bariloche, Iguazú and the north of Argentina are full and dearer' },
    { from: '12-20', to: '02-28', name: 'Summer school holidays', busy: 'Argentina’s own holidays: beach towns, Bariloche and Patagonia are full and dearer, most of all in January and over Carnival' },
  ],
  152: [
    { from: '01-15', to: '02-20', name: 'Summer holidays', busy: 'Chile’s own summer holiday: the Lake District, the coast and Patagonia are full and dearer' },
    { from: '09-17', to: '09-20', name: 'Fiestas Patrias', busy: 'Chile’s national holiday: buses, flights and coast hotels are full, and most shops and museums close on 18 and 19 September' },
  ],
  404: [
    { from: '07-15', to: '10-15', name: 'Great Migration', as: 'the Great Migration', words: ['wildebeest', 'migration'] },
    { from: '12-16', to: '01-03', name: 'Christmas and New Year', busy: 'trains to Mombasa, flights inside Kenya and hotels on the coast sell out and are far dearer' },
  ],
  834: [
    { from: '07-15', to: '10-15', name: 'Mara crossing season', as: 'the Mara crossing season', words: ['river crossing', 'mara crossing', 'mara river'] },
    { from: '12-20', to: '01-05', name: 'Christmas and New Year', busy: 'buses, trains and flights in Tanzania fill up, and Zanzibar and the safari lodges charge their highest rates' },
  ],
  710: [
    { from: '06-01', to: '11-30', name: 'Whale season', words: ['whale', 'walbeobachtung'] },
    { from: '12-10', to: '01-12', name: 'Summer school holidays', busy: 'coast hotels and safari camps in South Africa are full and dearer' },
  ],
  268: [
    { from: '12-31', to: '01-07', name: 'New Year and Orthodox Christmas', busy: 'Georgia’s ski resorts are full and at their dearest, and most shops, museums and banks close on 1 and 2 January' },
    { from: '09-15', to: '10-15', name: 'Grape harvest', words: ['grape harvest', 'wine harvest', 'harvest', 'rtveli'] },
  ],
  218: [
    { from: '10-30', to: '11-05', name: 'Day of the Dead holiday', busy: 'Ecuador’s four-day holiday weekend: roads are busy and hotels in Cuenca are nearly full' },
    { from: '12-20', to: '01-06', name: 'Christmas and New Year', busy: 'flights to the Galápagos and rooms and day boats on the islands sell out weeks ahead' },
  ],
  462: [
    { from: '06-01', to: '10-31', name: 'Manta season', as: 'the manta season at Hanifaru Bay', words: ['manta', 'hanifaru'] },
    { from: '12-20', to: '01-05', name: 'Christmas and New Year', busy: 'resorts in the Maldives are full and at their dearest, and many ask for a stay of several nights' },
  ],
  418: [{ from: '04-13', to: '04-17', name: 'Lao New Year', as: 'Lao New Year', words: ['lao new year', 'pi mai'], busy: 'trains sell out, Luang Prabang’s hotels fill up and many shops and offices close' }],
  524: [
    { from: '03-15', to: '04-15', name: 'Rhododendron season', words: ['rhododendron'] },
    { from: '04-10', to: '04-18', name: 'Bisket Jatra in Bhaktapur', as: 'Bisket Jatra in Bhaktapur', words: ['bisket', 'nepali new year'] },
  ],
  480: [{ from: '12-19', to: '01-04', name: 'Christmas and New Year', busy: 'the busiest and dearest weeks in Mauritius: beach hotels and flights sell out well ahead' }],
  705: [{ from: '04-27', to: '05-02', name: 'May Day holidays', busy: 'Slovenia’s spring holiday week: hotels in Bled, Bohinj and on the coast are full and dearer' }],
  8: [{ from: '08-10', to: '08-20', name: 'Mid-August holiday', busy: 'Albania’s own summer holiday: rooms on the Riviera sell out weeks ahead and cost more, and the coast road jams' }],
  591: [{ from: '11-01', to: '11-10', name: 'National holidays', busy: 'Panama’s national holidays on 3, 4, 5 and 10 November: beach and highland hotels fill up and the roads out of the city jam' }],
  388: [{ from: '12-20', to: '01-04', name: 'Christmas and New Year', busy: 'the busiest and dearest weeks in Jamaica: beach hotels and flights fill up well ahead' }],
  320: [
    { from: '11-01', to: '11-02', name: 'Giant kites', as: 'the giant kites for All Saints’ Day', words: ['giant kite', 'kite festival', 'all saints', 'day of the dead'] },
    { from: '12-20', to: '01-03', name: 'Christmas and New Year', busy: 'hotels in Antigua Guatemala, at Lake Atitlán and on the Pacific coast sell out and are dearer' },
  ],
  788: [{ from: '08-01', to: '08-31', name: 'August holidays', busy: 'the fullest month on Tunisia’s coast: beach hotels are dearer, and cars can queue for hours at the Djerba ferry' }],
  512: [{ from: '06-21', to: '09-21', name: 'Khareef season', as: 'Salalah’s khareef season', words: ['khareef', 'monsoon'] }],
  516: [{ from: '12-15', to: '01-10', name: 'Summer school holidays', busy: 'Swakopmund and the coast are full, Etosha’s camps fill up, and many restaurants in Windhoek close' }],
  690: [{ from: '12-20', to: '01-05', name: 'Christmas and New Year', busy: 'hotels in the Seychelles are at their dearest and often ask for a stay of several nights, and the ferries fill up' }],
  642: [
    { from: '08-14', to: '08-17', name: 'St Mary’s Day', busy: '15 August is a public holiday: hotels on Romania’s Black Sea coast are full, and trains and main roads are crowded' },
    { from: '11-15', to: '01-03', name: 'Christmas markets', as: 'the Christmas markets', words: ['christmas market', 'sibiu market'] },
  ],
  100: [{ from: '08-01', to: '08-25', name: 'Black Sea high season', busy: 'Bulgaria’s Black Sea resorts are full and at their dearest' }],
  499: [{ from: '07-15', to: '08-25', name: 'High summer on the coast', busy: 'Montenegro’s coast is at its fullest and dearest, and the coast road jams' }],
  233: [{ from: '06-21', to: '06-25', name: 'Midsummer', as: 'Midsummer', words: ['midsummer', 'jaanip'], busy: 'Estonia’s biggest summer holiday: many shops and museums close on 23 and 24 June, and the car ferries to the islands have long queues' }],
  428: [{ from: '06-22', to: '06-25', name: 'Midsummer', as: 'Midsummer', words: ['midsummer', 'ligo', 'līgo'], busy: 'Latvia’s biggest holiday: many shops, museums and restaurants close on 23 and 24 June, and country guesthouses book out early' }],
  440: [{ from: '06-22', to: '06-25', name: 'Midsummer', as: 'Midsummer', words: ['midsummer', 'jonin'], busy: '24 June is a public holiday in Lithuania: some museums close, and rooms by the sea and the lakes book out early' }],
  860: [
    { from: '03-19', to: '03-23', name: 'Navruz', as: 'Navruz', words: ['navruz', 'nowruz'], busy: 'Uzbekistan’s spring New Year: fast trains and hotels in Samarkand and Bukhara fill up, and some museums close on the 21st' },
    { from: '12-28', to: '01-04', name: 'New Year', busy: 'Uzbek trains between Tashkent, Bukhara and Khiva sell out weeks ahead' },
  ],
  703: [
    { from: '11-26', to: '01-03', name: 'Christmas markets', as: 'the Christmas markets', words: ['christmas market'] },
    { from: '12-26', to: '01-06', name: 'New Year and Epiphany holidays', busy: 'hotels in the High Tatras are at their fullest, and lifts and trails are crowded' },
  ],
  688: [{ from: '12-31', to: '01-07', name: 'New Year and Orthodox Christmas', busy: 'Serbia’s museums close or shorten their hours around 1, 2 and 7 January, and the mountain resorts fill up' }],
  807: [{ from: '07-25', to: '08-20', name: 'Lake Ohrid high season', busy: 'Ohrid and Struga are full and at their dearest in high summer' }],
  68: [
    { from: '08-04', to: '08-08', name: 'Independence Day', busy: 'Bolivia’s national holiday and the pilgrimage to Copacabana: buses, flights and hotels are full, above all in Sucre and Copacabana' },
    { from: '01-15', to: '03-10', name: 'Uyuni mirror season', as: 'the mirror season on the Uyuni salt flat', words: ['mirror', 'salt flat reflection'] },
  ],
  630: [{ from: '12-20', to: '01-06', name: 'Christmas to Three Kings Day', busy: 'hotels across Puerto Rico, Vieques and Culebra are nearly full around New Year, and El Yunque’s main sites close on 25 December, 1 January and 6 January' }],
  44: [{ from: '12-20', to: '01-02', name: 'Christmas, New Year and Junkanoo', as: 'Christmas, New Year and Junkanoo', words: ['junkanoo'], busy: 'Nassau’s hotels fill months ahead and prices peak' }],
  52: [
    { from: '07-26', to: '08-07', name: 'Crop Over finale', as: 'the Crop Over finale', words: ['crop over', 'kadooment'], busy: 'rooms on the south and west coasts of Barbados fill early for its summer festival' },
    { from: '12-20', to: '01-04', name: 'Christmas and New Year', busy: 'the dearest weeks of the year in Barbados: hotels and villas are booked months ahead and many ask for a stay of several nights' },
  ],
  84: [
    { from: '12-20', to: '01-03', name: 'Christmas and New Year', busy: 'the busiest and dearest weeks in Belize: rooms on the islands sell out months ahead' },
    { from: '11-18', to: '11-19', name: 'Garifuna Settlement Day', as: 'Garifuna Settlement Day', words: ['garifuna'] },
  ],
  242: [{ from: '12-20', to: '01-04', name: 'Christmas and New Year', busy: 'Fiji’s island resorts fill up and cost more than in the rest of the wet season' }],
  132: [
    { from: '12-20', to: '01-03', name: 'Christmas and New Year', busy: 'flights and ferries between Cape Verde’s islands sell out, and hotels on Sal and Boa Vista are at peak prices' },
    { from: '07-01', to: '09-30', name: 'Turtle season', as: 'the turtle season', words: ['turtle'] },
  ],
  646: [{ from: '04-07', to: '04-13', name: 'Genocide commemoration week', busy: 'in Rwanda’s national week of mourning there are no concerts and no nightlife, and national museums close on 7 April' }],
  800: [{ from: '12-20', to: '01-02', name: 'Christmas and New Year', busy: 'buses out of Kampala cost up to half as much again, and Uganda’s safari lodges charge peak prices' }],
  231: [
    { from: '01-18', to: '01-20', name: 'Timkat', as: 'Timkat', words: ['timkat', 'timket'], busy: 'Ethiopia’s biggest church festival: hotels and flights to Gondar and Lalibela sell out early' },
    { from: '09-26', to: '09-28', name: 'Meskel', as: 'Meskel', words: ['meskel', 'demera'], busy: 'a national holiday in Ethiopia with great bonfires the evening before: flights within the country are in high demand' },
  ],
  894: [{ from: '11-20', to: '12-15', name: 'Liuwa Plain wildebeest migration', as: 'the wildebeest migration in Liuwa Plain', words: ['liuwa', 'wildebeest'] }],
  716: [{ from: '12-20', to: '01-03', name: 'Christmas and New Year', busy: 'hotels in Victoria Falls are nearly full, and Zimbabwe’s lake and park lodges are busy' }],
  31: [{ from: '03-20', to: '03-24', name: 'Novruz', as: 'Novruz', words: ['novruz', 'nowruz'], busy: 'Azerbaijan’s spring holiday: five days off work in a row, so book trains and hotels early' }],
  398: [{ from: '03-20', to: '03-24', name: 'Nauryz', as: 'Nauryz', words: ['nauryz', 'nowruz'], busy: 'Kazakhstan’s spring New Year holiday: trains and flights within the country fill up' }],
  496: [{ from: '07-11', to: '07-15', name: 'Naadam', as: 'Naadam', words: ['naadam'], busy: 'Mongolia’s great festival: hotels in Ulaanbaatar, ger camps and domestic flights fill up months ahead' }],
  104: [{ from: '04-13', to: '04-17', name: 'Thingyan', as: 'Thingyan', words: ['thingyan', 'water festival'], busy: 'Myanmar’s New Year water festival: offices and many shops close, and flights and buses fill up' }],
  288: [{ from: '12-15', to: '01-03', name: 'December in Ghana', as: 'December in Ghana', words: ['detty december', 'december in ghana'], busy: 'festivals and family visits push up fares to Ghana and fill hotels in Accra' }],
  858: [{ from: '12-26', to: '01-15', name: 'Summer high season on the coast', busy: 'hotels and rentals on Uruguay’s coast, above all in Punta del Este, fill up and are at their dearest' }],
  600: [{ from: '12-05', to: '12-08', name: 'Caacupé pilgrimage', as: 'the pilgrimage to Caacupé', words: ['caacup'], busy: 'huge crowds walk to Caacupé for 8 December, and the roads east of Asunción are restricted' }],
  340: [{ from: '10-01', to: '10-07', name: 'Semana Morazánica', as: 'Semana Morazánica', words: ['morazanica', 'morazánica'], busy: 'Honduras’s October holiday week: beaches, the Bay Islands and Copán fill up with Honduran families' }],
  222: [{ from: '08-01', to: '08-06', name: 'August festivals', busy: 'El Salvador’s holiday week: beaches and lakes fill up, and many offices and shops close' }],
};
// The days of an event around the year of `iso`, as pairs of ISO dates; one that runs over New Year has two: the one
// ending in that year and the one starting in it
const eventDays = (e, iso) => {
  const y = +iso.slice(0, 4);
  return e.from <= e.to ? [[`${y}-${e.from}`, `${y}-${e.to}`]] : [[`${y - 1}-${e.from}`, `${y}-${e.to}`], [`${y}-${e.from}`, `${y + 1}-${e.to}`]];
};
// Events a trip from `depart` to `ret` spends at least a day in
export function tripEvents(d, depart, ret) {
  return (EVENTS[+d?.id] || []).filter((e) => [depart, ret].some((iso) => eventDays(e, iso).some(([a, b]) => depart <= b && ret >= a)));
}
// Events the traveller's own words ask for ("cherry blossoms" → Cherry blossom)
export function wishedEvents(d, wishes) {
  const w = norm(wishes);
  return w ? (EVENTS[+d?.id] || []).filter((e) => e.words?.some((x) => ` ${w}`.includes(` ${norm(x)}`))) : [];   // from the start of a word: "immigration" is not the migration
}
// Whether a fare's dates catch what the traveller asked for; null when they asked for nothing it can catch
export function catchesWish(d, x, wishes) {
  const want = wishedEvents(d, wishes);
  if (!want.length) return null;
  const on = tripEvents(d, x.depart, x.return);
  return want.some((e) => on.includes(e));
}
const dayMonth = (md) => `${+md.slice(3)} ${MON[+md.slice(0, 2) - 1]}`;
// What of a price is for the suitcase, and the price without it: "About €80 of it for the suitcase, €115 without"
export function bagWords(x) {
  if (!(x.bag > 0)) return null;
  const of = `${cash(x.bag, x.currency)} of it for the suitcase, ${cash(barePP(x), x.currency)} without`;
  return x.bagSays === 'open' ? `Bags not stated: about ${of}` : x.bagSays === 'about' ? `About ${of}` : of;
}
// Short notes on a fare for the traveller: the season it catches or misses, a busy holiday, no bag, a long journey, a very
// short change or a night between two flights (when its lines give every flight's times)
export function fareNotes(d, x, wishes) {
  const notes = [], on = tripEvents(d, x.depart, x.return);
  for (const e of wishedEvents(d, wishes)) {
    const when = e.from === e.to ? dayMonth(e.from) : `about ${dayMonth(e.from)} – ${dayMonth(e.to)}`;
    notes.push(on.includes(e) ? ['ok', /season$|Day$|^December/.test(e.name) ? e.name : `${e.name} time`] : ['warn', `Misses ${e.as || `the ${e.name.toLowerCase()}`} (${when})`]);
  }
  for (const e of on.filter((e) => e.busy)) notes.push(['warn', `${e.name}: ${e.busy}`]);
  if (x.bagSays == null && x.bags === 0) notes.push(['warn', 'No checked bag included']);
  const bagNote = bagWords(x);
  if (bagNote) notes.push([x.bagSays === 'open' ? 'warn' : '', bagNote]);
  const exp = flightHours(x.km);
  if (x.hours && exp && x.hours > exp * 1.3) notes.push(['warn', `Up to ${Math.round(x.hours)} h one way, ${Math.round(x.hours - exp)} h more than usual`]);
  for (const [line, leg, way] of [[x.out, { from: x.from, to: x.to }, 'out'], [x.back, { from: x.back_from || x.to, to: x.from }, 'home']]) {
    for (const c of hardChanges(line, leg)) {
      const where = `${c.place ? ` ${/ and /.test(c.place) ? 'between' : 'in'} ${c.place}` : ''} on the way ${way}`;
      notes.push(['warn', c.night ? `Overnight${where}, ${hhmmOf(c.arr)}–${hhmmOf(c.dep)}` : `Only ${c.wait} min to change${where}`]);
    }
  }
  return notes;
}
// What a fare is worth per person: its price, plus a checked bag it leaves out and the hours it adds to the usual
// journey, so a cheap fare with two changes, a day in transit and no bag doesn't rank above a fair one with all three
export function valuePP(x) {
  let v = dealPP(x);
  if (x.bagSays == null && x.bags === 0) v += 60;
  const exp = flightHours(x.km);
  if (x.hours && exp) v += Math.max(0, x.hours - exp * 1.3) * 15;
  return v;
}
// Ranking for the Deal sort and the best deal: the value against a typical fare for the distance; a busy holiday counts
// against a fare. Lower is better.
// A weekend-shaped fare (out Thursday or Friday, back Sunday or Monday, 2 to 4 nights) counts as a better deal than the
// same price on other days: nobody takes a Monday-to-Thursday city break to save a few euros.
const weekday = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();
export const weekendShaped = (x) => { const n = diffDays(x.depart, x.return); return n >= 2 && n <= SHORT_TRIP_NIGHTS && [4, 5].includes(weekday(x.depart)) && [0, 1].includes(weekday(x.return)); };
export const dealScore = (d, x) => (x.km && toEur(1, x.currency) != null ? toEur(valuePP(x), x.currency) / typicalFare(x.km) : valuePP(x) / 1000)
  * (tripEvents(d, x.depart, x.return).some((e) => e.busy) ? 1.1 : 1) * (weekendShaped(x) ? 0.88 : 1);
