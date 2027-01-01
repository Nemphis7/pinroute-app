// The places a traveller can tap to build a route on the map: Got a Plan's curated places where it has them
// (Thailand, Japan's sights), the cities with scheduled flights elsewhere, and the places Claude suggested for the trip
// (save_route_ideas). One pin per place: a stop already on the route, or a place Claude named, wins over a city
// close to it.
import { airport, countryName, countryCities, curatedPlaces, km, placeKey as slug } from './geo.mjs';
import { landCode } from './land.mjs';
import { destById } from './discover.mjs';
import { plainLetters } from './letters.mjs';


// The countries the trip is in: the one it was planned for, else those of its stops, most nights first
export function tripCountries(trip) {
  const d = trip.country ? destById(trip.country) : null;
  if (d?.cc) return [d.cc];
  const nights = {};
  for (const s of trip.stops) { const cc = landCode(s); if (cc) nights[cc] = (nights[cc] || 0) + (s.nights || 0) + 0.1; }
  return Object.entries(nights).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([cc]) => cc);
}

// The countries whose places are offered on the map: the one the trip was planned for, then every other one its route goes
// through. The town it starts from and comes back to without a night is no part of it
const MANY = 3, NEAR_KM = 400;
function routeCountries(trip) {
  const stops = trip.stops, home = trip.home ? airport(trip.home)?.code : null, ends = stops.length > 2 && !stops[0].nights && !stops.at(-1).nights && stops[0].place === stops.at(-1).place;
  const abroad = stops.filter((s, i) => s.nights || !(s.iata === home || (ends && (i === 0 || i === stops.length - 1)))), nights = {};
  for (const s of abroad) { const cc = landCode(s); if (cc) nights[cc] = (nights[cc] || 0) + (s.nights || 0) + 0.1; }
  const own = trip.country ? destById(trip.country)?.cc : null, all = Object.entries(nights).sort((a, b) => b[1] - a[1]).map(([cc]) => cc);
  return [...new Set([own, ...all].filter(Boolean))].slice(0, 10);
}

