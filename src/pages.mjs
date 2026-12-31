// Public pages, for travellers and for the Claude directory listing: /help (setup, example prompts, tools),
// /privacy, /terms and /icon.svg. Who runs the server and how to reach them come from OPERATOR_NAME and SUPPORT_EMAIL,
// never from code; until they are set the pages say so plainly.
import { authConfig, publicUrl } from './auth.mjs';
import { anonConfig, REFRESH_TTL } from './oauth.mjs';
import { COUNTRY_COUNT, DESTS, REGIONS, MONTHS } from './discover.mjs';
import { placePicks, pickCountries, countryName, km } from './geo.mjs';
// Planning before signing up (src/oauth.mjs): on, the days unsaved plans are kept; off, null
const anonOf = (env) => anonConfig(env, authConfig(env));
import { VERSION, keepSpan } from './app.mjs';
import { flightProvider, ownSearchOn, amadeusOn } from './providers/index.mjs';
import { configured as recentOn } from './providers/travelpayouts.mjs';
import { linksOn as bookingLinksOn } from './hotels.mjs';
import { tourPartners } from './providers/activities.mjs';
import { PROGRAMMES, withKind } from './partners.mjs';
import { linksOn as transportLinksOn, trackedSites } from './transport.mjs';
import { keepDays, offsiteDays, offsiteOn } from './backup.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const EXAMPLE_PROMPTS = [
  'I\'m free from 1 to 24 March 2027 for about two weeks, flying from Frankfurt. Where is good then? Plan a new trip in Got a Plan.',
  'In Got a Plan, find flight deals for Vietnam, Sri Lanka and Mexico for my new trip and save the best ones.',
  'When is the best time to go to Japan, and what do flights cost in those months? Use Got a Plan.',
  'Plan the route for my Got a Plan trip between the flights and save it.',
  'Plan a trip in Got a Plan: Bangkok 2 nights, Khao Sok 2, Koh Lanta 4 and Ao Nang 3, for 2 adults from 14 November 2027, then open the planner.',
  'Find flights from Krabi to Bangkok for my Got a Plan trip and save the one I pick.',
  'Find local favourites for Koh Lanta from recent posts and save them to my Got a Plan trip.',
  'Delete my Got a Plan data.',
];

const OWN_SEARCH_TOOLS = new Set(['scan_flight_deals', 'search_flights']);
const TOOLS = [
  ['open_planner', 'Shows the start screen, or the planner for a saved trip', 'Reads'],
  ['plan_new_trip', `Shows the new-trip planner and saves your free dates, length, travellers, budget, airports, countries to compare, your wishes in your own words and a focus on part of a country; ranks ${COUNTRY_COUNT} countries by the weather then`, 'Writes / replaces'],
  ['save_new_trip_draft', 'Saves the same new-trip details without showing another planner, when one is already open', 'Writes / replaces'],
  ['scan_flight_deals', 'Looks up live airline fares to a country across your window, also comparing departure and arrival airports for one pair of dates; keeps the cheapest', 'Writes'],
  ['save_flight_deals', 'Keeps return fares your assistant found with any flight search, for one country', 'Writes / replaces'],
  ['add_booked_flight', 'Saves flights you booked yourself (read from a booking or filled in): a new trip from them, a trip fitted to them, or one leg, marked booked and in the calendar at their times', 'Writes / replaces'],
  ['start_trip_from_flight', 'Creates a trip from a saved fare: from landing to the flight home, with the fare on both flights', 'Writes'],
  ['start_trip_without_flights', 'Creates a trip with no flight or airport, for when you drive or arrange the way there yourself', 'Writes'],
  ['set_trip_fare', 'Moves a trip to another saved fare: its dates follow the flights, nights are added to or taken from the longest stays that are not booked', 'Changes'],
  ['create_trip', 'Saves a new multi-stop trip; dates and legs are worked out', 'Writes'],
  ['update_trip', 'Changes a trip: name, start, travellers, home airport or route', 'Changes'],
  ['show_answer', 'Shows your assistant\'s answer inside the planner, next to the question you asked there', 'Writes / replaces'],
  ['delete_trip', 'Deletes one trip', 'Deletes'],
  ['list_trips', 'Lists your saved trips', 'Reads'],
  ['set_nights', 'Changes the nights at one stop; later dates move with it, or the next stop gives or takes the nights', 'Writes / replaces'],
  ['choose_flight', 'Saves the flight you picked for a leg, from any flight search', 'Writes / replaces'],
  ['clear_flight', 'Removes the flight saved for a leg', 'Deletes'],
  ['find_transport', 'Finds where to book a ferry, bus or train between two stops on the leg\'s day: 12Go in Asia, Omio in Europe, Ferryhopper for Mediterranean ferries and Rome2Rio (with Got a Plan\'s partner ID when set up)', 'Reads'],
  ['save_transport_options / choose_transport', 'Saves the ways to make a ferry or road leg, with usual times and prices, and the one you picked', 'Writes / replaces'],
  ['mark_leg', 'Marks a flight, ferry or drive as booked, with an optional note', 'Writes / replaces'],
  ['search_flights', 'Searches airline fares; daily limit per person', 'Reads'],
  ['flight_link', 'Makes a link to compare and book a flight on Trip.com, for the adults, children and infants travelling (with Got a Plan\'s partner ID when set up)', 'Reads'],
  ['hotel_link', 'Makes a Booking.com search for each stop\'s place and dates, to compare and book hotels (with Got a Plan\'s partner ID when set up)', 'Reads'],
  ['set_hotel_prefs', 'Saves what matters in a hotel for a trip (price level, cleanliness, location, breakfast, pool and more), which filters each stop\'s Booking.com search', 'Writes / replaces'],
  ['save_stay_options', 'Saves a few hotels found for a stop, shown in the planner as cards to compare and choose from', 'Writes / replaces'],
  ['choose_stay / clear_stay', 'Saves or removes the hotel picked for a stop, from any hotel search', 'Writes / replaces / deletes'],
  ['find_airports', 'Finds airports by city, name or code, or all airports within a distance of a point; works without signing in', 'Reads'],
  ['find_esim', 'Finds eSIM data plans (Airalo, Saily) for the countries of a trip outside your own roaming area (with Got a Plan\'s partner ID)', 'Reads'],
  ['find_activities', 'Gives links to search tours, activities and tickets at a place or trip stop on GetYourGuide and Klook (and Viator and Tripadvisor where set up)', 'Reads'],
  ['save_local_picks', 'Saves local favourites for a place, each with its source link', 'Writes / replaces'],
  ['get_local_picks', 'Returns the local favourites saved for a place', 'Reads'],
  ['calendar_link', 'Gives a link that adds a trip to Apple Calendar, Google Calendar or any calendar app, and follows later changes, plus the same trip as a page to share or print; can be renewed or switched off', 'Writes / replaces'],
  ['delete_my_data', 'Deletes everything you saved in Got a Plan', 'Deletes'],
];

const CSS = `
:root{--bg:#f4efe3;--fg:#14392c;--muted:#4a5f55;--line:#d9d1bd;--accent:#14392c;--gold:#c8a24c;--card:#fbf8f0;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#0d2a20;--fg:#f4efe3;--muted:#b9c4bb;--line:#1f4a3b;--accent:#e3c677;--gold:#e3c677;--card:#12362a;color-scheme:dark}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:46rem;margin:0 auto;padding:2.5rem max(16px,env(safe-area-inset-right)) 4rem max(16px,env(safe-area-inset-left))}
header{display:flex;gap:1rem;align-items:center;margin-bottom:1.5rem}header img{width:56px;height:56px}
h1{font-size:1.9rem;line-height:1.2;margin:0;text-wrap:balance;font-weight:600;letter-spacing:-.02em}.brand a{color:inherit;text-decoration:none}.brand{font-weight:600;letter-spacing:-.02em;font-size:1rem;line-height:1.2;margin-bottom:.25rem}.brand b{color:var(--gold);font-weight:inherit}h2{font-size:1.15rem;margin:2.2rem 0 .6rem}h3{font-size:1rem;margin:1.4rem 0 .2rem}h3+p{margin-top:0}
p,li{max-width:65ch}.muted{color:var(--muted)}a{color:var(--accent)}
code,.url{font:0.92em ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--card);border:1px solid var(--line);border-radius:6px;padding:.1em .4em;overflow-wrap:anywhere}
.prompts li{border-left:3px solid var(--line);padding:.1rem 0 .1rem .9rem;margin:.9rem 0;list-style:none;quotes:"“" "”"}.prompts li::before{content:open-quote}.prompts li::after{content:close-quote}.prompts{padding:0}
.table{overflow-x:auto;border:1px solid var(--line);border-radius:10px;background:var(--card)}
table{border-collapse:collapse;width:100%;font-size:.95rem}th,td{text-align:left;padding:.55rem .8rem;border-bottom:1px solid var(--line);vertical-align:top}tr:last-child td{border-bottom:0}
th{font-size:.8rem;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}footer{margin-top:3rem;font-size:.9rem}
.dev{margin:2.2rem 0 0}.dev summary{cursor:pointer;font-weight:600;min-height:44px;line-height:44px}.dev summary:active{opacity:.7}.dev h2{margin-top:.6rem}
.pairs table{table-layout:fixed}.pairs th:first-child{width:42%}.pairs td{overflow-wrap:break-word}
.tools code{overflow-wrap:normal}
@media (max-width:40rem){.tools thead{display:none}.tools tr,.tools td{display:block}.tools tr{padding:.55rem .8rem;border-bottom:1px solid var(--line)}.tools tr:last-child{border-bottom:0}.tools td{border:0;padding:.1rem 0}.tools td:last-child{color:var(--muted);font-size:.85rem}.tools td:last-child::before{content:"Data: "}}
.cta{display:inline-block;background:var(--accent);color:var(--bg);font-weight:600;text-decoration:none;padding:.8rem 1.4rem;border-radius:999px;min-height:44px}.cta:active{opacity:.85}
.actions{display:flex;flex-wrap:wrap;gap:1rem;align-items:center;margin:1.2rem 0 .4rem}
a:focus-visible{outline:3px solid var(--gold);outline-offset:3px;border-radius:4px}.cta:focus-visible{border-radius:999px}
.save label{display:block;font-weight:600;margin:1.2rem 0 .3rem}.save input{display:block;width:100%;max-width:24rem;min-height:48px;padding:.6rem .8rem;font:inherit;font-size:1.05rem;color:var(--fg);background:var(--card);border:1px solid var(--line);border-radius:10px}
.save input:focus-visible,.save button:focus-visible{outline:3px solid var(--gold);outline-offset:2px}.save input.code{max-width:12rem;font-size:1.5rem;letter-spacing:.3em;text-align:center;font-variant-numeric:tabular-nums}
.save button{font:inherit;cursor:pointer;border:0}.save button.link:active{opacity:.7}.save button.link{background:none;color:var(--accent);text-decoration:underline;padding:.6rem 0;min-height:44px}.save .from{border-left:3px solid var(--gold);padding-left:.8rem;max-width:24rem;margin:1rem 0}.save .warn{margin:1rem 0;background:var(--card);border:1px solid var(--gold);border-radius:10px;padding:.6rem .9rem;max-width:24rem}
.save .or{margin:.2rem 0 0}.save .google{background:var(--card);color:var(--fg);border:1px solid var(--line)}
.duo{display:block;max-width:100%;height:auto;border-radius:16px;margin:1.6rem 0 0}
.months{display:grid;grid-template-columns:repeat(6,1fr);gap:6px;list-style:none;padding:0;margin:.8rem 0}@media (min-width:40rem){.months{grid-template-columns:repeat(12,1fr)}}
.months li{display:flex;flex-direction:column;align-items:center;gap:.1rem;padding:.45rem .2rem;border:1px solid var(--line);border-radius:8px;font-size:.8rem;line-height:1.25;text-align:center}
.months b{font-weight:600}.months .G{background:var(--accent);border-color:var(--accent);color:var(--bg)}.months .o{background:var(--card);border-color:var(--gold)}.months .x{color:var(--muted);border-style:dashed}
.place{margin:1.6rem 0 0}.place h3{margin:0}.place p{margin:.15rem 0 .3rem}.place ul{margin:.2rem 0 0;padding-left:1.2rem}
.countries{display:flex;flex-wrap:wrap;gap:0 1.2rem;list-style:none;padding:0;margin:.4rem 0}.countries a{display:inline-block;padding:.3rem 0;min-height:44px;line-height:2.2}`;

