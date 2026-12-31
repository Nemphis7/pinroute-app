// Airports and places: the lists Got a Plan already uses.
// airports.json rows: [iata, city, name, countryCode, lat, lon, large, scheduled, airportsServed, foreignServed]
// (OurAirports, public domain; the route counts say how busy an airport is today; scripts/build-airports.mjs rebuilds it)
// places-th.json: Got a Plan's curated Thailand stops, each with its nearest useful airport.
import { readFileSync } from 'node:fs';
import { creditOk } from './credit.mjs';
import { plainLetters } from './letters.mjs';
import { onBigIsland, sameIsland } from './hop.mjs';
import { isleOf } from './isles.mjs';

const load = (f) => JSON.parse(readFileSync(new URL(`./data/${f}`, import.meta.url), 'utf8'));
const AIR = load('airports.json');
const PLACES = load('places-th.json').places;

// The city a traveller would say they fly to. OurAirports names the municipality the airport stands in, which for
// many gateways is a suburb or a district ("Narita", "Sepang", "Kuta, Badung", "Ferno (VA)"): a trip that lands at
// NRT should start in Tokyo, not Narita. The few big ones are named here; elsewhere a region or district after the
// town is left out ("Manchester, Greater Manchester", "Pisa (PI)", "Toulouse/Blagnac"). The municipality stays
// searchable, and so do the words in brackets ("Gran Canaria (Las Palmas)", "Goa (Mopa)").
const CITY = {
  NRT: 'Tokyo', KIX: 'Osaka', NGO: 'Nagoya', CTS: 'Sapporo', ICN: 'Seoul', TPE: 'Taipei', KUL: 'Kuala Lumpur', DPS: 'Bali',
  CXR: 'Nha Trang', PQC: 'Phu Quoc', USM: 'Koh Samui', CEB: 'Cebu', GOI: 'Goa', GOX: 'Goa', ISB: 'Islamabad', MFM: 'Macau',
  BRU: 'Brussels', CRL: 'Brussels', STN: 'London', LTN: 'London', SEN: 'London', MXP: 'Milan', LIN: 'Milan', BGY: 'Bergamo',
  ATH: 'Athens', SAW: 'Istanbul', EDI: 'Edinburgh', PIK: 'Glasgow', MRS: 'Marseille', LYS: 'Lyon', NCE: 'Nice', LIL: 'Lille',
  BSL: 'Basel', OTP: 'Bucharest', KRK: 'Kraków', WMI: 'Warsaw', LJU: 'Ljubljana', ZAG: 'Zagreb', SKP: 'Skopje', TIA: 'Tirana',
  LEJ: 'Leipzig', FKB: 'Karlsruhe', HHN: 'Hahn', CGN: 'Cologne', GRZ: 'Graz', VCE: 'Venice', TSF: 'Treviso', NAP: 'Naples',
  FLR: 'Florence', GOA: 'Genoa', TRN: 'Turin', VRN: 'Verona', ADB: 'Izmir', CHQ: 'Chania', CFU: 'Corfu', FUE: 'Fuerteventura',
  ACE: 'Lanzarote', MAH: 'Menorca', DJE: 'Djerba', OUD: 'Oujda', DMM: 'Dammam', MRU: 'Mauritius', SID: 'Sal', BVC: 'Boa Vista',
  RUN: 'Réunion', SEZ: 'Mahé', ANU: 'Antigua', VRA: 'Varadero', MVD: 'Montevideo', IAD: 'Washington', EWR: 'New York',
  OST: 'Ostend', KLU: 'Klagenfurt', EFL: 'Kefalonia', KGS: 'Kos', CJU: 'Jeju', YQB: 'Quebec City',
  BRC: 'Bariloche', TUC: 'Tucumán', SCU: 'Santiago de Cuba',
  GIG: 'Rio de Janeiro', SDJ: 'Sendai', FSZ: 'Shizuoka', IBR: 'Ibaraki', SPN: 'Saipan', KUT: 'Kutaisi', NYO: 'Stockholm', EMA: 'East Midlands', MLA: 'Malta', FEZ: 'Fes',
};
const plainCity = (s) => String(s).replace(/\s*\(.*\)\s*$/, '').split(/\s*\/\s*/)[0].split(',')[0].trim() || String(s);
for (const r of AIR.a) {
  const city = CITY[r[0]] || plainCity(r[1]);
  if (city !== r[1]) { r[10] = r[1]; r[1] = city; }       // r[10]: the municipality as OurAirports has it
}
const BY = new Map(AIR.a.map((r) => [r[0], r]));
const COUNTRY = AIR.c || {};
const norm = (s) => plainLetters(String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()).replace(/[^a-z0-9]+/g, ' ').trim();

