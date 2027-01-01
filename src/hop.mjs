// How a hop between two stops is travelled, worked out the same way on the server (legs() in trips.mjs) and on the
// map builder, so a leg shows as soon as a stop is added. Shared, so it has no imports.
//
// Between two airports a flight where it saves time over land, door to door (`quicker`), and across the sea from about 250 km
// on; else a ferry to or from an island, or across the sea (SEAS: Helsinki to Tallinn, Buenos Aires to Colonia; seaBetween:
// Wellington to Nelson); a train between two places on the same fast rail network (Japan, South Korea, Taiwan, China, Western
// and Central Europe) up to about 800 km, even when both have airports (Tokyo to Osaka is a 2½-hour Shinkansen, not a flight),
// unless one of them has no station near (onRails); a train to or from a place no road reaches (Aguas Calientes, below Machu
// Picchu); a train along a known line outside those networks (Cusco to Puno, Marrakech to Casablanca: RAIL_LINES); else the
// road. A traveller can also move a leg to the ground, or to the air: see overlandMode and couldFly below.

// Rail networks as boxes of [south, west, north, east], with the parts to leave out (islands, a coast across the sea)
const RAIL = {
  jp: { in: [[31, 129.5, 45.6, 146]] },
  kr: { in: [[34.6, 126, 38.4, 129.5]] },
  // Taiwan's line runs all the way round; the islands off its coast are left out
  tw: { in: [[21.9, 120, 25.3, 122]], out: [[22.6, 121.45, 22.7, 121.55], [21.95, 121.5, 22.1, 121.6], [22.31, 120.34, 22.37, 120.4]] },
  // China's high-speed network: the east and the south, Chengdu and Xi'an included; Tibet and the far west are left out
  // Taiwan, Macau and the far north of Vietnam are left out
  cn: { in: [[21, 103.5, 41.5, 122.5]], out: [[21.8, 120, 25.4, 122.1], [22.1, 113.5, 22.25, 113.65], [21, 103.5, 23.4, 107.6]] },
  eu: {
    in: [[37.3, -9.6, 56.5, 24], [36, -7.6, 37.3, -1.8], [49.9, -6.5, 58.7, 2], [56.4, 8, 57.8, 10.7]],
    // North Africa's coast, the Balkans east of the Adriatic coast, and Ireland
    // Islands whose railways don't link the places a traveller goes between: the Balearics (Mallorca's only line runs
    // Palma to Inca), Corsica, Sardinia and Cyprus (a few lines, none a traveller crosses the island on), Bornholm (none)
    out: [[30, -2, 37.3, 24], [36, 19.5, 46, 24], [51.4, -10.6, 55.4, -5.4], [38.5, 1, 40.2, 4.5], [41.3, 8.5, 43.1, 9.6], [38.8, 8.1, 41.3, 9.9], [34.4, 32, 35.8, 34.8], [54.98, 14.65, 55.32, 15.2],
      // north-west Romania, whose lines are far slower than the road, and Lithuania and the north of Serbia, whose own lines are below
      [46, 21.85, 48, 24], [54.42, 22.6, 56.5, 24.01], [55.2, 20.9, 56.5, 22.7], [53.9, 23.5, 54.42, 24.01], [46, 19.3, 46.19, 20.3],
      // Croatia's coast from Zadar to Dubrovnik, and inland Bosnia: no line a traveller rides along it, the bus and the road are the way;
      // nor along the coast of Albania
      [42, 15.2, 45.25, 19.5], [39.6, 18.9, 42, 19.5]],
  },
};
// Lines outside those networks where the train is the way to go between two places, whatever the distance up to `max` km:
// a hop between two stops on the same line is a train. Stops are [lat, lon, radius km]; a place is on a line when it is
// within the radius of one of its stops.
const RAIL_LINES = [
  { id: 'cusco-puno', max: 500, stops: [[-13.53, -71.97, 15], [-15.84, -70.02, 30]] }, // PeruRail's Andean Explorer, the Titicaca train
  { id: 'nanu-oya-ella', max: 60, stops: [[6.87, 81.05, 20], [6.95, 80.78, 15]] },     // Sri Lanka's hill-country line; no train has run up from Kandy since the storm of November 2025
  { id: 'jaffna', max: 320, stops: [[6.93, 79.85, 35], [8.34, 80.4, 15], [9.67, 80.01, 20]] },
  { id: 'morocco', max: 650, stops: [[35.77, -5.8, 20], [34.02, -6.84, 20], [33.57, -7.59, 25], [31.63, -8.0, 20], [34.03, -5.0, 20], [33.89, -5.55, 15]] },
  { id: 'egypt', max: 250, stops: [[30.04, 31.24, 20], [31.2, 29.92, 20], [25.69, 32.64, 15], [24.09, 32.9, 15]] },
  { id: 'vietnam', max: 400, stops: [[21.03, 105.85, 20], [20.25, 105.97, 15], [16.46, 107.59, 15], [16.07, 108.2, 12]] },
  { id: 'india-north', max: 360, stops: [[28.61, 77.21, 20], [27.18, 78.02, 15], [26.91, 75.79, 20], [26.47, 74.6, 15], [26.02, 76.4, 20], [26.28, 73.02, 15]] },
  { id: 'agra-varanasi', max: 560, stops: [[27.18, 78.02, 15], [25.32, 83.01, 15]] },
  { id: 'java', max: 450, stops: [[-6.2, 106.85, 25], [-6.92, 107.61, 20], [-7.57, 110.82, 12], [-7.8, 110.37, 30], [-7.25, 112.75, 20], [-7.98, 112.63, 15]] },   // Yogyakarta's stations are Borobudur's too
  { id: 'java-north', max: 450, stops: [[-6.2, 106.85, 25], [-6.92, 107.61, 20], [-6.97, 110.42, 15], [-7.25, 112.75, 20]] },   // Semarang is an hour or two by road from Solo and Yogyakarta
  { id: 'bromo', max: 320, stops: [[-7.8, 110.37, 30], [-7.94, 112.95, 15]] },         // by train to Probolinggo; from Surabaya or Malang people drive up
  { id: 'beijing-shanghai', max: 1200, stops: [[39.9, 116.4, 30], [32.06, 118.8, 25], [31.3, 120.6, 20], [31.23, 121.47, 25], [30.27, 120.16, 25]] },
  { id: 'beijing-xian', max: 950, stops: [[39.9, 116.4, 30], [34.27, 108.95, 30]] },
  { id: 'hainan', max: 320, stops: [[20.0, 110.3, 25], [19.6, 110.75, 15], [19.2, 110.52, 20], [18.8, 110.4, 20], [18.5, 110.03, 15], [18.27, 109.5, 30]] },   // the fast line down the east coast, Haikou to Sanya
  { id: 'yunnan', max: 500, stops: [[25.04, 102.71, 30], [25.69, 100.16, 25], [26.87, 100.23, 20], [27.83, 99.7, 15]] },
  { id: 'laos', max: 420, stops: [[17.97, 102.64, 20], [18.93, 102.45, 12], [19.89, 102.14, 25], [20.69, 101.99, 15], [21.19, 101.68, 12]] },
  { id: 'laos-namtha', max: 420, stops: [[17.97, 102.64, 20], [18.93, 102.45, 12], [19.89, 102.14, 25], [20.95, 101.4, 12]] },   // by Na Teuy, a short ride from Luang Namtha
  { id: 'malaysia-west', max: 350, stops: [[5.41, 100.33, 15], [4.85, 100.74, 10], [4.6, 101.08, 12], [3.14, 101.69, 15], [1.49, 103.74, 15]] },
  { id: 'malaysia-east', max: 350, stops: [[3.14, 101.69, 15], [3.81, 103.33, 15], [5.33, 103.14, 15], [6.13, 102.24, 15]] },
  { id: 'turkey', max: 500, stops: [[41.01, 28.98, 20], [39.93, 32.86, 25], [37.87, 32.49, 20], [39.78, 30.52, 15]] },
  { id: 'us-northeast', max: 500, stops: [[42.36, -71.06, 20], [40.71, -74.0, 20], [39.95, -75.17, 20], [38.9, -77.04, 20]] },
  { id: 'lisbon-algarve', max: 260, stops: [[38.72, -9.14, 20], [37.1, -8.16, 48]] },
  { id: 'scandinavia', max: 600, stops: [[59.91, 10.75, 20], [57.71, 11.97, 20], [59.33, 18.07, 20], [55.6, 13.0, 20], [55.68, 12.57, 20]] },
  { id: 'sweden', max: 600, stops: [[59.86, 17.64, 15], [59.33, 18.07, 20], [58.59, 16.18, 12], [58.41, 15.62, 12], [57.71, 11.97, 20], [57.11, 12.25, 12], [56.67, 12.86, 12], [56.05, 12.69, 12], [56.88, 14.81, 12], [55.7, 13.19, 12], [55.6, 13.0, 20], [55.68, 12.57, 20]] },
  { id: 'kalmar', max: 320, stops: [[56.66, 16.36, 12], [56.88, 14.81, 12], [55.7, 13.19, 12], [55.6, 13.0, 20], [55.68, 12.57, 20]] },
  { id: 'karlstad', max: 420, stops: [[59.91, 10.75, 20], [59.38, 13.5, 12], [57.71, 11.97, 20], [59.33, 18.07, 20], [59.86, 17.64, 15]] },
  { id: 'dalarna', max: 300, stops: [[59.86, 17.64, 15], [59.33, 18.07, 20], [60.61, 15.63, 10], [60.73, 14.99, 15], [61.0, 14.54, 15]] },
  { id: 'ofoten', max: 450, stops: [[65.58, 22.15, 15], [67.86, 20.22, 15], [68.35, 18.82, 12], [68.44, 17.43, 15]] },   // Lulea, Kiruna, Abisko and Narvik in Norway
  { id: 'oslo-bergen', max: 450, stops: [[59.91, 10.75, 20], [60.53, 8.2, 12], [60.86, 7.11, 8], [60.63, 6.42, 10], [60.39, 5.32, 20]] },
  { id: 'oslo-trondheim', max: 260, stops: [[59.91, 10.75, 20], [61.12, 10.47, 10], [62.59, 9.69, 10], [63.43, 10.4, 15]] },
  { id: 'oslo-stavanger', max: 260, stops: [[59.91, 10.75, 20], [58.15, 7.99, 15], [58.97, 5.73, 15]] },
  { id: 'nairobi-mombasa', max: 500, stops: [[-1.29, 36.82, 25], [-4.03, 39.62, 20]] },
  { id: 'nairobi-voi', max: 320, stops: [[-1.29, 36.82, 25], [-3.36, 38.6, 12]] },       // the station at the gate of Tsavo East
  { id: 'israel', max: 200, stops: [[32.93, 35.08, 6], [32.81, 34.99, 9], [32.32, 34.87, 8], [32.08, 34.8, 9], [31.67, 34.6, 7], [31.24, 34.8, 9]] },   // Acre down the coast to Beersheba; none run on the Sabbath
  { id: 'jerusalem', max: 200, stops: [[32.93, 35.08, 6], [32.81, 34.99, 9], [32.32, 34.87, 8], [32.08, 34.8, 9], [31.79, 35.2, 8]] },
  { id: 'haramain', max: 400, stops: [[21.42, 39.83, 15], [21.54, 39.17, 20], [24.47, 39.61, 20]] },                     // Mecca, Jeddah, Medina
  { id: 'saudi-east', max: 420, stops: [[24.71, 46.68, 20], [25.37, 49.6, 20], [26.4, 50.14, 20]] },                     // Riyadh, Hofuf, Dammam
  { id: 'saudi-north', max: 620, stops: [[24.71, 46.68, 20], [26.33, 43.97, 25], [27.52, 41.7, 20]] },                   // Riyadh, Buraydah, Hail
  { id: 'baku-ganja', max: 320, stops: [[40.37, 49.84, 15], [40.68, 46.36, 12]] },
  { id: 'ganja-gabala', max: 200, stops: [[40.68, 46.36, 12], [40.98, 47.85, 10]] },
  { id: 'dhaka-sylhet', max: 220, stops: [[23.78, 90.4, 12], [24.31, 91.73, 8], [24.9, 91.87, 8]] },                     // by way of Srimangal
  { id: 'dhaka-coxsbazar', max: 250, stops: [[23.78, 90.4, 12], [22.35, 91.8, 12], [21.43, 91.98, 8]] },                 // by way of Chattogram; Dhaka to the beach is flown
  { id: 'dhaka-khulna', max: 200, stops: [[23.78, 90.4, 12], [22.82, 89.55, 10]] },
  { id: 'dhaka-rajshahi', max: 220, stops: [[23.78, 90.4, 12], [24.37, 88.6, 10]] },
  { id: 'yangon-naypyidaw', max: 360, stops: [[16.8, 96.15, 15], [19.75, 96.1, 20]] },
  { id: 'yangon-mawlamyine', max: 220, stops: [[16.8, 96.15, 15], [16.5, 97.63, 10]] },
  { id: 'georgia', max: 300, stops: [[41.72, 44.79, 20], [41.99, 41.77, 8], [41.82, 41.78, 8], [41.65, 41.64, 12]] },   // Tbilisi to the coast; Kutaisi's stations lie outside the city
  { id: 'uzbekistan', max: 620, stops: [[41.3, 69.24, 20], [39.65, 66.96, 15], [39.77, 64.42, 15], [41.46, 60.5, 20]] },   // Tashkent, Samarkand, Bukhara, Khiva and Urgench
  { id: 'fergana', max: 300, stops: [[41.3, 69.24, 20], [40.53, 70.94, 15], [40.47, 71.72, 20], [40.78, 72.34, 15]] },
  { id: 'turku', max: 450, stops: [[60.17, 24.94, 12], [60.45, 22.27, 12]] },
  { id: 'lapland', max: 450, stops: [[60.17, 24.94, 12], [61.0, 24.46, 12], [61.5, 23.76, 12], [65.01, 25.47, 12], [65.74, 24.56, 12], [66.5, 25.73, 12]] },
  { id: 'vaasa', max: 450, stops: [[60.17, 24.94, 12], [61.0, 24.46, 12], [61.5, 23.76, 12], [63.1, 21.62, 12]] },
  { id: 'jyvaskyla', max: 450, stops: [[60.17, 24.94, 12], [61.0, 24.46, 12], [61.5, 23.76, 12], [62.24, 25.75, 12], [62.89, 27.68, 12]] },
  { id: 'karelia', max: 450, stops: [[60.17, 24.94, 12], [60.98, 25.66, 12], [61.06, 28.19, 12], [61.87, 28.88, 12], [62.6, 29.76, 12]] },
  { id: 'savo', max: 450, stops: [[60.17, 24.94, 12], [60.98, 25.66, 12], [62.89, 27.68, 12], [64.23, 27.73, 12], [65.01, 25.47, 12]] },
  { id: 'turku-tampere', max: 300, stops: [[60.45, 22.27, 12], [61.5, 23.76, 12]] },
  { id: 'pori', max: 300, stops: [[61.5, 23.76, 12], [61.49, 21.8, 12]] },
  { id: 'hanko', max: 300, stops: [[60.17, 24.94, 12], [59.82, 22.97, 12]] },
  { id: 'narva', max: 220, stops: [[59.44, 24.75, 12], [59.35, 26.36, 10], [59.38, 28.2, 10]] },
  { id: 'tartu', max: 220, stops: [[59.44, 24.75, 12], [58.38, 26.72, 10], [57.78, 26.05, 10]] },
  { id: 'viljandi', max: 220, stops: [[59.44, 24.75, 12], [58.36, 25.59, 10]] },
  { id: 'paldiski', max: 220, stops: [[59.44, 24.75, 12], [59.35, 24.05, 10]] },
  { id: 'jurmala', max: 60, stops: [[56.95, 24.11, 10], [56.97, 23.77, 8], [56.94, 23.47, 8]] },
  { id: 'vidzeme', max: 160, stops: [[56.95, 24.11, 10], [57.15, 24.85, 6], [57.31, 25.27, 6], [57.54, 25.42, 6]] },
  { id: 'jelgava', max: 60, stops: [[56.95, 24.11, 10], [56.65, 23.71, 8]] },
  { id: 'daugavpils', max: 260, stops: [[56.95, 24.11, 10], [55.87, 26.53, 10]] },
  { id: 'rezekne', max: 260, stops: [[56.95, 24.11, 10], [56.51, 27.33, 8]] },
  { id: 'vilnius-klaipeda', max: 320, stops: [[54.69, 25.28, 10], [55.29, 23.97, 6], [55.93, 23.31, 8], [55.91, 21.85, 5], [55.71, 21.13, 10]] },
  { id: 'vilnius-kaunas', max: 120, stops: [[54.69, 25.28, 10], [54.9, 23.9, 5]] },
  { id: 'kaunas-siauliai', max: 160, stops: [[54.9, 23.9, 5], [55.29, 23.97, 6], [55.93, 23.31, 8]] },
  { id: 'trakai', max: 40, stops: [[54.69, 25.28, 10], [54.65, 24.93, 5]] },
  { id: 'brasov', max: 180, stops: [[44.44, 26.09, 15], [45.355, 25.55, 7], [45.655, 25.6, 10]] },
  { id: 'constanta', max: 230, stops: [[44.44, 26.09, 15], [44.17, 28.64, 7]] },          // not Mamaia, which has no station
  { id: 'serbia', max: 200, stops: [[44.8, 20.46, 12], [45.2, 19.93, 4], [45.26, 19.84, 5], [46.1, 19.66, 8]] },
  { id: 'montenegro', max: 120, stops: [[42.1, 19.1, 7], [42.245, 19.09, 4], [42.44, 19.26, 10], [42.82, 19.52, 6]] },
  { id: 'sarajevo-mostar', max: 120, stops: [[43.86, 18.41, 12], [43.34, 17.81, 7]] },
  { id: 'valparaiso', max: 30, stops: [[-33.04, -71.62, 4], [-33.02, -71.55, 4]] },
];
const lineStops = (p) => (has(p) ? RAIL_LINES.flatMap((l) => l.stops.flatMap(([lat, lon, r], i) => (near(p, { lat, lon }, r) ? [[l.id, i]] : []))) : []);
// The line the hop runs on: between two different stops of it, and no longer than its `max`; null when it is on none
function lineOf(a, b, dist) {
  if (dist == null) return null;
  const sb = lineStops(b);
  return lineStops(a).find(([id, i]) => sb.some(([jd, j]) => jd === id && j !== i) && dist <= RAIL_LINES.find((l) => l.id === id).max)?.[0] || null;
}
export const railLine = (a, b, dist) => lineOf(a, b, dist) != null;
const inBox = (p, [s, w, n, e]) => p.lat >= s && p.lat <= n && p.lon >= w && p.lon <= e;
const inAny = (p, boxes) => boxes.some((b) => inBox(p, b));
const has = (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon);
// An island people reach by boat: said to be one, or a small one that the server knows by where the stop lies (`isle`, travelOf in roads.mjs)
const onIsle = (p) => !!p.island || p.travel?.isle != null;
// Great-circle distance in km
export function km(a, b) {
  if (a?.lat == null || b?.lat == null) return null;
  const R = 6371, rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}
