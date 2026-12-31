// The small islands without a bridge (src/isles.mjs, src/data/isles.json): a stop on one is reached by boat, also when nobody
// said it is an island, and a stop in the port across from it is not on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isleOf } from '../src/isles.mjs';
import { overWater } from '../src/land.mjs';
import { legs } from '../src/trips.mjs';
import { airport, countryCodes, resolvePlace } from '../src/geo.mjs';

const ROWS = JSON.parse(readFileSync(new URL('../src/data/isles.json', import.meta.url), 'utf8'));
const nameAt = (lat, lon) => { const i = isleOf({ lat, lon }); return i == null ? null : typeof i === 'string' ? 'Maldives' : ROWS[i][1]; };

test('every island has a country, a name of its own there and boxes the right way round', () => {
  assert.ok(ROWS.length > 500, `${ROWS.length} islands`);
  const known = new Set(countryCodes()), seen = new Set();
  for (const [cc, name, ...n] of ROWS) {
    assert.ok(known.has(cc), `${cc} ${name}`);
    assert.ok(!seen.has(`${cc}|${name}`), `${cc} ${name} twice`);
    seen.add(`${cc}|${name}`);
    assert.ok(n.length && n.length % 4 === 0, name);
    for (let i = 0; i < n.length; i += 4) assert.ok(n[i] < n[i + 2] && n[i + 1] < n[i + 3] && Math.abs(n[i]) <= 90 && Math.abs(n[i + 1]) <= 180, `${name} ${n.slice(i, i + 4)}`);
  }
});

test('a town is on its island, and the port across the water is not', () => {
  const on = [['Hvar', 43.172, 16.441], ['Hvar', 43.126, 17.19], ['Brač', 43.262, 16.654], ['Korčula', 42.962, 17.136], ['Capri', 40.551, 14.243], ['Ischia', 40.738, 13.948], ['Elba', 42.814, 10.317], ['Lipari', 38.467, 14.954], ['Hydra', 37.349, 23.465],
    ['Poros', 37.4995, 23.4545], ['Formentera', 38.732, 1.418], ['Porquerolles', 43.001, 6.203], ['Norderney', 53.707, 7.147], ['Texel', 53.004, 4.78], ['Isle of Wight', 50.763, -1.297], ['Arran', 55.576, -5.147], ['Lamu', -2.27, 40.902], ['Koh Samui', 9.535, 100.06],
    ['Koh Phangan', 9.71, 99.985], ['Koh Lipe', 6.488, 99.305], ['Cat Ba', 20.727, 107.048], ['Gili Trawangan', -8.35, 116.04], ['Nusa Lembongan', -8.68, 115.445], ['Nusa Penida', -8.683, 115.484], ['Boracay', 11.96, 121.926], ['Naoshima', 34.46, 133.995], ['Taketomi', 24.33, 124.086],
    ['Rottnest', -31.995, 115.54], ['Waiheke', -36.78, 175.01], ['Nantucket', 41.284, -70.099], ['Isla Mujeres', 21.257, -86.748], ['Holbox', 21.523, -87.378], ['Caye Caulker', 17.745, -88.025], ['Ometepe', 11.54, -85.7], ['Île aux Cerfs', -20.272, 57.804], ['Mauritius', -20.236, 57.789], ['Ilha Grande', -23.142, -44.168], ['Santa Cruz', -0.744, -90.314],
    ['Green Turtle Cay', 26.7617, -77.3275], ['Maldives', 3.94, 73.49]];
  for (const [name, lat, lon] of on) assert.equal(nameAt(lat, lon), name, `${lat}, ${lon}`);
  const off = { 'Orebić': [42.976, 17.178], Drvenik: [43.156, 17.248], Split: [43.508, 16.44], 'Biograd na Moru': [43.938, 15.446], Galatas: [37.4953, 23.4472], Ermioni: [37.386, 23.25], Pozzuoli: [40.826, 14.121], Piombino: [42.93, 10.54], Milazzo: [38.22, 15.24], 'La Tour Fondue': [43.029, 6.155],
    Norddeich: [53.622, 7.16], 'Den Helder': [52.96, 4.76], Portsmouth: [50.8, -1.09], Lymington: [50.758, -1.54], Ardrossan: [55.64, -4.82], Mokowe: [-2.235, 40.855], 'Don Sak': [9.316, 99.69], 'Ban Phe': [12.628, 101.44], 'Ao Nang': [8.03, 98.82], 'Cat Hai': [20.79, 106.9], Bangsal: [-8.4, 116.09],
    Sanur: [-8.69, 115.265], Caticlan: [11.93, 121.952], Uno: [34.49, 133.95], Fremantle: [-32.055, 115.745], 'Woods Hole': [41.523, -70.672], Cancun: [21.16, -86.85], Chiquila: [21.43, -87.33], 'San Jorge': [11.456, -85.795], Angra: [-23.007, -44.318], Male: [4.175, 73.51],
    // Big islands people drive around, and islands with a bridge, are not in it
    Palermo: [38.12, 13.36], Heraklion: [35.34, 25.13], Phuket: [7.88, 98.39], Portree: [57.41, -6.19], Funchal: [32.65, -16.91], Ilhabela: [-23.778, -45.358], 'Westerland (Sylt)': [54.91, 8.3] };
  for (const [name, [lat, lon]] of Object.entries(off)) assert.equal(nameAt(lat, lon), null, name);
  assert.notEqual(isleOf({ lat: 3.94, lon: 73.49 }), isleOf({ lat: 4.25, lon: 72.96 }), 'two islands of the Maldives');
  assert.equal(isleOf(airport('GAN')), isleOf({ lat: -0.6, lon: 73.09 }), 'a causeway joins Gan and Hithadhoo');
  for (const [a, b] of [[[57.6, -7.16], [57.715, -7.185]], [[57.17, -7.37], [57.075, -7.295]], [[24.805, 125.28], [24.93, 125.245]], [[23.565, 119.565], [23.6, 119.51]]]) assert.equal(isleOf({ lat: a[0], lon: a[1] }), isleOf({ lat: b[0], lon: b[1] }), `a road from ${a} to ${b}`);
  assert.equal(isleOf(airport('FVM')), isleOf({ lat: -0.3, lon: 73.425 }), 'Fuvahmulah and its airport');
  for (const p of [null, {}, { lat: null, lon: null }, { lat: '43.1', lon: 16.4 }]) assert.equal(isleOf(p), null);
});