// The key a place's saved things are kept under: "Koh Phi Phi (Tonsai)" is "koh-phi-phi-tonsai", "São Paulo" is
// "sao-paulo", "Tromsø" is "tromso". A name whose letters are all of another script (京都, Αθήνα, 東京 23区) keeps them,
// so that two such places are two keys and not one empty one.
const latinKey = (s) => s.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const flat = (place) => String(place || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export function placeKey(place) {
  const s = plainLetters(flat(place)), latin = latinKey(s);
  return /[a-z]/.test(latin) || !/\p{L}/u.test(s) ? latin : s.normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
}
// What the stops of a trip are told apart by. The letters of every script count here: 札幌 (Hokkaido) is not 小樽 (Hokkaido),
// though their picks share a key. The ʻ in Lānaʻi counts as the apostrophe people type
export const nameKey = (place) => plainLetters(flat(place)).normalize('NFC').replace(/(?:[^\p{L}\p{M}\p{N}]|[\u02b0-\u02ff])+/gu, '-').replace(/^-|-$/g, '');
// The key such a name had until 27 Dec 2026, null when it is the same: a name with ł, ø, đ and the like had one without
// that letter ("troms"), names in another script shared one, empty or only their digits
export function oldPlaceKey(place) {
  const old = latinKey(flat(place));
  return old === placeKey(place) ? null : old;
}

// Other spellings and local names of the cities travellers type, to the name the airport list uses. Without this
// "Marrakech" finds nothing and "Wien" finds Kotzebue, Alaska.
const ALIAS = {
  marrakech: 'marrakesh', marrakesch: 'marrakesh', tangiers: 'tangier', tanger: 'tangier', fez: 'fes', saigon: 'ho chi minh city', 'ho chi minh': 'ho chi minh city', bombay: 'mumbai', calcutta: 'kolkata', peking: 'beijing',
  rangoon: 'yangon', cuzco: 'cusco', danang: 'da nang', wien: 'vienna', praha: 'prague', roma: 'rome', lisboa: 'lisbon',
  sevilla: 'seville', munchen: 'munich', muenchen: 'munich', koeln: 'cologne', koln: 'cologne', kopenhagen: 'copenhagen', kobenhavn: 'copenhagen', genf: 'geneva',
  geneve: 'geneva', zuerich: 'zurich', gothenburg: 'goteborg', napoli: 'naples', venezia: 'venice', firenze: 'florence',
  constantinople: 'istanbul', baki: 'baku', athina: 'athens', bruxelles: 'brussels', warszawa: 'warsaw',
  // the same cities as German, French, Spanish and Italian speakers write them
  mailand: 'milan', milano: 'milan', venedig: 'venice', venise: 'venice', venecia: 'venice', florenz: 'florence', neapel: 'naples', napoles: 'naples',
  torino: 'turin', genova: 'genoa', genua: 'genoa', nizza: 'nice', niza: 'nice', lissabon: 'lisbon', lisbonne: 'lisbon', vienne: 'vienna', viena: 'vienna',
  warschau: 'warsaw', varsovia: 'warsaw', varsovie: 'warsaw', praga: 'prague', bukarest: 'bucharest', bucuresti: 'bucharest', bucarest: 'bucharest', beograd: 'belgrade', belgrad: 'belgrade',
  krakau: 'krakow', cracow: 'krakow', cracovia: 'krakow', londres: 'london', londra: 'london', edimburgo: 'edinburgh', edimbourg: 'edinburgh', edinburg: 'edinburgh',
  bruessel: 'brussels', brussel: 'brussels', bruselas: 'brussels', antwerpen: 'antwerp', anvers: 'antwerp', copenhague: 'copenhagen', estocolmo: 'stockholm',
  ginebra: 'geneva', ginevra: 'geneva', atenas: 'athens', athenes: 'athens', atene: 'athens', estambul: 'istanbul', barcelone: 'barcelona', barcellona: 'barcelona',
  nurnberg: 'nuremberg', nuernberg: 'nuremberg', hanover: 'hannover', moskau: 'moscow', moskva: 'moscow', moscou: 'moscow', moscu: 'moscow',
  'sankt petersburg': 'st petersburg', 'saint petersburg': 'st petersburg', 'san petersburgo': 'st petersburg',
  korfu: 'corfu', corfou: 'corfu', kreta: 'heraklion', crete: 'heraklion', creta: 'heraklion', teneriffa: 'tenerife', mallorca: 'palma de mallorca', majorca: 'palma de mallorca',
  tokio: 'tokyo', pekin: 'beijing', seul: 'seoul', hongkong: 'hong kong', singapur: 'singapore', singapour: 'singapore', delhi: 'new delhi', 'neu delhi': 'new delhi', 'nueva delhi': 'new delhi', francfort: 'frankfurt am main', francoforte: 'frankfurt am main',
  katmandu: 'kathmandu', 'ha noi': 'hanoi', kairo: 'cairo', 'le caire': 'cairo', 'el cairo': 'cairo', 'il cairo': 'cairo', kapstadt: 'cape town', 'le cap': 'cape town', 'ciudad del cabo': 'cape town',
  algier: 'algiers', alger: 'algiers', argel: 'algiers', 'nueva york': 'new york', 'new york city': 'new york', 'mexiko stadt': 'mexico city', 'ciudad de mexico': 'mexico city',
  havanna: 'havana', 'la habana': 'havana', 'la havane': 'havana', 'santiago de chile': 'santiago',
};
const asked = (s) => { const q = norm(s); return ALIAS[q] || q; };

export function airport(code) {
  const r = BY.get(String(code || '').toUpperCase());
  return r ? { code: r[0], city: r[1], name: r[2], country: COUNTRY[r[3]] || r[3], lat: r[4], lon: r[5], served: r[8] || 0 } : null;
}

// Each airport's city, name, country and full town name as they are compared with what is typed, worked out once
let PLAIN = null;
// Airports matching a code, a city or an airport name; busiest first.
export function findAirports(query, limit = 8, { byCode = true } = {}) {
  const q = asked(query);
  if (!q) return [];
  const exact = byCode && q.length === 3 ? airport(q) : null;
  const hits = [];
  PLAIN ||= AIR.a.map((r) => [norm(r[1]), norm(r[2]), norm(COUNTRY[r[3]] || r[3]), r[10] ? norm(r[10]) : '']);
  for (let i = 0; i < AIR.a.length; i++) {
    const r = AIR.a[i];
    if (exact && r[0] === exact.code) continue;
    const [city, name, country, muni] = PLAIN[i];
    const score = city === q ? 3 : city.startsWith(q) ? 2 : name.includes(q) || country === q || (muni && ` ${muni}`.includes(` ${q}`)) ? 1 : 0;
    // Among the airports of one city, the one with most flights first, those abroad counting three times: Tehran is
    // Imam Khomeini, not Mehrabad with its domestic flights
    if (score) hits.push([score, (r[8] || 0) + 2 * (r[9] || 0), r[0]]);
  }
  // Airstrips without scheduled flights ("lisb" finding Cape Lisburne LRRS) only show when nothing with flights matches
  const live = hits.filter((h) => BY.get(h[2])[7]);
  if (live.length) hits.splice(0, hits.length, ...live);
  hits.sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  const list = hits.slice(0, limit).map((h) => airport(h[2]));
  if (!exact) return list;
  // Three letters are a code or the start of a city: a small airport with that code ("MUN", Maturín) follows the
  // busy cities that start so ("Munich"); a big one ("BER") stays first
  const r = BY.get(exact.code), small = !r[6] && exact.served < 10;
  const ahead = small ? list.findIndex((a, i) => !(hits[i][0] >= 2 && a.served > exact.served)) : 0;
  list.splice(ahead < 0 ? list.length : ahead, 0, exact);
  return list.slice(0, limit);
}

// Got a Plan's Thailand place a typed stop names, if any. The whole name, or its words as words: "Khao Sok" and
// "Koh Lanta Yai" find theirs, "Favignana" is not "Nan" and "Paisley" is not "Pai".
const words = (s) => ` ${norm(s)} `;
function curatedFor(text) {
  const q = norm(text);
  if (!q) return null;
  const wq = words(q);
  return PLACES.find((x) => norm(x.id) === q.replace(/ /g, '-') || norm(x.name) === q || norm(x.short) === q)
    || PLACES.find((x) => words(x.name).includes(wq) || wq.includes(words(x.short)))
    || null;
}

// The place of that name on Got a Plan's list of a country: under its own name, under another one for the same town ("Marrakech"
// for Marrakesh, "New Delhi" for Delhi), or, near an airport, without what kind of place it is and written in one piece ("Zion
// National Park" for Zion, "Skye" for the Isle of Skye, "Halong Bay" for Ha Long Bay)
const plain = (n) => norm(String(n).replace(/\s*\(.*?\)/g, '').split(',')[0]);
const PARK = /\b(national park|np)\b/g, KIND = /\b(the|national reserve|(game|nature|biosphere) reserve|islands?|isles? of|isla|ilha|ile|archipelago|peninsula|lakes?|mount|mt|glacier|crater|valley|gorge|falls|bay|beach|desert|caves?|tunnels|salt mine|rice terraces|castle|fort|monastery|temples?|ruins|ruinas|city|town)\b/g;
const core = (n) => { const all = plain(n).replace(PARK, ' '), bare = all.replace(KIND, ' ').replace(/ /g, ''); return bare.length > 2 ? bare : all.replace(/ /g, ''); };
// Names people use for a place that is on the list of its country under another one, or for a town inside a listed region, then with
// the town's own spot
const LISTED_AS = {
  ES: { granada: 'alhambra' }, JP: { 'mount fuji': 'kawaguchiko', 'mt fuji': 'kawaguchiko', fuji: 'kawaguchiko', 'fuji five lakes': 'kawaguchiko', 'mount koya': 'koyasan' },
  KE: { 'masai mara': 'maasai mara' }, MY: { melaka: 'malacca', penang: 'george town' }, IN: { alappuzha: 'alleppey', amritsar: 'golden temple' }, CZ: { pilsen: 'plzen' },
  DK: { helsingor: 'kronborg castle', elsinore: 'kronborg castle' }, AU: { 'ayers rock': 'uluru', yulara: 'uluru', katoomba: 'blue mountains' }, NZ: { 'mount cook': 'aoraki mount cook', paihia: ['bay of islands', -35.282, 174.091], russell: ['bay of islands', -35.262, 174.122] },
  CN: { 'great wall': 'mutianyu great wall', 'great wall of china': 'mutianyu great wall', huashan: 'mount hua', longsheng: 'longji rice terraces' }, PA: { 'san blas': 'guna yala', 'san blas islands': 'guna yala' },
  GE: { stepantsminda: 'kazbegi' }, CH: { jungfrau: 'jungfraujoch' }, PH: { bohol: 'panglao' }, ID: { kuta: ['seminyak', -8.722, 115.172], 'gili trawangan': ['gili islands', -8.35, 116.038], 'gili meno': ['gili islands', -8.35, 116.057], 'gili air': ['gili islands', -8.358, 116.082] },
  ZA: { 'cape winelands': 'stellenbosch', 'garden route': 'knysna' }, EG: { 'st catherine': 'saint catherine s monastery', 'saint catherine': 'saint catherine s monastery' }, MT: { gozo: 'victoria' }, BZ: { 'ambergris caye': 'san pedro' },
  SN: { 'lac rose': 'lake retba', 'sine saloum': 'saloum delta', 'sine saloum delta': 'saloum delta' }, TT: { tobago: 'scarborough' }, MZ: { vilanculos: 'vilanculo' }, TR: { urgup: ['goreme', 38.631, 34.912], uchisar: ['goreme', 38.63, 34.805] },
  RO: { transylvania: 'brasov' }, PE: { nazca: 'nazca lines', nasca: 'nazca lines', ica: 'huacachina', urubamba: 'sacred valley' }, MA: { 'atlas mountains': 'imlil', 'high atlas': 'imlil', 'sahara desert': 'merzouga' },
  IS: { 'golden circle': 'geysir', 'diamond beach': 'jokulsarlon' }, NO: { geiranger: 'geirangerfjord' }, GB: { portree: ['isle of skye', 57.413, -6.194], skye: 'isle of skye', windermere: ['lake district', 54.38, -2.907], keswick: ['lake district', 54.601, -3.135] },
  VN: { 'mekong delta': 'can tho', 'tam coc': 'ninh binh' }, SI: { 'soca valley': 'soca river' }, DE: { 'rothenburg ob der tauber': 'rothenburg' },
};
const listedAs = (cc, key) => { const [name, lat, lon] = [LISTED_AS[cc]?.[key]].flat(); return { name: name || asked(key), spot: lat == null ? {} : { lat, lon } }; };
const row = (p, cc) => ({ region: COUNTRY[cc] || p.region || null, lat: p.lat, lon: p.lon, iata: p.iata || null, island: !!p.island });
function listed(text, cc) {
  const key = plain(text), whole = norm(text), as = listedAs(cc, key), list = key ? curatedPlaces(cc) : [];
  const own = list.find((x) => plain(x.name) === whole) || list.find((x) => plain(x.name) === key), p = own || list.find((x) => asked(plain(x.name)) === as.name);
  return p ? { ...row(p, cc), ...(!own && as.spot) } : null;
}
// A place by its name within the given countries: one Got a Plan knows there, else the city of that name with an
// airport there
function placeIn(text, countries) {
  const q = asked(text);
  if (!q) return null;
  for (const cc of countries) {
    if (cc === 'TH') continue;                                   // Thailand's own list is read below, with its looser names
    const p = listed(text, cc);
    if (p) return { place: String(text).trim(), placeId: null, ...p };
  }
  const a = findAirports(text, 40, { byCode: false }).find((x) => countries.includes(countryOf(x.code)) && norm(x.city) === q);   // the city itself: "Porto" in Brazil is not Porto Alegre
  return a && countryOf(a.code) !== 'TH' ? { place: String(text).trim(), placeId: null, region: a.country, lat: a.lat, lon: a.lon, iata: a.code, island: false } : null;
}

// A name that is a place on Got a Plan's lists outside Thailand (Thailand's own is read by curatedFor), in one
// country only: its position and airport. A name two countries' lists share is left to the trip's country.
let known = null;
function knownPlace(text) {
  if (!known) {
    known = new Map();
    for (const cc of new Set([...Object.keys(PICKS), ...Object.keys(SIGHTS)])) {
      if (cc === 'TH') continue;
      const list = curatedPlaces(cc), add = (k, p) => p && k && known.set(k, [...(known.get(k) || []), { ...p, cc }]);
      for (const p of list) for (const k of new Set([plain(p.name), asked(plain(p.name))])) add(k, p);
      for (const k of Object.keys(LISTED_AS[cc] || {})) { const { name, spot } = listedAs(cc, k), p = list.find((x) => plain(x.name) === name); add(k, p && { ...p, ...spot }); }
    }
  }
  const key = plain(text), list = known.get(key) || known.get(asked(key)) || [];
  const p = list[0];
  if (!p || list.some((x) => x.cc !== p.cc)) return null;
  return { place: String(text).trim(), placeId: null, region: COUNTRY[p.cc] || p.region || null, lat: p.lat, lon: p.lon, iata: p.iata || null, island: !!p.island, cc: p.cc };
}

// Where the lists put a place that came with its airport but no position: Kyoto with Kansai's airport is Kyoto, not the airport's
// island 75 km away. It is looked for in the airport's country, unless the airport's own town has that name (Portland in Maine), then
// on any one country's list, not further off than people travel from an airport (Lake Constance with Zurich's). Next, without what
// kind of place it is ("Zion National Park" for Zion). Last, a town on the airport's island or coast whose name begins with the one
// given ("Ibiza" for Ibiza Town), or a nearer one the other way round ("Palma de Mallorca" for Palma; "Baños de Cuenca" is not Baños).
// One the list has with this very airport comes before the others: Kuta with Lombok's airport is Kuta Lombok, with Bali's it is Bali's.
const SAME_LAND_KM = 1200, FROM_AIRPORT_KM = 350, NAMED_KM = 250, LONGER_KM = 100;
// Towns in the same country with the name of a listed one: with an airport nearer to these, they are meant, and the lists don't know them
const NAMESAKES = { US: { charleston: [38.35, -81.63], 'las vegas': [35.6, -105.22] }, CN: { suzhou: [33.64, 116.98] } };
const sameShore = (a, b) => isleOf(a) === isleOf(b) && (onBigIsland(a) || onBigIsland(b) ? sameIsland(a, b) : true);
function listedFor(text, ap) {
  const cc = countryOf(ap.code), q = plain(text), off = (p) => (p ? km(p, ap) ?? 1e9 : 1e9), its = norm(ap.city) === asked(q), other = NAMESAKES[cc]?.[q];
  if (!q || (other && km({ lat: other[0], lon: other[1] }, ap) < NAMED_KM)) return null;
  // "Nashville, Indiana" with Indianapolis' airport is not Tennessee's; "Cusco, Peru" says nothing new
  const more = norm(text).slice(q.length).trim(), limit = its || (more && more !== norm(COUNTRY[cc])) ? FROM_AIRPORT_KM : SAME_LAND_KM;
  const list = curatedPlaces(cc), here = listed(text, cc), exact = list.some((x) => [q, norm(text)].includes(plain(x.name)));
  const alike = list.filter((x) => core(x.name) === core(listedAs(cc, q).name)), begun = list.filter((x) => `${plain(x.name)} `.startsWith(`${q} `) || (`${q} `.startsWith(`${plain(x.name)} `) && off(x) <= LONGER_KM));
  const own = !exact && here?.iata !== ap.code && [...alike, ...begun].find((x) => x.iata === ap.code && off(x) <= FROM_AIRPORT_KM);
  if (own) return row(own, cc);
  if (off(here) <= limit) return here;
  const else_ = knownPlace(text), nearest = (l) => l.sort((x, y) => off(x) - off(y))[0];
  if (off(else_) <= FROM_AIRPORT_KM) return else_;
  const p = nearest(alike.filter((x) => off(x) <= FROM_AIRPORT_KM)) || (!its && nearest(begun.filter((x) => off(x) <= NAMED_KM && sameShore(x, ap))));
  return p ? row(p, cc) : null;
}

// The airport given for a place, or the busiest of the same town where that one has no flights any more: Claude may still
// name Pokhara's old airport (PKR), which lost them all to the new one (PHH), and trips saved with it keep it
export function inUse(code) {
  const a = airport(code), r = a && BY.get(a.code);
  if (!r || r[7]) return a;
  const next = AIR.a.filter((x) => x[7] && x[3] === r[3] && x[1] === r[1] && km(a, { lat: x[4], lon: x[5] }) < 80).sort((x, y) => (y[8] || 0) - (x[8] || 0))[0];
  return next ? airport(next[0]) : a;
}

// A stop typed by the traveller ("Ao Nang", "Koh Lanta", "Hoi An") → name, coordinates and its airport. Got a Plan's
// Thailand list knows its places; anywhere else Claude gives the nearest airport and, best, the place's own position.
// Where Claude gives a position or an airport outside Thailand, a same-named Thai place is not the one meant.
// A name alone can be a town in several countries (Lagos in the Algarve and in Nigeria, Valencia, San José): with the
// countries the trip is in (`countries`, their codes), the one there is meant before a busier namesake elsewhere.
export function resolvePlace(text, airportHint, { lat, lon, island, countries, land } = {}) {
  const hint = airportHint ? inUse(airportHint) : null;
  const at = Number.isFinite(lat) && Number.isFinite(lon);
  let p = curatedFor(text);
  // On a trip that is in Thailand too, a Thai place Got a Plan knows stays that place ("Nan" is not Nanjing)
  if (!hint && !at && countries?.length && !(p && countries.includes('TH'))) { const here = placeIn(text, countries); if (here) return { ...here, island: here.island || !!island }; }
  if (p && at && km(p, { lat, lon }) > 150) p = null;
  if (p && hint && countryOf(hint.code) !== 'TH') p = null;
  if (at && !p) {
    const a = hint || nearestAirport({ lat, lon }, land);
    return { place: String(text).trim(), placeId: null, region: a?.country || null, lat, lon, iata: a?.code || null, island: !!island };
  }
  // The stop keeps the traveller's own words ("Khao Sok"), Got a Plan's list adds where it is and its airport
  if (p) return { place: String(text).trim(), placeId: p.id, region: p.region, lat: p.lat, lon: p.lon, iata: hint ? hint.code : p.iata, island: p.island };
  const there = hint && listedFor(text, hint);
  if (there) return { place: String(text).trim(), placeId: null, region: there.region, lat: there.lat, lon: there.lon, iata: hint.code, island: there.island || !!island };
  // A place name is not an airport code: "Goa" is not Genoa (GOA)
  // The airport search also finds an airport by its own name or a word behind its city ("Oxford" finds Waterford
  // Oxford County in the US, "Tikal" the airport at Flores), and by the first letters of its city ("Taba" finds
  // Tabatinga, "Tamarin" Tamarindo). Only a city that is the name, or begins with it as whole words ("Newcastle upon
  // Tyne", "Frankfurt am Main"), is the place for certain
  const q = asked(text), hits = hint ? [] : findAirports(text, 8, { byCode: false });
  const own = hits.find((a) => { const c = norm(a.city); return c === q || c.startsWith(`${q} `); }) || null;
  // Otherwise a place Got a Plan knows in one country only ("Kyoto", "Nara", "Hoi An", "Oxford"), inside the trip's
  // countries when those are known ("Newcastle" stays Newcastle upon Tyne, not the one in Australia: its city is the name)
  if (!hint && !own) { const k = knownPlace(text); if (k && (!countries?.length || countries.includes(k.cc))) { const { cc, ...place } = k; return { ...place, island: place.island || !!island }; } }
  // Then an airport whose full name of its town, or one of the names in brackets behind it, is what was typed
  // ("Dallas-Fort Worth", "Naha" for Okinawa, "Tocumen" for Panama City)
  const also = (a) => { const full = BY.get(a.code)[10]; return !!full && [full, ...(full.match(/\(([^)]*)\)/)?.[1].split(',') || [])].some((x) => norm(x) === q); };
  // Last, the busiest city that starts with what was typed: "Ica" is not Chicago, "Leh" not Lehigh Valley. A name with an ø
  // or ł is no such start: the towns Łeba and Ełk in Poland are not Lebanon and Elko in the US
  const a = hint || own || hits.find(also) || (hits[0] && plainLetters(String(text)) === String(text) && norm(hits[0].city).startsWith(q) ? hits[0] : null);
  if (a) return { place: String(text).trim(), placeId: null, region: a.country, lat: a.lat, lon: a.lon, iata: a.code, island: !!island };
  return { place: String(text).trim(), placeId: null, region: null, lat: null, lon: null, iata: null, island: false };
}