// The rail network a place is on, or null
export function railArea(p) {
  if (!has(p) || onIsle(p)) return null;
  for (const [id, r] of Object.entries(RAIL)) if (r.in.some((b) => inBox(p, b)) && !(r.out || []).some((b) => inBox(p, b))) return id;
  return null;
}
// Whether the train is the way between two places on one of those networks. Not to or from a place without a station (Pont du
// Gard, Bastogne), up to the distance where the train and a bus at the end are what people take (Paris to Mont-Saint-Michel);
// and not where the train goes a long way round (Málaga to Ronda). A stop says both itself, in `travel` (travelOf in roads.mjs)
const BUS_KM = 220;
// Corners of those networks the line does not run into, for stops the lists don't know: Taiwan's peninsula south of Fangliao
// (Hengchun), the harbour of Donggang and the gorge of Taroko up to Tianxiang; and Skye
const NO_TRAIN = [[21.85, 120.65, 22.25, 120.95], [22.42, 120.41, 22.5, 120.5], [24.13, 121.4, 24.3, 121.58], [57.03, -6.8, 57.72, -5.75]];
const trainless = (p) => p.travel?.noTrain || inAny(p, NO_TRAIN);
function onRails(a, b, dist) {
  const rail = railArea(a), x = a.travel, y = b.travel;
  if (!rail || rail !== railArea(b) || x?.round?.some((i) => y?.round?.includes(i))) return false;
  return !((trainless(a) || trainless(b)) && dist != null && dist <= BUS_KM);
}
// Places with no road in: the only way there is the train (Machu Picchu's town is reached from Ollantaytambo or Cusco)
const RAIL_ONLY = [{ name: 'Aguas Calientes', lat: -13.155, lon: -72.525, km: 12 }];
const near = (p, q, r) => {
  const dLat = (q.lat - p.lat) * 111, dLon = (q.lon - p.lon) * 111 * Math.cos((p.lat * Math.PI) / 180);
  return Math.hypot(dLat, dLon) <= r;
};
export const railOnly = (p) => has(p) && !p.island && RAIL_ONLY.some((q) => near(p, q, q.km));
export const RAIL_KM = 800;
// Great Britain, which the Channel Tunnel joins to the mainland for cars (see drivable)
const GB_BOX = [49.9, -6.4, 58.7, 1.75];
// Big islands people drive around, as boxes of [south, west, north, east], or a list of them for one no box fits. Two stops on the same one are never a ferry
// apart, even when both are marked as islands (Colombo and Kandy, Heraklion and Chania, Ubud and Uluwatu)
const BIG_ISLANDS = [
  [34.8, 23.4, 35.7, 26.4], [5.9, 79.6, 9.9, 81.9], [-8.9, 114.4, -8.05, 115.75], [-8.8, 105.1, -5.8, 114.7], [39.25, 2.3, 39.97, 3.5],
  [36.6, 12.3, 38.35, 15.6], [38.8, 8.1, 41.3, 9.9], [41.3, 8.5, 43.1, 9.6], [27.97, -16.95, 28.6, -16.1], [63.2, -24.6, 66.6, -13.4],
  [-43.7, 144.5, -40.5, 148.5], [-47.4, 166.3, -40.4, 174.4], [-41.8, 172.6, -34.3, 178.6], [51.4, -10.7, 55.4, -5.4], GB_BOX,
  [21.8, 120, 25.4, 122.1], [34.5, 32.2, 35.75, 34.7], [21.2, -158.35, 21.75, -157.6], [20.5, -156.7, 21.05, -155.95], [18.9, -156.1, 20.3, -154.8],
  [21.8, -159.85, 22.25, -159.25], [7.7, 98.25, 8.2, 98.5], [-6.5, 39.1, -5.7, 39.6], [-4.2, 108.8, 7.4, 119.3], [12.5, 119.7, 18.7, 124.3],
  [-25.7, 43.2, -11.9, 50.6], [17.7, -78.4, 18.55, -76.2], [19.8, -85, 23.3, -74.1],
  // Madeira, Sao Miguel, Gozo, Mahe, Praslin, Lanzarote, Gotland, Bornholm, Orkney, Langkawi, Male and Hulhumale
  [32.6, -17.3, 32.9, -16.6], [37.7, -25.9, 37.95, -25.1], [36.0, 14.15, 36.1, 14.4], [-4.85, 55.35, -4.45, 55.6], [-4.4, 55.65, -4.25, 55.8],
  [28.8, -13.9, 29.25, -13.3], [56.9, 18.1, 57.95, 19.4], [54.98, 14.65, 55.32, 15.2], [58.7, -3.5, 59.4, -2.3], [6.2, 99.6, 6.55, 100.0],
  [4.15, 73.45, 4.3, 73.6],
  // La Digue, the Aland islands, Sal, Santiago (Cape Verde), Jeju and Bohol
  [-4.39, 55.815, -4.335, 55.86], [59.95, 19.5, 60.45, 20.35], [16.55, -23.05, 16.9, -22.85], [14.85, -23.85, 15.4, -23.4], [33.15, 126.1, 33.6, 127.0],
  [9.53, 123.72, 10.16, 124.6],
  // Chiloe and Vancouver Island
  [-43.5, -74.5, -41.8, -73.35], [48.3, -128.5, 50.9, -123.28],
  // Tobago, Grand Bahama, Eleuthera, Saaremaa with Muhu, Hiiumaa, Santo Antao, Sao Vicente, Fogo, Lombok, Flores, Vanua Levu, Boa Vista
  [11.1, -60.9, 11.4, -60.45], [26.45, -79.0, 26.8, -77.85], [24.6, -76.9, 25.6, -76.1], [57.9, 21.7, 58.7, 23.4], [58.72, 22.0, 59.1, 23.1],
  [16.93, -25.4, 17.25, -24.95], [16.75, -25.12, 16.92, -24.85], [14.8, -24.55, 15.05, -24.25], [-8.96, 115.8, -8.2, 116.75],
  [-9.0, 119.75, -8.05, 123.0], [-17.05, 178.4, -16.1, 179.8], [15.95, -23.0, 16.25, -22.65],
  // Cebu, Ibiza, Menorca, Gran Canaria, Fuerteventura, Rhodes and Kos
  [[9.4, 123.3, 10.25, 124.1], [10.25, 123.56, 11.3, 124.1]], [38.8, 1.15, 39.15, 1.65], [39.78, 3.75, 40.12, 4.4], [27.7, -15.9, 28.2, -15.3], [28.0, -14.55, 28.78, -13.8],
  [35.85, 27.65, 36.5, 28.3], [36.65, 26.9, 36.92, 27.37],
  // Santorini, Mykonos, Naxos, Paros, Milos, Corfu, Zakynthos, Kefalonia, Lesbos, Phu Quoc and Cozumel
  [36.32, 25.355, 36.49, 25.5], [37.38, 25.28, 37.52, 25.48], [36.95, 25.33, 37.22, 25.62], [36.97, 25.095, 37.16, 25.3], [36.64, 24.32, 36.78, 24.56],
  [39.34, 19.6, 39.85, 20.12], [37.64, 20.61, 37.94, 21.0], [38.05, 20.33, 38.48, 20.82], [38.96, 25.82, 39.4, 26.62], [9.97, 103.82, 10.46, 104.1], [20.27, -87.03, 20.6, -86.73],
  // Newfoundland, Negros, Panay, Palawan, Mindanao, and Leyte with Samar
  [[46.5, -59.5, 51.35, -52.5], [51.35, -56.3, 51.7, -55.3]],
  [[9, 122.35, 9.39, 123.34], [9.39, 122.35, 10.25, 123.3], [10.25, 122.78, 11, 123.55]], [[10.4, 121.8, 10.68, 122.45], [10.68, 121.8, 11.02, 122.77], [11.02, 121.8, 11.95, 123.2]], [8.3, 117, 11.42, 119.62],
  [[5.5, 121.8, 8.9, 125.2], [5.5, 125.2, 9.85, 125.75], [5.5, 125.75, 9.3, 126.7]], [[9.95, 124.65, 11, 125.35], [10.8, 124.31, 12.7, 125.9]],
  // Hainan
  [18.1, 108.55, 20.2, 111.1],
];
// Small islands and coasts inside those boxes that are reached by boat: Nusa Penida and Lembongan, Waiheke, Mindoro, the Egadi
// islands, La Maddalena, Mull, Islay, Arran, the Isle of Man, the Isle of Wight, the French coast, Nosy Be, Green and Orchid
// Island, the Westman Islands, Mabul and Sipadan
const BOAT_ONLY = [
  [-8.85, 115.38, -8.6, 115.7], [-36.9, 175.0, -36.75, 175.2], [12.1, 120.2, 13.6, 121.6], [37.8, 12.0, 38.1, 12.4], [41.18, 9.3, 41.3, 9.5],
  [56.25, -6.4, 56.6, -5.8], [55.6, -6.5, 55.95, -6.0], [55.4, -5.4, 55.75, -5.1], [54, -4.9, 54.5, -4.2], [50.55, -1.6, 50.78, -1.1],
  [49.9, 0.7, 50.75, 2.2], [-13.5, 48.0, -13.2, 48.4], [22.6, 121.45, 22.7, 121.55], [21.95, 121.5, 22.1, 121.6], [63.38, -20.4, 63.5, -20.2],
  [4.05, 118.5, 4.35, 118.7], [36.0, 14.31, 36.03, 14.36],
  // The Aran Islands, Skellig Michael, Curieuse, Sainte Marie, Nosy Iranja and the Derawan islands
  [53.03, -9.85, 53.17, -9.5], [51.75, -10.57, 51.79, -10.5], [-4.295, 55.705, -4.265, 55.745], [-17.15, 49.78, -16.68, 50.05], [-13.65, 47.75, -13.55, 47.9],
  [2.0, 118.15, 2.45, 118.75],
  // Cayo Largo and Stewart Island
  [21.5, -81.7, 21.72, -81.3], [-47.35, 167.3, -46.65, 168.35],
  // Harbour Island, Karimunjawa, Grimsey, Chumbe, Mnemba, Sainte Anne, Cousin, Xiaoliuqiu, Isla de la Juventud, Bruny and the Gili islands
  [25.485, -76.66, 25.53, -76.62], [-5.95, 110.3, -5.7, 110.6], [66.5, -18.1, 66.6, -17.9], [-6.3, 39.15, -6.26, 39.19], [-5.84, 39.36, -5.8, 39.4],
  [-4.63, 55.48, -4.59, 55.53], [-4.345, 55.65, -4.32, 55.67], [22.31, 120.34, 22.37, 120.4], [21.4, -83.2, 21.95, -82.5], [-43.52, 147.28, -43.1, 147.46],
  [-8.4, 116.0, -8.3, 116.1],
  // Bantayan and Olango off Cebu, Lobos off Fuerteventura, the Albanian coast by Corfu, and Ithaca
  [11.05, 123.55, 11.35, 123.85], [10.18, 124.03, 10.3, 124.1], [28.73, -13.84, 28.78, -13.79], [39.6, 19.97, 39.86, 20.13],
  [38.3, 20.605, 38.51, 20.83],
  // Boracay
  [11.93, 121.9, 12.02, 121.965],
];
const onIsland = (p, b) => (Array.isArray(b[0]) ? inAny(p, b) : inBox(p, b));
const bigIsland = (p) => (has(p) && !inAny(p, BOAT_ONLY) ? BIG_ISLANDS.findIndex((b) => onIsland(p, b)) : -1);
export const onBigIsland = (p) => bigIsland(p) >= 0;
// Drake Bay, which people reach by boat or plane, has a road to the towns on the other side of its own peninsula
const TOGETHER = [[[8.6, -83.75, 8.75, -83.6], [8.35, -83.5, 8.6, -83.2]]];
export const sameIsland = (a, b) => { const x = a.travel?.isle, i = bigIsland(a); return x != null || b.travel?.isle != null ? x === b.travel?.isle : i >= 0 ? i === bigIsland(b) : has(a) && has(b) && TOGETHER.some((t) => onIsland(a, t) && onIsland(b, t)); };
// Coasts and islands one hop apart by plane, with no ferry between them or one few people take: Hawaii's, Hispaniola and
// Puerto Rico, the two sides of the Red Sea (Hurghada to Luxor, and the south of Sinai), the Azores (Sao Miguel, Santa Maria, Terceira,
// Graciosa, Flores; Pico, Faial and Sao Jorge have a ferry between them), Penang and Langkawi, and San Andres and Providencia.
// Then Mauritius and Reunion; Barbados, St Lucia, St Vincent and Grenada (Martinique and Dominica have a ferry to St Lucia);
// Aruba, Curacao and Bonaire; Sao Tome and Principe; and Nassau, Exuma, Abaco and Grand Bahama; and the
// Maldives' atolls with an airport of their own: Kaafu with Male, Raa and Baa, Lhaviyani, Meemu, Dhaalu; Oman's Musandam
// and the rest of Oman, with the Emirates between them; and Mahe, Bird Island and Denis Island in the Seychelles.
// Then Cape Verde (Sao Vicente with Santo Antao, Sao Nicolau, Sal, Boa Vista, Maio, Santiago, Fogo with Brava); Fiji's Viti Levu,
// Vanua Levu and Kadavu; Belize's northern cayes and its south; and Eleuthera, Andros, Bimini, Cat Island, San Salvador and Long
// Island in the Bahamas; and Roatan and San Pedro Sula in Honduras (the ferry leaves from La Ceiba)
const MAIO = [15.1, -23.27, 15.35, -23.05], SANTIAGO = [14.88, -23.82, 15.36, -23.4], ROATAN = [16.25, -86.65, 16.5, -86.2], SAN_PEDRO_SULA = [15.3, -88.3, 15.7, -87.8];
const PLANE_APART = [[21.2, -158.35, 21.75, -157.6], [20.5, -156.7, 21.05, -155.95], [18.9, -156.1, 20.3, -154.8], [21.8, -159.85, 22.25, -159.25], [21.05, -157.35, 21.25, -156.7],
  [17.5, -74.5, 20.1, -68.3], [17.9, -67.3, 18.55, -65.2], [22, 31.5, 27.65, 35.6], [27.7, 33.4, 29.2, 34.9],
  [37.65, -25.95, 37.95, -25.1], [36.9, -25.25, 37.05, -24.95], [38.6, -27.45, 38.85, -27.0], [38.98, -28.1, 39.12, -27.9], [39.35, -31.35, 39.75, -31.05], [38.35, -28.9, 38.77, -27.7],
  [5.2, 100.15, 5.5, 100.4], [6.2, 99.6, 6.5, 99.95], [12.45, -81.75, 12.65, -81.65], [13.3, -81.42, 13.42, -81.33],
  [-20.55, 57.28, -19.97, 57.83], [-21.42, 55.2, -20.85, 55.86], [13.04, -59.66, 13.34, -59.41], [13.7, -61.09, 14.12, -60.87], [13.11, -61.29, 13.39, -61.11], [11.97, -61.81, 12.24, -61.57],
  [12.4, -70.07, 12.63, -69.86], [12.03, -69.17, 12.4, -68.73], [12.02, -68.42, 12.32, -68.19], [0, 6.45, 0.42, 6.78], [1.52, 7.3, 1.72, 7.47],
  [24.98, -77.57, 25.1, -77.25], [23.4, -76.1, 23.75, -75.6], [25.8, -77.95, 27.0, -76.95], [26.4, -79.05, 26.8, -78.1],
  [3.8, 73.3, 4.8, 73.75], [4.85, 72.7, 6.0, 73.15], [5.2, 73.3, 5.7, 73.65], [2.7, 73.35, 3.15, 73.65], [2.6, 72.8, 3.05, 73.1],
  [25.96, 56.0, 26.5, 56.6], [22.4, 56.9, 24.0, 59.9], [-4.82, 55.35, -4.55, 55.56], [-3.75, 55.17, -3.69, 55.24], [-3.84, 55.63, -3.77, 55.7],
  [16.75, -25.4, 17.25, -24.8], [16.45, -24.45, 16.7, -24.0], [16.55, -23.05, 16.9, -22.85], [15.95, -23.0, 16.25, -22.65], MAIO, SANTIAGO, [14.77, -24.78, 15.08, -24.27],
  [-18.35, 177.25, -17.25, 178.75], [-17.05, 178.45, -16.1, 180], [-19.2, 177.9, -18.85, 178.5],
  [17.7, -88.05, 18.15, -87.8], [16.0, -88.95, 17.05, -88.2],
  [24.6, -76.85, 25.6, -76.1], [23.6, -78.5, 25.25, -77.62], [25.65, -79.35, 25.85, -79.2], [24.1, -75.75, 24.75, -75.25], [23.9, -74.6, 24.2, -74.4], [22.8, -75.4, 23.7, -74.8],
  ROATAN, SAN_PEDRO_SULA];
