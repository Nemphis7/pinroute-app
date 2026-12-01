// How a hop between two stops is travelled, worked out the same way on the server (legs() in trips.mjs) and on the
// map builder, so a leg shows as soon as a stop is added. Shared, so it has no imports.
//
// A flight when the hop is long and has an airport at both ends; a ferry to or from an island; a train between two
// places on the same fast rail network (Japan, South Korea, Taiwan's west coast, Western and Central Europe) up to
// about 800 km, even when both have airports (Tokyo to Osaka is a 2½-hour Shinkansen, not a flight); a train to or from a
// place no road reaches (Aguas Calientes, below Machu Picchu); else the road. A traveller can also move a leg to the ground: see overlandMode below.

// Rail networks as boxes of [south, west, north, east], with the parts to leave out (islands, a coast across the sea)
const RAIL = {
  jp: { in: [[31, 129.5, 45.6, 146]] },
  kr: { in: [[34.6, 126, 38.4, 129.5]] },
  tw: { in: [[22.5, 120, 25.3, 121.6]] },
  eu: {
    in: [[37.3, -9.6, 56.5, 24], [36, -7.6, 37.3, -1.8], [49.9, -6.5, 58.7, 2]],
    // North Africa's coast, the Balkans east of the Adriatic coast, and Ireland
    // Islands whose railways don't link the places a traveller goes between: the Balearics (Mallorca's only line runs
    // Palma to Inca), Corsica, Sardinia and Cyprus (a few lines, none a traveller crosses the island on)
    out: [[30, -2, 37.3, 24], [36, 19.5, 46, 24], [51.4, -10.6, 55.4, -5.4], [38.5, 1, 40.2, 4.5], [41.3, 8.5, 43.1, 9.6], [38.8, 8.1, 41.3, 9.9], [34.4, 32, 35.8, 34.8],
      // Croatia's coast from Zadar to Dubrovnik, and inland Bosnia: no line a traveller rides along it, the bus and the road are the way
      [42, 15.2, 45.25, 19.5]],
  },
};
const inBox = (p, [s, w, n, e]) => p.lat >= s && p.lat <= n && p.lon >= w && p.lon <= e;
const has = (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon);
// The rail network a place is on, or null
export function railArea(p) {
  if (!has(p) || p.island) return null;
  for (const [id, r] of Object.entries(RAIL)) if (r.in.some((b) => inBox(p, b)) && !(r.out || []).some((b) => inBox(p, b))) return id;
  return null;
}
// Places with no road in: the only way there is the train (Machu Picchu's town is reached from Ollantaytambo or Cusco)
const RAIL_ONLY = [{ name: 'Aguas Calientes', lat: -13.155, lon: -72.525, km: 12 }];
const near = (p, q, r) => {
  const dLat = (q.lat - p.lat) * 111, dLon = (q.lon - p.lon) * 111 * Math.cos((p.lat * Math.PI) / 180);
  return Math.hypot(dLat, dLon) <= r;
};
export const railOnly = (p) => has(p) && !p.island && RAIL_ONLY.some((q) => near(p, q, q.km));
export const RAIL_KM = 800;
// Big islands people drive around, as boxes of [south, west, north, east]. Two stops on the same one are never a ferry
// apart, even when both are marked as islands (Colombo and Kandy, Heraklion and Chania, Ubud and Uluwatu)
const BIG_ISLANDS = [
  [34.8, 23.4, 35.7, 26.4], [5.9, 79.6, 9.9, 81.9], [-8.9, 114.4, -8.05, 115.75], [-8.8, 105.1, -5.8, 114.7], [39.25, 2.3, 39.97, 3.5],
  [36.6, 12.3, 38.35, 15.7], [38.8, 8.1, 41.3, 9.9], [41.3, 8.5, 43.1, 9.6], [27.97, -16.95, 28.6, -16.1], [63.2, -24.6, 66.6, -13.4],
  [-43.7, 144.5, -40.5, 148.5], [-41.8, 172.6, -34.3, 178.6], [-47.4, 166.3, -40.4, 174.4], [51.4, -10.7, 55.4, -5.4], [49.9, -6.4, 58.7, 1.8],
  [21.8, 120, 25.4, 122.1], [34.5, 32.2, 35.75, 34.7], [21.2, -158.35, 21.75, -157.6], [20.5, -156.7, 21.05, -156], [18.9, -156.1, 20.3, -154.8],
  [21.8, -159.85, 22.25, -159.25], [7.7, 98.25, 8.2, 98.5], [-6.5, 39.1, -5.7, 39.6], [-4.2, 108.8, 7.4, 119.3], [12.5, 119.7, 18.7, 124.3],
  [-25.7, 43.2, -11.9, 50.6], [17.7, -78.4, 18.55, -76.2], [19.8, -85, 23.3, -74.1], [-6, 95, 5.7, 106],
];
const bigIsland = (p) => (has(p) ? BIG_ISLANDS.findIndex((b) => inBox(p, b)) : -1);
const sameIsland = (a, b) => { const i = bigIsland(a); return i >= 0 && i === bigIsland(b); };
// flight, train, ferry or road; dist is the hop's length in km (null when a stop has no coordinates)
export function hopMode(a, b, dist) {
  const fly = a.iata && b.iata && a.iata !== b.iata && (dist == null || dist >= 250);
  if ((a.island || b.island) && !sameIsland(a, b)) return fly ? 'flight' : 'ferry';
  if (!fly && (railOnly(a) || railOnly(b))) return 'train';
  const rail = railArea(a);
  if (rail && rail === railArea(b) && dist != null && dist <= RAIL_KM) return 'train';
  return fly ? 'flight' : 'road';
}

// A leg the traveller wants overland though it is long: the train on a fast rail network, a ferry to an island, else the road
export function overlandMode(a, b, dist) {
  if ((a.island || b.island) && !sameIsland(a, b)) return 'ferry';
  if (railOnly(a) || railOnly(b)) return 'train';
  const rail = railArea(a);
  return rail && rail === railArea(b) ? 'train' : 'road';
}
// About how long a drive of `dist` km (as the crow flies) takes, in minutes: roads wind and slow down
export const driveMinutes = (dist) => (dist == null ? null : Math.round((dist * 1.3 / 70) * 60 / 5) * 5);