// A saved stop that an older, looser match tied to a Thai place its name only contains ("Favignana" → Nan): it goes
// back to where its own airport is, or to no position at all, rather than drawing the route across the world. One a few km
// from the place that name stands for today stays as it was saved: Railay, once part of Ao Nang's entry.
export function repairStop(s) {
  if (!s?.placeId) return s;
  const p = curatedFor(s.place);
  if (p && (p.id === s.placeId || (km(p, s) ?? 1e9) < 15)) return s;
  const a = s.iata && countryOf(s.iata) !== 'TH' ? airport(s.iata) : null;
  return { ...s, placeId: null, region: a?.country || null, lat: a ? a.lat : null, lon: a ? a.lon : null, iata: a?.code || null };
}

// Airports with scheduled flights within `within` km of a point, busiest first. International ones fly abroad.
export function airportsNear(p, within, { international = true } = {}) {
  const out = [];
  for (const r of AIR.a) {
    if (!r[7] || (international && !r[9])) continue;
    const d = km(p, { lat: r[4], lon: r[5] });
    if (d <= within) out.push({ ...airport(r[0]), km: d, international: !!r[9] });
  }
  return out.sort((a, b) => b.served - a.served || a.km - b.km);
}

// The airports within reach of a point that a traveller would think of leaving from: any with flights abroad within
// `within` km, in whatever country. Distance is weighed against how many airports each one flies to, so a short hop to
// a mid-size airport and a longer trip to a big hub both make it, and a small one far off doesn't (Basel: Zurich,
// Stuttgart, Geneva, Milan; not the busiest few alone, nor the closest airstrips). The pick comes nearest first, or
// best first with `nearestFirst` false; `skip` leaves out codes already chosen.
const tripCost = (a) => Math.max(a.km, 15) / a.served ** 0.75;
export function airportsInReach(p, { within = 260, limit = 4, skip = [], nearestFirst = true } = {}) {
  const pick = airportsNear(p, within).filter((a) => a.served >= 20 && !skip.includes(a.code)).sort((a, b) => tripCost(a) - tripCost(b)).slice(0, limit);
  return nearestFirst ? pick.sort((a, b) => a.km - b.km) : pick;
}