// path: the page's own address on the site. With it the page says which address is the real one (canonical) and gives
// a title, text and picture for the preview shown when someone shares the link.
export function page(title, body, env, { description, path, tab = title, head = '' } = {}) {
  const base = publicUrl(env);
  if (!tab.includes('Got a Plan')) tab = `${tab} · Got a Plan`;
  const share = path == null ? '' : `<link rel="canonical" href="${esc(base + path)}"><meta property="og:type" content="website"><meta property="og:site_name" content="Got a Plan"><meta property="og:title" content="${esc(tab)}"><meta property="og:url" content="${esc(base + path)}">${description ? `<meta property="og:description" content="${esc(description)}">` : ''}<meta property="og:image" content="${esc(base)}/pip-and-wren.jpg"><meta name="twitter:card" content="summary_large_image">`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(tab)}</title>${description ? `<meta name="description" content="${esc(description)}">` : ''}${share}<link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><meta name="theme-color" content="#f4efe3" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#0d2a20" media="(prefers-color-scheme: dark)"><style>${CSS}</style>${head}</head><body><main>
<header><picture><source media="(prefers-color-scheme: dark)" srcset="/icon.svg"><img src="/icon-dark.svg" alt=""></picture><div><div class="brand"><a href="${esc(base)}/">got <b>a</b> plan</a></div><h1>${esc(title)}</h1></div></header>
${body}
<footer class="muted"><a href="${esc(base)}/add">Add to Claude</a> · <a href="${esc(base)}/ai-trip-planner">AI trip planner</a> · <a href="${esc(base)}/multi-stop-trip">Multi-stop trips</a> · <a href="${esc(base)}/road-trip">Road trips</a> · <a href="${esc(base)}/plan">Trip ideas by country</a> · <a href="${esc(base)}/travel-connectors">Travel connectors</a> · <a href="${esc(base)}/help">Help</a> · <a href="${esc(base)}/privacy">Privacy</a> · <a href="${esc(base)}/terms">Terms</a> · ${env.OPERATOR_ADDRESS ? `<a href="${esc(base)}/impressum">Impressum</a> · ` : ''}Got a Plan ${esc(VERSION)}</footer>
</main></body></html>`;
}

// What an address with nothing behind it shows, with status 404 (src/server.mjs). why: a sentence of its own, such as
// what may have happened to a share link; never text from the request.
export function notFoundPage(env = process.env, why = '') {
  const base = publicUrl(env);
  return page('This page does not exist', `
<p>${esc(why || 'There is nothing at this address. It may have been mistyped, or the page has moved.')}</p>
<div class="actions"><a class="cta" href="${esc(base)}/">Home</a><a href="${esc(base)}/plan">Trip ideas by country</a></div>`, env, { head: '<meta name="robots" content="noindex">' });
}

// Got a Plan's own sign-in page, opened from "Save to an account" in the planner or from the link save_to_account
// gives (src/server.mjs, /save/<token>). The email and the emailed code are entered here, in the traveller's browser,
// and nowhere inside an AI app. step: email, code, join (the account has trips: add this chat?), done, stopped (the
// traveller said no) or gone (a link that is used up, expired or unknown).
export function savePage(env, { step, email = '', err = '', trips = null, chats = 0, plans = false, planned = [], theirs = [], minutes = 15, google = '', via = '', action = '', join = '' } = {}) {
  // Named, so a link from someone else shows trips the reader never planned; and said plainly on both steps
  const from = `<p class="from">${planned.length ? `Saving from your chat: <b>${planned.map(esc).join(', ')}</b>. ` : ''}Only go on if you opened this page yourself from your own chat. Whoever made this link gets your account's trips in their chat.</p>`;
  const warn = err ? `<p class="warn" role="alert">${esc(err)}</p>` : '';
  const g = google ? `<p class="actions"><a class="cta google" href="/save/${esc(google)}">Continue with Google</a></p><p class="muted or">or use your email</p>` : '';
  const body = step === 'gone' ? `${warn}<p>This link has ended: it works for ${minutes} minutes, until the trips are saved. Go back to your chat and choose <b>Save to an account</b> in the Got a Plan planner again, or ask your assistant to save your Got a Plan trips.</p>`
    : step === 'stopped' ? '<p><b>Nothing was added.</b> Your account and its trips are as they were, and this link has ended. You can close this page.</p><p>If you did ask for the link in your own chat, choose <b>Save to an account</b> in the Got a Plan planner there again.</p>'
    : step === 'join' ? `<form class="save" method="post" action="${esc(action)}" autocomplete="off"><p>${trips ? `Your account already has <b>${trips} trip${trips === 1 ? '' : 's'}</b>${theirs.length ? `: ${theirs.map(esc).join(', ')}${trips > theirs.length ? ' and more' : ''}` : ''}.` : plans ? 'Your account already has plans saved in Got a Plan.' : ''}${chats ? ` ${chats === 1 ? 'One chat is' : `${chats} chats are`} connected to your account already.` : ''}</p>
<p class="from">If you go on, the chat this link came from ${planned.length ? `(with <b>${planned.map(esc).join(', ')}</b>) ` : ''}can see and change everything in your account, including trips you plan later, for as long as it stays connected. Go on only if you asked for this link in your own chat just now. If someone sent it to you, choose No.</p>
<input type="hidden" name="join" value="${esc(join)}"><p class="actions"><button class="cta" type="submit" name="yes" value="1">Yes, add this chat</button> <button class="link" type="submit" name="stop" value="1">No, don't add it</button></p></form>`
    : step === 'done' ? `<p><b>Saved.</b> ${trips != null ? `Your account has ${trips} trip${trips === 1 ? '' : 's'}. ` : ''}Your plans are kept for good${email ? `, under the account for ${esc(email)}` : via === 'google' ? ', under your Google account' : ''}.</p><p>You can close this page and go back to your chat. The planner there shows your trips as saved, and they open in any AI app where you connect Got a Plan and sign in ${via === 'google' ? 'with Google' : 'with the same email'}.</p>`
      : step === 'code' ? `<form class="save" method="post" autocomplete="off"><p>We sent a six-digit code to <b>${esc(email)}</b>. It works for 10 minutes.</p>${warn}${from}
<input type="hidden" name="email" value="${esc(email)}"><label for="code">Code</label><input class="code" id="code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required autofocus>
<p class="actions"><button class="cta" type="submit">Save my trips</button></p></form>
<form class="save" method="post"><input type="hidden" name="email" value="${esc(email)}"><button class="link" type="submit">Send a new code</button> · <a href="">Use another email</a></form>`
        : `<form class="save" method="post"><p>Keep what you planned in your chat, and open it in any AI app where you use Got a Plan. ${google ? 'Continue with Google, or enter your email and we\'ll send you a code' : 'Enter your email and we\'ll send you a code'}; no password needed.</p>${warn}${from}${g}
<label for="email">Email</label><input id="email" name="email" type="email" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" maxlength="254" value="${esc(email)}" placeholder="you@example.com" required autofocus>
<p class="actions"><button class="cta" type="submit">Send code</button></p>
<p class="muted">Have an account already? The same email${google ? ' or Google account' : ''} signs you in, and what you planned joins it. Got a Plan doesn't keep your email address: our sign-in service, WorkOS, does (<a href="/privacy">privacy</a>).</p></form>`;
  return page(step === 'done' ? 'Saved to your account' : step === 'join' ? 'Add this chat to your account?' : step === 'stopped' ? 'Nothing was added' : 'Save your trips', body, env);
}

// The Flights section of /help: Got a Plan's own fare search when it is on (AMADEUS_FLIGHTS), else the traveller's flight sites
const ownFlights = (env, live) => `<p>${recentOn(env) ? '<b>Recent prices</b> come from Aviasales: the cheapest fares its travellers found in the last days, low-cost airlines included. They are a guide, not live: check the price on Aviasales before booking. ' : ''}${live ? `${recentOn(env) ? '<b>Live airline fares</b> come from' : 'Fare search uses'} an airline-fare service, which covers a set of mostly full-service airlines and links to their own sites. Many regional low-cost airlines are not included.` : 'This server shows demo fares, not real prices.'} ${live && recentOn(env) ? ' Each flight search shows both quotes side by side, the airline fare and the Aviasales price, and says which is cheaper.' : ''} Searches can be narrowed to direct flights or a number of changes, departure and arrival times, airlines, fares with a checked bag, a longest flight time or a highest price, and can try the days around a date to find the cheapest day. Your assistant can also search with other flight tools you have connected, and save the flight you pick to your trip. Booking always happens on the airline's or booking site.</p>`;
const SITES_FLIGHTS = '<p>Flight prices come from your assistant\'s own flight search: on the Flights step you ask for fares, your assistant searches for your dates and airports, and the planner shows the fares it saves, cheapest first. It can also search for a single flight of a trip and save the one you pick. In Claude you can tap the flight-search sites you have connected there, and the planner shows each site\'s best fare side by side. If your assistant has no flight search, the Flights step opens a Trip.com search for your dates, or plans the trip without flights. Booking always happens on the airline\'s or booking site.</p>';

