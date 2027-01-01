// Where the Flights step looks for fares: Got a Plan's own airline search and the flight-search connectors the traveller
// can have in their own Claude (Kiwi.com, Expedia, eDreams, lastminute.com). The traveller taps the sites to use;
// Find flights runs Got a Plan's search here and asks Claude to search the other sites across the dates and airports,
// then save the fares with save_flight_deals. Each country then shows every site's best fare side by side.
import { Check, Plus, Plug, TrendingDown, ExternalLink } from 'lucide';
import { SITES, siteById, siteOf } from '../src/sites.mjs';
import { barePP, dealPP, dealPPeur, toEur, addDays, diffDays, nightsWanted } from '../src/discover.mjs';
import { app, inClaude } from './core.js';
import { h, icon, money, day, plural, agesOf } from './dom.js';

// Where the traveller adds a connector in Claude
export const CONNECT_URL = 'https://claude.ai/customize/connectors';

// A site's monogram, in its own colour
const MARK = { pinroute: ['P', 190], kiwi: ['K', 170], expedia: ['E', 48], edreams: ['eD', 215], lastminute: ['lm', 330] };
export const siteMark = (id, name) => mark(id, name);
const mark = (id, name) => {
  const [t, hue] = MARK[id] || [String(name || '?').slice(0, 2), 0];
  return h('span', { class: 'site-mark', style: `--hue:${hue}`, 'aria-hidden': 'true', text: t });
};

// Got a Plan's own airline search is offered only when the server has it on (flights.own; AMADEUS_FLIGHTS); otherwise the
// traveller's flight-search sites are the only ones, and Kiwi.com, which searches whole date ranges, is the default.
let ownOn = true;
export const setOwnSearch = (on) => { ownOn = on !== false; };
export const ownSearch = () => ownOn;
// Outside Claude (ChatGPT, Grok, any other app) the planner names no other company's connector: only Got a Plan's own
// search is a site there, and without it the traveller's assistant searches with whatever it has (assistantMessage).
export const shownSites = () => SITES.filter((x) => (x.own ? ownOn : inClaude()));
export const viaAssistant = () => !inClaude() && !ownOn;
export const defaultSites = () => (ownOn ? ['pinroute'] : ['kiwi']);

// The sites picked, never none: Got a Plan's own search (or Kiwi.com without it) when nothing else is
const savedSites = (d) => {
  const l = (d.sites || []).filter((id) => ownOn || !siteById(id)?.own);
  return l.length ? l : defaultSites();
};
// sites picked in Claude stay saved, and are not used in another app
export const pickedSites = (d) => (inClaude() ? savedSites(d) : ownOn ? ['pinroute'] : []);
export const connectorsPicked = (d) => pickedSites(d).filter((id) => !siteById(id)?.own);

// ---------------------------------------------------------------- the chips
// One compact chip per site inside the search card, tapped on and off; a site that isn't connected or failed says so on
// its chip, with how to connect it underneath
export function sitePicker(d, { toggle, busy }) {
  const on = new Set(pickedSites(d));
  const status = d.siteStatus || {};
  return h('section', { class: 'sites', 'aria-label': 'Where to search' },
    h('div', { class: 'sites-head' },
      h('span', { class: 'fs-label', text: 'Search on' }),
      h('span', { class: 'small', text: on.size > 1 ? `${plural(on.size, 'site')} at once` : 'Tap the sites to search' })),
    h('div', { class: 'site-chips', role: 'group', 'aria-label': 'Flight search sites' },
      shownSites().map((x) => {
        const sel = on.has(x.id), st = status[x.id]?.status;
        const note = sel && st === 'not_connected' ? 'Not connected' : sel && st === 'failed' ? 'Failed' : null;
        return h('button', {
          class: `site-chip${sel ? ' on' : ''}${note ? ' miss' : ''}`, 'aria-pressed': String(sel), disabled: busy,
          title: x.own ? 'Got a Plan\'s own search of airline fares' : `Search ${x.name} with your ${x.name} connector in Claude`,
          onclick: () => toggle(x.id),
        },
        mark(x.id, x.name),
        h('span', { class: 'site-txt' }, h('b', { text: x.name }), note ? h('span', { text: note }) : null),
        h('span', { class: 'site-tick' }, icon(sel ? Check : Plus)));
      })));
}
// A site picked whose last search failed, said in one line (shown under the results head)
export function siteIssues(d) {
  const status = d.siteStatus || {}, failed = pickedSites(d).filter((id) => status[id]?.status === 'failed');
  return failed.length ? h('p', { class: 'note warn site-failed', title: failed.map((id) => status[id].note).filter(Boolean).join(' · ') || null,
    text: `${listOf(failed.map((id) => siteById(id).name))} couldn't be searched this time, so ${failed.length > 1 ? 'they are' : 'it is'} left out of the results.` }) : null;
}