// The airports within reach of the place a query names, a city or an airport code, besides the ones it found: none
// for a query that is a country or only part of a name. A city's first words name it ("Frankfurt" for Frankfurt am
// Main) when no other city found starts with them ("San" or "New" name none).
export function reachOf(query, found) {
  const top = found[0], q = asked(query);
  if (!top || !q) return [];
  const city = norm(top.city), starts = (a) => norm(a.city).startsWith(`${q} `);
  const named = city === q || top.code === String(query).trim().toUpperCase() || (starts(top) && found.every((a) => !starts(a) || norm(a.city) === city));
  return named ? airportsInReach(top, { skip: found.map((a) => a.code) }) : [];
}

// A country's airports with flights abroad, one per city (its busiest), busiest first: where a trip there can land
export function countryAirports(cc, limit = 6) {
  const byCity = new Map();
  for (const r of AIR.a) {
    if (r[3] !== cc || !r[7] || !r[9]) continue;
    const city = String(r[1]).replace(/\s*\(.*\)\s*$/, '');
    if (!byCity.has(city) || (r[8] || 0) > (byCity.get(city)[8] || 0)) byCity.set(city, r);
  }
  return [...byCity.values()].sort((a, b) => (b[8] || 0) - (a[8] || 0)).slice(0, limit).map((r) => airport(r[0]));
}

