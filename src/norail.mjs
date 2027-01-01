// Places inside the rail networks of hop.mjs that the train doesn't take you to: a hop to or from one is a drive or a bus ride,
// not a train, up to the distance where people do take the train most of the way and the bus for the rest (hopMode). Named as
// in src/data/places.json, which knows where they are; a stop within a few km of one counts as there. From the check of the
// countries in December 2026 (test/fixtures/hops.json).
//
// A place is here when the nearest station is too far for a traveller with a bag to call it a train ride there (a bus of half an
// hour and more, or no public transport at all). Not here: a sight in or next to a town with a station, and Switzerland, where
// the yellow bus waits for every train.
export const NO_STATION = {
  AT: ['Grossglockner Road', 'Ischgl', 'Dachstein', 'Krimml Waterfalls', 'Gesäuse National Park', 'Lech', 'Admont Abbey', 'Mondsee', 'St. Wolfgang', 'Achensee'],
  BE: ['Durbuy', 'Bouillon', 'Hautes Fagnes', 'Bastogne', 'Han-sur-Lesse', 'Maredsous', 'Hoge Kempen', 'Chimay', 'La Roche-en-Ardenne', 'Stavelot'],
  CN: ['Mutianyu Great Wall', 'Longji Rice Terraces'],
  CZ: ['Špindlerův Mlýn', 'Krkonoše', 'Praděd and Jeseníky', 'Lipno', 'Loket', 'Terezín', 'Telč'],
  DK: ['Mons Klint', 'Legoland Billund', 'Romo', 'Wadden Sea', 'Møn island', 'Ebeltoft', 'Mols Bjerge', 'Rubjerg Knude', 'Thy National Park', 'Hanstholm'],
  ES: ['Cadaqués', 'Picos de Europa', 'Cabo de Gata', 'Ordesa', 'Santillana del Mar'],
  FR: ['Mont-Saint-Michel', 'Étretat', 'Chambord', 'Gordes', 'Pont du Gard', 'Verdon Gorge', 'Honfleur', 'Saint-Tropez', 'Calanques'],
  GB: ['Stonehenge', 'Isle of Skye', 'Loch Ness', 'Dartmoor', 'Glencoe', 'Tintagel Castle', 'Bamburgh Castle', 'Pembrokeshire Coast'],
  HR: ['Rovinj', 'Motovun', 'Krk', 'Kopački Rit', 'Nin', 'Poreč', 'Samobor', 'Pula'],
  HU: ['Hollókő', 'Hévíz', 'Tihany', 'Visegrád', 'Aggtelek Karst', 'Kalocsa', 'Orfű'],
  IT: ['Amalfi Coast', 'San Gimignano', "Val d'Orcia", 'Dolomites', 'Urbino'],
  JP: ['Shirakawa-go', 'Kumano Kodo'],
  KR: ['DMZ', 'Seoraksan', 'Sokcho', 'Haeinsa', 'Tongyeong', 'Damyang', 'Buyeo', 'Hahoe Village', 'Bulguksa'],
  LT: ['Curonian Spit', 'Nida', 'Hill of Crosses', 'Palanga', 'Žemaitija National Park', 'Druskininkai', 'Pažaislis Monastery', 'Ventė Cape'],
  LU: ['Vianden', 'Echternach', 'Müllerthal', 'Remich', 'Bourscheid Castle', 'Esch-sur-Sûre', 'Grevenmacher', 'Mondorf-les-Bains', 'Larochette', 'Beaufort Castle', 'Schengen'],
  NL: ['Kinderdijk', 'Keukenhof', 'Giethoorn', 'Hoge Veluwe', 'Wadden Sea', 'Delta Works', 'Efteling', 'Volendam', 'Bourtange'],
  PL: ['Tatra National Park', 'Ojców National Park', 'Pieniny', 'Bieszczady', 'Masuria', 'Kazimierz Dolny', 'Elbląg Canal', 'Białowieża Forest'],
  PT: ['Pena Palace', 'Óbidos', 'Nazaré', 'Peneda-Gerês', 'Serra da Estrela', 'Monsaraz', 'Arrábida', 'Alcobaça', 'Batalha', 'Ponte de Lima', 'Lamego', 'Marvão', 'Elvas', 'Mértola', 'Cabo da Roca', 'Peniche'],
  RO: ['Turda Gorge', 'Turda Salt Mine', 'Săpânța'],
  SE: ['Kullaberg'],
  SI: ['Triglav National Park', 'Goriška Brda', 'Predjama Castle', 'Piran', 'Portorož', 'Bovec', 'Kobarid', 'Soča River', 'Logar Valley', 'Velika Planina', 'Ribčev Laz', 'Idrija', 'Lake Cerknica', 'Kostanjevica na Krki', 'Lendava', 'Kranjska Gora', 'Vršič Pass', 'Lipica', 'Poljane Valley', 'Zelenci Nature Reserve'],
  SK: ['Spiš Castle', 'Levoča', 'Vlkolínec', 'Malá Fatra', 'Čunovo Water Sports Centre', 'Devín Castle', 'Červený Kláštor', 'Zuberec', 'Banská Štiavnica'],
  TW: ['Yangmingshan', 'Lukang', 'Sun Moon Lake', 'Cingjing Farm', 'Hehuanshan', 'Wulai', 'Daxi Old Street', 'Beipu', 'Puli', 'Fo Guang Shan', 'Sanxiantai', 'Kenting', 'Yehliu Geopark', 'Qingshui Cliff'],
};