const listOf = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);
// A site picked whose last search failed: its fares are left out of the results until it searches again
export { siteOf };
export const failedSites = (d) => connectorsPicked(d).filter((id) => d.siteStatus?.[id]?.status === 'failed');

// How to add a connector the traveller picked but doesn't have
export function connectHelp(ids, { reported = true } = {}) {
  const names = ids.map((id) => siteById(id).name);
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  return h('div', { class: 'connect' },
    h('p', { class: 'connect-head' }, icon(Plug), h('b', { text: reported ? `${list} ${ids.length > 1 ? 'aren\'t' : 'isn\'t'} connected in your Claude yet` : `Connect ${list} in your Claude` })),
    h('ol', {},
      h('li', { text: `In Claude, open Customize → Connectors, choose + Add and find ${names[0]}.` }),
      h('li', { text: `Choose Connect, and sign in to ${names[0]} if it asks.` }),
      h('li', { text: 'Come back here and tap Find flights again.' })),
    h('div', { class: 'acts' }, h('button', { class: 'ghost', onclick: () => app.openLink({ url: CONNECT_URL }).catch(() => {}) }, icon(ExternalLink), 'Open Connectors in Claude')));
}

// ---------------------------------------------------------------- the side by side
// Each site's cheapest fare per person, as bars, the cheapest marked; tapping a site narrows the list to its fares
export function siteCompare(list, { active, pick, currency = 'EUR' }) {
  // every site in the traveller's own currency (a rough rate, so its price on the site is kept in the tooltip)
  const cur = toEur(1, currency) != null ? currency : 'EUR', rate = toEur(1, cur), conv = (x) => (String(x.currency || 'EUR').toUpperCase() === cur ? dealPP(x) : dealPPeur(x) / rate);
  const by = new Map();
  for (const x of list) {
    const k = siteOf(x.source) || x.source;
    if (!by.has(k) || dealPPeur(x) < dealPPeur(by.get(k))) by.set(k, x);
  }
  if (by.size < 2) return null;
  const priced = (x) => toEur(1, x.currency) != null;     // a currency without a rate can't be compared: shown as it is, last
  const rows = [...by.entries()].sort((a, b) => (priced(a[1]) ? 0 : 1) - (priced(b[1]) ? 0 : 1) || dealPPeur(a[1]) - dealPPeur(b[1]));
  const eur = rows.filter(([, x]) => priced(x)), lo = eur.length ? conv(eur[0][1]) : 0, hi = eur.length ? Math.max(...eur.map(([, x]) => conv(x))) : 0;
  return h('section', { class: 'site-cmp', 'aria-label': 'Cheapest fare on each site' },
    h('p', { class: 'small', text: active ? 'Showing one site\'s fares. Tap it again for all.' : `Cheapest on each site, per person${[...by.values()].some((x) => String(x.currency || 'EUR').toUpperCase() !== cur && toEur(1, x.currency) != null) ? `, in ${cur} at a rough rate` : ''}. Tap one to see only its fares.` }),
    rows.map(([k, x], i) => {
      const site = siteById(k);
      const save = i === 0 && priced(x) && rows[1] && priced(rows[1][1]) ? conv(rows[1][1]) - lo : 0;
      return h('button', { class: `sc-row${i === 0 ? ' sc-win' : ''}${active === k ? ' sc-picked' : ''}`, 'aria-pressed': String(active === k), onclick: () => pick(k) },
        mark(site?.id, site?.name || k),
        h('span', { class: 'sc-who' }, h('b', {}, h('span', { class: 'sc-name', text: site?.name || k }), i === 0 && save > 0 ? h('span', { class: 'pill done' }, icon(TrendingDown), `${money(save, cur)} less`) : null),
          h('span', { class: 'small', text: [x.place, `${day(x.depart)} → ${day(x.return)}`, x.airline, priced(x) && String(x.currency || 'EUR').toUpperCase() !== cur ? `${money(barePP(x), x.currency)} on the site` : null].filter(Boolean).join(' · ') })),
        h('span', { class: 'sc-bar' }, h('i', { style: `--w:${!priced(x) || hi === lo ? 100 : Math.max(12, Math.round(100 - (60 * (conv(x) - lo)) / (hi - lo)))}%` })),
        h('b', { class: 'sc-price', title: priced(x) && x.currency !== cur ? `${money(barePP(x), x.currency)} on the site` : null, text: priced(x) ? money(conv(x), cur) : money(dealPP(x), x.currency) }));
    }));
}