const planeIsland = (p) => (has(p) ? PLANE_APART.findIndex((b) => inBox(p, b)) : -1);
// Any two of them, but for Maio and Santiago, which a ferry of two hours joins, and San Pedro Sula, which is mainland: only Roatan counts there
const planeApart = (a, b) => {
  const pair = [planeIsland(a), planeIsland(b)].map((i) => PLANE_APART[i]);
  if (!pair[0] || !pair[1] || pair[0] === pair[1] || (pair.includes(MAIO) && pair.includes(SANTIAGO))) return false;
  return !pair.includes(SAN_PEDRO_SULA) || pair.includes(ROATAN);
};
// Two coasts with the sea between them, where people take a ferry, or the road round is a long detour: each side is a list
// of boxes, and no box holds land of the other side. A shorter crossing with a bridge (Copenhagen to Malmö) is not here
const FINLAND = [[59.75, 21, 63.6, 28.5]], ESTONIA = [[57.5, 21.7, 59.72, 28.2]];
const SEAS = [
  // Northern Morocco (Larache to Nador) and Spain's south with the Algarve
  [[[34.9, -6.3, 35.95, -2.6]], [[35.96, -9, 38, -1.5]]],
  // The River Plate: Buenos Aires and La Plata, and Colonia to Punta del Este. Further up there are bridges
  [[[-35.4, -59.3, -34.25, -57.89]], [[-35.0, -57.88, -33.9, -53.3]]],
  // The Gulf of Finland, and Sweden's east coast (Stockholm, Umea) to Finland and Estonia
  [FINLAND, ESTONIA], [[[58.5, 16.3, 64.2, 20.95]], [...FINLAND, ...ESTONIA]],
  // The Adriatic: Italy from Rimini and Rome down, and the coast from Zadar to Patras. North of that people go round by Trieste
  [[[37.9, 11.8, 42.02, 18.6], [42.02, 11.8, 44.2, 14.78]], [[42.03, 14.8, 44.4, 19.6], [37.9, 19.2, 42.03, 22]]],
  // Northern Jutland, and Norway's south with Sweden's west coast
  [[[56, 8, 57.8, 11]], [[57.85, 4.5, 60.6, 13], [56.9, 11.5, 57.85, 13]]],
  // Bodo and the Lofoten islands: the road round by Narvik takes most of a day
  [[[66.9, 14, 67.45, 15.2]], [[67.48, 11.8, 68.45, 14.65]]],
  // South Korea and Japan
  [[[34.2, 126, 38.6, 129.65]], [[31, 129.7, 45.6, 146]]],
  // The Dominican Republic and Puerto Rico (the ferry from Santo Domingo, for a leg moved to the ground)
  [[[17.5, -71.8, 20, -68.3]], [[17.9, -67.3, 18.55, -65.2]]],
  // Iloilo and Bacolod: Panay and Negros in the Philippines
  [[[10.4, 121.8, 12, 122.72]], [[9, 122.3, 10.35, 123.35], [10.35, 122.78, 11, 123.55]]],
  // The bay of Samana: Samana and Las Terrenas, and Los Haitises with Miches on the other shore
  [[[19.15, -69.7, 19.4, -69.1]], [[18.9, -69.75, 19.12, -68.9]]],
  // Chile's coast of fjords, which no road follows all the way: Puerto Montt with the lakes and Chiloe, and Aysen from Chaiten and
  // Pumalin Park down to Tortel; and Aysen and the far south, Puerto Natales, Torres del Paine and Punta Arenas
  [[[-42.2, -73.3, -41.2, -72.2], [-43.5, -74.5, -41.8, -73.35]], [[-43.6, -73.1, -42.3, -71.6], [-48.6, -75.8, -43.6, -71.65]]],
  [[[-48.6, -75.8, -43.6, -71.65]], [[-53.5, -76, -50.6, -70.6]]],
  // Baja California Sur, and the coast of Sinaloa with the Copper Canyon behind it
  [[[22.8, -115, 26.2, -109.36], [26.2, -115, 28, -111.2]], [[22, -109.34, 28.5, -105]]],
  // Kariba, and Matusadona with Bumi Hills across the lake: a boat of an hour, or a day on tracks
  [[[-16.62, 28.68, -16.4, 29]], [[-17.1, 28.2, -16.72, 28.62]]],
];
const acrossStrait = (a, b) => has(a) && has(b) && SEAS.some(([x, y]) => (inAny(a, x) && inAny(b, y)) || (inAny(b, x) && inAny(a, y)));
// Two stops on different big islands, or one on a big island and one off it, have the sea between them, also when neither
// is marked as an island (a stop named after its airport's city never is: Palma, Bastia, Wellington to Nelson). Not where
// the road goes on: the Channel Tunnel, Phuket's bridge, and the short ferries buses and cars roll onto all day (Chiloe,
// Saaremaa, Java to Bali)
const isle = (lat, lon) => bigIsland({ lat, lon });
const GREAT_BRITAIN = BIG_ISLANDS.indexOf(GB_BOX), PHUKET = isle(7.9, 98.35);
const ROAD_GOES_ON = [[GREAT_BRITAIN, -1], [PHUKET, -1], [isle(-42.47, -73.76), -1], [isle(58.25, 22.5), -1], [isle(-7.8, 110.37), isle(-8.5, 115.26)]];
// One of the two on a big island and the other on the mainland, with no road between (Sicily and Calabria; not Phuket and
// Krabi). Two islands of a group are not told apart here: that is seaBetween
export function islandAndMainland(a, b) {
  if (!has(a) || !has(b)) return false;
  const ia = bigIsland(a), ib = bigIsland(b);
  return (ia < 0) !== (ib < 0) && !ROAD_GOES_ON.some(([x, y]) => (ia === x && ib === y) || (ia === y && ib === x));
}
function seaBetween(a, b) {
  if (!has(a) || !has(b)) return false;
  const ia = bigIsland(a), ib = bigIsland(b);
  return ia !== ib && !ROAD_GOES_ON.some(([x, y]) => (ia === x && ib === y) || (ia === y && ib === x));
}
// Islands left by plane as a rule: Cuba, Jamaica, Cyprus and Sri Lanka have no ferry to the coasts around them, or a rare one.
// To the smaller ones below the plane is what people take from 100 km on, where a boat takes most of a day or doesn't sail:
// Jeju, Con Dao, Siargao, Mafia, Penghu, Kinmen, Lamu, and Drake Bay with Corcovado. From a stop more than an hour and a half
// from its airport only where that is quicker than the road and the boat (not from Vung Tau, which has a boat to Con Dao), and
// never from an airport without flights inside the country (Muan, for Mokpo)
const BY_AIR = [isle(23.1, -82.4), isle(18, -76.8), isle(34.9, 33.6), isle(6.9, 79.9)];
const FLOWN_TO = [[33.1, 126.1, 33.6, 127], [8.55, 106.5, 8.85, 106.8], [9.55, 125.88, 10.15, 126.25],
  [-8.15, 39.5, -7.6, 39.95], [23.2, 119.3, 23.8, 119.8], [24.35, 118.2, 24.55, 118.5], [-2.4, 40.8, -2.1, 41.05], [8.4, -83.8, 8.8, -83.5]];
