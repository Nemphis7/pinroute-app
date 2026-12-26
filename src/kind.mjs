// Which picture a stop or a trip gets (drawn in ui/scene.js): an island, a beach, a city or hills. The start screen and the
// trip's own page both ask here, so a trip looks the same in both.

// What a stop looks like, from what the trip knows about it
export function kindOf(x = {}, i = 0, n = 1) {
  const name = `${x.place || x.name || ''} ${x.region || ''}`;
  if (x.island) return 'island';
  if (/\b(bangkok|city|town|kuala lumpur|singapore|tokyo|hanoi|saigon|ho chi minh|seoul|hong kong|taipei|dubai|muscat|lisbon|rome|paris|london|new york|mexico city|delhi|mumbai|colombo|istanbul|cairo|marrakech|barcelona|madrid|berlin|frankfurt|munich|chiang mai)\b/i.test(name)) return 'city';
  if ((i === 0 || i === n - 1) && !x.nights) return 'city';
  if (/\b(beach|bay|ao|lak|nang|coast|sands?|shore|cove|lagoon|playa|praia)\b/i.test(name)) return 'beach';
  return 'nature';
}
// A trip's picture: the kind most of its nights are spent in
export function tripKind(stops = []) {
  const n = {};
  stops.forEach((x, i) => { const k = kindOf(x, i, stops.length); n[k] = (n[k] || 0) + (x.nights || 0); });
  return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] || 'island';
}