// ---------------------------------------------------------------- the Book button
// Where a fare's Book button goes, and what it says: the site's own booking link (or its search for those dates, made
// on the server when the site gave none). A fare without a link books through Trip.com's search; url is then null.
export function bookOn(x) {
  if (x.recent) return { label: 'Check on Aviasales', url: x.link || null };
  const site = siteById(siteOf(x.source));
  const name = site && !site.own ? site.name : site?.own ? null : x.source;
  if (x.link) return { label: name ? `Book on ${name}` : 'Book', url: x.link };
  return { label: 'Book on Trip.com', url: null };
}

// ---------------------------------------------------------------- the message to Claude
// The exact-date sites get a few date pairs to search: the cheapest windows found so far, else ones spread over the dates
function datePairs(dr, windows, deals, cap = 11) {
  const seen = new Set(), out = [];
  const add = (a, b) => { const k = `${a}|${b}`; if (!seen.has(k) && a >= dr.from && b <= dr.until && out.length < cap + 3) { seen.add(k); out.push([a, b]); } };
  // a spread over every day the traveller could leave (all of them in a short window), the trip length stepping through
  // their range, so the price calendar fills across the window instead of under one or two days
  const lens = [...new Set([dr.maxNights, dr.minNights, Math.round((dr.minNights + dr.maxNights) / 2)])];   // every length is tried in turn; one that runs past the last day gives way to a shorter one
  const lastDay = Math.max(0, diffDays(dr.from, addDays(dr.until, -dr.minNights))), days = Math.min(cap, lastDay + 1);
  for (let i = 0; i < days; i++) { const a = addDays(dr.from, days === 1 ? 0 : Math.round((lastDay * i) / (days - 1))); const room = diffDays(a, dr.until), len = lens.slice(i % lens.length).concat(lens).find((n) => n <= room) ?? dr.minNights; add(a, addDays(a, len)); }
  // the cheapest windows and fares come next, but one that leaves on a day already in the list adds nothing the price
  // calendar needs: the next cheapest takes its place (unless the spread already has every possible day)
  const every = days === lastDay + 1;
  const next = (list, by) => { let n = 0; for (const x of list.slice().sort(by)) { if (n >= 2) break; if (every || !out.some(([a]) => a === x.depart)) { const before = out.length; add(x.depart, x.return); if (out.length > before) n++; } } };
  next(windows || [], (a, b) => a.perAdult - b.perAdult);
  next(deals || [], (a, b) => dealPPeur(a) - dealPPeur(b));
  return out;
}
// The departure range cut into up to four pieces, so a search that returns only its cheapest few fares still gives some from every part
function dateChunks(from, last) {
  const total = Math.max(0, diffDays(from, last)) + 1, n = Math.min(4, Math.ceil(total / 5)), size = Math.ceil(total / n);
  return Array.from({ length: n }, (_, i) => [addDays(from, i * size), addDays(from, Math.min(total - 1, (i + 1) * size - 1))]).filter(([a, b]) => a <= b);
}
// How a fare's lines are written, so a very short or overnight change can be pointed out on its card (hardChanges in flightline.js)
const EACH_FLIGHT = 'with a change, every flight on the way when it is shown, in 160 characters at most: "QR 70, 21:10 FRA → 06:00 DOH, QR 970, 08:30 DOH → 19:15 SGN (+1)"';
const ddmmyyyy = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