// The other big airports with flights abroad in the same city as `code` (Tokyo: HND beside NRT; London: LGW, STN beside
// LHR), busiest first. A city's second airport is often where the cheaper or the direct flights go.
export function cityAirports(code, minServed = 40) {
  const me = BY.get(String(code || '').toUpperCase());
  if (!me) return [];
  const city = String(me[1]).replace(/\s*\(.*\)\s*$/, '');
  return AIR.a.filter((r) => r[0] !== me[0] && r[3] === me[3] && r[7] && r[9] && (r[8] || 0) >= minServed
    && String(r[1]).replace(/\s*\(.*\)\s*$/, '') === city).sort((a, b) => (b[8] || 0) - (a[8] || 0)).map((r) => airport(r[0]));
}

// The airport a traveller would use for a place, within 300 km: close to it, and with flights to many places. Distance is
// weighed against how many airports it flies to (those abroad count three times: they are the ones most trips arrive
// on), with the weight on being close: Florence and Venice have their own airports, not Bologna's, which is busier and
// 85 and 130 km off; Siena has Florence's, not Rome's. The first 25 km all count the same (London is Heathrow, not City).
// Where the country the place stands in is known (`land`, its code: the server reads it off the map), an airport in
// another country counts as twice as far, unless it is the town's own, within 25 km (Basel's stands in France):
// Ein Gedi is Tel Aviv, not Amman across the border; Petra is Amman, not Tel Aviv. The weights were set against the airports stored by hand for the 3,700 places on Got a Plan's lists: this
// picks the same one for three in four, the busiest within 150 km did for 60%.
export function nearestAirport(p, land = null) {
  let best = null;
  for (const r of AIR.a) {
    if (!r[7]) continue;
    const d = km(p, { lat: r[4], lon: r[5] });
    if (d == null || d > 300) continue;
    const cost = (Math.max(d, 25) / (Math.max(r[8] || 0, 1) + 2 * (r[9] || 0)) ** 0.4) * (land && r[3] !== land && d > 25 ? 2 : 1);
    if (!best || cost < best.cost) best = { code: r[0], cost };
  }
  return best ? airport(best.code) : null;
}