// Two places that both have a station, where the train goes a long way round and people drive or take the bus: [country, place, place]
export const TRAIN_GOES_ROUND = [
  ['SK', 'Bratislava', 'Nitra'], ['SK', 'Banská Bystrica', 'Kremnica'], ['SK', 'Kremnica', 'Bojnice Castle'], ['SK', 'Košice', 'Bardejov'], ['SK', 'High Tatras', 'Bardejov'], ['SK', 'Slovak Paradise', 'Dobšinská Ice Cave'],
  ['SI', 'Ljubljana', 'Lake Bohinj'], ['SI', 'Škocjan Caves', 'Lake Bohinj'], ['SI', 'Kranj', 'Nova Gorica'],
  ['BE', 'Ypres', 'Diksmuide'], ['BE', 'Diksmuide', 'Ostend'], ['BE', 'Ypres', 'Ostend'], ['BE', 'Waterloo', 'Hallerbos'], ['BE', 'Spa', 'Eupen'], ['BE', 'Lessines', 'Oudenaarde'], ['BE', 'Oudenaarde', 'Tournai'],
  ['CH', 'Engelberg', 'Andermatt'], ['CZ', 'Prague', 'Karlovy Vary'], ['CZ', 'Český Krumlov', 'Karlovy Vary'], ['CZ', 'Brno', 'Český Krumlov'],
  ['DE', 'Garmisch-Partenkirchen', 'Neuschwanstein Castle'], ['DE', 'Neuschwanstein Castle', 'Lake Constance'],
  ['ES', 'San Sebastián', 'Bilbao'], ['ES', 'Pamplona', 'San Sebastián'], ['ES', 'Málaga', 'Ronda'], ['ES', 'Ávila', 'Segovia'],
  ['FR', 'Chenonceau', 'Amboise'], ['HR', 'Zagreb', 'Rijeka'], ['HU', 'Szilvásvárad', 'Miskolc'], ['IT', 'Alberobello', 'Matera'],
  ['JP', 'Hakone', 'Kawaguchiko (Mount Fuji)'], ['JP', 'Hiroshima', 'Izumo'], ['PT', 'Braga', 'Guimarães'], ['TW', 'Hualien', 'Taroko Gorge'],
];