const flownTo = (a, b, dist, road) => dist >= NEVER_KM && has(a) && has(b) && (inAny(a, FLOWN_TO) || inAny(b, FLOWN_TO)) && [a, b].every((p) => p.travel?.hub !== 0)
  && ([a, b].every((p) => !(p.travel?.air > 90)) || quicker(a, b, dist, road));
const byAir = (a, b, dist, road) => airports(a, b) && ([bigIsland(a), bigIsland(b)].some((i) => i >= 0 && BY_AIR.includes(i)) || flownTo(a, b, dist, road));
// Places no road reaches that are no islands, or islands no boat takes travellers to: the Batanes north of Luzon (by air),
// Iquitos and Leticia on the Amazon (by air or river), Churchill on Hudson Bay (by air or rail), Gunung Mulu in Borneo (by air
// or river), Nuqui and Bahia Solano on Colombia's Pacific coast (by air), Nakhchivan, cut off from the rest of Azerbaijan by
// Armenia (by air), most of Alaska (by air or sea): the coast from Yakutat to Ketchikan with Juneau, Glacier Bay and Sitka,
// Cordova, Anaktuvuk Pass, all of it west of Homer (Katmai, Nome) and the north-east; and Canada's far north: Nunavut and the
// Arctic islands, the north of Ontario with the lakes east of Lake Winnipeg, and the north of Quebec and Labrador
const NO_ROAD = [[20.45, 121.97, 45], [39.21, 45.45, 32], [38.91, 46.02, 15], [58.36, -134.58, 40], [58.5, -136, 45], [57.05, -135.36, 30], [56.65, -132.7, 40], [55.35, -131.7, 30], [59.51, -139.66, 30],
  [60.5, -145.6, 30], [68.13, -151.74, 30], [4.05, 114.81, 20], [5.71, -77.27, 25], [6.22, -77.4, 25], [-3.75, -73.25, 40], [-4.2, -69.94, 30], [58.77, -94.17, 30]], ROADLESS = [[51, -172, 71.6, -152], [66, -147, 71.6, -141], [60, -102, 84, -61], [69.6, -141, 84, -102], [52, -96.3, 55.6, -80], [55, -79.5, 62.7, -61.5]];