// Great-circle distance in km
export function km(a, b) {
  if (a?.lat == null || b?.lat == null) return null;
  const R = 6371, rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

// How well an airport is linked inside its own country, so that the product of two airports' numbers says how likely a flight
// without a change is between them: the airports each one flies to there, against all such links of the country. 0.25 and more
// means there is one for five pairs in six, less for one in eight (against the routes flown in December 2026)
let INLAND = null;
export function inlandLinks(code) {
  const own = (r) => Math.max(0, (r[8] || 0) - (r[9] || 0));
  INLAND ||= AIR.a.reduce((m, r) => m.set(r[3], (m.get(r[3]) || 0) + own(r)), new Map());
  const r = BY.get(String(code || '').toUpperCase());
  return r ? Math.round((own(r) / Math.sqrt(Math.max(1, INLAND.get(r[3])))) * 1000) / 1000 : 0;
}

// The same for flights over a border: the airports abroad each one flies to, against all such links of the airports in other
// countries within 1,200 km. 0.5 and more means there is one for half the pairs, less for one in sixteen
const ABROAD_KM = 1200;
export function linksAbroad(code) {
  const r = BY.get(String(code || '').toUpperCase()), p = r && { lat: r[4], lon: r[5] };
  if (!r?.[9]) return 0;
  const around = AIR.a.reduce((n, q) => n + (q[9] && q[3] !== r[3] && km(p, { lat: q[4], lon: q[5] }) <= ABROAD_KM ? q[9] : 0), 0);
  return Math.round((r[9] / Math.sqrt(Math.max(1, around))) * 1000) / 1000;
}

// The country an airport is in, as its two-letter code
export const countryOf = (code) => BY.get(String(code || '').toUpperCase())?.[3] || null;
export const countryName = (cc) => COUNTRY[cc] || null;
export const countryCodes = () => Object.keys(COUNTRY);

// Places to visit in a country that a traveller can reach: one per city with scheduled flights (its busiest airport),
// busiest first. Used as the pins to tap when building a route on the map, where Got a Plan has no curated list.
export function countryCities(cc, limit = 24) {
  const byCity = new Map();
  for (const r of AIR.a) {
    if (r[3] !== cc || !r[7]) continue;
    if (!byCity.has(r[1]) || (r[8] || 0) > (byCity.get(r[1])[8] || 0)) byCity.set(r[1], r);
  }
  return [...byCity.values()].sort((a, b) => (b[8] || 0) - (a[8] || 0)).slice(0, limit)
    .map((r) => ({ name: r[1], lat: r[4], lon: r[5], iata: r[0], region: COUNTRY[r[3]] || r[3], served: r[8] || 0 }));
}

// Places worth a stop that aren't airport cities, for countries travellers go round by train: without them the map
// builder offers only cities with flights (Japan would have Komatsu but not Kyoto). Each with its nearest airport
// with scheduled flights. [name, lat, lon, airport, region, island]
const SIGHTS = {
  JP: [
    ['Tokyo', 35.681, 139.767, 'HND', 'Kanto'], ['Kyoto', 35.012, 135.768, 'KIX', 'Kansai'], ['Osaka', 34.694, 135.502, 'KIX', 'Kansai'],
    ['Nara', 34.685, 135.805, 'KIX', 'Kansai'], ['Hakone', 35.232, 139.107, 'HND', 'Kanto'], ['Kawaguchiko (Mount Fuji)', 35.501, 138.764, 'HND', 'Chubu'],
    ['Nikko', 36.72, 139.698, 'HND', 'Kanto'], ['Kamakura', 35.319, 139.547, 'HND', 'Kanto'], ['Kanazawa', 36.561, 136.656, 'KMQ', 'Chubu'],
    ['Takayama', 36.146, 137.252, 'TOY', 'Chubu'], ['Shirakawa-go', 36.258, 136.906, 'TOY', 'Chubu'], ['Matsumoto', 36.238, 137.972, 'MMJ', 'Chubu'],
    ['Nagoya', 35.182, 136.907, 'NGO', 'Chubu'], ['Hiroshima', 34.385, 132.455, 'HIJ', 'Chugoku'], ['Miyajima', 34.296, 132.32, 'HIJ', 'Chugoku', true],
    ['Himeji', 34.839, 134.694, 'KIX', 'Kansai'], ['Kobe', 34.69, 135.196, 'UKB', 'Kansai'], ['Koyasan', 34.213, 135.586, 'KIX', 'Kansai'],
    ['Kumano Kodo', 33.84, 135.773, 'SHM', 'Kansai'], ['Naoshima', 34.46, 133.995, 'TAK', 'Shikoku', true], ['Fukuoka', 33.59, 130.402, 'FUK', 'Kyushu'],
    ['Sendai', 38.268, 140.869, 'SDJ', 'Tohoku'], ['Sapporo', 43.062, 141.354, 'CTS', 'Hokkaido'], ['Furano', 43.342, 142.383, 'AKJ', 'Hokkaido'],
    ['Okinawa', 26.212, 127.681, 'OKA', 'Okinawa', true],
  ],
};
const sightId = (cc, name) => `${cc.toLowerCase()}-${name.toLowerCase().replace(/\s*\(.*\)/, '').replace(/[^a-z0-9]+/g, '-')}`;

// Got a Plan's curated places for a country, when it has them (Thailand's full list, Japan's sights)
const PICKS = load('places.json');
// A stored photo whose licence needs an author but has none is left out (the place falls back to the live look-up)
const PHOTOS = (() => { try { return Object.fromEntries(Object.entries(load('photos.json')).filter(([, p]) => creditOk(p))); } catch { return {}; } })();
// The picture files Got a Plan hands out itself: a stored photo left out above is not served either
const PHOTO_FILES = new Set(Object.values(PHOTOS).flatMap((p) => [p.f, p.s]).filter(Boolean));
export const hasCuratedPhoto = (file) => PHOTO_FILES.has(file);
const pickKey = (n) => norm(String(n).replace(/\s*\(.*\)/, ''));
// The places worth a visit in each of the five sample countries, each with a line on why and what to do there
const pick = ([name, lat, lon, iata, region, island, why, doing, kind]) => ({ id: sightId('xx', name).slice(3), name, lat, lon, iata, region, island: !!island, why, do: doing, kind: kind === 's' ? 'sight' : 'place' });
// The places.json picks of one country, as they are (no airport cities added), and the countries that have them:
// the trip guide pages (/plan/<country>, src/pages.mjs) are built from these
export const placePicks = (cc) => (PICKS[cc] || []).map(pick);
export const pickCountries = () => Object.keys(PICKS);

export function curatedPlaces(cc) {
  const base = cc === 'TH' ? PLACES.map((p) => ({ id: p.id, name: p.name.split(' & ')[0], lat: p.lat, lon: p.lon, iata: p.iata, region: p.region, island: !!p.island }))
    : (SIGHTS[cc] || []).map(([name, lat, lon, iata, region, island]) => ({ id: sightId(cc, name), name, lat, lon, iata, region, island: !!island }));
  const picks = (PICKS[cc] || []).map(pick);
  if (!picks.length) return base;
  const out = picks.map((q) => {
    const id = `${cc.toLowerCase()}-${q.id}`, ph = PHOTOS[id];
    return { ...q, id, ...(ph ? { photo: ph.f, thumb: ph.s || null, credit: { by: ph.by, lic: ph.lic, src: ph.src } } : {}) };
  });
  // Places Got a Plan knew before stay, without a card, so the map never loses a pin
  for (const b of base) if (!out.some((q) => pickKey(q.name) === pickKey(b.name) || (km(q, b) ?? 1e9) < 15)) out.push(b);
  return out;
}

// The photo Got a Plan already has for a place, by its name and where it is: for a stop or a suggested place that is
// one of the places it knows, so no lookup is needed. With no position, only a name no other known place shares.
let byName = null;
export function curatedPhoto({ name, lat, lon }) {
  if (!byName) {
    byName = new Map();
    for (const cc of Object.keys(PICKS)) for (const p of curatedPlaces(cc)) if (p.photo) { const k = pickKey(p.name); byName.set(k, [...(byName.get(k) || []), p]); }
  }
  const same = byName.get(pickKey(name)) || [], here = { lat, lon };
  const p = Number.isFinite(lat) && Number.isFinite(lon) ? same.find((q) => (km(q, here) ?? 1e9) < 30) : same.length === 1 ? same[0] : null;
  return p ? { photo: p.photo, thumb: p.thumb || p.photo, credit: p.credit } : null;
}

// ---- what Got a Plan knows of a stop, for its picture (src/kind.mjs)
// A stop's name without what follows a comma or stands in brackets: "Paris, France", "Bali (Ubud)"
export const bareName = (x) => String(x?.place || x?.name || '').replace(/\s*\(.*?\)/g, '').split(',')[0].trim();
// The names it may go by: as typed, and as the lists spell it
const namesOf = (x) => { const q = norm(bareName(x)); return q ? [...new Set([q, ALIAS[q] || q])] : []; };
const placed = (x) => Number.isFinite(x.lat) && Number.isFinite(x.lon);
// An airport's own position stands in for a stop whose position nobody gave: the stop is somewhere around it, not there
const atAirport = (x) => { const a = airport(x.iata); return !!a && (km(a, x) ?? 1e9) < 0.5; };
// One place under two names: the name in another spelling or language ("Roma" and "Rome"), or the very same spot. Never by how near
// they are alone, as Krabi and Koh Phi Phi share an airport 40 km apart, nor by a position that is only the airport's
const SPOT_KM = 2;
export function onePlace(a, b) {
  const key = placeKey(a.place), name = asked(a.place);
  return (!!key && key === placeKey(b.place)) || (!!name && name === asked(b.place)) || (placed(a) && placed(b) && !atAirport(a) && !atAirport(b) && km(a, b) <= SPOT_KM);
}
const within = (x, reach) => (q) => !placed(x) || km(q, x) < (atAirport(x) ? 300 : reach);
let lists = null;
function placeLists() {
  if (lists) return lists;
  const names = new Map(), regions = new Map(), towns = [];
  const add = (m, k, p) => { if (k) m.set(k, [...(m.get(k) || []), p]); };
  for (const cc of pickCountries()) for (const p of placePicks(cc)) {
    for (const k of namesOf(p)) add(names, k, p);
    for (const k of new Set([norm(p.region), norm(COUNTRY[cc])])) add(regions, k, p);
    if (p.kind === 'place') towns.push(p);
  }
  return (lists = { names, regions, towns });
}
// The described places in the region or country a stop is named after ("Algarve", "Andalusia"); a region of that name
// on the other side of the world is another one
export function regionPlaces(x) {
  for (const k of namesOf(x)) { const l = (placeLists().regions.get(k) || []).filter(within(x, 1000)); if (l.length) return l; }
  return [];
}
// The described place a stop is, by its name ("Valencia" in Spain, not in Venezuela): { place, named: true }; or the town
// it lies in, by where it is: { place, named: false }
export function describedPlace(x) {
  const { names, towns } = placeLists();
  for (const k of namesOf(x)) {
    const same = (names.get(k) || []).filter(within(x, 100));
    if (placed(x)) same.sort((a, b) => km(a, x) - km(b, x)); else if (same.length > 1) continue;
    if (same.length) return { place: same[0], named: true };
  }
  if (!placed(x) || atAirport(x) || regionPlaces(x).length) return null;
  let best = null, far = 8;
  for (const q of towns) { if (Math.abs(q.lat - x.lat) > 0.08) continue; const d = km(q, x); if (d < far) { best = q; far = d; } }
  return best && { place: best, named: false };
}
// Where a stop stands on the maps: where it is, and for one that only has its airport's position the place itself, when the
// lists know it (Porto is on its river, not at the airport 12 km out). One they don't know is marked `about`: the place is
// somewhere around that airport. For drawing alone; legs and distances keep the position the trip has.
export function onMap(x) {
  if (!placed(x) || !atAirport(x)) return x;
  const found = describedPlace(x);
  return found?.named ? { ...x, lat: found.place.lat, lon: found.place.lon } : { ...x, about: true };
}
// Whether a stop is a city with an airport of its own that serves many places: "Leeds", "Frankfurt" (am Main), "Graz".
// A country or region is not the city its name begins ("Mexico", "Kansas")
const MANY = 10;
let busy = null;
export function busyCity(x) {
  busy ||= AIR.a.filter((r) => r[7] && (r[8] || 0) >= MANY).map((r) => ({ city: norm(r[1]), lat: r[4], lon: r[5] }));
  const keys = namesOf(x), starts = placed(x) ? keys.filter((k) => k.length > 2 && !busy.some((a) => a.city === `${k} city`)) : [];
  return busy.some((a) => (keys.includes(a.city) || starts.some((k) => a.city.startsWith(`${k} `) || (atAirport(x) && a.city.startsWith(k)))) && within(x, 80)(a));
}