// The sites whose links carry Got a Plan's partner ID, for the disclosures on /privacy and /terms
function partners(env) {
  const tracked = trackedSites(env);
  return [
    ...(env.TRAVELPAYOUTS_MARKER ? ['Trip.com'] : []),
    ...(env.TRAVELPAYOUTS_MARKER ? ['GetYourGuide', 'Klook'] : []),
    ...(env.TRAVELPAYOUTS_MARKER && tourPartners(env).has('viator') ? ['Viator'] : []),
    ...(env.TRAVELPAYOUTS_MARKER && tourPartners(env).has('tripadvisor') ? ['Tripadvisor Experiences'] : []),
    ...withKind('hotel', env).map((k) => PROGRAMMES[k].name),
    ...(env.TRAVELPAYOUTS_MARKER ? ['Airalo', 'Saily'] : []),
    ...(bookingLinksOn(env) ? ['Booking.com'] : []),
    ...(tracked.has('12go') ? ['12Go'] : []),
    ...(tracked.has('omio') ? ['Omio'] : []),
  ];
}
const hotelAlso = (env) => withKind('hotel', env).length > 0;
const hotelAlsoNames = (env) => withKind('hotel', env).map((k) => PROGRAMMES[k].name);
const listOf = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] || '');

// Until OPERATOR_NAME and SUPPORT_EMAIL are set, bracketed placeholders show where they go
const contact = (env) => (env.SUPPORT_EMAIL ? `<a href="mailto:${esc(env.SUPPORT_EMAIL)}">${esc(env.SUPPORT_EMAIL)}</a>` : '[support email]');
const operator = (env) => (env.OPERATOR_NAME ? esc(env.OPERATOR_NAME) : '[operator name]');

// Impressum (legal notice): name, a street address where official letters can be delivered (not a PO box), and an email.
// The lines of OPERATOR_ADDRESS are separated by "|" or a new line.
const addressLines = (env) => env.OPERATOR_ADDRESS.split(/\s*[|\n]\s*/).map(esc).join('<br>');

export function impressumPage(env = process.env) {
  return page('Impressum', `
<h2>Angaben gemäß § 5 DDG</h2>
<p>${operator(env)}${env.OPERATOR_ADDRESS ? `<br>${addressLines(env)}` : ''}</p>
<h2>Kontakt</h2>
<p>E-Mail: ${contact(env)}</p>
<h2>Legal notice</h2>
<p>Got a Plan is run by ${operator(env)}, reachable ${env.OPERATOR_ADDRESS ? 'by post at the address above and ' : ''}by email at ${contact(env)}.</p>`, env, { path: '/impressum', description: 'Impressum: who runs Got a Plan and how to reach them.' });
}

// Anthropic's custom connector install link; null when the address would hold a secret
export function addToClaudeUrl(env = process.env) {
  if (!(authConfig(env) || !env.MCP_SECRET)) return null;
  return `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=${encodeURIComponent('Got a Plan Trip Planner')}&connectorUrl=${encodeURIComponent(`${publicUrl(env)}/mcp`)}`;
}

// Got a Plan's listing in Claude's connector directory, live since 18 Dec 2026. Only the hosted Got a Plan is listed,
// so a server at any other address keeps the custom connector link above.
export const DIRECTORY_URL = 'https://claude.ai/directory/got-a-plan';
// How to connect Got a Plan in OpenJarvis (the settings file, the skill), kept with the skill it installs
export const OPENJARVIS_GUIDE = 'https://github.com/Nemphis7/pinroute-app/tree/main/listing/openjarvis';
export function directoryUrl(env = process.env) {
  try { return new URL(publicUrl(env)).hostname === 'gotaplan.app' ? DIRECTORY_URL : null; } catch { return null; }
}
// Got a Plan's claimed connector page on Glama (claimed 18 Dec 2026), for the server at gotaplan.app only. The remote
// MCP server list on GitHub takes only servers whose own website links to their Glama page, so /add and
// /travel-connectors carry this link.
export const GLAMA_URL = 'https://glama.ai/mcp/connectors/io.github.Nemphis7/got-a-plan';
const alsoListed = (env) => directoryUrl(env) ? `<p class="muted">Got a Plan is also listed on <a href="${GLAMA_URL}">Glama</a>, where you can see its tools and their quality score.</p>\n` : '';
// Where "Add to Claude" (/go/add) leads: the directory listing, else the custom connector link, else null
export const addTarget = (env = process.env) => directoryUrl(env) || addToClaudeUrl(env);

// Where "Start your first trip" leads: a new Claude chat with a first sentence already typed. It names no place, date
// or airport, so it fits any traveller; Claude asks for those.
export const START_PROMPT = 'Plan a new trip with Got a Plan. Ask me when I am free and where I would like to go.';
export const startChatUrl = () => `https://claude.ai/new?q=${encodeURIComponent(START_PROMPT)}`;

// Google Search Console's proof that the site is ours (URL prefix property https://gotaplan.app, HTML tag method), so
// the sitemap can be sent in. Google checks it again from time to time: keep it on the home page, exactly as given.
export const GOOGLE_SITE_VERIFICATION = '<meta name="google-site-verification" content="XbQPBSHvy-9mxQfqouTP3q9IX8-ecrxHC18G2kk2U7M" />';

export function welcomePage(env = process.env) {
  const base = publicUrl(env);
  const target = addTarget(env);
  const cta = target ? `${base}/go/add` : `${base}/add`;   // /go/add counts the tap, then goes on to Claude
  return page('Plan your trip inside your AI chat', `
<p>Got a Plan is an AI trip planner. Tell your AI assistant where or when you want to travel, and a planner opens right in the conversation, with the map, your route, flights, hotels and days. Planning inside your chat, all in one place. It works in Claude today.</p>
<div class="actions"><a class="cta" href="${esc(cta)}"${target ? ' rel="nofollow"' : ''}>Add to Claude</a><a href="${esc(base)}/go/start" rel="nofollow">Start your first trip</a><a href="${esc(base)}/ai-trip-planner">How it works</a></div>
<p class="muted">${directoryUrl(env) ? 'Opens Got a Plan in Claude\'s connector directory; choose Connect there.' : target ? 'Opens Claude with the name and address filled in; you confirm there.' : 'Three short steps in Claude.'}${anonOf(env) ? ' Free, no sign-up.' : ''} Added it? “Start your first trip” opens a new Claude chat with the first sentence already typed. On a phone, add it once on a computer; it then shows up in the Claude app.</p>
<img class="duo" src="/pip-and-wren.jpg" width="660" height="440" alt="Pip and Wren, two small travellers: Pip in a ranger hat and green jacket, Wren with red hair, glasses and a camera" loading="lazy">
<h2>What you get</h2>
<ul>
<li><b>A route you can see.</b> Must-see places on a real map, nights that add up, and the ferry, train or flight between stops.</li>
<li><b>Your own words are enough.</b> Say “two weeks in Japan in April” and the planner opens at the first step still open. Plans cover ${COUNTRY_COUNT} countries.</li>
<li><b>It never books or takes payment.</b> You book on the airline's or booking site.</li>
</ul>
<h2>Try saying</h2>
<ul class="prompts">${[0, 4, 2].map((i) => `<li>${esc(EXAMPLE_PROMPTS[i])}</li>`).join('')}</ul>
<p class="muted"><a href="${esc(base)}/plan">Trip ideas by country</a></p>
${env.SUPPORT_EMAIL ? `<p class="muted">Questions: ${contact(env)}.</p>` : ''}`, env, { path: '/', description: 'Got a Plan is an AI trip planner that works inside your chat: map, route, flights, hotels and days in one place. Available in Claude today.', head: GOOGLE_SITE_VERIFICATION });
}

export function addPage(env = process.env) {
  const auth = authConfig(env);
  const base = publicUrl(env);
  const address = auth || !env.MCP_SECRET ? `${base}/mcp` : `${base}/mcp/<the secret you were given>`;
  const oneTap = addToClaudeUrl(env);
  const listed = directoryUrl(env);
  const buttons = `<div class="actions"><a class="cta" href="${esc(base)}/go/add" rel="nofollow">Add to Claude</a><a href="${esc(base)}/go/start" rel="nofollow">Start your first trip</a></div>`;
  return page('Add Got a Plan to Claude', `
<p>Got a Plan is an AI trip planner that works inside Claude: tell Claude where or when you want to travel, and it opens a planner with the map, route, flights, hotels and days. It takes about a minute to add, and you need a Claude account.</p>
${listed ? `${buttons}
<p class="muted">Got a Plan is in Claude's connector directory. The button opens its listing, where you choose <b>Connect</b>; you can also search for <b>Got a Plan</b> in the directory inside Claude.</p>` : oneTap ? `${buttons}
<p class="muted">One tap: Claude opens with the name and address filled in, and you confirm. If that window does not open, for example in a phone app, follow the three steps.</p>` : ''}
<h2>${listed ? 'Or add it by its address' : oneTap ? 'Or in three steps' : 'In three steps'}</h2>
${listed ? '<p>This works too.</p>\n' : ''}<ol>
<li>In Claude, open <b>Customize → Connectors</b>, choose <b>+ Add</b> and then <b>Add custom connector</b>. (On a Team or Enterprise plan, an owner adds it under Organization settings → Connectors first.)</li>
<li>Name it <b>Got a Plan Trip Planner</b> and enter this address: <span class="url">${esc(address)}</span></li>
<li>${anonOf(env) ? 'Choose <b>Connect</b>. There is no sign-up: the window closes by itself.' : auth ? 'Sign in when Claude asks.' : 'Choose Connect.'} Then write what you have in mind, for example <i>I want to go on a trip to Japan in April</i>.</li>
</ol>
<p class="muted">It works in Claude on the web, in the desktop app and in the iOS and Android apps. Add it once on claude.ai and it shows up in the apps too.</p>
<p class="muted">Added it? <a href="${esc(base)}/go/start" rel="nofollow">Start your first trip</a> opens a new Claude chat with the first sentence already typed.</p>
<h2>What to know</h2>
<ul>
<li><b>It never books or takes payment.</b> It links to the airline's or booking site, where you book. ${partners(env).length ? " Some of those links carry Got a Plan's partner ID, and are marked as such." : ''}</li>
<li><b>Plans cover ${COUNTRY_COUNT} countries</b>, from the days you are free or from a country you choose.</li>
<li><b>Your data:</b> Got a Plan stores what you plan (trips, your new-trip draft and picks) under a random id, with no name or email. Ask Claude to <i>delete my Got a Plan data</i> at any time. See the <a href="${esc(base)}/privacy">privacy policy</a>.</li>
</ul>
<h2>Other assistants</h2>
<p>Got a Plan is tested in Claude, ChatGPT and Grok. Other assistants that accept custom MCP connectors may work with the same address, but we have not tested them.</p>
<p>More on what it does, with example prompts: <a href="${esc(base)}/help">Help</a>. Questions: ${contact(env)}.</p>
${alsoListed(env)}`, env, { path: '/add', description: `Add the Got a Plan AI trip planner to Claude in about a minute${listed ? ' from Claude\'s connector directory' : ': three short steps'}${anonOf(env) ? ', free, no sign-up' : ''}.` });
}

