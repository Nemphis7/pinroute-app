import { test } from 'node:test';
import assert from 'node:assert/strict';
import { curatedPlaces, resolvePlace } from '../src/geo.mjs';
import { legs } from '../src/trips.mjs';

// The leg between two places on a country's own list, as a trip without flights home has it
const leg = (cc, a, b) => {
  const stop = (name) => { const p = curatedPlaces(cc).find((x) => x.name === name); assert.ok(p, `${cc} lists ${name}`); return { ...resolvePlace(p.name, p.iata, p), nights: 2 }; };
  return legs({ start: '2027-06-01', home: null, adults: 2, children: [], stops: [stop(a), stop(b)] }).find((x) => x.kind !== 'out' && x.kind !== 'home');
};
const all = (mode, pairs) => { for (const [cc, a, b] of pairs) assert.equal(leg(cc, a, b).mode, mode, `${cc} ${a} to ${b}`); };

test('railways of Israel, Saudi Arabia, Azerbaijan, Bangladesh and Myanmar are known', () => all('train', [
  ['IL', 'Tel Aviv', 'Jerusalem'], ['IL', 'Tel Aviv', 'Haifa'], ['IL', 'Tel Aviv', 'Beersheba'], ['SA', 'Jeddah', 'Medina'], ['SA', 'Riyadh', 'Dammam'], ['SA', 'Riyadh', 'Hail'],
  ['AZ', 'Baku', 'Ganja'], ['BD', 'Dhaka', 'Srimangal'], ['BD', 'Dhaka', 'Chattogram'], ['MM', 'Yangon', 'Naypyidaw'],
]));

test('where no train runs or few planes go, it stays a drive', () => all('road', [
  ['IL', 'Jerusalem', 'Masada'], ['LU', 'Luxembourg City', 'Schengen'], ['AZ', 'Baku', 'Sheki'], ['BD', 'Chattogram', 'Bandarban'], ['KG', 'Bishkek', 'Karakol'], ['BT', 'Paro', 'Trongsa'], ['UG', 'Entebbe', 'Queen Elizabeth NP'], ['UY', 'Montevideo', 'Salto'],
]));

test('islands with an airport of their own are flown to, and neighbours with a boat are not', () => {
  all('flight', [['CV', 'Santa Maria', 'Sal Rei'], ['CV', 'Praia', 'Fogo'], ['BS', 'Nassau', 'Bimini'], ['FJ', 'Nadi', 'Kadavu'], ['FJ', 'Nadi', 'Savusavu'], ['BZ', 'San Pedro', 'Placencia'], ['SN', 'Dakar', 'Ziguinchor'], ['BO', 'La Paz', 'Rurrenabaque'], ['HN', 'San Pedro Sula', 'Roatán'], ['NI', 'Managua', 'Corn Islands']]);
  all('ferry', [['CV', 'Mindelo', 'Santo Antão'], ['CV', 'Fogo', 'Brava'], ['BZ', 'Belize City', 'Caye Caulker'], ['ZW', 'Kariba Town', 'Matusadona']]);
});

test('sand and mud tracks take their time, and the main roads beside them do not', () => {
  for (const [cc, a, b, from, to] of [['MG', 'Morondava', 'Tsingy de Bemaraha', 440, 640], ['BW', 'Maun', 'Moremi Game Reserve', 220, 310], ['ZW', 'Harare', 'Mana Pools', 350, 480], ['ZM', 'Kafue National Park', 'Busanga Plains', 260, 380],
    ['BT', 'Thimphu', 'Punakha', 120, 190], ['BZ', 'Belize City', 'Dangriga', 95, 135], ['AM', 'Yerevan', 'Khor Virap', 30, 60], ['QA', 'Doha', 'Al Zubarah', 55, 90], ['BW', 'Gaborone', 'Jwaneng', 75, 125], ['SV', 'San Salvador', 'Santa Ana', 45, 75], ['NI', 'Managua', 'Granada', 40, 65]]) {
    const l = leg(cc, a, b); assert.ok(l.mode === 'road' && l.minutes >= from && l.minutes <= to, `${a} to ${b}: ${l.mode}, ${l.minutes} minutes`);
  }
});
