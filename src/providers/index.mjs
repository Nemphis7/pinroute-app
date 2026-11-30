// Picks the flight source: Amadeus when its key is set, demo data otherwise (FLIGHT_PROVIDER=demo|amadeus overrides).
// Every provider returns the same fare shape, so the tools and the planner never change when a source is swapped.
import * as amadeus from './amadeus.mjs';
import * as demo from './demo.mjs';

export function flightProvider(env = process.env) {
  const want = (env.FLIGHT_PROVIDER || '').toLowerCase();
  if (want === 'demo') return demo;
  if (want === 'amadeus' || env.AMADEUS_API_KEY) return amadeus;
  return demo;
}

// Got a Plan's own airline-fare search (Amadeus Travel Builder, or demo data) is hidden from travellers unless
// AMADEUS_FLIGHTS=on: its prices were often above what the flight sites show, so Trip.com and the flight-search sites
// the traveller has in Claude are the price source. The code stays. FLIGHT_PROVIDER, which forces a source, also
// turns it on (local runs and tests). The Amadeus key still powers tours and activities either way.
export const ownSearchOn = (env = process.env) => String(env.AMADEUS_FLIGHTS || '').toLowerCase() === 'on' || !!env.FLIGHT_PROVIDER;