const noRoad = (p) => has(p) && (inAny(p, ROADLESS) || NO_ROAD.some(([lat, lon, km]) => near(p, { lat, lon }, km)));
// Two stops with an airport each. Across the sea people fly from about 250 km on, to an island with an airport of its own; one
// whose airport is on the mainland (Tioman, Ulleungdo) is a flight away only where that saves time over the road to its port
export const FLY_KM = 250;
const airports = (a, b) => !!a.iata && !!b.iata && a.iata !== b.iata;
const OWN_AIRPORT = 45;                          // at most so many minutes from the stop
const landsThere = (p) => !onIsle(p) || bigIsland(p) >= 0 || !(p.travel?.air > OWN_AIRPORT);
// Over land they fly where it saves time: door to door, with the ride to each airport, two and a half hours for check-in,
// security and getting out again, and as much once more for a change of planes, the plane has to be an hour and a half quicker
// than the road. On a drive of six hours or more it only has to be quicker, with a change on one of twelve. Nobody flies under
// 100 km, nor from an airport without a flight inside the country. `travel` on a stop says how far its airport is, and how
// many minutes a km takes on the roads there, close by and further on (travelOf in roads.mjs); a stop without it is taken to
// be half an hour from its airport, on middling roads, which makes it a flight from about 315 km on. The server knows the
// drive itself, with its way round water and mountains, and gives its minutes as `road` (hopOf in trips.mjs)
const SAVES = 90, LONG_DRIVE = 360, WHOLE_DAY = 720, AT_AIRPORTS = 150, CHANGE = 150, KM_A_MINUTE = 12.5, NEVER_KM = 100, NEAR_KM = 80, MIDDLING = { air: 30, near: 1, far: 1 };
const travels = (p) => (p.travel?.air != null ? p.travel : MIDDLING);
// Whether two airports have a flight between them without a change. No list of flights is kept: the more places each flies to in
// the country, or abroad where a border lies between, the likelier it is (`hub` and `abroad`, see travelOf), from LINKED and
// LINKED_ABROAD on likely enough. The pairs that gets wrong on ways travellers take are named here, looked up in the timetables
// in December 2026: NONSTOP have few places and still a plane three times a week or more (Arequipa and Cusco), or one from the
// airport next door (Kayseri to Izmir, for Cappadocia's own); CHANGES have many and none at all, or one or two a week (Dubrovnik
// and Pula, Marrakesh and Errachidia), or only small safari planes where nearly everybody drives (Entebbe and Kasese). Two codes each, in the order of the alphabet
const LINKED = 0.25, LINKED_ABROAD = 0.5;
export const NONSTOP = ['ADBNAV', 'AKYRGN', 'AQPCUZ', 'BBAPMC', 'BGOKRS', 'BKKNST', 'BNKSYD', 'BOGNVA', 'BWAPHH', 'CUZPEM', 'DAVPTY', 'FTEUSH', 'HBXMAA', 'HJRVNS', 'JNBUTT', 'KNOPDG', 'KULTGG', 'LPBUYU', 'LPQPKZ', 'MIDTGZ',
  'BEGLJU', 'BEGOHD', 'BUDGHV', 'CNXLPQ', 'CUZLPB', 'GUAMGA', 'LJUTGD', 'SJJZAG',
  'CSKDSS', 'DSSZIG', 'GDQLLI', 'HREKAB', 'KABVFA', 'LPBRBQ', 'BEFMGA'];