// currency: the traveller's (their budget's, else their home airport's country's), the same one all through the message
export function sitesMessage(dr, { countries, homes, nearby = [], stops, exact = null, currency = dr.budgetCurrency || 'EUR' }) {
  const ids = savedSites(dr).filter((id) => !siteById(id)?.own), names = ids.map((id) => siteById(id).name);   // the message for Claude, whoever asks for it
  const lastOut = addDays(dr.until, -dr.minNights);
  const stopTxt = stops == null ? '' : stops === 0 ? ', direct flights only' : ', at most one change each way';
  const nights = nightsWanted(dr.minNights, dr.maxNights);
  const lines = [
    `Find flight deals for my new trip in Got a Plan with my own flight-search connectors in Claude: ${names.join(', ')}. Use only these sites for the search${ownOn ? ' (Got a Plan\'s own search already runs in the planner)' : ''}.`,
    `The trip: return flights for ${plural(dr.adults, 'adult')}${(dr.children || []).length ? ` and ${plural(dr.children.length, 'child', 'children')} (${agesOf(dr.children)}; under 2 fly on a lap as infants)` : ''}, ${nights}, leaving ${dr.from} at the earliest and back by ${dr.until}${stopTxt}. Prices in ${currency} where the site lets me choose.`,
    `Nights count by the calendar, from the day the flight leaves to the day the flight home leaves (14 to 30 June is 16 nights), whatever time the flights leave or land. Keep only fares whose dates give ${nights}.`,
    (dr.children || []).length ? `Search with the children on every site, in the site's own way, and save each fare with adults ${dr.adults} and children ${dr.children.filter((a) => a >= 2).length} (the price is for all of them).` : null,
    `From: ${homes.join(', ')}.`,
    nearby.length ? `Also nearby, often cheaper on a long flight: ${nearby.join(', ')}. ${exact ? '' : 'Only after the date coverage below is done: '}search the cheapest dates from these too, and keep a fare from one when it beats the main airport.` : null,
    ...countries.map((c) => `To ${c.name} (country "${c.id}"): ${c.airports.join(', ')}. ${exact ? 'Search every one of these airports on that date pair' : 'Once the date coverage below is done, search each of these airports on the cheapest dates'}, the small ones too: low-cost airlines often fly cheapest to them.`),
    ...countries.filter((c) => c.openJaw?.length).map((c) => `${c.name} is spread out: ${exact ? '' : 'if you have room after the date coverage, '}also try flying into one airport and home from another (${c.openJaw.map(([a, b]) => `into ${a}, home from ${b}`).join('; ')}) with each site's multi-city or open-jaw search where it has one, and save such a fare with back_from.`),
  ];
  if (exact) {
    const [out, back] = exact[0];
    lines.push(`Search exactly these dates on every site: out ${out}, back ${back} (${diffDays(out, back)} nights), the traveller picked them on the planner's price calendar.`);
    if (ids.includes('kiwi')) lines.push(`Kiwi.com (search-flight): departureDate and departureDateTo ${ddmmyyyy(out)}, returnDate and returnDateTo ${ddmmyyyy(back)}, adults ${dr.adults}, currency ${currency}, sort price${stops == null ? '' : `, max_sector_stopovers ${stops}`}. price is for all travellers; link is bookingUrl.`);
  } else if (ids.includes('kiwi')) {
    const chunks = dateChunks(dr.from, lastOut);
    lines.push(`Kiwi.com (search-flight) searches date ranges and returns only its cheapest few fares, so search the leaving days in ${chunks.length > 1 ? `${chunks.length} parts` : 'one range'}: from the main departure airport to the first arrival airport, one search per part, with ${chunks.map(([a, b]) => `departureDate ${ddmmyyyy(a)} and departureDateTo ${ddmmyyyy(b)}`).join(' / ')}, nights_in_dst_from ${Math.max(0, dr.minNights - 1)}, nights_in_dst_to ${dr.maxNights}, adults ${dr.adults}, currency ${currency}, sort price${stops == null ? '' : `, max_sector_stopovers ${stops}`}. Kiwi.com counts nights from the landing, so a flight landing after midnight shows one night less; count by the dates as above. price is for all travellers; link is bookingUrl. For each other airport, one search over the whole range is enough.`);
  }
  const fixed = ids.filter((id) => id !== 'kiwi');
  if (fixed.length) {
    if (!exact) {
      lines.push(`${fixed.map((id) => siteById(id).name).join(', ')} search exact dates, these date pairs${ids.includes('kiwi') ? ', and the cheapest dates Kiwi.com finds' : ''}:`);
      for (const c of countries) lines.push(`- ${c.name}: ${c.pairs.map(([a, b]) => `${a} to ${b}`).join('; ')}`);
    }
    if (ids.includes('expedia')) lines.push(`Expedia (search_flights): origin and destination as airport codes, departure_date and return_date as YYYY-MM-DD, adult_count ${dr.adults}, filter_nearby_airport true, sort_type PRICE, client_device_info with device_type and agent_name, and query_text. The price is options[].price.total_price (all travellers, in its own currency, often USD: save it in that currency). Expedia gives no booking link: leave link out and Got a Plan adds one. An error that says no (additional) flights were found or all results were returned means no fares on that route, not a failure: go on with the next search.`);
    if (ids.includes('edreams')) lines.push(`eDreams (search_flights): origin and destination as 3-letter airport codes, departure_date and return_date as YYYY-MM-DD, adults ${dr.adults}, market a European locale such as en-GB or de-DE so prices come in EUR. Each fare is in itineraries[]: price total_booking_price (the regular price for all travellers, not the Prime price), the currency at the top, flights from departure_leg and return_leg, link clickout_url. Save the fares from the tool result itself; if a result holds only a count and no itineraries, treat that search as errored (if every search ends that way, report eDreams as failed with the note "no fares in the result").`);
    if (ids.includes('lastminute')) lines.push(`lastminute.com (search_flights): departure and arrival as airport codes, start_date and end_date as YYYY-MM-DD, adults ${dr.adults}, max_results 5. price_amount is in cents; the link is deeplink.`);
  }
  const kiwi = ids.includes('kiwi');
  lines.push(exact
    ? 'Search that one date pair on every arrival airport from the main departure airport first, then from the other departure airports. Save after each site (save_flight_deals) so nothing is lost; run the searches of a site one after another without stopping to talk.'
    : `DATE COVERAGE COMES FIRST, it is what the planner's price calendar needs: for each country, ${fixed.length ? `search every date pair above from the main departure airport to its first arrival airport on ${fixed.map((id) => siteById(id).name).join(', ')}` : ''}${fixed.length && kiwi ? ', and ' : ''}${kiwi ? 'search every Kiwi.com part from the main departure airport to its first arrival airport' : ''}, and save those fares with save_flight_deals right away (one call per site and country is fine). Only when all of those are saved, use what is left of the search budget below on the other arrival airports (the cheapest dates only), then the other departure airports. Never skip date pairs to search more airports. Run the searches one after another without stopping to talk or ask; if you must stop early, still save what you have and say in one line what is left.`);
  lines.push(
    ids.length > 1 ? `Search all ${ids.length} sites at the same time: start the searches of the different sites together in the same step instead of finishing one site before starting the next, and save each site's fares (and its status) as soon as that site has them, without waiting for the slowest.` : null,
    'If a search on a site returns an error, try it once more, then skip that search and go on. A site is failed only when none of its searches gave a result: after three searches in a row that still error after the retry (a no-flights answer is not an error), stop searching that site. A site that gave fares is "searched", with a note saying how many searches errored; one that errored on some searches and found no fares is "no_fares" with that note. One site failing never stops the others.',
    fixed.length && !exact ? `Keep to about ${countries.reduce((n, c) => n + c.pairs.length, 0) + 4} searches per exact-date site in all: the date pairs listed, then a few other airports with what is left. Many searches in one run make those sites time out or rate-limit.` : null,
    `Then save ${exact ? 'each country\'s cheapest fares from each site, up to 5 per site' : 'each country\'s fares from each site for the planner\'s price calendar: the cheapest fare for each day you can leave, up to 15 per site, so the calendar has a price under as many days as possible'}, with Got a Plan's save_flight_deals: source exactly ${names.map((n) => `"${n}"`).join(' / ')}, price the total for all travellers both ways, the fare's currency, the airline, out and back with flight numbers and times (${EACH_FLIGHT}), stops, bags the checked bags included per traveller (0 when only a cabin bag is included) and hours the longest journey time either way, when the site shows them, and link the site's booking link.`,
    dr.suitcase ? BAG_ASK : null,
    `Report each site (${ids.join(', ')}) once, in sites, on the last save call for that site, when all its searches for every country are done: searched (with a note if some searches errored), no_fares, not_connected if you don't have that connector, or failed with a short note, even with no fares. Save earlier fares without sites. Reporting a site is what tells the planner it is finished, so never report one before it is.`,
    'The planner shows the fares as cards, cheapest first, each with its Book button, and refreshes itself. Don\'t list the fares or compare them in the chat: one short line on the best deal is enough.',
  );
  return lines.filter(Boolean).join('\n');
}
// For travellers who bring a suitcase: what a fare has to say so the prices can be compared with it counted in
export const BAG_ASK = 'Each traveller brings a suitcase to check in: give bags for every fare you can (0 when only a cabin bag is included), and for a fare without a checked bag also bag_price, what adding one costs per traveller both ways, when the site or the airline states it. Never guess it: Got a Plan counts a rough amount in where it is missing.';
// Outside Claude: the same search asked of the assistant in its own way, naming no site and no connector
export function assistantMessage(dr, { countries, homes, nearby = [], stops, exact = null, currency = dr.budgetCurrency || 'EUR' }) {
  const stopTxt = stops == null ? '' : stops === 0 ? ', direct flights only' : ', at most one change each way';
  const nights = nightsWanted(dr.minNights, dr.maxNights);
  return [
    'Find flight deals for my new trip in Got a Plan with whatever flight search you have, and save the best fares with Got a Plan\'s save_flight_deals.',
    `The trip: return flights for ${plural(dr.adults, 'adult')}${(dr.children || []).length ? ` and ${plural(dr.children.length, 'child', 'children')} (${agesOf(dr.children)}; under 2 fly on a lap as infants)` : ''}, ${nights}, leaving ${dr.from} at the earliest and back by ${dr.until}${stopTxt}. Prices in ${currency} where you can choose.`,
    `Nights count by the calendar, from the day the flight leaves to the day the flight home leaves (14 to 30 June is 16 nights). Keep only fares whose dates give ${nights}.`,
    `From: ${homes.join(', ')}.`,
    nearby.length ? `Also nearby, often cheaper on a long flight: ${nearby.join(', ')}.` : null,
    ...countries.map((c) => `To ${c.name} (country "${c.id}"): ${c.airports.join(', ')}.`),
    exact ? `Search exactly these dates: out ${exact[0][0]}, back ${exact[0][1]} (${diffDays(exact[0][0], exact[0][1])} nights), the traveller picked them on the planner's price calendar.`
      : 'Spread the searches over the days I could leave, so the planner\'s price calendar has a price under several of them, then look closer at the cheapest dates.',
    `Save each country's fares (up to 15, the cheapest for each leaving day) with save_flight_deals: source the name of the site or airline the fare is from, price the total for all travellers both ways with adults ${dr.adults}${(dr.children || []).filter((a) => a >= 2).length ? ` and children ${dr.children.filter((a) => a >= 2).length}` : ''}, the fare's currency, the airline, out and back with flight numbers and times (${EACH_FLIGHT}), stops, and link the booking link when you have one. Leave sites out.`,
    dr.suitcase ? BAG_ASK : null,
    'If you have no way to search flights, say so in one line: the planner has a Trip.com search and can plan the trip without flights.',
    'The planner shows the fares as cards, cheapest first, and refreshes itself. Don\'t list the fares in the chat: one short line on the best deal is enough.',
  ].filter(Boolean).join('\n');
}
// How a message to the chat names the search: in Claude the traveller's flight-search connectors, elsewhere no one's
export const searchWith = (sites) => (inClaude() ? `the flight-search connectors I have in Claude (${sites})` : 'whatever flight search you have');
export const pairsFor = datePairs;
export { dateChunks };
