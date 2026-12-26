// Which picture a trip gets (drawn in ui/scene.js): an island, a beach, a city or hills. Worked out here, on the server,
// where the lists of places are; the start screen and the trip's own page both show the answer (trip.kind).
import { bareName, describedPlace, regionPlaces, busyCity } from './geo.mjs';

// What a town's one-line description calls it (src/data/places.json), or null when it doesn't say. A "beach city" is there
// for the beach; a town "west of the capital" is not the capital, and one that was it long ago need not be a city.
const CITY = /\bcity\b|^City\b|(?<!\bof the |\b(?:first|former|ancient)(?: \w+)? )\b[Cc]apital\b(?<!\bold(?: \w+)? capital(?= of))|\bseat of government\b|\bmetropolis\b/i;
const SEA = /\b(beach(es)?|surf|seaside|sea resort|reefs?|snorkel\w*|diving)\b/i;
const BEACH_CITY = /\b(beach|seaside|resort)( resort)? city\b/i;
const described = (p) => (BEACH_CITY.test(p.why) ? 'beach' : CITY.test(p.why) && p.kind === 'place' ? 'city' : p.island ? 'island' : SEA.test(p.why) ? 'beach' : p.kind === 'sight' ? 'nature' : null);
const most = (kinds) => { const n = {}; for (const [k, by] of kinds) n[k] = (n[k] || 0) + by; return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] || null; };

// Islands by their name: neither a busy airport that carries it nor the island's main town makes them a city
const ISLE = /^(bali|crete|kreta|creta|madeira|sicily|sizilien|sardinia|sardinien|hawaii|mauritius|fuerteventura|gran canaria|lanzarote|tenerife|teneriffa|ibiza|menorca|mallorca|majorca|malta|penang|cebu|sal|boa vista|antigua|aruba|jersey|sint maarten|r[ée]union|isla .*|(?!rhode |staten ).* islands?)$/i;
const BEACH_NAME = /\b(beach|bay|ao|lak|nang|coast|costa(?! rica)|sands?|shore|cove|lagoon|playa|praia)\b/i;

// What a stop looks like, for any place in any language: what the trip says, then what Got a Plan knows of the town, then
// whether it has a busy airport of its own, then the sight or the region it is named after, then its name alone
export function kindOf(x = {}) {
  const name = bareName(x), found = describedPlace(x), p = found?.place, known = p && described(p);
  if (ISLE.test(name) && (!p || p.island)) return 'island';
  if (x.island) return known === 'city' ? 'city' : 'island';                 // Palermo and Belfast are on one, and still cities
  if (/\b(city|town)\b/i.test(name) && !found?.named) return 'city';         // "Phuket Town" is not the island it is on
  if (known && p.kind === 'place') return known;
  if (busyCity(x)) return 'city';
  if (known) return known;
  const region = p ? null : most(regionPlaces(x).map((q) => [described(q), 1]).filter(([k]) => k));
  return region || (BEACH_NAME.test(name) ? 'beach' : 'nature');
}
// A trip's picture: the kind most of its nights are spent in
export const tripKind = (stops = []) => most(stops.map((x) => [kindOf(x), x.nights || 0])) || 'island';