// Plain pages that answer what people ask an assistant or a search engine. Each says only what the planner does today.
const READ_ON = (base, skip) => `<h2>Read on</h2><ul>${[['/ai-trip-planner', 'What an AI trip planner inside your chat does'], ['/multi-stop-trip', 'How to plan a multi-stop trip with AI'], ['/road-trip', 'How to plan a road trip with AI'], ['/travel-connectors', 'Travel connectors for Claude: what each one does'], ['/add', 'Add Got a Plan to Claude']].filter(([p]) => p !== skip).map(([p, t]) => `<li><a href="${esc(base)}${esc(p)}">${esc(t)}</a></li>`).join('')}</ul>`;

export function aiPlannerPage(env = process.env) {
  const base = publicUrl(env);
  return page('An AI trip planner inside your chat', `
<p>Got a Plan is an AI trip planner that works inside the chat with your AI assistant. You say what you have in mind, the assistant does the thinking, and a planner opens in the conversation to hold the trip: a real map, the route with the nights at each stop, the flights, the ways between stops, hotels and the days. It works in Claude today.</p>
<h2>What is different from asking an AI for an itinerary</h2>
<p>An AI assistant can write a good itinerary, but the answer is a wall of text that scrolls away, and changing one thing means asking again. With Got a Plan the trip is kept as a plan you can see and change:</p>
<ul>
<li><b>It is on a map.</b> Must-see places and your stops show on a real map, so you see how far apart things are before you decide.</li>
<li><b>The numbers add up.</b> Nights per stop fit between your flights. Move a night or a date and the rest follows.</li>
<li><b>It stays.</b> The trip is saved, so you can come back tomorrow, on your phone or computer, and carry on.</li>
<li><b>You stay in the chat.</b> Ask a question next to the plan and the answer lands in the planner.</li>
</ul>
<h2>How planning goes</h2>
<ol>
<li><b>Your own words, dates and country.</b> Say what you have in mind; what you said in the chat is filled in. Start from the days you are free or from where you want to go. If you only know when, Got a Plan ranks ${COUNTRY_COUNT} countries by the weather in those months, the flight time and your budget.</li>
<li><b>How you get there and around.</b> By plane, with fares from the flight search sites you have connected to your assistant side by side, by train, or <a href="${esc(base)}/road-trip">in your own or a rental car</a>.</li>
<li><b>Must-sees on the map.</b> Tap the places you want to keep, and say whether you would rather stay in one place or travel around.</li>
<li><b>Route and nights.</b> The route is built from what you kept, with two or three options to compare when the trip travels around.</li>
<li><b>Between stops.</b> The flight, ferry, train, bus or drive for each leg, and where to book it.</li>
<li><b>Where to stay.</b> What you want to see comes first, then the area that suits it, then a hotel search there with your dates and wishes.</li>
<li><b>The days, then food.</b> What you kept, arranged day by day and as full or as easy as you like, and places to eat last.</li>
</ol>
<p>One list shows what is still to settle, the most urgent first.</p>
<h2>Common questions</h2>
<h3>Is it free?</h3>
<p>Yes. Got a Plan is free${anonOf(env) ? ' and needs no sign-up' : ''}. The thinking is done by your own AI assistant, on your own plan with it.</p>
<h3>Does it book anything?</h3>
<p>No. Got a Plan never books or takes payment. It links to the airline's or booking site, where you book yourself.${partners(env).length ? ' Some of those links carry Got a Plan\'s partner ID and are marked as such; the price you pay is the same.' : ''}</p>
<h3>Which AI assistants does it work with?</h3>
<p>It is built for and tested in Claude, on the web, in the desktop app and in the iOS and Android apps, and tested in ChatGPT and Grok. Other assistants that accept custom MCP connectors may work with the same address, but we have not tested them.</p>
<h3>Which countries does it cover?</h3>
<p>Plans cover ${COUNTRY_COUNT} countries, with must-see places, the best months to go and the usual ways between stops. <a href="${esc(base)}/plan">Trip ideas by country</a></p>
<h3>What does it keep about me?</h3>
<p>What you plan: your trips, your new-trip draft and your picks. What exactly, why and how to delete it is in the <a href="${esc(base)}/privacy">privacy policy</a>. Ask Claude to <i>delete my Got a Plan data</i> at any time.</p>
<div class="actions"><a class="cta" href="${esc(base)}/add">Add to Claude</a></div>
${READ_ON(base, '/ai-trip-planner')}`, env, { path: '/ai-trip-planner', description: 'What an AI trip planner inside your chat does: a map, route, flights, hotels and days kept as one plan while your AI assistant does the thinking.' });
}

export function multiStopPage(env = process.env) {
  const base = publicUrl(env);
  return page('How to plan a multi-stop trip with AI', `
<p>A trip with several stops is mostly a puzzle of order and nights: which places, in which order, how long at each, and how to get from one to the next without losing a day. An AI assistant is good at this puzzle if you give it the fixed points first. This is the order that works, with or without Got a Plan.</p>
<h2>1. Fix what cannot move</h2>
<p>Tell the assistant your dates, where you land and where you fly home from. If the flights are not booked yet, say which days you are free and how many nights you want. Everything else is fitted between these.</p>
<h2>2. Pick the places before the route</h2>
<p>Ask for the must-see places in the country and look at them on a map. Keep the ones you care about. A route built from places you chose is better than a standard loop, and the map shows at once which ones are too far off to be worth it.</p>
<h2>3. Let the order follow the map</h2>
<p>Ask for two or three different routes through the places you kept, each with the nights at every stop. The shortest order is usually the best one. Check that the last stop is close to the airport you fly home from, so the long journey is not on the morning of the flight.</p>
<h2>4. Give each stop enough nights</h2>
<p>One night is a stopover, not a stay: you arrive in the afternoon and leave in the morning. As a rule, two nights is the least for a place you want to see, and a travel day costs half a day. Fewer stops with more nights nearly always makes the better trip.</p>
<h2>5. Check every leg between stops</h2>
<p>For each leg ask how you get there: flight, ferry, train, bus or drive, how long it takes and how often it runs. Ferries and small flights do not run every day, which can change the order of the route. Between places on a fast rail network, take the train.</p>
<h2>6. Hotels and days come last</h2>
<p>Book hotels once the nights are settled, one search per stop with its exact dates. Then plan the days at each stop, and food after that.</p>
<h2>Doing it in Got a Plan</h2>
<p>Got a Plan is an AI trip planner that keeps these steps in one plan inside your chat: the must-sees on a real map, route options side by side, nights that add up between your flights, the way between each pair of stops with where to book it, and a hotel search per stop. Say, for example:</p>
<ul class="prompts"><li>${esc(EXAMPLE_PROMPTS[4])}</li><li>I land in Athens on 10 May and fly home on 20 May. Plan an island route in Got a Plan with the nights at each stop.</li></ul>
<div class="actions"><a class="cta" href="${esc(base)}/add">Add to Claude</a></div>
${READ_ON(base, '/multi-stop-trip')}`, env, { path: '/multi-stop-trip', description: 'How to plan a multi-stop trip with an AI assistant: fix the dates, pick places on a map, compare routes, set the nights, check each leg, then hotels and days.' });
}

export function roadTripPage(env = process.env) {
  const base = publicUrl(env);
  return page('How to plan a road trip with AI', `
<p>A road trip goes wrong in small ways: a day that is all driving, a mountain road that takes twice as long as it looks, a hotel in the old town with nowhere to park. An AI assistant can sort all of this out before you leave, if you tell it a few things first. This is the order that works, with or without Got a Plan.</p>
<h2>1. Say that you drive, and from where</h2>
<p>Tell the assistant whether you take your own car from home or fly in and rent one, how many of you there are, and the first and last day. Without that, most plans assume trains and flights. With a rental car, say where you pick it up and where you want to leave it: dropping it off in another city often costs extra, and not every company lets you take the car across a border.</p>
<h2>2. Set the longest drive you want in a day</h2>
<p>Four to five hours behind the wheel still leaves time for a stop on the way. More than that is a travel day. Give the assistant your limit and it can put a night in between where a drive is longer.</p>
<h2>3. Pick what you want to see, then the route</h2>
<p>Choose the places first and look at them on a map. Then ask for a loop, so you don't drive the same road twice. If you have to go back the way you came, sleep somewhere else on the way home.</p>
<h2>4. Two nights at most stops</h2>
<p>One night is fine for breaking a long drive. Everywhere else, two nights give you one full day without packing the car.</p>
<h2>5. Check each drive on its own</h2>
<p>Ask how long each leg takes, and add time for mountain and coast roads, breaks and border queues. Where the route crosses water, ask which ferries take cars: they fill up in summer, and the car usually needs its own ticket.</p>
<h2>6. Ask about parking before you book a hotel</h2>
<p>In many old towns only residents may drive in. Ask for hotels with parking, what it costs a night, and whether the city wants a sticker or a permit for your car. Ask about motorway tolls and vignettes on the way too.</p>
<h2>Doing it in Got a Plan</h2>
<p>Got a Plan is an AI trip planner that keeps the whole trip in one plan inside your chat, on a real map. Say that you drive, and:</p>
<ul>
<li>the legs over land become drives, with about how long each takes and nothing to book, though a very long one, or one across some borders, may stay a flight;</li>
<li>for a ferry on the way, your assistant looks for one that takes the car;</li>
<li>your assistant looks at parking for the hotels it suggests;</li>
<li>you can fly one long leg and drive the rest.</li>
</ul>
<p>The drive times are estimates, for planning the days: on winding mountain roads allow more, and check the route in your navigation app before you set off.</p>
<p>Say, for example:</p>
<ul class="prompts"><li>We drive from Munich to Lake Garda on 12 June and home again on 19 June, two adults. Plan it in Got a Plan with a stop in the mountains each way, and no more than four hours of driving a day.</li><li>We land in San Francisco on 4 May and fly home from Las Vegas on 18 May, with a rental car in between. Plan the route in Got a Plan with the nights at each stop.</li></ul>
<div class="actions"><a class="cta" href="${esc(base)}/add">Add to Claude</a></div>
${READ_ON(base, '/road-trip')}`, env, { path: '/road-trip', description: 'How to plan a road trip with an AI assistant, in your own or a rental car: how far to drive in a day, the route, nights, ferries that take cars, and hotels with parking.' });
}

