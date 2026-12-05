// eSIM for a trip that leaves the traveller's roaming area: Airalo and Saily, as partner links, one per country.
// Nothing is shown unless one of them is switched on (see partners.mjs) and the trip's home airport tells where the
// traveller's own SIM is at home; Got a Plan never assumes it.
import { z } from 'zod';
import { schedule } from './trips.mjs';
import { airport } from './geo.mjs';
import { countryOf } from './transport.mjs';
import { esimOffers, withKind } from './partners.mjs';

const text = (t) => ({ type: 'text', text: t });
export const esimOn = (env = process.env) => withKind('esim', env).length > 0;
export const homeCountry = (trip) => (trip.home ? airport(trip.home)?.country || null : null);

export function registerEsimTool(server, { env, owner, store, mine, noTrip }) {
  const names = withKind('esim', env).map((k) => ({ airalo: 'Airalo', saily: 'Saily' })[k] || k);
  server.registerTool('find_esim', {
    title: 'eSIM for a trip abroad',
    description: `Finds eSIM mobile data plans (${names.join(' and ') || 'Airalo and Saily'}) for the countries of a trip that are outside the traveller's own roaming area: inside the EU and EEA a SIM roams as at home, elsewhere only the home country counts. `
      + 'Give trip_id (the home country comes from the trip\'s home airport), or country with home_country. Returns nothing when no stop is outside the roaming area, or when no eSIM partner is set up. '
      + `The links carry Got a Plan's partner ID, so Got a Plan may earn a commission on a purchase; the price is the same either way.`,
    inputSchema: {
      trip_id: z.string().max(40).optional().describe('Trip id from create_trip or list_trips; leave it out and give country instead'),
      country: z.string().min(2).max(60).optional().describe('A country name, e.g. "Japan", when no trip is given'),
      home_country: z.string().min(2).max(60).optional().describe('Where the traveller\'s own SIM is at home; a trip uses its home airport'),
    },
    annotations: { title: 'eSIM for a trip abroad', readOnlyHint: true, openWorldHint: true },
  }, mine(async ({ trip_id, country, home_country }) => {
    let countries = country ? [country] : [], home = home_country || null;
    if (trip_id) {
      const t = store.getTrip(owner, trip_id);
      if (!t) return noTrip(trip_id);
      countries = schedule(t).map(countryOf);
      home = home || homeCountry(t);
    } else if (!country) return { isError: true, content: [text('Give trip_id, or country with home_country.')] };
    if (!home) return { content: [text('The traveller\'s home country is not known (the trip has no home airport), so there is no way to tell whether an eSIM is needed. Ask where their own SIM card is from, and call again with home_country.')], structuredContent: { home: null, offers: [] } };
    const offers = (await esimOffers(countries, home, env)).map((o) => ({ ...o, first_stop: trip_id ? countries.indexOf(o.country) : null }));
    return {
      content: [text(offers.length ? `A SIM from ${home} would roam badly in ${offers.map((o) => o.country).join(', ')}; an eSIM is bought online and works on arrival (the phone must be eSIM-capable and unlocked):\n${offers.map((o) => `${o.country}: ${o.links.map((l) => `${l.site} ${l.url}`).join(' · ')}`).join('\n')}`
        : `No eSIM needed or offered: every stop is in the roaming area of ${home}${esimOn(env) ? '' : ', or no eSIM partner is set up'}.`)],
      structuredContent: { home, offers },
    };
  }));
}
