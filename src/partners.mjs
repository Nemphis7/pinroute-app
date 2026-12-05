// Every booking programme Got a Plan can earn from, in one place. Each is built in from the start, so once a programme
// accepts Got a Plan, switching it on is one line in Railway and no code change:
//   PARTNER_LINKS=viator,tripadvisor,expedia,hotelscom,12go,omio
// (the older TOUR_PARTNER_LINKS and TRANSPORT_PARTNER_LINKS still work and are read the same way.)
// All of them need TRAVELPAYOUTS_MARKER, TRAVELPAYOUTS_TOKEN and TRAVELPAYOUTS_TRS: the Links API turns a plain search
// into a partner link, and only for a programme the Travelpayouts project is connected to.
// A programme that is not switched on stays invisible: nothing in the planner mentions it and no request is made for it.
// A link the Links API can't convert is dropped too, never shown plain, so the screen has no link that earns nothing.
import * as tp from './providers/travelpayouts.mjs';

export const PROGRAMMES = {
  tripcom: { name: 'Trip.com', kinds: ['flight'], on: true },                // connected: its flight links already work
  getyourguide: { name: 'GetYourGuide', kinds: ['tour'], on: true },
  klook: { name: 'Klook', kinds: ['tour'], on: true },
  airalo: { name: 'Airalo', kinds: ['esim'], on: true },                     // Airalo and Saily made links on 4 Dec 2026
  saily: { name: 'Saily', kinds: ['esim'], on: true },
  viator: { name: 'Viator', kinds: ['tour'] },
  tripadvisor: { name: 'Tripadvisor', kinds: ['tour'] },                     // Tripadvisor Experiences
  expedia: { name: 'Expedia', kinds: ['hotel'] },
  hotelscom: { name: 'Hotels.com', kinds: ['hotel'] },
  '12go': { name: '12Go', kinds: ['ground'] },
  omio: { name: 'Omio', kinds: ['ground'] },
};
const ALIASES = { 'trip.com': 'tripcom', 'hotels.com': 'hotelscom', 'tripadvisor-experiences': 'tripadvisor' };

// The programmes whose links are partner links on this server: those built in as connected, and the ones named in env
export function active(env = process.env) {
  if (!tp.linksOn(env)) return new Set();
  const named = [env.PARTNER_LINKS, env.TOUR_PARTNER_LINKS, env.TRANSPORT_PARTNER_LINKS].join(',').toLowerCase().split(/[\s,;]+/).filter(Boolean).map((k) => ALIASES[k] || k);
  return new Set([...Object.keys(PROGRAMMES).filter((k) => PROGRAMMES[k].on), ...named.filter((k) => PROGRAMMES[k])]);
}
export const isOn = (id, env = process.env) => active(env).has(id);
export const withKind = (kind, env = process.env) => Object.keys(PROGRAMMES).filter((k) => PROGRAMMES[k].kinds.includes(kind) && active(env).has(k));

// Trip.com and Agoda hotel searches are not built: both need the site's own city ID for the place (checked on a phone, 4 Dec 2026:
// a text destination left the search empty), and Got a Plan has no list of them.
// ---- hotels: besides Booking.com, a search on each other programme that is on, for the stop's own place and dates.
// At most MAX_ALSO are shown for a stop, so many partners never mean many buttons.
export const MAX_ALSO = 2;
const q = (o) => new URLSearchParams(o).toString();
// Expedia and Hotels.com (one platform) read the party room by room: adults as one number per room ("2,2") and each child
// as room_age ("1_5,2_8", a baby is age 0). The rooms number alone is ignored, so 4 adults with rooms=2 was one room
// for four. Checked in a browser on 5 Dec 2026: both sites searched with the rooms, children and ages given this way.
// Adults are spread evenly, every room has one, and the children go round the rooms in turn.
export function roomParty({ adults = 2, children = [], rooms = 1 } = {}) {
  const grown = Math.max(1, Math.min(30, Math.trunc(adults) || 2)), n = Math.max(1, Math.min(Math.trunc(rooms) || 1, grown, 8));
  const kids = (children || []).slice(0, 10).map((a) => Math.max(0, Math.min(17, Math.trunc(a) || 0)));
  return { rooms: n, adults: Array.from({ length: n }, (_, i) => Math.floor(grown / n) + (i < grown % n ? 1 : 0)).join(','),
    ...(kids.length && { children: kids.map((age, i) => `${(i % n) + 1}_${age}`).join(',') }) };
}
const HOTEL_SEARCH = {
  expedia: ({ place, checkin, checkout, party }) => `https://www.expedia.com/Hotel-Search?${q({ destination: place, startDate: checkin, endDate: checkout, ...party })}`,   // checked on a phone, 4 Dec 2026: Lisbon, dates and guests carried
  // startDate/endDate lost the dates on Hotels.com on a phone (4 Dec 2026), so its older d1/d2 go along; with both, the dates carried
  hotelscom: ({ place, checkin, checkout, party }) => `https://www.hotels.com/Hotel-Search?${q({ destination: place, d1: checkin, d2: checkout, startDate: checkin, endDate: checkout, ...party })}`,
};
// stays: [{ place, checkin, checkout }], party: { adults, children (ages), rooms } → one list per stay of { site, url }
export async function hotelAlternatives(stays, party, env = process.env, ctx = {}) {
  const sites = withKind('hotel', env).filter((id) => HOTEL_SEARCH[id]).slice(0, MAX_ALSO);
  if (!sites.length || !stays.length) return stays.map(() => []);
  const who = roomParty({ adults: party.adults || 2, children: party.children, rooms: party.rooms || 1 });
  const args = (s) => ({ place: s.place, checkin: s.checkin, checkout: s.checkout, party: who });
  const urls = stays.flatMap((s) => sites.map((id) => HOTEL_SEARCH[id](args(s))));
  const made = await tp.partnerLinks(urls, { ...ctx, env, fallback: 'plain', step: 'hotel' });
  return stays.map((_, i) => sites.flatMap((id, j) => (made[i * sites.length + j] !== urls[i * sites.length + j] ? [{ site: PROGRAMMES[id].name, url: made[i * sites.length + j] }] : [])));
}