// Other travel connectors, each shortened from its own listing in Claude's directory (claude.com/marketplace, Travel),
// as read on CONNECTORS_CHECKED. Nothing here ranks them; update the date when the list is checked again.
const CONNECTORS_CHECKED = '6 December 2026';
const CONNECTORS = [
  ['Flights and hotels', [
    ['Expedia', 'Search flights and hotels with real-time prices and maps'],
    ['eDreams', 'Find flights and hotels'],
    ['Booking.com', 'Find hotels, homes and more'],
    ['Kiwi.com', 'Search flights in Claude'],
    ['lastminute.com', 'Search, compare and book flights, flight and hotel packages, and hotels'],
    ['Tripadvisor', 'Find your perfect hotel based on Tripadvisor reviews'],
    ['Trivago', 'Find a hotel and compare prices from multiple providers'],
    ['DirectBooker', 'Find hotels, then book direct'],
    ['Super.com', 'Compare hotels and find the lowest rate'],
    ['ALL Accor', 'Search and book Accor hotels'],
    ['Novasol', 'Search holiday homes across Europe'],
  ]],
  ['Getting around', [
    ['Rome2Rio', 'Discover how to get anywhere'],
    ['Hertz Car Rental', 'Book Hertz rental cars'],
    ['Turo', 'Search Turo car rentals'],
  ]],
  ['Things to do', [
    ['Civitatis', 'Search, plan and book tours and activities worldwide'],
    ['Viator', 'Book travel experiences around the world'],
    ['GetYourGuide', 'Book tours and activities'],
    ['AllTrails', 'Find your next hike'],
    ['komoot', 'Discover outdoor routes and highlights'],
  ]],
  ['Itineraries and keeping a trip', [
    ['TravExp', 'Create rich, interactive travel itineraries'],
    ['Tineo', 'Review trips, flights, hotels and activities, and add or update itinerary details'],
    ['Otto Travel', 'Plan, book and manage business travel'],
  ]],
  ['On the way', [
    ['Saily', 'Browse and buy eSIM data plans'],
    ['AccuWeather', 'Local forecasts and alerts'],
  ]],
];

export function connectorsPage(env = process.env) {
  const base = publicUrl(env);
  return page('Travel connectors for Claude: what each one does', `
<p>A connector lets Claude use an outside service for you. For travel there are connectors for single jobs, such as searching flights, hotels or tours, and a few that keep a whole trip. This page says in one line what some of them do, shortened from each one's own listing in Claude's connector directory. It is not a ranking and not the full list. Checked ${CONNECTORS_CHECKED}; the directory changes, so look there for the current list. Names belong to their owners. Got a Plan is not connected with these companies, except the partner links described in <a href="${esc(base)}/help">Help</a>.</p>
${CONNECTORS.map(([group, rows]) => `<h2>${esc(group)}</h2><div class="table pairs"><table><tr><th>Connector</th><th>What it does</th></tr>${rows.map(([n, d]) => `<tr><td>${esc(n)}</td><td>${esc(d)}</td></tr>`).join('')}</table></div>`).join('')}
<h2>Where Got a Plan fits</h2>
<p>Got a Plan is an AI trip planner for the whole trip, from the idea to the days: where to go for the days you are free, flight deals side by side, must-see places on a real map, a route with the nights at each stop, the ferry, train or flight between stops, a hotel search per stop and the days. It never books; you book on the airline's or booking site.</p>
<p>It works together with the search connectors above. If you have a flight search connector in Claude, such as Expedia or eDreams, Claude searches it for your dates and the fares show side by side in the planner. A hotel or tour found with another connector can be saved to its stop.</p>
<p>${directoryUrl(env) ? 'Got a Plan is in Claude\'s connector directory' : 'Got a Plan is added to Claude by its address as a custom connector'}: <a href="${esc(base)}/add">how to add it</a>.</p>
${alsoListed(env)}<h2>Which one do I need?</h2>
<ul>
<li><b>One search</b>, such as a flight for fixed dates or a hotel in one city: a search connector is enough.</li>
<li><b>Getting from A to B</b>: a route connector such as Rome2Rio.</li>
<li><b>A trip with several stops, or you do not know yet where to go</b>: a planner such as Got a Plan, with the search connectors next to it.</li>
</ul>
${READ_ON(base, '/travel-connectors')}`, env, { path: '/travel-connectors', description: `Travel connectors for Claude in one line each: flights, hotels, getting around, things to do and trip planners, and where the Got a Plan AI trip planner fits. Checked ${CONNECTORS_CHECKED}.` });
}

// Trip guides, one per country with curated places (/plan/<country>), and their index (/plan): built only from the
// data the planner already has (places.json for the places, destinations.json for the region, months and why), so
// they say nothing the planner does not. No lengths, prices or visa rules: the data has none.
// The address comes from the country's name in destinations.json: renaming a country there changes its /plan/<slug>
// address, and the old one answers 404.
export const countrySlug = (name) => String(name).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
// The opening line is the country's why without its timing: a clause after "; " or ", " that says "best" or names a
// month is left out (a first clause is cut before "from <month>" or "in <month>"), so the month strip below is the
// only word on when to go. destinations.json stays as it is: the planner shows the whole why.
const SEASON_WORD = `\\b(?:[Bb]est|${MONTHS.join('|')})\\b`;
const SEASON_CLAUSE = new RegExp(SEASON_WORD);
const SEASON_TAIL = new RegExp(`\\s+(?:(?:from|in)\\s+)?${SEASON_WORD}.*$`);
export function guideWhy(why) {
  if (!why) return null;
  const parts = String(why).trim().replace(/\.$/, '').split(/(; |, )/);
  let out = '';
  let semi = false; // a clause left out after "; " passes the "; " on to the next one kept
  for (let i = 0; i < parts.length; i += 2) {
    let clause = parts[i];
    if (SEASON_CLAUSE.test(clause)) {
      if (i > 0) { semi ||= parts[i - 1] === '; '; continue; }
      clause = clause.replace(SEASON_TAIL, '');
      if (!clause) continue;
    }
    if (out) out += semi ? '; ' : parts[i - 1];
    out += clause;
    semi = false;
  }
  return out ? `${out}.` : null;
}
const DEST_BY_CC = Object.fromEntries(DESTS.map((d) => [d.cc, d]));
// The guides group a few countries under names that fit them better than the planner's regions (REGIONS), which the
// tools and the planner's filter use and which stay as they are
const GUIDE_REGION = {
  ...Object.fromEntries(['GE', 'AM', 'AZ', 'UZ', 'KZ', 'KG'].map((cc) => [cc, 'Caucasus & Central Asia'])),
  ...Object.fromEntries(['BE', 'NL', 'LU', 'FR'].map((cc) => [cc, 'Western Europe'])),
  MX: 'North America',
};
// The planner's order, each added group next to its neighbour
const GUIDE_REGIONS = REGIONS.flatMap((r) => (r === 'Middle East' ? [r, 'Caucasus & Central Asia'] : r === 'Central Europe' ? ['Western Europe', r] : [r]));
export const PLAN_COUNTRIES = pickCountries().map((cc) => {
  const d = DEST_BY_CC[cc] || {};
  const name = d.name || countryName(cc) || cc;
  return { cc, name, slug: countrySlug(name), region: GUIDE_REGION[cc] || d.region || null, months: /^[Gox]{12}$/.test(d.months || '') ? d.months : null, why: guideWhy(d.why) };
}).sort((a, b) => a.name.localeCompare(b.name, 'en'));
const PLAN_BY_SLUG = new Map(PLAN_COUNTRIES.map((c) => [c.slug, c]));
const MONTH_WORD = { G: 'Good', o: 'Mixed', x: 'Off season' };

// The good months as runs, a run over the new year kept whole: "Best from November to April."
export function bestMonthsSentence(months) {
  if (!months || !months.includes('G')) return null;
  if (!/[ox]/.test(months)) return 'Good all year round.';
  const start = [...months].findIndex((c, i) => c === 'G' && months[(i + 11) % 12] !== 'G');
  const runs = [];
  for (let k = 0; k < 12; k++) {
    const i = (start + k) % 12;
    if (months[i] !== 'G') continue;
    if (months[(i + 11) % 12] === 'G' && runs.length) runs.at(-1)[1] = i; else runs.push([i, i]);
  }
  const parts = runs.map(([a, b]) => (a === b ? `in ${MONTHS[a]}` : `from ${MONTHS[a]} to ${MONTHS[b]}`));
  return `Best ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]}.`;
}
// The first good month a run starts with, for an example request ("... in April")
const firstGoodMonth = (months) => {
  if (!months || !/[ox]/.test(months)) return null;
  const i = [...months].findIndex((c, j) => c === 'G' && months[(j + 11) % 12] !== 'G');
  return i < 0 ? null : MONTHS[i];
};

// "How many days do you need in X?" is one of the questions people ask an assistant before a trip. The answer is the
// same rule of thumb the planner uses (about two nights a place stayed at) plus how far apart the country's places
// lie, measured on the mainland places (islands such as Madeira or Hokkaido's would stretch it), so no number is made up.
export function howLongHtml(c, places) {
  const towns = places.filter((p) => p.kind === 'place');
  if (!towns.length) return '';
  const widest = (set) => { let w = null; for (const a of set) for (const b of set) { const d = km(a, b); if (d != null && (w == null || d > w)) w = d; } return w; };
  const main = towns.filter((p) => !p.island);
  // Spread out: measured on the mainland, so one far island doesn't make a compact country look huge. Small: measured
  // on every place, islands too, so a country whose islands need a flight or ferry is never called day-trip small.
  const spread = widest(main.length >= 2 ? main : towns) ?? 0;
  const all = towns.length >= 2 ? widest(towns) : null;
  const small = all != null && all < 150;
  const far = spread >= 900;
  // The example names places worth a stay of their own, in the order of the list below it: each at least 80 km from
  // those before (Sintra and Cascais are day trips from Lisbon), and in a spread-out country all within 500 km of each
  // other, so a week's example doesn't cross the country. Sights count too: people stay at Petra, by Ha Long Bay and in
  // the Maasai Mara. One inside a listed town is part of it (the Colonial Zone in Santo Domingo).
  const picked = [], inside = (p) => p.kind !== 'place' && towns.some((t) => (km(p, t) ?? 1e9) <= 2);
  for (const p of places) {
    if (picked.length >= 3) break;
    if (!inside(p) && picked.every((q) => { const d = km(p, q); return (d ?? 0) >= 80 && (!far || (d ?? Infinity) <= 500); })) picked.push(p);
  }
  const short = (p) => p.name.replace(/\s*\(.*\)/, '');
  const three = picked.map(short);
  const example = three.length === 3 ? `, such as ${three[0]}, ${three[1]} and ${three[2]}` : '';
  const round = (n) => (n >= 1000 ? Math.round(n / 100) * 100 : Math.round(n / 50) * 50).toLocaleString('en-GB');
  const the = /^(United |Philippines|Netherlands|Bahamas|Maldives|Dominican Republic|Czech Republic|Gambia)/.test(c.name) ? `the ${c.name}` : c.name;
  return `<h2>How many days do you need in ${esc(c.name)}?</h2>
${small ? `<p>The places below are all within about ${round(Math.max(all, 50))} km of each other, so one or two bases are enough, with the rest as day trips.</p>`
    : `<p>Plan about two nights for each place you stay at, plus a day for the longer journeys. A week covers three places${esc(example)}; ten days four or five; two weeks six or seven. Fewer places with more time in each usually makes the better trip.</p>`}
${far ? `<p>The places below lie up to about ${round(spread)} km apart, so on a trip of less than two weeks keep to one part of ${esc(the)}, such as ${esc(short(towns[0]))} and the places near it, or take a domestic flight between two parts.</p>` : ''}`;
}