export const CHANGES = ['AGAERH', 'DBVPUY', 'ERHRAK', 'ERHTNG', 'HAVHOG', 'HBEHRG', 'HBELXR', 'LHEMUX', 'LPBSRE', 'SUBYIA',
  'BKKKOS', 'BUDSJJ', 'BZESAL', 'CNXVTE', 'DBVSOF', 'EVNGYD', 'EVNKUT', 'GDNRIX', 'SPUTIA', 'BSZIKG', 'GILLHE', 'BUTGLU', 'BUTYON', 'GLUYON', 'EBBKSE', 'EBBPAF', 'MVDSTY', 'MVDRVY', 'ASUPMG'];
function nonstop(a, b) {
  const x = travels(a), y = travels(b), pair = a.iata < b.iata ? a.iata + b.iata : b.iata + a.iata;
  if (!x.cc || !y.cc || NONSTOP.includes(pair)) return true;
  return !CHANGES.includes(pair) && (x.cc === y.cc ? (x.hub ?? 1) * (y.hub ?? 1) >= LINKED : (x.abroad ?? 1) * (y.abroad ?? 1) >= LINKED_ABROAD);
}
const inland = (a, b) => { const x = travels(a), y = travels(b); return !x.cc || x.cc !== y.cc || (x.hub !== 0 && y.hub !== 0); };
const byRoad = (a, b, dist) => { const x = travels(a), y = travels(b); return 10 + (Math.min(dist, NEAR_KM) * (x.near + y.near) + Math.max(0, dist - NEAR_KM) * (x.far + y.far)) / 2; };
function byPlane(a, b, dist, direct = nonstop(a, b)) {
  return travels(a).air + travels(b).air + AT_AIRPORTS + dist / KM_A_MINUTE + (direct ? 0 : CHANGE);
}
function quicker(a, b, dist, road, direct = nonstop(a, b), long = direct ? LONG_DRIVE : WHOLE_DAY) {
  if (!airports(a, b) || dist == null) return airports(a, b);
  const drive = road ?? byRoad(a, b, dist);
  return dist >= NEVER_KM && inland(a, b) && drive - byPlane(a, b, dist, direct) >= (drive >= long ? 0 : SAVES);
}
// Whether a hop that hopMode leaves on the ground can be a flight when the traveller wants one (Athens to Thessaloniki): two
// airports far enough apart, and not on one fast rail network, where the train is the quicker way. And whether that is worth
// telling them: door to door it is no slower than the road
export const couldFly = (a, b, dist) => airports(a, b) && (dist == null || (dist >= FLY_KM && !(dist <= RAIL_KM && railArea(a) && railArea(a) === railArea(b))));
export const worthFlying = (a, b, dist, road = null) => dist != null && couldFly(a, b, dist) && inland(a, b) && byPlane(a, b, dist) <= (road ?? byRoad(a, b, dist));
// Whether the map flew a hop until December 2026, for something booked on a leg then: its mark doesn't say what it was (holds in
// trips.mjs). The rule of that time: every hop of 250 km between two airports but for the trains it knew, the hops between
// Hawaii's islands and between Hispaniola and Puerto Rico, and those to Cuba, Jamaica, Cyprus and Sri Lanka
const LINES_THEN = ['cusco-puno', 'morocco', 'turkey', 'us-northeast', 'scandinavia', 'oslo-bergen'], PLANE_APART_THEN = 7, NORTH_JUTLAND = [56.5, 8, 57.8, 10.7];
const railThen = (p) => (has(p) && !inBox(p, NORTH_JUTLAND) ? railArea(p) : null);
export function flownThen(a, b, dist) {
  if (!airports(a, b)) return false;
  const p = planeIsland(a), q = planeIsland(b), far = dist == null || dist >= FLY_KM;
  if (p >= 0 && q >= 0 && p !== q && Math.max(p, q) < PLANE_APART_THEN) return true;
  if (acrossStrait(a, b) || ((a.island || b.island) && !sameIsland(a, b))) return far;
  if (LINES_THEN.includes(lineOf(a, b, dist)) || (dist != null && dist <= RAIL_KM && railThen(a) && railThen(a) === railThen(b))) return false;
  return far || (seaBetween(a, b) && [bigIsland(a), bigIsland(b)].some((i) => i >= 0 && BY_AIR.includes(i)));
}
// How a hop of `dist` km is made. `road`: the minutes the drive really takes, where the server worked them out. `shut`: nobody drives
// across the border between the two, so a flight with a change of planes counts like one without
export function hopMode(a, b, dist, road = null, shut = false) {
  const far = airports(a, b) && (dist == null || dist >= FLY_KM) && ((landsThere(a) && landsThere(b)) || quicker(a, b, dist, road, nonstop(a, b), LONG_DRIVE));
  if (planeApart(a, b)) return 'flight';
  if (airports(a, b) && (noRoad(a) || noRoad(b))) return 'flight';
  if (acrossStrait(a, b) || ((onIsle(a) || onIsle(b)) && !sameIsland(a, b))) return far || byAir(a, b, dist, road) ? 'flight' : 'ferry';
  if (!far && (railOnly(a) || railOnly(b))) return 'train';
  if (railLine(a, b, dist) || (dist != null && dist <= RAIL_KM && onRails(a, b, dist))) return 'train';
  if (seaBetween(a, b)) return far || byAir(a, b, dist, road) ? 'flight' : 'ferry';
  return quicker(a, b, dist, road, shut || nonstop(a, b)) || railOnly(a) || railOnly(b) ? 'flight' : 'road';
}