test('an island\'s own airport stands on it', () => {
  for (const [code, name] of [['USM', 'Koh Samui'], ['BWK', 'Brač'], ['PNL', 'Pantelleria'], ['ACK', 'Nantucket'], ['ISG', 'Ishigaki'], ['OUI', 'Ouessant'], ['BYR', 'Læsø'], ['RRG', 'Rodrigues']]) { const a = airport(code); assert.equal(nameAt(a.lat, a.lon), name, code); }
});

// Two typed stops, each with a position and an airport and neither said to be an island
const hop = ([a, ia, la, oa], [b, ib, lb, ob]) => legs({ start: '2027-06-01', home: null, adults: 2, children: [], stops: [{ ...resolvePlace(a, ia, { lat: la, lon: oa }), nights: 2 }, { ...resolvePlace(b, ib, { lat: lb, lon: ob }), nights: 2 }] }).find((l) => l.kind === 'hop' || (l.kind !== 'out' && l.kind !== 'home')).mode;
const T = {
  Naples: ['NAP', 40.85, 14.27], Capri: ['NAP', 40.55, 14.24], Split: ['SPU', 43.51, 16.44], Hvar: ['SPU', 43.17, 16.44], 'Stari Grad': ['SPU', 43.18, 16.6], Dubrovnik: ['DBV', 42.65, 18.09], 'Korčula': ['DBV', 42.96, 17.14], 'Orebić': ['DBV', 42.976, 17.178],
  Athens: ['ATH', 37.98, 23.73], Hydra: ['ATH', 37.35, 23.47], Galatas: ['ATH', 37.495, 23.447], Cancun: ['CUN', 21.16, -86.85], Holbox: ['CUN', 21.52, -87.38], 'Gili Trawangan': ['LOP', -8.35, 116.04], 'Nusa Penida': ['DPS', -8.68, 115.55], 'Nusa Lembongan': ['DPS', -8.68, 115.445],
  Hamburg: ['HAM', 53.55, 9.99], Amrum: ['HAM', 54.652, 8.337], Bangkok: ['BKK', 13.75, 100.5], 'Koh Chang': ['TDX', 12.1, 102.27], Chaweng: ['USM', 9.535, 100.06], Lamai: ['USM', 9.455, 100.045], Granada: ['MGA', 11.93, -85.96], Moyogalpa: ['MGA', 11.54, -85.7], 'Mérida': ['MGA', 11.43, -85.54],
  Seattle: ['SEA', 47.6, -122.33], 'Friday Harbor': ['FRD', 48.535, -123.014], Oban: ['GLA', 56.415, -5.471], Tobermory: ['GLA', 56.623, -6.069], 'Port Louis': ['MRU', -20.16, 57.5], Rodrigues: ['RRG', -19.72, 63.42], Mallaig: ['GLA', 57.0, -5.83], Portree: ['INV', 57.41, -6.19], Hiroshima: ['HIJ', 34.39, 132.46], Miyajima: ['HIJ', 34.296, 132.32],
  Bridgetown: ['BGI', 13.1, -59.62], Bathsheba: ['BGI', 13.21, -59.52], 'Saint-Denis': ['RUN', -20.88, 55.45], Castries: ['SLU', 14.01, -60.99], 'Fort-de-France': ['FDF', 14.6, -61.07],
  Willemstad: ['CUR', 12.11, -68.93], Kralendijk: ['BON', 12.15, -68.27], Nassau: ['NAS', 25.05, -77.35], 'George Town': ['GGT', 23.51, -75.78],
};
test('the way to a small island is a boat though nobody said it is one, and a road across it', () => {
  const ways = { ferry: ['Naples > Capri', 'Split > Hvar', 'Dubrovnik > Korčula', 'Athens > Hydra', 'Cancun > Holbox', 'Gili Trawangan > Nusa Penida', 'Nusa Lembongan > Nusa Penida', 'Hamburg > Amrum', 'Granada > Moyogalpa', 'Seattle > Friday Harbor', 'Oban > Tobermory', 'Castries > Fort-de-France'],
    road: ['Hvar > Stari Grad', 'Chaweng > Lamai', 'Moyogalpa > Mérida', 'Bridgetown > Bathsheba', 'Athens > Galatas', 'Orebić > Dubrovnik', 'Mallaig > Portree'], flight: ['Bangkok > Koh Chang', 'Port Louis > Rodrigues', 'Port Louis > Saint-Denis', 'Bridgetown > Castries', 'Willemstad > Kralendijk', 'Nassau > George Town'], train: ['Hiroshima > Miyajima'] };
  for (const [mode, list] of Object.entries(ways)) for (const pair of list) { const [a, b] = pair.split(' > '); assert.equal(hop([a, ...T[a]], [b, ...T[b]]), mode, pair); assert.equal(hop([b, ...T[b]], [a, ...T[a]]), mode, `${pair}, the other way`); }
});

test('the airport of an island stop is across the water unless it is on that island', () => {
  const at = (name) => ({ place: name, lat: T[name][1], lon: T[name][2] });
  for (const [name, code] of [['Capri', 'NAP'], ['Hvar', 'SPU'], ['Hvar', 'BWK'], ['Korčula', 'DBV'], ['Holbox', 'CUN'], ['Nusa Lembongan', 'DPS'], ['Tobermory', 'GLA']]) assert.equal(overWater(at(name), airport(code)), true, `${name} ${code}`);
  for (const [name, code] of [['Chaweng', 'USM'], ['Orebić', 'DBV'], ['Split', 'SPU'], ['Rodrigues', 'RRG'], ['Bathsheba', 'BGI'], ['Galatas', 'ATH'], ['Portree', 'INV']]) assert.equal(overWater(at(name), airport(code)), false, `${name} ${code}`);
});