function planCountryHtml(c, env) {
  const base = publicUrl(env);
  const places = placePicks(c.cc);
  const best = bestMonthsSentence(c.months);
  const month = firstGoodMonth(c.months);
  const cities = places.filter((p) => p.kind === 'place');
  const three = (cities.length >= 3 ? cities : places).slice(0, 3).map((p) => p.name.replace(/\s*\(.*\)/, ''));
  const asks = [
    `Plan a trip to ${c.name}${month ? ` in ${month}` : ''} for two of us with Got a Plan.`,
    ...(three.length === 3 ? [`I want to see ${three[0]}, ${three[1]} and ${three[2]}. Plan a route through ${c.name} with the nights at each stop.`] : []),
    `When is the best time to go to ${c.name}, and what do flights cost in those months? Use Got a Plan.`,
  ];
  const when = c.months ? `<h2>When is the best time to visit ${esc(c.name)}?</h2>
<p>${esc(best || `No month stands out for ${c.name}.`)}</p>
<ol class="months" aria-label="${esc(`${c.name}, month by month`)}">${[...c.months].map((m, i) => `<li class="${m}"><b>${MONTHS[i].slice(0, 3)}</b><span>${MONTH_WORD[m]}</span></li>`).join('')}</ol>
<p class="muted">Good, Mixed or Off season for the weather in each month, as Got a Plan ranks ${esc(c.name)} for a trip.</p>` : '';
  const named = places.slice(0, 3).map((p) => p.name.replace(/\s*\(.*\)/, ''));
  const description = `Plan a trip to ${c.name}: ${best ? `the best time to visit (${best.replace(/\.$/, '').replace(/^Best/, 'best')}), ` : ''}must-see places such as ${named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named.at(-1)}` : named[0] || c.name}, and how to plan the trip with your AI assistant.`;
  return page(`Plan a trip to ${c.name}`, `
${c.why ? `<p>${esc(c.why)}</p>` : ''}
${when}
${howLongHtml(c, places)}
<h2>What are the must-see places in ${esc(c.name)}?</h2>
${places.map((p) => `<section class="place"><h3>${esc(p.name)}</h3>${p.region ? `<p class="muted">${esc(p.region)}</p>` : ''}${p.why ? `<p>${esc(p.why)}</p>` : ''}${p.do?.length ? `<ul>${p.do.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}</section>`).join('\n')}
<h2>How to plan a ${esc(c.name)} trip with AI</h2>
<p>Got a Plan is an AI trip planner that works inside the chat with your AI assistant, in Claude, ChatGPT and Grok. Say what you have in mind, for example:</p>
<ul class="prompts">${asks.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>
<p>Got a Plan turns your words into a route on a map, with the flights, the stays and a plan for each day, inside the chat. You book on the airline's or booking site; Got a Plan never books or takes payment.</p>
<div class="actions"><a class="cta" href="${esc(base)}/add">Add Got a Plan</a><a href="${esc(base)}/ai-trip-planner">What an AI trip planner does</a></div>
<p class="muted"><a href="${esc(base)}/plan">More trip ideas by country</a>${c.region ? ` · ${esc(c.region)}` : ''}</p>`, env, { path: `/plan/${c.slug}`, tab: `Plan a trip to ${c.name}: best time to visit and must-see places`, description });
}

function planIndexHtml(env) {
  const base = publicUrl(env);
  const byRegion = new Map(GUIDE_REGIONS.map((r) => [r, []]));
  for (const c of PLAN_COUNTRIES) { const r = c.region || 'More countries'; if (!byRegion.has(r)) byRegion.set(r, []); byRegion.get(r).push(c); }
  return page('Trip ideas by country', `
<p>The best time to visit and the must-see places in ${PLAN_COUNTRIES.length} countries, each with what to do there, from the places Got a Plan shows on its map. Pick a country, then plan the trip with your AI assistant.</p>
${[...byRegion].filter(([, cs]) => cs.length).map(([r, cs]) => `<h2>${esc(r)}</h2><ul class="countries">${cs.map((c) => `<li><a href="${esc(base)}/plan/${esc(c.slug)}">${esc(c.name)}</a></li>`).join('')}</ul>`).join('\n')}
<div class="actions"><a class="cta" href="${esc(base)}/add">Add Got a Plan</a><a href="${esc(base)}/ai-trip-planner">What an AI trip planner does</a></div>`, env, { path: '/plan', tab: 'Trip ideas by country: best time to visit and must-see places', description: `Trip ideas for ${PLAN_COUNTRIES.length} countries by region: the best time to visit, the must-see places and what to do there, and how to plan the trip with your AI assistant.` });
}

// Each page is built on its first request and kept, per address and footer (the pages depend on nothing else)
const PLAN_CACHE = new Map();
const planCache = (env) => {
  const key = `${publicUrl(env)}|${env.OPERATOR_ADDRESS ? 1 : 0}`;
  if (!PLAN_CACHE.has(key)) PLAN_CACHE.set(key, { index: null, pages: new Map() });
  return PLAN_CACHE.get(key);
};
export function planIndexPage(env = process.env) {
  const cache = planCache(env);
  return (cache.index ??= planIndexHtml(env));
}
// null for a country Got a Plan has no guide for
export function planCountryPage(slug, env = process.env) {
  const c = PLAN_BY_SLUG.get(String(slug));
  if (!c) return null;
  const { pages } = planCache(env);
  if (!pages.has(c.slug)) pages.set(c.slug, planCountryHtml(c, env));
  return pages.get(c.slug);
}

// What search engines and AI crawlers may read, and the list of pages worth reading
export const SITE_PAGES = (env = process.env) => ['/', '/ai-trip-planner', '/multi-stop-trip', '/road-trip', '/travel-connectors', '/plan', ...PLAN_COUNTRIES.map((c) => `/plan/${c.slug}`), '/add', '/help', '/privacy', '/terms', ...(env.OPERATOR_ADDRESS ? ['/impressum'] : [])];
export const robotsTxt = (env = process.env) => `User-agent: *\nAllow: /\nDisallow: /mcp\nDisallow: /stats/\nDisallow: /calendar/\nDisallow: /trip/\nDisallow: /authorize\nDisallow: /go/\n\nSitemap: ${publicUrl(env)}/sitemap.xml\n`;
export const sitemapXml = (env = process.env) => `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${SITE_PAGES(env).map((p) => `<url><loc>${esc(publicUrl(env) + p)}</loc></url>`).join('\n')}\n</urlset>\n`;