// A leg the traveller wants overland though it is long: the train on a fast rail network, a ferry to an island or across the
// sea, else the road
export function overlandMode(a, b, dist) {
  if (acrossStrait(a, b)) return 'ferry';
  if ((onIsle(a) || onIsle(b)) && !sameIsland(a, b)) return 'ferry';
  if (railOnly(a) || railOnly(b) || railLine(a, b, dist) || onRails(a, b, dist)) return 'train';
  return seaBetween(a, b) ? 'ferry' : 'road';
}
// Driving yourself (own or rental car): whether the car can make a hop worked out as `mode`. A road leg can; between two
// airports far apart only where the server finds no closed border on the way (Tel Aviv to Aqaba, where people change cars).
// A train or flight leg can only on one piece of land: never to or from a big island other than the one both ends are
// on (Great Britain and Phuket excepted: the Channel Tunnel and a bridge take cars), never to Hokkaido, and never to a place
// no road reaches (Aguas Calientes, Iquitos). A train leg then can (a car goes where the train goes). A flight leg can when it is
// no longer than DRIVE_KM, about two long days on the road, and runs over land: both ends on one rail network, or, as
// the server checks with `byLand(a, b)`, with land all the way between and no closed border. Beyond that a traveller with a
// car usually still flies, and moving the leg overland drives it all the same. Ferries stay ferries.
export const DRIVE_KM = 1500;
// How many times the straight line the way over land may be for a hop people make by road in any case
export const LONG_WAY = 5;
const HOKKAIDO = [41.35, 139.3, 45.6, 146];
function oneLand(a, b) {
  if (!has(a) || !has(b)) return false;
  if (inBox(a, HOKKAIDO) !== inBox(b, HOKKAIDO)) return false;
  const ia = bigIsland(a), ib = bigIsland(b);
  if (ia === ib) return true;
  if ([ia, ib].includes(PHUKET) && [ia, ib].includes(-1)) return true;
  return [ia, ib].includes(GREAT_BRITAIN) && [ia, ib].includes(-1) && railArea(a) === 'eu' && railArea(b) === 'eu';
}
export function drivable(a, b, dist, mode, byLand = null) {
  if (mode === 'road') return !airports(a, b) || !(dist >= FLY_KM) || !byLand || !!byLand(a, b, LONG_WAY);
  if (railOnly(a) || railOnly(b) || noRoad(a) || noRoad(b) || !oneLand(a, b)) return false;
  if (mode === 'train') return true;
  if (mode !== 'flight' || dist == null || dist > DRIVE_KM || overlandMode(a, b, dist) === 'ferry') return false;
  const rail = railArea(a);
  return (!!rail && rail === railArea(b)) || !!byLand?.(a, b);
}
// A traveller with a car on a hop the train makes by crossing the sea (Naples to Palermo): the car takes the ferry
export const carFerry = (a, b, mode) => mode === 'train' && !railOnly(a) && !railOnly(b) && has(a) && has(b) && !oneLand(a, b);
// The way there and back for a traveller who said they go by car or by train and bus: how the hop is made on the ground, or
// null when it can't be, or only by a long ferry (Mallorca), and stays a flight unless the traveller moves it to the ground.
// `mode` is what the map makes of the hop: the server's, which knows where the sea is (hopOf in trips.mjs: Miami to Nassau)
export function groundThere(a, b, dist, by, byLand = null, mode = hopMode(a, b, dist)) {
  if (mode !== 'flight') return mode;
  const over = overlandMode(a, b, dist);
  if (over === 'ferry') return null;
  return (by === 'train' && over === 'train') || drivable(a, b, dist, mode, byLand) ? over : null;
}
// A drive between Great Britain and the mainland goes through the Channel Tunnel (driveMinutes in roads.mjs adds the time it takes).
// The mainland: off the big islands and not next to Britain either (the Isle of Wight, Arran, Barra, Lowestoft on the box's
// edge); the French coast between Dieppe and Boulogne lies in the same box and is the mainland
const BY_BRITAIN = [49.9, -11, 61, 1.8], FRENCH_COAST = [49.9, 0.7, 50.75, 2.2];
const mainland = (p) => bigIsland(p) < 0 && (!inBox(p, BY_BRITAIN) || inBox(p, FRENCH_COAST));
export const throughTunnel = (a, b) => has(a) && has(b) && ((bigIsland(a) === GREAT_BRITAIN && mainland(b)) || (bigIsland(b) === GREAT_BRITAIN && mainland(a)));
