// Every booking programme Got a Plan can earn from, in one place. Each is built in from the start, so once a programme
// accepts Got a Plan, switching it on is one line in Railway and no code change:
//   PARTNER_LINKS=viator,tripadvisor,agoda,expedia,hotelscom,12go,omio
// (the older TOUR_PARTNER_LINKS and TRANSPORT_PARTNER_LINKS still work and are read the same way.)
// All of them need TRAVELPAYOUTS_MARKER, TRAVELPAYOUTS_TOKEN and TRAVELPAYOUTS_TRS: the Links API turns a plain search
// into a partner link, and only for a programme the Travelpayouts project is connected to.
// A programme that is not switched on stays invisible: nothing in the planner mentions it and no request is made for it.
// A link the Links API can't convert is dropped too, never shown plain, so the screen has no link that earns nothing.
import * as tp from './providers/travelpayouts.mjs';

export const PROGRAMMES = {
  tripcom: { name: 'Trip.com', kinds: ['flight'], on: true },                // connected: its flight links already work
  'tripcom-hotels': { name: 'Trip.com', kinds: ['hotel'] },                  // switched on by name once its hotel search link is checked
  getyourguide: { name: 'GetYourGuide', kinds: ['tour'], on: true },
  klook: { name: 'Klook', kinds: ['tour'], on: true },
  airalo: { name: 'Airalo', kinds: ['esim'], on: true },                     // Airalo and Saily made links on 4 Dec 2026
  saily: { name: 'Saily', kinds: ['esim'], on: true },
  viator: { name: 'Viator', kinds: ['tour'] },
  tripadvisor: { name: 'Tripadvisor', kinds: ['tour'] },                     // Tripadvisor Experiences
  agoda: { name: 'Agoda', kinds: ['hotel'] },
  expedia: { name: 'Expedia', kinds: ['hotel'] },
  hotelscom: { name: 'Hotels.com', kinds: ['hotel'] },
  '12go': { name: '12Go', kinds: ['ground'] },
  omio: { name: 'Omio', kinds: ['ground'] },
};
const ALIASES = { 'tripcom-hotel': 'tripcom-hotels', 'trip.com-hotels': 'tripcom-hotels', 'trip.com': 'tripcom', 'hotels.com': 'hotelscom', 'tripadvisor-experiences': 'tripadvisor' };

// The programmes whose links are partner links on this server: those built in as connected, and the ones named in env
export function active(env = process.env) {
  if (!tp.linksOn(env)) return new Set();
  const named = [env.PARTNER_LINKS, env.TOUR_PARTNER_LINKS, env.TRANSPORT_PARTNER_LINKS].join(',').toLowerCase().split(/[\s,;]+/).filter(Boolean).map((k) => ALIASES[k] || k);
  return new Set([...Object.keys(PROGRAMMES).filter((k) => PROGRAMMES[k].on), ...named.filter((k) => PROGRAMMES[k])]);
}
export const isOn = (id, env = process.env) => active(env).has(id);
export const withKind = (kind, env = process.env) => Object.keys(PROGRAMMES).filter((k) => PROGRAMMES[k].kinds.includes(kind) && active(env).has(k));

// ---- hotels: besides Booking.com, a search on each other programme that is on, for the stop's own place and dates.
// At most MAX_ALSO are shown for a stop, so many partners never mean many buttons.
export const MAX_ALSO = 2;
const q = (o) => new URLSearchParams(o).toString();
const HOTEL_SEARCH = {
  'tripcom-hotels': ({ place, checkin, checkout, adults, children, rooms }) => `https://www.trip.com/hotels/list?${q({ searchWord: place, checkin, checkout, adult: adults, children, crn: rooms })}`,
  agoda: ({ place, checkin, checkout, adults, children, rooms }) => `https://www.agoda.com/search?${q({ textToSearch: place, checkIn: checkin, checkOut: checkout, rooms, adults, children })}`,
  expedia: ({ place, checkin, checkout, adults, rooms }) => `https://www.expedia.com/Hotel-Search?${q({ destination: place, startDate: checkin, endDate: checkout, adults, rooms })}`,
  hotelscom: ({ place, checkin, checkout, adults, rooms }) => `https://www.hotels.com/Hotel-Search?${q({ destination: place, startDate: checkin, endDate: checkout, adults, rooms })}`,
};
// stays: [{ place, checkin, checkout }], party: { adults, children (ages), rooms } → one list per stay of { site, url }
export async function hotelAlternatives(stays, party, env = process.env, ctx = {}) {
  const sites = withKind('hotel', env).filter((id) => HOTEL_SEARCH[id]).slice(0, MAX_ALSO);
  if (!sites.length || !stays.length) return stays.map(() => []);
  const args = (s) => ({ place: s.place, checkin: s.checkin, checkout: s.checkout, adults: Math.max(1, party.adults || 2), children: (party.children || []).length, rooms: party.rooms || 1 });
  const urls = stays.flatMap((s) => sites.map((id) => HOTEL_SEARCH[id](args(s))));
  const made = await tp.partnerLinks(urls, { ...ctx, env, fallback: 'plain' });
  return stays.map((_, i) => sites.flatMap((id, j) => (made[i * sites.length + j] !== urls[i * sites.length + j] ? [{ site: PROGRAMMES[id].name, url: made[i * sites.length + j] }] : [])));
}

// ---- eSIM: a mobile data plan for a country outside the traveller's own roaming area
// Inside the EU and EEA a SIM roams as at home; anywhere else only the traveller's own country is home. The traveller's
// home is the country of the airport their trip starts from; it is never assumed.
const EU_EEA = new Set(['Austria', 'Belgium', 'Bulgaria', 'Croatia', 'Cyprus', 'Czechia', 'Czech Republic', 'Denmark', 'Estonia', 'Finland', 'France', 'Germany', 'Greece', 'Hungary', 'Iceland', 'Ireland',
  'Italy', 'Latvia', 'Liechtenstein', 'Lithuania', 'Luxembourg', 'Malta', 'Netherlands', 'Norway', 'Poland', 'Portugal', 'Romania', 'Slovakia', 'Slovenia', 'Spain', 'Sweden']);
const EU_LOW = new Set([...EU_EEA].map((c) => c.toLowerCase()));
const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
export const needsEsim = (home, country) => !!home && !!country && !same(home, country) && !(EU_LOW.has(String(home).trim().toLowerCase()) && EU_LOW.has(String(country).trim().toLowerCase()));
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
  const made = await tp.partnerLinks(urls, { ...ctx, env, fallback: 'plain' });
  return list.map((country, i) => ({ country, links: sites.flatMap((id, j) => (made[i * sites.length + j] !== urls[i * sites.length + j] ? [{ site: PROGRAMMES[id].name, url: made[i * sites.length + j] }] : [])) }))
    .filter((o) => o.links.length);
}