export function helpPage(env = process.env) {
  const auth = authConfig(env);
  const base = publicUrl(env);
  const address = auth || !env.MCP_SECRET ? `${base}/mcp` : `${base}/mcp/<the secret you were given>`;
  const live = flightProvider(env).name !== 'Demo data';
  return page('Got a Plan Trip Planner', `
<p>Plan trips inside your AI assistant, such as Claude, ChatGPT or Grok, starting from the days you are free or from where you want to go: see where the weather is good, compare flight deals, then plan the route and dates, the flight or ferry between stops, and local favourites for each place, together in one planner. Your assistant does the thinking on your own plan with it; Got a Plan keeps your trips.</p>
<h2>Two ways to start</h2>
<ul>
<li><b>I know when:</b> give your free days, how long to go and where you fly from (type an airport, or pick several on a map within the distance you would travel). Got a Plan ranks ${COUNTRY_COUNT} countries by the weather in those months, the flight time and your budget; tick a few and compare flight deals; plan the trip from the fare you like.</li>
<li><b>I know where:</b> pick a country and see its weather month by month for the next year, with the cheapest fares found for the good months; choose a month to see its flights.</li>
</ul>
<p>Already know what you want, such as <i>Indonesia, but only Sulawesi</i>? Write it under <b>What do you have in mind?</b> when you start, or just tell your assistant. It sets up the planner from it: the country, the part of it you mean and that area's airports, so fares are looked up to Makassar or Manado instead of Jakarta, and the route stays in that area.</p>
<p>For a fare you like, <b>Same dates, other airports</b> compares the same dates from each of your departure airports to each of the country's main airports, with the cheapest route marked.</p>
<p>A deal is rated against a rough fare for the distance, about €120 plus 7 cents a km per person for a return economy ticket. It points out unusual prices; it is not a forecast.</p>
<h2>Looking after your trips</h2>
<p>Each trip has a <b>Trip</b> menu: <b>Rename and details</b> (name, first night, travellers, home airport), <b>Change flights</b> to move the trip to another fare you saved, or one your assistant finds, with the dates and nights following the new flights, and <b>Delete trip</b>. <b>Add to calendar</b> puts the trip in Apple Calendar, Google Calendar (and so on Android) or any other calendar app: each stop with its dates and hotel, each flight, ferry and drive, and the tours you planned for a day. The calendar follows later changes to the trip by itself. <b>Share or print</b> gives a link to a page of the trip, with its map and each day, to send to the people you travel with or to print or save as a PDF; it is the same link as the calendar, so turning it off stops both. The start screen lists your trips with Rename and Delete next to each, and <b>Start over</b> clears a new trip you no longer want.</p>
<h2>Add Got a Plan to Claude</h2>
${directoryUrl(env) ? `<p>Got a Plan is in Claude's connector directory: open <a href="${esc(base)}/go/add" rel="nofollow">its listing</a> and choose <b>Connect</b>, or search for <b>Got a Plan</b> in the directory inside Claude. To add it by its address instead:</p>\n` : ''}<ol>
<li>In Claude, open <b>Customize → Connectors</b>, choose <b>+ Add</b> and then <b>Add custom connector</b>.</li>
<li>Name it <b>Got a Plan Trip Planner</b> and enter <span class="url">${esc(address)}</span></li>
<li>${anonOf(env) ? `Choose <b>Connect</b>. There is no sign-up: the window closes by itself and you can start planning. To keep what you plan, tap <b>Save to an account</b> in the planner (or <b>Save this route</b> on a trip). It opens Got a Plan's own sign-in page in your browser, where you enter your email and the six-digit code it gets; nothing is typed into the chat. The same email signs you in to your account in any assistant you connect. Plans not saved to an account are deleted after ${keepSpan(anonOf(env).keepDays)} unused.` : auth ? 'Sign in when Claude asks. Your trips are saved to your own Got a Plan account.' : 'This server has no sign-in yet: anyone with the address shares the same trips.'}</li>
</ol>
<p class="muted">The planner works in Claude on the web, in the desktop app and in the iOS and Android apps.</p>
<h2>Fewer approval prompts</h2>
<p>Claude asks before each Got a Plan step until you allow its tools. Doing it once is enough: in Claude, open <b>Customize → Connectors</b>, choose <b>Got a Plan Trip Planner</b> and set its tools to <b>Always allow</b>. Tapping <b>Always allow</b> when Claude asks does the same for that one tool. Got a Plan cannot change this setting for you; other assistants that ask before each step may have a similar setting for their apps.</p>
<h2>In ChatGPT</h2>
<p>Until Got a Plan is listed there: open <b>Plugins</b>, choose <b>Add</b>, then <b>Add custom MCP server</b>, and enter the address <span class="url">${esc(address)}</span></p>
<h2>In Grok</h2>
<p>Open <b>Connect apps</b>, choose <b>Add a custom connector</b>, give it the name <b>Got a Plan</b> and enter the address <span class="url">${esc(address)}</span></p>
<h2>In OpenJarvis</h2>
<p>OpenJarvis is an open-source AI assistant that runs on your own computer. It connects to Got a Plan through mcp-remote, a small free helper program that handles the sign-in. The <a href="${OPENJARVIS_GUIDE}">set-up guide</a> has the settings file and the Got a Plan skill to add. OpenJarvis shows no planner screen: your assistant plans with you in text, and the trip's share link opens the whole trip in your browser.</p>
<h2>Other assistants</h2>
<p>Got a Plan is tested in Claude, ChatGPT and Grok. Other assistants that accept custom connectors and can show a planner screen may work too.</p>
<h2>Try these</h2>
<ul class="prompts">${EXAMPLE_PROMPTS.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
<h2>Flights</h2>
${ownSearchOn(env) ? ownFlights(env, live) : SITES_FLIGHTS}
<p><b>Tours and activities</b> at each stop: Got a Plan gives you search links to GetYourGuide and Klook for the place, and your assistant can research local picks for it. You book on those sites, which show the live price and availability.${env.TRAVELPAYOUTS_MARKER ? ' These links carry Got a Plan\'s partner ID with Travelpayouts: if you book through one, Got a Plan may earn a commission. The price you pay is the same, and tours are never ranked by commission.' : ''}</p>
<p><b>Compare on Trip.com</b> opens a search for the route and dates on Trip.com, where airlines and agencies show live prices, low-cost airlines included.${env.TRAVELPAYOUTS_MARKER ? ' These links carry Got a Plan\'s partner ID with Travelpayouts: if you book through one, Got a Plan may earn a commission. The price you pay is the same, and fares are never ranked by commission.' : ''}</p>
${env.TRAVELPAYOUTS_MARKER ? '<p><b>eSIM</b>: when a stop is outside your own roaming area (inside the EU and EEA a SIM roams as at home), the stop shows Airalo and Saily links for a mobile data plan. These links carry Got a Plan\'s partner ID: if you buy through one, Got a Plan may earn a commission. The price is the same, and Got a Plan never ranks by commission.</p>' : ''}
<h2>By car</h2>
<p>Tell your assistant that you drive, in your own car or a rental one. The stretches over land then show as drives with about how long each takes, and there is nothing to book for them; a very long one, or one across some borders, may stay a flight. More in <a href="${esc(base)}/road-trip">How to plan a road trip with AI</a>.</p>
<h2>Hotels</h2>
<p>Each stop with nights has a <b>Booking.com</b> link for its place and dates, where you compare and book. Your assistant can also search hotels with any hotel tools you have connected, such as Booking.com's, and save the one you pick to the stop. Got a Plan never books a hotel.${bookingLinksOn(env) ? ' These links carry Got a Plan\'s Booking.com partner ID: if you book through one, Got a Plan may earn a commission. The price you pay is the same, and hotels are never ranked by commission.' : ''}${hotelAlso(env) ? ` The "Also on" links (${listOf(hotelAlsoNames(env))}) carry Got a Plan\'s partner ID the same way.` : ''}</p>
<details class="dev"><summary>For developers: every tool</summary>
<h2>What Got a Plan can do</h2>
<div class="table tools"><table><thead><tr><th>Tool</th><th>What it does</th><th>Data</th></tr></thead><tbody>
${TOOLS.filter(([n]) => ownSearchOn(env) || !OWN_SEARCH_TOOLS.has(n)).map(([n, d, k]) => `<tr><td><code>${n}</code></td><td>${esc(d)}</td><td>${k}</td></tr>`).join('')}
</tbody></table></div>
</details>
<h2>Your data</h2>
<p>Got a Plan keeps the trips, chosen flights, new-trip draft and local picks you save, and nothing from your conversations. Ask your assistant to <i>delete my Got a Plan data</i> at any time. Details are in the <a href="${esc(base)}/privacy">privacy policy</a>.</p>
<h2>Support</h2>
<p>Run by ${operator(env)}. Questions and problems: ${contact(env)}.</p>`, env, { path: '/help', tab: 'Help · Got a Plan', description: 'How the Got a Plan AI trip planner works inside your chat: setup, example prompts, flights, hotels and every tool it has.' });
}

export function privacyPage(env = process.env) {
  const auth = authConfig(env);
  const region = env.HOSTING_REGION || 'the United States';
  const updated = env.PRIVACY_UPDATED || '23 December 2026';
  return page('Got a Plan privacy policy', `
<p class="muted">Last updated ${esc(updated)}.</p>
<p>Got a Plan is a trip planner that runs inside your AI assistant, such as Claude, ChatGPT or Grok. This page explains what Got a Plan keeps about you, why, who else is involved and how to delete it. Got a Plan is run by ${operator(env)}; you can reach us at ${contact(env)}.</p>
<h2>What Got a Plan keeps</h2>
<ul>
<li><b>An account id.</b> ${anonOf(env) ? `When you connect Got a Plan in your AI assistant, Got a Plan gives the connection a random id with no name or email, and what you plan is stored under it. Along with the id, it keeps when the connection was made and last used, and a scrambled copy of the cookie key described below. If you save to an account, you sign in on Got a Plan's own page in your browser, never inside the AI assistant: WorkOS emails you a one-time code, you enter it on that page${anonOf(env).google ? ' (or you continue with Google there)' : ''}, and your plans move to your account's random id; Got a Plan never sees a password and does not store your name or email address. Plans never saved to an account are deleted, with their id, ${keepSpan(anonOf(env).keepDays)} after you last used them; a connection that never planned anything goes ${Math.min(60, anonOf(env).keepDays)} days after its last use. The key your AI assistant uses to reach your plans is renewed as you use Got a Plan and ends ${REFRESH_TTL / 86400} days after its last renewal.` : auth ? 'When you sign in, the sign-in service gives Got a Plan a random id for your account, and your data is stored under it. Got a Plan never sees your password and does not store your name or email address.' : 'This server has no sign-in; everything is stored under one shared account.'}</li>
<li><b>Your trips:</b> their names, dates, places and nights, the number of travellers and the ages of children, your home airport, how you travel and your pace, what you like to do and how you eat if you said so (for example vegetarian or halal), a budget if you gave one, the routes and places suggested for it, the flights, other rides, hotels and activities you compared or chose (a one-line summary, price, booking link and where it was found), what you want from a hotel and the areas suggested for one, what you marked as booked, with its booking reference if you gave one, any short note you added, and the wishes and area you planned it from.</li>
<li><b>Your new-trip draft:</b> the days you are free, the trip length, the number of travellers and the ages of children, a budget if you gave one, your departure airports, the regions, interests and countries you chose, what you wrote you have in mind and the part of a country you chose, and the return fares saved for them (airports, dates, price, airline, booking link and where it was found).</li>
<li><b>Local picks</b> saved for places: name, type, a short note, area and source link, and for a tour you kept, its booking link and price.</li>
<li><b>Answers from your AI assistant</b> to questions you asked in the planner, so the planner can show them: the latest 60.</li>
<li><b>A calendar link</b> for a trip you added to your calendar: a long random address. Calendar apps can't sign in, so anyone with that address can see the trip's calendar. The same link also opens the trip as a web page to share or print (<b>Share or print</b> in the planner's Trip menu): its stops, dates, ways between them, hotels, saved activities, local picks, prices and links, and the notes on anything not marked as booked. For what you marked as booked, your notes, its confirmation number and links that open the booking itself are left out, but the calendar behind the same link contains them, so share the link only with people who may see them. The page is kept out of search engines. Make a new link or switch it off in either window, or by asking your AI assistant, and the old address stops working for both.</li>
<li><b>A count of your flight and activity searches and of the photo look-ups for your planner per day</b>${anonOf(env) ? ', and of the sign-in links and codes you asked for or tried' : ''}, kept for about seven days, to apply the daily limits.</li>
<li><b>Anonymous weekly totals</b> of how often each step of the planner is used: connections, trips started, fares looked at, routes chosen, the planner being shown, which way forward was chosen on Flights, and hotel, tour, flight, ferry or train, and eSIM links opened. A total is a week and a number, kept for everyone together, with no account id, no place, no travel date and no link, so it can't be tied to a person. It is kept in Got a Plan's own database, shown to no one outside Got a Plan and shared with no one. Taps on “Add to Claude” and “Start your first trip” on these pages are counted the same way. To stop floods, the address a tap comes from is held briefly in the server's memory and never stored. To count each connection only once, the connection remembers which of these steps it was already counted for.</li>
</ul>
<p>Got a Plan uses this data only to provide the planner you asked for. It shows no paid placements or sponsored results. Links marked “Affiliate links · Anzeige” are partner links to booking sites (see below). Got a Plan does not sell or share your data for marketing, does not track you across sites and ${anonOf(env) ? 'sets one cookie only: when you connect Got a Plan in your AI assistant, a random key on Got a Plan\'s own sign-in address, so connecting again from the same browser brings back what you planned before saving it to an account. It lasts ' + keepSpan(anonOf(env).keepDays) + ' from the last time you connected.' + (anonOf(env).google ? ' On the page where you save to an account, two more random keys, kept 15 minutes at most, tie a Google sign-in to your browser.' : '') : 'sets no cookies.'}${partners(env).length ? ` Links to ${listOf(partners(env))} carry Got a Plan's partner ID, so a booking made through one can earn Got a Plan a commission. The price you pay is the same, results are never ranked by commission, and the partner ID identifies Got a Plan, not you.` : ''}</p>
<p><b>Legal basis</b> (for people in the EU and UK): keeping your trips, draft, picks and answers is needed to provide the planner you asked for (Art. 6(1)(b) GDPR). The anonymous totals, the daily limits, backups and technical logs rest on our legitimate interest in a safe, working service (Art. 6(1)(f) GDPR).</p>
<h2>What Got a Plan does not keep</h2>
<ul>
<li><b>Your conversations with your AI assistant.</b> Got a Plan only receives what the assistant sends to its tools, such as the places and dates of a trip or an answer to show in the planner.</li>
<li><b>Flight search results.</b> They are passed back to your AI assistant and not stored, unless you choose a flight or they are saved as fares for your new-trip draft.</li>
</ul>
<h2>Who else is involved</h2>
<ul>
<li><b>The company behind your AI assistant</b> (Anthropic for Claude, OpenAI for ChatGPT, xAI for Grok) runs the assistant through which you use Got a Plan. Your conversations with it are covered by that company's privacy policy.</li>
${anonOf(env) ? `<li><b>WorkOS</b> runs accounts for Got a Plan, as its processor under WorkOS's data processing terms. When you save to an account, it receives your email address, sends you the one-time code and keeps the address with your account, along with the time, IP address and browser of each sign-in; of what it sends back, Got a Plan uses only your account id.${anonOf(env).google ? ' If you continue with Google, Google tells WorkOS your name, email address and profile picture, and WorkOS keeps them with your account in the same way; Got a Plan again uses only your account id.' : ''}</li>` : auth ? '<li><b>WorkOS</b> runs sign-in for Got a Plan, as its processor under WorkOS\'s data processing terms. It handles your login details and keeps the time, IP address and browser of each sign-in; of what it sends, Got a Plan uses only your account id.</li>' : ''}
<li><b>OpenFreeMap</b> serves the map's tiles, fonts and symbols straight to your browser (tiles.openfreemap.org), so it sees your IP address and which map areas you look at, but no account id and nothing else from Got a Plan. Its own privacy policy applies to that.</li>
<li><b>Wikipedia and Wikimedia Commons</b> are where the Got a Plan server looks up a photo for a place on your trip (the place's name and rough position, nothing about you). The photos reach you through the Got a Plan server, so Wikimedia does not see your IP address.</li>
<li><b>Railway</b> hosts the Got a Plan server and its database in ${esc(region)}.</li>
${amadeusOn(env) ? `<li><b>Amadeus</b> receives ${ownSearchOn(env) ? 'each live flight search (airports, dates, number of travellers and cabin) and ' : ''}each tour search (the place or its coordinates, the day, interests, budget and kind of traveller you gave), without your account id.</li>` : ''}
${env.TRAVELPAYOUTS_TOKEN || env.TRAVELPAYOUTS_MARKER ? `<li><b>Travelpayouts</b> (an affiliate network) receives the ${esc(listOf(partners(env).filter((x) => x !== 'Booking.com')) || 'Trip.com')} links Got a Plan turns into partner links (route, dates, number of travellers, a hotel search's place, dates and guests, a tour's name and place, the page of a tour or hotel saved to your trip from one of those sites, or a country for an eSIM), without your account id. When you open such a link, that site's and Travelpayouts's own policies apply.</li>` : ''}
<li><b>Your calendar provider</b> (Apple, Google or another) fetches a trip's calendar from its address when you subscribe to it, and keeps a copy under its own policy.</li>
<li><b>Airlines, Booking.com and other booking sites</b>: when you open a booking link, their own policies apply.${bookingLinksOn(env) ? ' Booking.com links go through an affiliate network, which sees the place, dates and number of guests of the search, not your account id.' : ''} Photos of hotels your AI assistant found on Booking.com load straight from Booking.com's image server (bstatic.com) when the planner shows them, so it sees your IP address and which photos you look at, but no account id and nothing else from Got a Plan.</li>
</ul>
${env.SUPPORT_EMAIL_ROUTE ? `<p><b>Email to us:</b> ${esc(env.SUPPORT_EMAIL_ROUTE)}</p>\n` : ''}<p><b>Outside the EU:</b> Railway${auth ? ' and WorkOS' : ''}, like Anthropic, OpenAI and xAI, ${auth ? 'are' : 'is a'} compan${auth ? 'ies' : 'y'} in the United States, so your data can be processed there. Railway states that it is certified under the EU-U.S. Data Privacy Framework${auth ? ', and WorkOS\'s data processing terms include the EU standard contractual clauses' : ''}.</p>
<h2>How long it is kept</h2>
<p>Your trips, draft, picks and (the latest 60) answers are kept until you delete them${anonOf(env) ? `, or, if never saved to an account, until ${keepSpan(anonOf(env).keepDays)} after you last used them` : ''}; fares in the draft whose departure has passed are dropped when new ones are saved. Ask your AI assistant to delete a trip (the local picks and answers saved with it stay), or to <i>delete my Got a Plan data</i> to remove everything you planned at once; it is gone from Got a Plan immediately${anonOf(env) ? ', and every other chat that was saved to your account on Got a Plan\'s sign-in page is signed out. Only the record of the connection you asked from (its random id, dates and scrambled cookie key) and the count of sign-in links and codes stay, until the times given above' : ''}. ${anonOf(env) ? `Your sign-in account at WorkOS (your email address${anonOf(env).google ? ', and with Google your name and picture' : ''}) is not part of that: write to us at ${contact(env)} and we delete it within a month. ` : ''}${keepDays(env) ? `To recover from a fault, Got a Plan keeps a daily copy of its database for ${keepDays(env)} days${offsiteOn(env) ? `, and a second daily copy for ${offsiteDays(env)} days in a private storage bucket, reached over an encrypted connection` : ''}, so deleted data also leaves the backups within ${offsiteOn(env) ? Math.max(keepDays(env), offsiteDays(env)) : keepDays(env)} days; backups are used for nothing else.` : 'Got a Plan keeps no backup copy.'} The hosting service keeps technical logs (time, page address requested, which for a shared trip or calendar includes its link, response code, IP address and browser) for up to 7 days; they do not contain your trips.</p>
<h2>Your rights</h2>
<p>You can see your data in the planner, change it through your AI assistant, delete it at any time as described above, and ask us for a copy or with any other request at ${contact(env)}. If you are in the EU or UK, you also have the right to complain to your data protection authority.</p>
<h2>Changes</h2>
<p>When this policy changes, the new version is posted here with a new date.</p>`, env, { path: '/privacy', description: 'What Got a Plan keeps about you, why, who else is involved and how to delete it.' });
}

export function termsPage(env = process.env) {
  const updated = env.TERMS_UPDATED || '18 December 2026';
  const paid = partners(env);
  return page('Got a Plan terms of use', `
<p class="muted">Last updated ${esc(updated)}.</p>
<p>These terms apply when you use Got a Plan, a trip planner that runs inside your AI assistant, such as Claude, ChatGPT or Grok. Got a Plan is run by ${operator(env)}; you can reach us at ${contact(env)}. By using Got a Plan you agree to them.</p>
<h2>What Got a Plan is</h2>
<p>Got a Plan helps you plan trips: where and when to go, a route with dates, and links to compare and book flights, ferries, hotels and tours on other sites. <b>Got a Plan never books, sells or pays for anything.</b> Every booking is made by you, on the airline's, hotel's or booking site, under that site's own terms; any contract is between you and that site.</p>
<h2>Prices and information</h2>
<ul>
<li>Fares, hotel and tour prices, times and timetables come from other sites and from your AI assistant. They change quickly, may be out of date or incomplete, and are a guide only. Always check the price, times and conditions on the booking site before you book.</li>
<li>Weather by month is a ten-year average, not a forecast. Deal ratings compare a price with a rough fare for the distance; they are not advice or a prediction.</li>
<li>Route ideas, local picks and other suggestions are written by your AI assistant and can be wrong. Check entry rules, visas, health advice, opening times and safety yourself before you travel.</li>
</ul>
<h2>Partner links</h2>
<p>${paid.length ? `Links to ${listOf(paid)} carry Got a Plan's partner ID: if you book through one, Got a Plan may earn a commission from that site. The price you pay is the same, and results are never ranked by commission.` : 'Got a Plan\'s links to booking sites are plain links: Got a Plan earns nothing from them.'}</p>
<h2>Your account and use</h2>
<ul>
<li>Use Got a Plan for planning your own trips and those of the people you travel with. Do not misuse it: no automated scraping, attempts to get around the daily search limits, to reach other people's data, or to disrupt the service.</li>
<li>You are responsible for what you save, and for keeping your calendar and share links private: anyone with a trip's calendar address or shared page can see that trip.</li>
<li>How your data is handled is set out in the <a href="${esc(publicUrl(env))}/privacy">privacy policy</a>. You can delete everything at any time by asking your AI assistant to <i>delete my Got a Plan data</i>.</li>
</ul>
<h2>Availability</h2>
<p>Got a Plan is free and provided as it is. It may change, be unavailable at times, or stop, and features or partners may come and go. Keep your own record of bookings you make; Got a Plan is not a booking record.</p>
<h2>Liability</h2>
<p>To the extent the law allows, Got a Plan is not liable for bookings you make, prices or availability on other sites, missed connections, changes to your travel, or decisions you make based on its information. Nothing in these terms limits liability that cannot be limited by law, such as for intent or gross negligence, or your rights as a consumer.</p>
<h2>Changes</h2>
<p>When these terms change, the new version is posted here with a new date. Questions: ${contact(env)}.</p>`, env, { path: '/terms', description: 'The terms for using Got a Plan, the AI trip planner that runs inside your chat.' });
}

// The brand icon: a G drawn as one route line that ends on a gold stop. The off-white tile is the default (favicon,
// connector and directory avatar, dark pages); the forest tile is for light pages, where the off-white one would vanish.
const G = '<path d="M76 31 A28 28 0 1 0 76 48 L50 48" fill="none" stroke="%INK%" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/><circle cx="48" cy="48" r="7" fill="#c8a24c"/>';
const icon = (tile, ink) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" role="img" aria-label="Got a Plan"><rect width="96" height="96" rx="22" fill="${tile}"/>${G.replace('%INK%', ink)}</svg>`;
export const ICON_SVG = icon('#f4efe3', '#14392c');
export const ICON_DARK_SVG = icon('#14392c', '#f4efe3');