// ---- eSIM: a mobile data plan for a country outside the traveller's own roaming area
// Inside the EU and EEA a SIM roams as at home; anywhere else only the traveller's own country is home. The traveller's
// home is the country of the airport their trip starts from; it is never assumed.
const EU_EEA = new Set(['Austria', 'Belgium', 'Bulgaria', 'Croatia', 'Cyprus', 'Czechia', 'Czech Republic', 'Denmark', 'Estonia', 'Finland', 'France', 'Germany', 'Greece', 'Hungary', 'Iceland', 'Ireland',
  'Italy', 'Latvia', 'Liechtenstein', 'Lithuania', 'Luxembourg', 'Malta', 'Netherlands', 'Norway', 'Poland', 'Portugal', 'Romania', 'Slovakia', 'Slovenia', 'Spain', 'Sweden']);
const EU_LOW = new Set([...EU_EEA].map((c) => c.toLowerCase()));
// Places with a name of their own in the airport list where a SIM still works as at home: the French overseas
// departments are in the EU's roaming area, and US plans treat Puerto Rico and the US Virgin Islands as home.
const EU_TOO = ['Guadeloupe', 'Martinique', 'French Guiana', 'Mayotte', 'Réunion', 'Saint Martin'];
const US_AREA = new Set(['united states', 'puerto rico', 'u.s. virgin islands']);
for (const c of EU_TOO) EU_LOW.add(c.toLowerCase());
const low = (c) => String(c).trim().toLowerCase();
const same = (a, b) => low(a) === low(b);
export const needsEsim = (home, country) => !!home && !!country && !same(home, country) && !(EU_LOW.has(low(home)) && EU_LOW.has(low(country))) && !(US_AREA.has(low(home)) && US_AREA.has(low(country)));
const slug = (c) => String(c).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
// Short names the sellers use for countries the airport data spells out
const SELLER_NAME = { 'Korea, Republic of': 'south-korea', Korea: 'south-korea', 'Republic of Korea': 'south-korea', 'Viet Nam': 'vietnam', "Lao People's Democratic Republic": 'laos',
  'Czech Republic': 'czech-republic', Czechia: 'czech-republic', Macao: 'macau', 'United States': 'united-states', 'United Kingdom': 'united-kingdom' };
const ESIM_SEARCH = {
  airalo: (c) => `https://www.airalo.com/${SELLER_NAME[c] || slug(c)}-esim`,
  saily: (c) => `https://saily.com/esim-${SELLER_NAME[c] || slug(c)}/`,
};
// countries: names in trip order → [{ country, links: [{ site, url }] }] for those outside home's roaming area
export async function esimOffers(countries, home, env = process.env, ctx = {}) {
  const sites = withKind('esim', env).filter((id) => ESIM_SEARCH[id]);
  const list = [...new Set(countries.filter(Boolean))].filter((c) => needsEsim(home, c));
  if (!sites.length || !list.length) return [];
  const urls = list.flatMap((c) => sites.map((id) => ESIM_SEARCH[id](c)));
  const made = await tp.partnerLinks(urls, { ...ctx, env, fallback: 'plain', step: 'esim' });
  return list.map((country, i) => ({ country, links: sites.flatMap((id, j) => (made[i * sites.length + j] !== urls[i * sites.length + j] ? [{ site: PROGRAMMES[id].name, url: made[i * sites.length + j] }] : [])) }))
    .filter((o) => o.links.length);
}