// What each thing a traveller can tick looks like in a place's own words; a tick not listed is matched as itself. A
// riverside city is no nature trip, a sea view no beach, a tower climb no hike (climbing a mountain, dune or rock is),
// and eating somewhere is not food travel (eating its dish is): a place shown for a kind is one a traveller would call that.
const WORDS = {
  culture: /temple|shrine|museum|palace|castle|cathedral|church|mosque|\bruin|histor|heritage|monaster|old town|\bart\b|gallery|cultur|abbey|convent|basilica|medieval|fortress|ancient|\broman\b|archaeolog|renaissance|monument|baroque|gothic|unesco/,
  nature: /national park|park\b|jungle|forest|waterfall|lake|wildlife|animal|nature|canyon|cave|volcano|garden|mangrove/,
  beaches: /beach|bay\b|island|snorkel|diving|reef|lagoon|swim/,
  // a wish for the sea is wider than one for beaches: a place on a coast or by the sea is one
  sea: /beach|bay\b|coast|island|snorkel|diving|reef|lagoon|swim|\bsea\b|seaside/,
  hiking: /\bhik|\btrek|\btrail|summit|\bpeak|mountain|\bridge|volcano|canyon|\bclimb(?:ing)? (?:up )?(?:to )?(?:the |a )?(?:[^\s,.;]+ ){0,2}?(?:mount|mt|dune|rock|hill|crater|volcano|ri)\b/,
  cities: /city|capital|downtown|skyline|old town|district/,
  food: /food|cuisine|market|street food|restaurant|cooking|seafood|ramen|sushi|wine|\beat (?!(?:in|at|on|by|out|with|near|around|along|under|inside|among|from)\b)/,
  nightlife: /nightlife|\bbars?\b|\bclub|night market|rooftop|live music|izakaya|cocktail|\bpubs?\b|tavern|nightclub|after dark/,
  markets: /market|bazaar|souk/,
  relaxing: /relax|\bspa\b|hot spring|onsen|thermal|calm|quiet|retreat|beach/,
  history: /histor|ancient|castle|temple|shrine|\bruin|heritage|monument|\bfort(s|ress)?\b|medieval|palace|old town/,
  diving: /diving|snorkel|scuba|reef|marine park/,
  family: /\bkids?\b|child|family[- ]friendly|for families|\bfamilies\b|\bzoo\b|aquarium|theme park|playground/,
  skiing: /\bski(s|ing|ers?)?\b|snowboard|ski resort|\bpiste|powder snow|glacier/,
  shopping: /shopping|\bshops?\b|\bmall\b|boutique|outlet|flea market/,
};
// The same ticks in other words and other languages, each standing for one of the above
const ALIAS = {
  museums: 'culture', museum: 'culture', temples: 'history', castles: 'history', architecture: 'culture', kultur: 'culture', cultura: 'culture', culturel: 'culture',
  mountains: 'hiking', mountain: 'hiking', trekking: 'hiking', wandern: 'hiking', senderismo: 'hiking', randonnee: 'hiking', wanderlust: 'hiking',
  strande: 'beaches', strand: 'beaches', playa: 'beaches', playas: 'beaches', plage: 'beaches', plages: 'beaches', beach: 'beaches', praia: 'beaches', spiaggia: 'beaches',
  essen: 'food', comida: 'food', cuisine: 'food', nourriture: 'food', gastronomia: 'food', gastronomie: 'food', cibo: 'food', 'street food': 'food', foodie: 'food',
  natur: 'nature', naturaleza: 'nature', wildlife: 'nature', outdoors: 'nature',
  nachtleben: 'nightlife', 'vida nocturna': 'nightlife', 'vie nocturne': 'nightlife', bars: 'nightlife', clubbing: 'nightlife',
  markte: 'markets', mercados: 'markets', marches: 'markets', market: 'markets',
  entspannung: 'relaxing', relax: 'relaxing', relajarse: 'relaxing', wellness: 'relaxing', spa: 'relaxing',
  stadte: 'cities', ciudades: 'cities', villes: 'cities', city: 'cities',
  geschichte: 'history', historia: 'history', histoire: 'history',
  tauchen: 'diving', snorkeling: 'diving', buceo: 'diving', plongee: 'diving',
  kids: 'family', children: 'family', kinder: 'family', ninos: 'family', enfants: 'family',
  ski: 'skiing', snowboarding: 'skiing', skifahren: 'skiing', esqui: 'skiing',
  einkaufen: 'shopping', compras: 'shopping', shop: 'shopping',
  tempel: 'history', templos: 'history', templi: 'history', schreine: 'history', shrines: 'history', burgen: 'history', schlosser: 'history', chateaux: 'history', castillos: 'history', castelli: 'history', storia: 'history', ruinen: 'history', ruinas: 'history',
  museen: 'culture', museos: 'culture', musees: 'culture', musei: 'culture', kunst: 'culture', arte: 'culture', art: 'culture', architektur: 'culture', arquitectura: 'culture',
  berge: 'hiking', montanas: 'hiking', montagnes: 'hiking', montagne: 'hiking', wanderungen: 'hiking', escursioni: 'hiking',
  natura: 'nature', tiere: 'nature', animals: 'nature', nationalparks: 'nature', 'national parks': 'nature', wasserfalle: 'nature', cascadas: 'nature',
  spiagge: 'beaches', spiaggia: 'beaches', meer: 'sea', mare: 'sea', mer: 'sea', ocean: 'sea', ozean: 'sea',
  mangiare: 'food', wein: 'food', vino: 'food', vin: 'food', restaurants: 'food', restaurantes: 'food',
  familie: 'family', familia: 'family', famille: 'family', famiglia: 'family', bambini: 'family',
  stadt: 'cities', ciudad: 'cities', ville: 'cities', citta: 'cities',
  schnorcheln: 'diving', snorkelling: 'diving', sci: 'skiing', erholung: 'relaxing', detente: 'relaxing', relajacion: 'relaxing',
};
const plain = (w) => plainLetters(String(w).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')).trim();
// The tick a word stands for: "Strände" and "beach" are both beaches; a word of the traveller's own stands for itself
const tick = (w) => { const raw = String(w).toLowerCase().trim(), p = plain(w); return Object.hasOwn(WORDS, raw) ? raw : Object.hasOwn(ALIAS, p) ? ALIAS[p] : raw; };
// Which of the traveller's wishes a place fits, by name, as they ticked it
export function fits(place, interests) {
  const text = `${place.name} ${place.why || ''} ${(place.do || []).join(' ')}`.toLowerCase();
  return (interests || []).filter((w) => {
    const k = tick(w);
    if (Object.hasOwn(WORDS, k)) return WORDS[k].test(text);
    const word = plain(k).replace(/[^a-z0-9 ]/g, '').trim();
    // "waterfalls" is a wish for a place with a waterfall: the word as said, then without its plural ending
    // (a whole word there, so "cats" is no wish for catacombs)
    const forms = [word.replace(/ies$/, 'y'), word.replace(/(ch|sh|ss|x|o)es$/, '$1'), word.replace(/s$/, '')].filter((f, i, a) => f.length >= 3 && f !== word && a.indexOf(f) === i);
    const hay = plain(text);
    return word.length >= 3 && (new RegExp(`\\b${word}`).test(hay) || forms.some((f) => new RegExp(`\\b${f}(?:e?s)?\\b`).test(hay)));
  });
}

// The kinds of place the planner can show on their own (the must-sees filter): the things a traveller can tick in their
// wishes, then their own words for what they want ("Waterfalls"), each once. A place with no words about it has none.
export const KINDS = ['Culture', 'Nature', 'Beaches', 'Hiking', 'Cities', 'Food', 'Nightlife', 'Markets', 'Relaxing'];
// The kind a wish stands for in that row: "Strände" is Beaches, and so is "Meer" (no second chip for nearly the same
// places); a word of the traveller's own is its own kind
const kindFor = (w) => { const k = tick(w) === 'sea' ? 'beaches' : tick(w); return KINDS.find((x) => tick(x) === k) || String(w).trim(); };
export function wishedKinds(interests = []) {
  const out = [];
  for (const w of interests || []) { const k = String(w).trim() && kindFor(w); if (k && !out.some((x) => tick(x) === tick(k))) out.push(k); }
  return out;
}
export function kindsOf(place, interests = []) {
  if (!place.why) return [];
  return fits(place, [...KINDS, ...wishedKinds(interests).filter((w) => !KINDS.includes(w))]);
}

export function routePlaces(trip, { limit = 28 } = {}) {
  const ccs = routeCountries(trip), many = ccs.length > MANY;
  // A route through many countries shows what lies near it, not everything in all of them
  const beside = (p) => !many || trip.stops.some((s) => (km(s, p) ?? 1e9) < NEAR_KM);
  const out = [];
  const near = (p, within) => out.find((q) => q.name.toLowerCase() === p.name.toLowerCase() || (km(q, p) ?? 1e9) < within);
  // A sight listed before the town beside it stands for both, and says so: the Taj Mahal for Agra, Ephesus for Selcuk
  const add = (p, within) => {
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon)) return;
    const q = near(p, within);
    if (!q) out.push(p); else if (q.kind === 'sight' && p.kind === 'place') q.town ||= p.name;
  };
  for (const i of trip.ideas || []) add({ id: `idea-${slug(i.place)}`, name: i.place, lat: i.lat, lon: i.lon, iata: i.iata || null, island: !!i.island, region: i.region || null, why: i.why || null, ...(i.wiki ? { wiki: i.wiki } : {}), from: 'claude' }, 2);
  for (const cc of ccs) for (const p of curatedPlaces(cc)) if (beside(p)) add({ ...p, from: 'pinroute' }, 4);
  const per = Math.max(8, Math.round(limit / Math.max(1, ccs.length)));
  for (const cc of ccs) for (const c of countryCities(cc, per)) if (out.length < limit && beside(c)) add({ id: `air-${c.iata.toLowerCase()}`, name: c.name, lat: c.lat, lon: c.lon, iata: c.iata, island: false, region: c.region, from: 'airport' }, 25);
  if (trip.interests?.length) for (const p of out) { const f = fits(p, trip.interests); if (f.length) p.fit = f; }
  for (const p of out) { const k = kindsOf(p, trip.interests); if (k.length) p.kinds = k; }
  return { countries: ccs.map((cc) => countryName(cc) || cc), places: out, wished: wishedKinds(trip.interests) };
}
