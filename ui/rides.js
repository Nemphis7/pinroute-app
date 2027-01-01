// What a ride is called, the same in the planner, in the replies and in the calendar. Pure, shared with the server.
const WORD = { ferry: 'Ferry', speedboat: 'Speedboat', bus: 'Bus', minivan: 'Minivan', train: 'Train', taxi: 'Private transfer', drive: 'Drive', walk: 'Walk', flight: 'Small plane' };
const BOAT = /\b(?:ferr(?:y|ies)|boats?|speedboats?|catamaran|hydrofoil|pier)\b/i;

// A combined ride is a bus and a ferry where the leg goes over water or what is saved with the ride says so; on land it is
// one ride after another (a minivan, then a train). l: the leg; text: what is saved with the ride
export function rideWord(ride, l, text = '') {
  if (ride === 'combined') return l?.mode === 'ferry' || BOAT.test(text) ? 'Bus and ferry' : 'Combined ride';
  return WORD[ride] || 'Transfer';
}
// A way saved for a leg, and the one chosen for it (or for its old date)
export const wayWord = (o, l) => rideWord(o.mode, l, [o.operator, o.from_point, o.to_point, o.note].filter(Boolean).join(' '));
// For a combined ride the word it was saved with; one saved before that was kept starts with "Bus and ferry" whatever it is
export const chosenWord = (l, c = l.chosen) => (c.ride === 'combined' && c.word) || rideWord(c.ride, l, String(c.summary || '').replace(/^Bus and ferry\b/, ''));

// The ways a leg is made as far as anyone knows: the ride chosen; else those saved for it, where the map drew another one
// (only a bus was found for what it took for a train); none while the map's own guess stands
export function waysOf(l) {
  if (l.chosen?.ride) return [l.chosen.ride];
  const ways = [...new Set((l.rides || []).map((o) => o.mode))];
  return ways.length > 2 || ways.includes(l.mode) ? [] : ways;
}
// The word for a leg on the ground: "Bus", "Bus or train", "Ferry"; "Road" where all that is known is that it is one
export function legWord(l) {
  if (l.chosen?.ride) return chosenWord(l);
  if (l.selfDrive) return 'Drive';
  const words = [...new Set(waysOf(l).map((w) => wayWord((l.rides || []).find((o) => o.mode === w), l)))];
  return words.map((w, i) => (i ? w.toLowerCase() : w)).join(' or ') || (l.mode === 'ferry' ? 'Ferry' : l.mode === 'train' ? 'Train' : 'Road');
}
// The same inside a sentence, where "road" is no word for something that can be booked or taken: "your bus", "the next ride"
export const legNoun = (l) => { const w = legWord(l); return w === 'Road' ? 'ride' : w.toLowerCase(); };

// The way between a stop and its far airport, or an island and the airport across the water (`access` of a flight): from this
// many km on, a boat has a ride to its port before it
const TO_PORT_KM = 60;
export const farPort = (x) => x.by === 'ferry' && x.km >= TO_PORT_KM;
export const accessWord = (x) => (farPort(x) ? 'road and ferry' : x.by);
