// Journeys that cross a border: the Strait of Gibraltar is a ferry, a leg's booking sites come from both its countries,
// and a family's children reach the flight links.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hopMode, overlandMode } from '../src/hop.mjs';
import { searchSites } from '../src/transport.mjs';
import { searchLink } from '../src/sites.mjs';
import * as tp from '../src/providers/travelpayouts.mjs';

const TANGIER = { place: 'Tangier', lat: 35.7595, lon: -5.834, iata: 'TNG' };
const SEVILLE = { place: 'Seville', lat: 37.3891, lon: -5.9845, iata: 'SVQ' };
const MARRAKECH = { place: 'Marrakech', lat: 31.6295, lon: -7.9811, iata: 'RAK' };

test('Tangier to Seville is a ferry across the Strait, not a drive; Marrakech to Seville is still a flight', () => {
  assert.equal(hopMode(TANGIER, SEVILLE, 182), 'ferry');
  assert.equal(hopMode(SEVILLE, TANGIER, 182), 'ferry');
  assert.equal(overlandMode(TANGIER, SEVILLE, 182), 'ferry');
  assert.equal(hopMode(MARRAKECH, SEVILLE, 560), 'flight');
});

test('a leg between two countries offers the booking sites of both: Ferryhopper for the Greek-Turkish ferry, Omio into Montenegro', () => {
  const ferry = searchSites({ from: 'Rhodes', to: 'Marmaris', date: '2027-09-24', country: 'Greece', toCountry: 'Turkey', mode: 'ferry' }).map((x) => x.site);
  assert.deepEqual(ferry, ['Ferryhopper', 'Rome2Rio']);
  const bus = searchSites({ from: 'Dubrovnik', to: 'Kotor', date: '2027-06-20', country: 'Croatia', toCountry: 'Montenegro', mode: 'road' }).map((x) => x.site);
  assert.deepEqual(bus, ['Omio', 'Rome2Rio']);
  // Turkey and Montenegro on their own are Omio countries too, and a Danish ferry is not a Mediterranean one
  assert.deepEqual(searchSites({ from: 'Istanbul', to: 'Ankara', date: '2027-09-27', country: 'Turkey', mode: 'train' }).map((x) => x.site), ['Omio', 'Rome2Rio']);
  assert.deepEqual(searchSites({ from: 'Copenhagen', to: 'Malmö', date: '2027-05-14', country: 'Denmark', toCountry: 'Sweden', mode: 'ferry' }).map((x) => x.site), ['Omio', 'Rome2Rio']);
  // Morocco has no Omio: the Strait ferry is on Ferryhopper
  assert.deepEqual(searchSites({ from: 'Tangier', to: 'Seville', date: '2027-04-23', country: 'Morocco', toCountry: 'Spain', mode: 'ferry' }).map((x) => x.site), ['Ferryhopper', 'Rome2Rio']);
  assert.deepEqual(searchSites({ from: 'Hanoi', to: 'Siem Reap', date: '2027-01-15', country: 'Vietnam', toCountry: 'Cambodia' }).map((x) => x.site), ['12Go', 'Rome2Rio']);
});

test('the children go into the flight links', () => {
  const link = tp.tripSearchUrl({ from: 'AMS', to: 'CPH', depart: '2027-05-13', ret: '2027-05-16', adults: 2, children: 1, infants: 1 });
  assert.match(link, /quantity=2/);
  assert.match(link, /childqty=1/);
  assert.match(link, /babyqty=1/);
  assert.doesNotMatch(tp.tripSearchUrl({ from: 'AMS', to: 'CPH', depart: '2027-05-13', adults: 2 }), /childqty|babyqty/);
  const fare = { from: 'AMS', to: 'CPH', depart: '2027-05-13', return: '2027-05-16', adults: 2, children: 2 };
  assert.match(searchLink('kiwi', fare), /adults=2&children=2/);
  assert.match(searchLink('expedia', fare), /children%3A2/);
  assert.match(searchLink('edreams', fare), /children%3D2/);
  assert.match(searchLink('lastminute', fare), /adults=2&children=2/);
  assert.doesNotMatch(searchLink('kiwi', { ...fare, children: 0 }), /children/);
});
