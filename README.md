# Got a Plan app

Got a Plan as an **MCP App**: a trip planner that runs inside Claude. A trip usually starts from the traveller's own words ("I want to go on a trip to Japan in April"): Claude fills the draft from them and the planner opens at the first step still open. Set up by hand, it starts from the days the traveller is free (**I know when**: When → Where → Flights) or from a country (**I know where**: Country → Best time and flights). It ends with a trip planned around the fare they picked, where Claude suggests two or three routes to compare on the map. Each traveller uses their own Claude plan for the AI work; this server keeps each person's trips and new-trip draft, ranks 121 countries by season, finds airports, searches airline fares, keeps the flight deals found and stores the local picks Claude researched.

Why inside Claude: Anthropic does not allow other apps to offer a Claude login or to run on people's Claude plans ([policy](https://code.claude.com/docs/en/legal-and-compliance)). An app that runs inside Claude, as a connector with its own screen, is the supported way.

## How it works

```
Claude (the traveller's own plan)
 ├─ talks with the traveller; researches flights, routes and local picks with its own tools
 ├─ calls this server's tools ──── token from the sign-in service ────► Got a Plan server (this repo)
 └─ shows the planner (ui/, one HTML; Back, Home, Planner, New trip)       ├─ checks the token (src/auth.mjs)
      ├─ start screen: your words, I know when / where, the trips         ├─ trips, draft, fares, picks per person (SQLite on the volume)
      ├─ new trip: When → Where → Flights, Country → Best time and flights  ├─ 121 countries by season and price level (src/discover.mjs)
      ├─ a trip: route (or build it on the map), flights, ferries, local picks                     ├─ airports and Thailand places (src/data)
      └─ "Ask Claude": Claude searches with the traveller's tools ──────► └─ fares: demo data
```

| Tool | What it does | Data |
| --- | --- | --- |
| `open_planner` | The start screen, or a trip (the MCP App screen) | reads |
| `plan_new_trip` | The new-trip planner; saves free dates, length, travellers (adults and the children's ages), budget (in the traveller's own currency, `budget_currency` to name another), airports, regions, interests (city, culture, nature, beach, hiking, food), countries to compare, the traveller's wishes and a focus on part of a country (its airports are used for fares) | writes / replaces |
| `save_new_trip_draft` | The same new-trip details as `plan_new_trip`, saved without showing another planner, for when one is already open in the conversation (it refreshes itself) | writes / replaces |
| `scan_flight_deals` | Return fares to a country: recent prices across the window or by month (Travelpayouts), or live fares (only when Amadeus is switched on) including one pair of dates across several departure and arrival airports; keeps the cheapest | writes |
| `country_weather` | A country's weather in each month: day and night temperatures, rain, sunshine and, for beach countries, the sea; ten-year averages from Open-Meteo (free, no key), kept 60 days. The Best time step shows it as a chart | reads |
| `save_flight_deals` | Keeps fares Claude found with any flight search, per country, up to 40 at a time (a fare carries its adults and children, so per person is over everyone it covers); each source keeps its best fares so the planner can compare the sites side by side. `sites` records how each flight-search connector's search went (searched, no fares, not connected, failed) | writes / replaces |
| `add_booked_flight` | Flights the traveller booked themselves, read by Claude from a pasted booking or filled in on the planner: a new trip from them, a trip fitted to them, or one leg of the route; a different flight on a side that is already booked is refused unless `replace` is true, since one trip follows one traveller's flights; no search, the legs marked booked with the booking reference, times in the calendar | writes / replaces |
| `start_trip_from_flight` | A trip from a saved fare: from landing to the flight home, the fare on both flights | writes |
| `start_trip_without_flights` | A trip from the draft with no flight or airport: one stop in the country, for travellers who drive (`self_drive`) or arrange the way there themselves; the length is the middle of the draft's range. Asked again with the draft unchanged, it gives the trip already made | writes |
| `set_trip_fare` | Moves a trip to another saved fare: dates follow the flights, nights go to or come from the longest stays that are not booked, a new arrival or departure airport joins the route, another airport of the same city only changes that stop's airport, and the airport stop of the flights before goes again unless something is booked there | changes |
| `suggest_routes` / `choose_route` | Two or three route options for a trip, compared on the planner's map (the others drawn faint beside the one shown); one becomes the route, the rest stay to switch back to | writes / changes |
| `create_trip` / `update_trip` (`children`: their ages, passed to the hotel searches and the cost per person; `getting_there`: fly, car or train (and bus), the first and last legs: from home and back, or into and out of the route when the trip starts and ends at home with 0 nights; `getting_around`: car or public, the legs between the places they stay; a car makes every leg a car can drive over land a drive with a drive time and nothing to book, train legs included, and flights up to 1,500 km where a road leads there without a closed border; sea crossings stay ferries or flights, and `save_transport_options` with `overland: false` keeps one hop a flight; so fly there and rent a car works, and a car trip from home never gets a flight; `self_drive` is the older switch for a car both ways; by car, a train across the sea (Naples to Palermo) becomes a ferry that takes the car; `wishes`: what the traveller has in mind, in their words (an occasion, a must-do); `budget_currency`; `style` (stay in one place or travel around), `interests` and `diet`: what the traveller wants to do and how they eat, shown as tick boxes on the trip and used when Claude looks for things to do and places to eat; `pace`: relaxed or packed, kept once the traveller says it, followed by the route options the planner asks for and by the busy-stretch note) / `delete_trip` / `list_trips` | Multi-stop trips with nights per stop; dates and legs are worked out; stops anywhere by coordinates; `route_done` settles a one-place trip (a trip of 4 nights or fewer from a fare is routed from the start) | writes / changes / deletes / reads |
| `save_route_ideas` | Places worth a stop on a trip, with coordinates, airport and a why, shown as pins to tap on the planner's map | writes / replaces |
| `place_photos` | For the planner only: a real, openly licensed photo with its credit for each place it is about to show (a stop, a place on the map, a thing to do), from Got a Plan's own photos or looked up once at Wikipedia | reads |
| `route_map` | For the planner only: the places to tap when building a route on the map (Got a Plan's Thailand places, the cities with flights elsewhere, Claude's ideas), each with the kinds of place it is for the must-sees filter, and the map around them | reads |
| `note_link_opened` | For the planner only: counts, anonymously, that a booking link was opened, the planner was shown or a way forward on Flights was tapped (just the kind, never the link, trip or place) | writes |
| `show_answer` / `planner_answers` | Claude's answer to a question asked inside the planner, shown next to the question under the key the planner gave (plain text, a short list, links); `planner_answers` is the planner reading them back and is for the planner only | writes / reads |
| `set_nights` / `mark_leg` | Nights at one stop (refused while it would move a flight the traveller booked; booked hotels and tours dropped from the route are named); with `swap_with_next` the next stop gives or takes the nights, so only the day of travel between the two moves (the planner's one tap "Move a night from … to …" when a flight between two stops is at least 5% cheaper a day or two away and both stops keep a night); a leg booked, with a note such as the confirmation number and the price paid | writes / replaces |
| `save_activity` / `clear_activity` | A tour, ticket or activity planned or booked at a stop of a trip: its day and time, total price, link, booked and confirmation number; dated ones go in the calendar | writes / replaces / deletes |
| `choose_flight` / `clear_flight` | Saves or removes the flight picked for a leg, such as a fare from `search_flights` or the new-trip draft; a removed flight takes its booked mark, note and price paid along | writes / replaces / deletes |
| `search_flights` | Airline fares for one day or a return, cheapest first (demo data unless Amadeus is switched on); daily limit per person | reads |
| `find_airports` | Airports by city, name or code (with the other airports within reach of a city, nearest first, in any country), or within a distance of a point, nearest first (with a map for the picker); works without signing in | reads |
| `flight_link` | A link to compare and book a flight on Trip.com, for the adults, children and lap infants travelling, as a partner link when Travelpayouts is set up | reads |
| `hotel_link` | A Booking.com search for each stop's place and check-in/check-out dates, or for any place and dates; a partner link when Booking.com partner links are set up, plus up to two `also` links (Expedia, Hotels.com, with the adults room by room and each child's age; Trip.com and Agoda hotel searches need the sites' own city IDs and are not built) from the programmes switched on | reads |
| `set_hotel_prefs` | What matters in a hotel, for the whole trip or, with `place`, for one stop only (`same_as_trip` goes back to the trip's): a price level (budget, mid-range, luxury) and any of very clean, great location, breakfast, all-inclusive, pool, family-friendly, quiet, parking, step-free and free cancellation. With `place`, `areas` saves up to four parts of town to choose from (`[]`: nothing to choose between) and `area` the one picked, which narrows that stop's search. Each stop's Booking.com search is filtered by them where Booking.com has a filter, and Claude is asked to look for all of them; the planner shows them as chips | writes / replaces |
| `save_stay_options` | One to five hotels Claude found for a stop (name, Booking.com page link, stars, score, price for the stay, meals, part of town, and the photo and position the hotel search gave); the planner shows them as swipeable cards with Choose, and their Booking.com links carry the partner ID. New options replace the old; it does not choose one | writes / replaces |
| `choose_stay` / `clear_stay` | Saves or removes the hotel picked for a stop, such as one the traveller found through the stop's Booking.com search, with price, link, booked, the meals the rate includes (room only to all-inclusive), its photo and position, and a note; it shows as needing a new pick when the stop's dates move. A price is the total for the stay: the replies say it back with its nights and what one night comes to, and say so when the total saved for a stay of another length is saved again | writes / replaces / deletes |
| `find_transport` | Where to book a ferry, bus, minivan or train between two stops on the leg's own day: a 12Go search in Asia, an Omio search in Europe, Ferryhopper for ferries around the Mediterranean (from either end of a leg that crosses a border), Busbud in Latin America, PeruRail and Inca Rail for Peru's trains, and the Rome2Rio route everywhere; 12Go and Omio as partner links when Travelpayouts is set up. No booking site gives partners a timetable feed, so times and prices come from the sites and from Claude | reads |
| `save_transport_options` / `choose_transport` | `overland` turns a leg Got a Plan would fly into a train, bus, boat or drive (and back), for travellers who don't want to fly it; the legs from and to home too, up to 2,500 km, unless a flight is saved or booked for them or the trip is made from a return fare. The ways to make a ferry or road leg (kind, operator, usual times, journey length, usual price, pier or station), each with the leg's booking search (a drive or walk has nothing to book, so none), and the one the traveller picked; the pick goes in the calendar with its times, and `clear_flight` removes it. Another ride picked on a booked leg is not booked: the mark, its note and the price paid go. After the trip's dates move, `same_ride` keeps the ride picked for the old day on the new one (not booked, the booking search for the new day) | writes / replaces |
| `find_esim` | eSIM data plans (Airalo, Saily) for the countries of a trip outside the traveller's own roaming area (inside the EU and EEA a SIM roams as at home; elsewhere only the home country counts; home comes from the trip's home airport, never assumed), as partner links. Nothing is returned when every stop is inside the roaming area or no eSIM partner is set up | reads |
| `find_activities` | Search links to GetYourGuide and Klook for a trip stop or place, as partner links when Travelpayouts is set up, and Viator and Tripadvisor Experiences links once their programmes are switched on (never as plain links); the in-app tour search with prices and ratings returns with `AMADEUS_ENABLED=on` | reads |
| `save_local_picks` / `get_local_picks` | Local favourites per place, each with its source link; a kept tour also has its booking link and price; a pick may carry its latitude and longitude, so the planner shows it on the map and flies there when it is tapped in the day plan, and, in a spread-out city, puts sights a short walk apart on the same day (`closeness` in `ui/days.js`). It may also say on which weekdays it is `closed` (read from its note too, "closed on Mondays"): the day plan puts it on a day it is open, and where the stay has none, or the traveller put it there, the plan and the reply say so. At a relaxed pace ("not too much") ideas not decided yet stop at two things a day, one on the days of arriving and leaving; the rest stay on the cards | writes / replaces / reads |
| `plan_local_picks` | The traveller's choices on saved picks: keep or skip each one, and the day and part of the day a kept one is planned for; the planner arranges the rest into the days of the stay | changes |
| `calendar_link` | A trip in the traveller's own calendar (Apple, Google/Android, Outlook): a secret subscription address `/calendar/<token>.ics` with each stop and its hotel, each flight, ferry and drive at its times when known, and dated tours; calendars follow changes; the same token opens the trip as a page to share or print, `/trip/<token>` (no booking references, never indexed); `new` renews the link, `stop` switches it off, for both. Needs `PUBLIC_URL` (or Railway's domain) | writes / replaces |
| Trip budget | Every trip view carries `budget`: the flights, ferries and drives, hotels and activities picked or booked, added up per currency and per person, booked versus still to book, what has no price yet, and the trip's budget in its own currency (`budget` and `budget_currency` on `create_trip` / `update_trip`, carried over from the new-trip draft). What is left of the budget counts other currencies at fixed approximate rates (`src/data/rates.json`, refreshed by hand; nothing is fetched) and then says "about". The planner shows it under **Budget & bookings** | reads |
| `save_to_account` | Gives the link to Got a Plan's own sign-in page, where what was planned is saved to an account (no input; only with planning before signing up on) | writes |
| `delete_my_data` | Deletes everything the person saved | deletes |

Every tool has a title and a read-only or destructive annotation, and its description says what it does without steering Claude, as the [directory review](https://claude.com/docs/connectors/building/review-criteria) asks.

How two stops are joined is worked out from where they are (`hopMode` in `src/hop.mjs`, the same on the server and on the map builder): a flight where it saves time door to door, with the ride to each airport and the hours spent there (across the sea from about 250 km on), a train on the fast rail networks and known lines, but not to a place without a station (`src/norail.mjs`), a ferry when one of them is an island or the sea lies between them, else the road. The sea is found from the two positions, so a stop nobody marked as an island counts too: another big island (Wellington to Nelson, Barcelona to Palma, Dublin to Liverpool) or the far side of a crossing people take by boat (Helsinki to Tallinn, Buenos Aires to Colonia, Bari to Dubrovnik). Where a bridge, a tunnel or a short ferry carries the road on (Phuket, the Channel, Java to Bali), it stays a drive.

How long a drive takes (`driveMinutes` in `src/roads.mjs`) goes by how fast each country's roads are, how steep the ground is (`src/data/relief.bin`), and how far the road goes round water and mountains (`landWay` in `src/landway.mjs`). Against about 1,100 drives whose real time is known, nine of ten come within a third of it. Both rules are checked with `test/hops.test.mjs` (see "Route tests" below).

For a traveller with a car, a hop Got a Plan would fly is a drive when a road can get there: up to 1,500 km, over borders people cross in their own car (`OPEN_BORDERS` in `src/trips.mjs`) and round the water where that is no long detour (`landWay` in `src/landway.mjs`: Riga to Tallinn, Hamburg to Stockholm over Denmark's bridges, but not Stockholm to Gdansk). The way keeps to countries with open borders, so Riga to Bucharest goes by Poland. Any other leg, from and to home too, can be moved to the ground or back to a flight with `save_transport_options` (`overland`).

A trip's reply also carries short notes for the assistant where the route needs a word: a ride into the airport city on the morning of the flight home, and one chosen that arrives after that flight leaves or less than two hours before (`tightNote`, `clashOf`: the leg is then marked in the trip and comes first in what is still to settle), a drive or train ride that a flight would make in about the same time (`flyNote`), a stop far from its airport (`accessNote`), a flight that lands late at night or leaves early in the morning from an airport a long road ride from its stop, with the clock times and an offer of a night by the airport (`clockNote`; left alone when that night's hotel is booked), and a busy stretch of three or more one-night stays in a row (`paceNote`, said once in the conversation; two in a row for a relaxed pace, nothing for a packed one; a stretch with a booked hotel or ride is left alone). When a stop is dropped or replaced (`update_trip` with stops, `choose_route`, a stop set to 0 nights), the reply names the flights, rides, hotels and tours that were picked for it but not booked (`lostPicks`); booked ones were already named. When someone joins or drops out (`update_trip` with another number of adults or children, also from the planner's Rename and details, which passes the same words to the assistant), the reply names the flights, rides, hotels and tours picked or booked before the change, since every saved price is the total for everyone and hotel rooms were chosen for that many, so they may be for another number of travellers; a booking that doesn't cover everyone has to be changed with the airline, hotel or provider (`partyNote`; a child's age corrected says nothing, and picks left on old dates are already in the dates-moved list). The "Still open" line a returning traveller is greeted with puts the cheapest return already saved for the trip's airports beside the open flights out and home: on its own dates, or else the cheapest within three days either side with the same nights, with the deal id for `set_trip_fare` (`savedFare`; nothing is searched), and says how old that fare is once it was found three or more days ago.

What is still to settle is one list, most urgent first (`ui/todo.js`): the way there and back and every flight, then stop by stop what to see and where to stay, tickets for what is planned, the rides between the stops, and last what is picked but not marked booked. From three days before the start it goes by date. The card's next step is its first entry, **Budget & bookings** shows what is left to book, and the "Still open" line gives the assistant the same order. A drive in one's own car never shows, both flights of a return fare are one entry (and are marked booked together), **I have a place** settles a stop with friends or in one's own flat, and a trip without dates asks for its dates once there is something to see.

What to see comes before where to stay. On the card in the chat, the things found for a place (`save_local_picks`) show as photos in a row and as numbered pins on a map of that place (`ui/see.js`); a tap says "I want that", is saved like a kept pick and goes to the assistant with the next message, so the traveller can talk and point at once. The card's map is for looking only and opens the planner; it is a live map while the card is on screen and the drawn one otherwise. A stop's screen goes the same way: what to see, where to stay, the days, where to eat. `seeFirst` (`src/hotels.mjs`) says it to the assistant while a stop's hotel is open: it names what is saved there and never chosen from, or says that nothing is, to bring up when sights or the hotel come up.

Then the part of town, then the hotel (`ui/where.js`). `set_hotel_prefs` with a place saves two to four areas that suit the traveller, and the one they pick narrows that stop's Booking.com search. Once one is picked, "Find hotels in …" stands right under the areas, in the chat and at the stop, and asks the assistant for hotels there. `save_stay_options` takes each hotel's photo, position and part of town as a hotel search returned them; the photos load from Booking.com's image host only. The card in the chat shows whatever was found last, the sights, the areas or the hotels, as photos to tap with the same numbers on the map, and says how many of the sights they want are nearby (about 1.5 km). A hotel tapped there is picked, not booked. Parking and step-free access are wishes the assistant looks for; on a trip by car it is asked to look at parking anyway.

## When the dates move

Changing nights or dates leaves things saved for the old dates: flights, ferries and buses, hotels, and tours planned for a day no longer in their stay. Each is marked "Date moved" where it sits, Claude's trip summary lists them, and a **Changes to sort** list at the top of the trip settles each in one tap: search flights for the new day, keep the same ride on its new day, keep the same hotel for the new nights (not booked, no old price; a saved page link that carried the old check-in and check-out opens on the new ones, `redateLink` in `src/hotels.mjs`), or move the tour into its stay, on the same day of the stay as before (a tour on the third day stays on the third day; in a stay now too short for that, the nearest whole day; at a place visited twice, the visit it was saved for). A night added or taken out earlier on the route can also leave a tour inside its stay but on another day of it (planned for day 3, now on day 2): unless it is marked booked, it joins the list with one tap that moves it with the stay ("Keep all" leaves it alone), and its card under Budget & bookings can keep the day instead (`shifted` on the trip view's `outings`). A booking made for the old dates still has to be changed with the company, and the list says so. The chat card's next step points to the list while it has anything in it. Island hops that share an airport code (Koh Phi Phi, Koh Lanta and Ao Nang are all KBV) keep their own picks: an old pick goes to the nearest leg of the same hop that has nothing saved (`movedKeys` in `src/trips.mjs`).

When the dates have moved and the trip's flights came from a saved fare, the trip view carries `cheaper`: a fare already found for up to three days either side, with the same airports and nights, that costs at least 5% less per person than the fare for the trip's own dates (else than the fare the trip's flights were saved with). The planner offers it under the changes, and one tap runs `set_trip_fare`. It reads saved fares only; nothing is searched.

A flight picked but not booked keeps the price of the day it was found. From the second day on, its ticket says how old the price is ("This price is from 6 days ago, on Kiwi.com") with one button that asks Claude to check it on the traveller's flight sites: a return fare is saved again with `save_flight_deals` and `set_trip_fare`, a single leg with `choose_flight`. Nothing is checked in the background, and a return fare whose dates are no longer the trip's has no note (its flight home is in the changes to sort). From the third day, opening the trip (`open_planner`, or the start screen when it shows that one trip) also tells the assistant, with how to check it again, so it can offer that once before the traveller books (`oldFareNote`). A short trip (4 nights or fewer) to one place has no "Redo route planning" entry on its route, since there is no route to plan again; the trip menu keeps it.

The **Best time** step shows the cheapest fare found so far in every month, the off season too, and what the cheapest mixed or poor month saves against the cheapest good one. It reads the fares already found; nothing is searched in the background. A button asks Claude, once, to price the months still without a fare. While months are still being searched, the cheapest good month stays the one first shown, with a note, so it does not jump as fares arrive; it moves at most once, when the search is done.

## Flight search on the traveller's own sites

Until Got a Plan has its own price partners, the Flights step of a new trip can also search the flight-search connectors a traveller has in Claude: **Kiwi.com, Expedia, eDreams and lastminute.com** (Skyscanner and Google Flights have no Claude connector). The Flights step is one page. A search card holds **From** (never assumed: a new trip asks where the traveller flies from, and airports from earlier trips are offered as one tap; once one is set it is one line, like To and When, so Find flights stays in view, and **Change** opens the field with the nearby airports and the map), **To**, **When** and the sites to search (`flight_sites` in the draft; Got a Plan's own airline search is the default and the fallback). **Find flights** runs Got a Plan's search on this server and sends Claude one message naming the picked sites, the departure airports and the airports near them (often cheaper on a long flight), every arrival airport, into-one-home-from-another routes for a spread-out country (into Tokyo, home from Osaka) and the dates: Kiwi.com searches the whole window with a nights range, the exact-date sites search the cheapest windows found so far. Claude saves what it finds with `save_flight_deals` (the cheapest fare for each day it can leave, so the calendar fills) and reports each site. Every fare from every site and country lands in one list, narrowed by country, site, stops and sort; a **price calendar** shows the cheapest return under each day, cheap days in green: tap the day out, then the day back, and search exactly those dates on every site. The code is in `src/sites.mjs`, `ui/sources.js` and `ui/pricecal.js`.

## Run it

Node 22.13 or later (the database uses Node's built-in `node:sqlite`).

```bash
npm install
npm test             # builds the planner, then the tests: tools, sign-in, separate data per person, limits, map, pages, planner
npm run dev          # http://127.0.0.1:3000/mcp
npm run screenshots  # directory images in listing/ (needs Playwright)
```

The planner tests need Playwright (`npm i -D playwright && npx playwright install chromium`); without it they're skipped.

GitHub Actions runs the same tests on every pull request and on `main` (`.github/workflows/test.yml`), and Railway deploys `main` when it changes.

## Settings

All settings are environment variables: on Railway under **Variables**, locally in `.env` (see `.env.example`). Keys never go in code, a repository or a chat.

| Variable | What it does |
| --- | --- |
| `AMADEUS_FLIGHTS` | Off by default: Got a Plan's own airline-fare search (`search_flights`, `scan_flight_deals`, the Got a Plan chip on the Flights step, a trip leg's own search) is hidden, because Amadeus's prices were often above the flight sites'. Trip.com links and the flight-search sites in the traveller's Claude (Kiwi.com by default) give the prices, and a leg's **Find flights** asks Claude to search them. `on` shows the own search again; `FLIGHT_PROVIDER` also turns it on. The code stays either way. |
| `AMADEUS_ENABLED` | Amadeus is switched off (Dec 2026, until usage grows and its terms are clear): with this unset, nothing calls Amadeus even if `AMADEUS_API_KEY` is still set, `find_activities` returns partner search links only and the flight source is demo data. `on` brings back the live fare source and the in-app tour search (needs the key). The code stays. |
| `AMADEUS_API_KEY` | Used only with `AMADEUS_ENABLED=on`: live fares and tours and activities from Amadeus Travel Builder. `ACTIVITY_LIMIT_PER_DAY`: activity searches per person per day (default 100); `ACTIVITY_LIMIT_ALL_PER_DAY`: the same for everyone together (default 1000), as Travel Builder is a free beta. |
| `TRAVELPAYOUTS_TOKEN` | The Links API (partner links), and recent prices from Aviasales (Travelpayouts Data API) when `AVIASALES_PRICES=on`. Profile → API token. |
| `AVIASALES_PRICES` | Off by default: Aviasales's recent prices were often far from what travellers could book, so flight prices come from the live airline search alone. `on` brings back the recent-price scans, the Best time month prices and the Aviasales quote next to each search. |
| `TRAVELPAYOUTS_MARKER`, `TRAVELPAYOUTS_TRS` | Your Travelpayouts partner ID and project ID: links to Trip.com, GetYourGuide and Klook (and Viator, see below) become your partner links (the project must be connected to each program; a link it can't convert stays a plain link). `PARTNER_LINKS`: the one switch for every other programme, once its Travelpayouts programme has accepted the project: `viator`, `tripadvisor` (Experiences), `expedia` (link checked on a phone), `hotelscom` (check one link by hand first: its dates were lost before), `12go`, `omio`, for example `PARTNER_LINKS=viator,tripadvisor,expedia`. Already on without it: Trip.com (flights), GetYourGuide, Klook, Airalo and Saily. A programme that is not switched on is invisible in the planner and costs no request; a link Travelpayouts can't convert is never shown as a plain link. `TOUR_PARTNER_LINKS` and `TRANSPORT_PARTNER_LINKS` still work the same way. All of them are listed in `src/partners.mjs`. `RECENT_LIMIT_PER_DAY`: look-ups of recent prices per person per day (default 200). |
| `BOOKING_LINK_TEMPLATE` | Booking.com partner links through an affiliate network: the network's tracking link with `{url}` where the Booking.com address goes, e.g. `https://www.anrdoezrs.net/click-<PID>-<AID>?url={url}` for CJ. `BOOKING_AID`: instead, a Booking.com affiliate ID added as `aid=`, for partners of Booking.com's own programme. Without either, plain Booking.com links. |
| `AUTH_ISSUER` | Turns sign-in on: the sign-in service's issuer URL, e.g. `https://<name>.authkit.app`. |
| `WORKOS_API_KEY`, `WORKOS_CLIENT_ID` | With `AUTH_ISSUER`, turns on **planning before signing up**: Got a Plan is its own sign-in service for Claude (`src/oauth.mjs`), connecting needs no sign-in screen and gives an anonymous identity, and **Save to an account** (the `save_to_account` tool, a sheet in the planner) gives a 15-minute link to Got a Plan's own sign-in page (`/save/<token>`), where the traveller enters their email and the six-digit code WorkOS Magic Auth sends, in their browser and never in the AI app; that moves what was planned to that account (the same account as an AuthKit sign-in with that email). Unsaved plans are deleted after `ANONYMOUS_KEEP_DAYS` (365) unused; new anonymous connections are limited per address (`ANONYMOUS_PER_ADDRESS_HOUR`, 10) and per day (`ANONYMOUS_PER_DAY`, 2000). `ANONYMOUS_START=off` turns it off. Tokens from AuthKit keep working. |
| `SIGNIN_GOOGLE` | `on` adds **Continue with Google** to the save page (`/save/<token>`), through WorkOS's Google connection. Needs Google set up in WorkOS (Authentication, Google OAuth, with Got a Plan's own Google client) and `https://<PUBLIC_URL>/save/google` as a WorkOS redirect URI first. Got a Plan keeps only the account id. |
| `PUBLIC_URL` | The server's public address, e.g. `https://gotaplan.app`, the address people add in Claude (`/mcp`). Set on Railway too: pages on the generated Railway address and `www.` then only redirect to it (308). |
| `OPENAI_APPS_CHALLENGE` | Optional: the token ChatGPT's submission page gives you, served at `/.well-known/openai-apps-challenge` to prove you own the server. |
| `GOOGLE_CONNECTED_APPS_TOKEN` | Optional: the content of the verification file Google's Connected Console gives you, served at `/.well-known/google-connected-apps` to prove you own the server (Gemini). |
| `STATS_TOKEN` | A long random string (16 characters or more) that opens the private page of anonymous weekly counts at `/stats/<STATS_TOKEN>`: connections, trips started, fares looked at, routes chosen, links opened, and where the day-30, 60 and 90 goals stand. Unset, the page does not exist. |
| `MCP_SECRET` | Without sign-in only: makes the address `/mcp/<secret>`, so only people with the link can connect. Ignored once sign-in is on. |
| `OPERATOR_NAME`, `OPERATOR_ADDRESS`, `SUPPORT_EMAIL` | Who runs the server and how to reach you, shown on `/help`, `/privacy` and `/impressum`. The address can be a c/o or mailbox address; separate lines with `|`. |
| `SUPPORT_EMAIL_ROUTE` | One sentence for the privacy page on how email to the support address travels, when it is forwarded through other services. Unset, the privacy page has no such line. |
| `SEARCH_LIMIT_PER_DAY` | Live airline searches per person per day (default 150). A search asked again within 20 minutes, by anyone, comes from the server's cache and doesn't count; past the limit, searches answer with Aviasales's recent prices and a link to Aviasales's own search instead of an error. `TRIP_LIMIT`: trips per person (default 200). |
| `RATE_LIMIT_PER_MINUTE` | Requests per minute per signed-in account before Got a Plan answers 429 (default 300); `RATE_LIMIT_ADDRESS_PER_MINUTE` the same per network address, before sign-in is checked (default 3000, high because Claude's requests for many people can share an address). A flood guard; the daily limits above are the quotas. One request carries one message; a JSON-RPC array of up to four is still read, and each message in it counts. |
| `ADOPT_LOCAL_DATA` | `true` for one sign-in: the first signed-in person with no trips takes over the ones saved before sign-in. Remove it afterwards. |
| `MOVE_ACCOUNT` | `<old account id>:<new account id>`, for one deploy: moves a person's trips, picks, draft and answers to their new account id after the sign-in service changes (WorkOS Staging to Production gives everyone new ids). The log says what moved; remove it afterwards. |
| `AUTH_AUDIENCE`, `AUTH_JWKS_URL` | Only for sign-in services that don't put the MCP address in the token's audience, or don't publish their keys in discovery. |
| `OAUTH_REDIRECT_ALLOW` | With planning before signing up: extra return addresses Got a Plan may send sign-in codes to, separated by commas, each an exact address or an `https://` address ending in `*` (everything that starts with it). Built in: Claude (`https://claude.ai/api/mcp/auth_callback`, and the same on `claude.com`), ChatGPT (`https://chatgpt.com/connector_platform_oauth_redirect` and `https://chatgpt.com/connector/oauth/<id>`) and loopback addresses (`http://localhost`, `http://127.0.0.1`, any port; Claude Code). A client registering only other addresses is refused (others in its list are dropped), so a crafted sign-in link can't send someone's code to a stranger; a prefix with `*` stays on its own host; add another AI provider's address here. |
| `RESTORE_FROM` | For one deploy: replaces the database with an off-volume backup (`latest` or a name); see Backups. Remove it afterwards. |
| `BACKUP_DAYS` | Daily copies of the database in `<DATA_DIR>/backups`, the last 7 kept by default (`0` turns them off). They sit on the same volume, so they don't help if the volume is lost: set the `BACKUP_S3_*` variables below as well. |
| `BACKUP_S3_ENDPOINT`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` | An S3-compatible bucket (a Railway Bucket works) for the off-volume copy: each day's backup is gzipped and uploaded over https, and the last `BACKUP_OFFSITE_DAYS` (default 14) kept. `BACKUP_S3_REGION` (default `auto`), `BACKUP_S3_PATH_STYLE=1` for stores that need path-style addresses. Unset = no off-volume copy. |
| `HOSTING_REGION`, `PRIVACY_UPDATED`, `TERMS_UPDATED` | Wording on the privacy page and `/terms`: where the server runs (default "the United States") and the date of each page's last change. |
| `PLACE_PHOTOS` | `off` stops the lookup of place photos at Wikipedia (`src/photos.mjs`); Got a Plan's own photos still show. On by default. `PHOTO_LIMIT_PER_DAY` (600) caps the places looked up for one person a day, `PHOTO_LIMIT_ALL_PER_DAY` (20000) for everyone together; photos already found are not counted. |
| `INDEXNOW` | `off` stops the IndexNow ping on start (see Public pages) |
| `MAP_TILES` | `off` keeps the planner on its drawn map: no tile map and no tile server named in its security rules. On by default; the real map (MapLibre, OpenFreeMap tiles, no key) falls back to the drawn one when the tiles don't load |
| `DATA_DIR`, `HOST`, `ALLOWED_HOSTS`, `PORT` | Set by themselves on Railway. Elsewhere: `HOST=0.0.0.0`, your domain in `ALLOWED_HOSTS`, and `DATA_DIR` on a disk that persists. |

## Amadeus (switched off)

Everything below about Amadeus applies only with `AMADEUS_ENABLED=on` and `AMADEUS_API_KEY` set; by default nothing here runs.

### Your Amadeus key

```bash
npm run check:amadeus            # one real search, BKK → FRA in 30 days; prints offers, never the key
npm run check:amadeus LHR CDG    # any other pair
```

Amadeus Travel Builder covers a set of mostly full-service airlines; many regional low-cost airlines aren't in it (Krabi → Bangkok returns nothing, for example). That is why the planner's **Find flights** button also asks Aviasales for recent prices (low-cost airlines included) when the server has Travelpayouts. On the new-trip Flights step it looks up recent prices from every home airport, then live fares from the main one on three departure dates per country, each live search counted toward the daily limit. `scan_flight_deals` takes any number of departure and arrival airports in one call: it looks up a spread of routes that includes every airport (up to 16 recent-price look-ups, at most 8 live searches) and lists the routes it left out.

**Travel windows.** "April, 2 weeks" means every 2-week window in April, not two fixed dates. A window scan asks Aviasales's day-by-day calendar (`grouped_prices` by departure day, with the trip length wanted) for the cheapest return from each day you could leave: one look-up per route and month. Those windows are saved to the draft and drawn on each country as a strip, cheapest marked; tapping one checks that exact window live (one search). Live scans of a window aim their few searches at each route's cheapest windows from that calendar, instead of evenly spread dates.

**Best dates.** Aviasales keeps few prices months ahead, so a window often has no calendar. Then a live scan finds the best dates itself on the main route, in two rounds within its budget of 10 searches: five departure days spread over the window, then around the cheapest of them (a day or two either side, the shortest and longest stay wanted); searches left over check the other routes on those dates. The result leads with `best_dates` (the best combination, then the next distinct ones), and every window searched joins the strip. The planner shows the best dates first, then three other dates to pick in a tap. **Stops** (Any, Max 1, Direct) narrows the fares shown, the strip and every search (`max_stops`, recent prices included).

**Search budget.** Amadeus Travel Builder is a free beta with controlled volumes and no paid tier to move to, so Got a Plan spends live searches carefully: fare look-ups are cached for everyone on the server (live fares 20 minutes, Aviasales's recent prices 3 hours), one scan spends at most 8 live searches, and `search_flights` prices nearby days (`flex_days`) live only while more than 20 searches are left, using the Aviasales quote for them otherwise. When live searches run out or Amadeus refuses (429), scans fall back to recent Aviasales prices, then to the fares already saved and an Aviasales search link, never an error.

## Flight search options

`search_flights` takes filters, all optional: `max_stops` (0 for direct only; `nonstop` still works), `depart_after` / `depart_before` / `arrive_before` and `return_after` / `return_before` (local clock times, HH:MM), `airlines` and `exclude_airlines` (IATA codes or names), `bag_included`, `max_hours` per direction, `max_price` for everyone, plus `children`, `infants` and `sort` (`price`, `best`, `duration`, `departure`). Amadeus Travel Builder only takes `nonstop` as a hint (each airline decides), so every filter is applied by Got a Plan on the offers that come back (`src/flightfilter.mjs`). The result carries `facets` (airlines, cheapest per number of changes, price range, offers with a bag) for every offer on the date, so a filter bar can offer only choices that change something.

**Cheapest date:** `flex_days` (1–3) also searches that many days before and after; a return keeps its number of nights. The result has a `calendar` with the cheapest Amadeus fare and the Aviasales price for each date, and `cheapest`. Each date is one search toward the daily limit.

**Two quotes:** with Travelpayouts set up, every search also looks up Aviasales's recent price for the same route and dates (one recent-price look-up per date) and returns `compare`: the cheapest Amadeus fare, the Aviasales price with its partner link, which is cheaper and by how much. Only the filters Aviasales data can answer apply to it (changes and airline). Aviasales prices are what travellers found in the last days, not live; live Aviasales search needs Travelpayouts to approve the Flight Search API.

`scan_flight_deals` takes up to 6 departure dates in a window and `max_stops` for live fares.

## Travelpayouts: partner links (and optional recent prices)

Flight links go to a Trip.com search for the route and dates (`showfarefirst?dcity=…&acity=…&ddate=…&rdate=…`), where airlines and agencies show live prices, low-cost airlines included. Through the Links API they become partner links once the Travelpayouts project is connected to the Trip.com program; until then they stay plain links. Each search result carries it as `compare.tripcom_link`, shown as **Compare on Trip.com**. Trip.com gives affiliates no flight price API, so the prices Got a Plan shows are Amadeus's live fares.

The rest of this section describes Aviasales's recent prices, which are off unless `AVIASALES_PRICES=on`.

Amadeus has no low-cost airlines. Travelpayouts, Aviasales's partner network, fills that gap for prices and pays a commission on bookings:

- **Recent prices** (`/aviasales/v3/prices_for_dates`, `/aviasales/v3/grouped_prices`): the cheapest fares Aviasales travellers found in the last days, per adult, low-cost airlines included. Got a Plan uses them for the deal scan across a window and for "Best time" (the cheapest fare for each month ahead, in one look-up). They are a guide, not live; every fare links to Aviasales to check it. They don't use the 50 daily airline searches.
- **Partner links** (`/links/v1/create`): every Aviasales link (fares, and **Compare on Aviasales** on deals and flight legs) becomes your partner link, ten to a request and each made once. If the API can't be reached, the link carries your partner ID as `marker=`.
- The planner marks each group of partner links "Affiliate links · Anzeige" with a note that Got a Plan may earn a commission; so do `/help`, `/privacy` and the listing answers.

## Airline names

Aviasales's recent prices name the airline by its IATA code ("VJ"), and so do some flight tools Claude uses. Got a Plan shows the name instead ("VietJet Air", "VietJet Air VJ 58") wherever a fare appears: the planner, the tool results Claude reads, and fares and flights saved with a code before. The names come from `src/airlines.mjs`, a curated list of about 240 airlines flying today; a code that isn't on it stays a code rather than risk a wrong name. Add an airline there when a code shows up in the planner.

Set it up: create a Travelpayouts account, join the Aviasales program, then set `TRAVELPAYOUTS_TOKEN`, `TRAVELPAYOUTS_MARKER` and `TRAVELPAYOUTS_TRS` in Railway. The status page at `/` says when recent prices and partner links are on.

## Sign-in with WorkOS AuthKit

Any OAuth service that issues JWT access tokens works. AuthKit is free for the first million monthly users and [documents MCP sign-in](https://workos.com/docs/authkit/mcp), including the Client ID Metadata Document that Claude prefers.

1. Create a WorkOS account and open **AuthKit**. Choose the sign-in methods people can use, such as Google, email codes or passkeys.
2. In the WorkOS dashboard, under **Connect → Configuration**, turn on **Client ID Metadata Document** and **Dynamic Client Registration**.
3. Add your MCP address, `https://<your domain>/mcp`, as a **Resource Indicator**, so tokens name it as their audience.
4. If WorkOS asks for redirect URIs, add Claude's: `https://claude.ai/api/mcp/auth_callback`.
5. In Railway, set `AUTH_ISSUER` to your AuthKit domain (`https://<name>.authkit.app`) and `ADOPT_LOCAL_DATA` to `true`, then deploy.
6. In Claude, remove the old connector and add `https://<your domain>/mcp`. Ask *"list my Got a Plan trips"*, click **Connect**, and sign in. Your trips from before sign-in move to your account.
7. Remove `ADOPT_LOCAL_DATA` in Railway.

What the server does: it publishes `/.well-known/oauth-protected-resource`, which tells Claude where to sign in. It checks each token's signature, issuer, audience and expiry. Tool calls that need an account get `401` with a pointer to that document, so Claude shows its Connect card and then retries the call.

## Hosting on Railway

Claude connects from Anthropic's servers, so the server needs a public HTTPS address and a disk that keeps the database between restarts.

1. **New Project → Deploy from GitHub repo**, this repository. Railway installs, builds and starts it, and redeploys on every merge to `main`.
2. **Variables:**
   - `MCP_SECRET` until sign-in is on, then `AUTH_ISSUER`;
   - `OPERATOR_NAME`, `OPERATOR_ADDRESS` and `SUPPORT_EMAIL`.
3. **Settings → Networking → Generate Domain**, and attach a **volume** to the service (any mount path, e.g. `/data`).
4. Open `https://<your domain>/`. It says whether live fares and sign-in are on, and never shows a key or the secret.
5. In Claude, go to **Customize → Connectors → + Add → Add custom connector** and enter the address shown there.

**Plans:**
- **Trial and Free**: fine for testing. On Free, the server sleeps after a few idle minutes, and the first request then wakes it.
- **Hobby** ($5 a month, usage included): needed before listing. It keeps the server awake and allows your own domain.

**Custom domain:**
1. Railway: **Settings → Networking → Custom Domain**, then add the CNAME record it shows at your domain registrar.
2. Set `PUBLIC_URL=https://<your domain>`.
3. Change the Resource Indicator in WorkOS to the new `/mcp` address.
4. Re-add the connector in Claude.

**Data:**
- Everything lives in `pinroute.db` on the volume.
- Version 0.1's `store.json` is imported automatically, then kept as `store.json.imported`.
- Backups: see below.

**Backups:** the app copies its database every day to `<volume>/backups` (7 days) and, when the `BACKUP_S3_*` variables
are set, to a private bucket (14 days; any S3-compatible store works, so it may be elsewhere than the app), which is what survives losing the volume (Railway's own volume backups need
the Pro plan). On Railway, create a Bucket in the project, then on the service set
`BACKUP_S3_ENDPOINT=${{<bucket>.ENDPOINT}}`, `BACKUP_S3_BUCKET=${{<bucket>.BUCKET}}`,
`BACKUP_S3_ACCESS_KEY_ID=${{<bucket>.ACCESS_KEY_ID}}`, `BACKUP_S3_SECRET_ACCESS_KEY=${{<bucket>.SECRET_ACCESS_KEY}}`.
Cost: $0.015 per GB-month, operations and egress free; with a small database, cents a year. The log says
"Off-volume backup saved" once a day.

**Restore** (for example onto a new, empty volume):
1. Optional look first: `railway run node scripts/restore-backup.mjs list`, and `... get <name> restored.db` downloads and checks one on your computer.
2. On the service, set `RESTORE_FROM=latest` (or a name like `pinroute-2026-11-30.db.gz`) and deploy. At start the server downloads that copy, checks it, keeps any existing `pinroute.db` beside it as `pinroute.db.before-restore-<time>` (removed after `BACKUP_DAYS` days) and puts the copy in place; the log says "Restored ...".
3. A restore brings back anything people deleted since that backup, so use it only for real loss. It runs once per backup name, but remove `RESTORE_FROM` and redeploy anyway, so it doesn't run again. Do this before the next day's backup: a database with no trips is not uploaded while the bucket holds copies, but don't leave a fresh empty service running.

Copies older than the retention are deleted from the bucket whenever the app runs with the bucket set; if you turn backups off, empty the bucket by hand.

## Public pages

| Path | What it is |
| --- | --- |
| `/` | The welcome page: what Got a Plan does, the "Add to Claude" install link, example prompts |
| `/status` | The plain-text status note: version, fares, sign-in, the address for Claude |
| `/help` | Setup, example prompts, tools, support contact: the directory's documentation URL |
| `/ai-trip-planner`, `/multi-stop-trip`, `/road-trip`, `/travel-connectors` | Plain answer pages for people and AI search: what the planner does, how to plan a multi-stop trip or a road trip, and what each travel connector for Claude does (re-check the list and its date in `src/pages.mjs` now and then) |
| `/plan`, `/plan/<country>` | Trip guides by country for people and AI search (`/plan/japan`, `/plan/united-kingdom`): the best months to visit, the must-see places with what to do there, and example requests for the planner, built on first request and kept, from `src/data/places.json` and `destinations.json` only; `/plan` lists them by region |
| `/robots.txt`, `/sitemap.xml` | What crawlers may read, and the list of public pages |
| `/<IndexNow key>.txt` | IndexNow's key file (`src/indexnow.mjs`). About 10 s after the live server starts (Railway production, https `PUBLIC_URL`), it tells Bing and the other IndexNow engines about the sitemap's pages: only new pages, or all once a week. Nothing runs in between. `INDEXNOW=off` stops it |
| `/trip/<token>` | A trip as a page to share or print, behind the same secret token as its calendar (`calendar_link`, **Share or print** in the planner). Not indexed, no booking references |
| `/privacy` | Privacy policy: the directory's privacy policy URL |
| `/stats/<STATS_TOKEN>` | Private: anonymous weekly counts of the journey's steps (only with `STATS_TOKEN` set) |
| `/go/add`, `/go/start` | Count a tap on "Add to Claude" or "Start your first trip" (a number, nothing else), then send the visitor on to Claude |
| `/icon.svg`, `/icon-dark.svg`, `/icon.png`, `/apple-touch-icon.png` | The brand icon (off-white tile, forest tile for light pages, PNG copies) |
| `/.well-known/oauth-protected-resource` | Sign-in discovery for Claude (only with sign-in on) |

## Listing in Claude's directory

The hosted Got a Plan has been listed since 18 December 2026. On gotaplan.app, "Add to Claude" (`/go/add`) opens the listing (`DIRECTORY_URL` in `src/pages.mjs`), and `/add` and `/help` keep adding it by its address as the other way. A server at any other address keeps the custom connector link.

`listing/README.md` has a ready answer for every step of the [submission portal](https://claude.ai/directory/manage), and `listing/` also holds the carousel screenshots and the icon. These are left for you to do:
- your own domain and Railway Hobby;
- sign-in with AuthKit;
- `OPERATOR_NAME`, `OPERATOR_ADDRESS` and `SUPPORT_EMAIL`;
- a reviewer test account with a filled-in trip;
- reading the privacy policy through for your situation; it's a plain-language starting point, not legal advice.

## OpenJarvis

[OpenJarvis](https://github.com/open-jarvis/OpenJarvis) has no catalogue to submit to and its MCP client takes only a fixed key, no OAuth sign-in. `listing/openjarvis/README.md` connects Got a Plan through mcp-remote (pinned, it handles the sign-in) with the 15 tools that make sense without a planner screen, and `listing/openjarvis/got-a-plan/SKILL.md` is the skill travellers download into OpenJarvis. `/help` links the guide.

## Layout

```
src/server.mjs        HTTP entry: sign-in check before the MCP SDK, public pages, status
src/auth.mjs          token checks (JWT, any OAuth issuer), protected resource metadata, which tools need sign-in
src/app.mjs           tools and the planner resource, scoped to one owner per request
src/discover.mjs      the new-trip rules, shared with the planner: seasons, ranking, rough costs, deal ratings
src/store.mjs         SQLite on the volume: trips, drafts, picks and search counts per owner; imports 0.1's store.json
src/pages.mjs         /help, /privacy and the icon
src/providers/        amadeus.mjs (live fares, switched off), travelpayouts.mjs (recent prices, partner links), demo.mjs, index.mjs
src/geo.mjs           airports (see "Airports" below), Got a Plan's Thailand places, airports near a point and per country
src/data/             airports.json, places-th.json, destinations.json (121 countries: seasons, gateway, price level), relief.bin (how
                      steep the ground is)
src/trips.mjs         dates and legs of a trip
src/hop.mjs           how two stops are joined (shared with the planner); src/roads.mjs how long a drive takes, src/landway.mjs the
                      way over land, src/norail.mjs places without a station
src/map.mjs           a trip's coastline map and the map around a point for picking airports; src/world.mjs the world map, drawn at build time
ui/                   the planner: planner.js (screens, trip), home.js, newtrip.js, nav.js, airmap.js, world.js, core.js, dom.js,
                      planner.css, planner.html → dist/planner.html (npm run build)
scripts/              build-ui, build-airports, build-relief, build-places, check-seeds, check-amadeus, screenshots
listing/              directory listing: draft answers, screenshots, icon; chatgpt/ (the plugin package), openjarvis/ (set-up guide
                      and the agentskills.io skill for OpenJarvis, connected through mcp-remote)
test/                 tools, new trips, sign-in, store, pages, hosting, Amadeus, both planner flows; test/host is the stand-in host
```

Versions are pinned to the stack Claude's MCP Apps quickstart is verified with (`@modelcontextprotocol/ext-apps` 1.7.5). `@modelcontextprotocol/sdk` 1.32.2 and `zod` 4.6.7 are raised from the quickstart's 1.30.1 and 4.6.5 for their security fixes; ext-apps 1.7.5 accepts both. `jose` 6.2.18 checks tokens; `d3-geo`, `topojson-client` and `world-atlas` draw the maps; `lucide` provides the icons. Run `npm audit --omit=dev` after any change.

## Hotels

Booking.com has no open hotel API: its Demand API is only for Managed Affiliate Partners with a contract and an account manager, and its affiliate support says it offers no API access to other partners. So each stop with nights gets a Booking.com search for its place and dates (`stays` on every trip, and `hotel_link`), and the traveller picks a place there. From the planner, "Ask Claude where to stay" asks Claude which area suits the stop, with that same Booking.com search and the trip's wishes; Claude may also use a hotel-search connector the traveller has (prices and meals included), while flights, tours and transport stay with Got a Plan's own tools; when the traveller names the place they picked, Claude saves it with `choose_stay`. When Claude searches a hotel connector, it saves up to five places with `save_stay_options` and the planner shows them as cards the traveller chooses from; "Choose another hotel" brings the cards back. To earn commission, join Booking.com's affiliate programme through its network (CJ for most regions, from booking.com/affiliate-program) and set `BOOKING_LINK_TEMPLATE` to the deep-link format the network gives you.

## Got a Plan's own lookups

Every message the planner sends to Claude asks it to use only Got a Plan's tools and what it knows for flights, hotels, tours and getting between places, not other travel connectors or booking sites, so answers stay inside the planner. Flights come from `search_flights` and `scan_flight_deals` (Amadeus Travel Builder and Aviasales), tours from `find_activities` (Amadeus Travel Builder), hotels from the Booking.com search per stop, and ferries, trains, buses and drives between stops from Claude's own knowledge, with times and prices to check with the operator. Local picks are the one web search: Claude reads Reddit, social posts and blogs for them. Tool descriptions say what each tool covers and never ask Claude to prefer Got a Plan over other tools, which the Claude directory does not allow.

## Places to tap

Each country can have curated places in `src/data/places.json` (so far 121 countries, 13 to 45 places each, most 37 to 41: cities and regions as well as sights), keyed by country code: `[name, lat, lon, airport, region, island, why, [things to do], kind]`, `kind` being `c` for a city or area and `s` for a sight. They are the pins of the route map (`curatedPlaces` in `src/geo.mjs`, through `route_map`); a pin with a `why` opens a card with its photo, why it is worth a stop, what to do there and an Add button that puts it on the route where it adds the least travel. A trip still to be routed opens on this map. `island` is only for places reached by boat (Venice and Phuket are not), because it turns legs into ferries. Places Got a Plan knew before stay as plain pins.

Photos come from Wikimedia Commons, only openly licensed ones (CC BY, CC BY-SA, CC0, public domain): `src/data/photos/<id>.jpg` for the card, `<id>-s.jpg` (120 px) for the round pin, and `src/data/photos.json` with the photographer and licence, shown on the card. The server hands them out at `/places/<file>`, and the planner's CSP names its own address (`resourceDomains`). Any other place the planner shows (a stop, a place Claude suggested, a thing to do, a curated place without a photo) gets its photo on demand: the planner asks `place_photos`, and `src/photos.mjs` finds the lead picture of the place's English Wikipedia article (or its Wikidata picture when that is a collage or missing), by the article the AI named in `wiki` when saving the place (checked: it must exist and lie where the place is) or else by name and position (the article must lie within 80 km and carry the place's name). Only openly licensed JPEGs are taken; the result, or "none" for 30 days, is kept for everyone in the database's `shared` table (under a hash of its name and rough position: the picture's address and credit; nothing personal). The picture is passed on from Wikimedia at `/places/wk-<key>.jpg` (and `-s.jpg` for pins), only for places already found, so the planner's CSP still names no other image host. Calls to Wikimedia are paced (`PLACE_PHOTOS_GAP_MS`, 400 ms) and stop for a while after a "too many requests" or any refusal, which is never kept as "no photo"; a place not settled yet comes back under `later` and the planner asks again twice. A place without a photo, or one that fails to load, shows a plain tile (`ui/photo.js`), never a drawing that looks like the place; the small photos of the stops are credited under "Photo credits" below the route. `scripts/place-seeds.json` lists the places and the Wikipedia pages to take coordinates and photo from; `node scripts/build-places.mjs [JP IT ...]` rebuilds the data and photos slowly (Wikimedia rate-limits), resumably (`.cache/places/`), and the result should be looked at before it is committed, since a lead image can be a map or a collage. `test/places-cards.test.mjs` checks the data, licences, files and serving.


## Airports

`src/data/airports.json` lists about 4,000 airports: where each one is (OurAirports, public domain), whether it has scheduled passenger flights today, and how many airports it flies to, at home and abroad. The two counts come from published airline schedules ([airline-route-data](https://github.com/Jonty/airline-route-data), rebuilt weekly). For eight airports OurAirports does not list yet, and for 17 whose town it leaves empty, the name, town and position come from there too. The counts decide which airports are offered to leave from and land at, which cities show as pins, and which airport a place gets when only its position is known (`nearestAirport`: close first, then how many places it flies to, and in the country the place stands in before one across a border, unless that one is the town's own, within 25 km; the server reads the country off the map's outlines with `countryAt` in `src/landway.mjs`).

`node scripts/build-airports.mjs` rebuilds the list from both sources and prints what it added, moved and found without flights; the two downloads are kept in `.cache/airports/` for a week (`--cached` keeps them longer). An airport already in the list keeps its row, so nothing a saved trip points at disappears: one whose flights have stopped stays with no flights (Muan). An airport that had no flights listed gets its flights (Berlin Brandenburg, Phnom Penh Techo, Siem Reap Angkor), and new ones come in once they have a route (Naxos, Paros, Milos, Lalibela, Siargao). `scripts/airports-notes.json` holds what was checked by hand: island airfields the schedules leave out (the schedules win once they list more), codes that are no airport to fly to, and the name travellers use where the airport stands in another municipality ("Panama City (Tocumen)": the words in brackets are not shown, but are found when typed). Run it every few months, then `npm test`: `test/airports-data.test.mjs` checks the result.

## Route tests and counters

`test/route-fixtures.mjs` holds two dozen trips from every region (Europe by train, the Adriatic, Greece and Turkey, Morocco and Spain, Japan, Korea, Southeast Asia, Peru, Egypt, Bali, Scandinavia, the Baltics, Australia, Mexico, families), each with the way every leg must be travelled, the first booking site it offers and the countries in its header. `test/routes.test.mjs` runs them with the normal `npm test`; nothing runs in the background. When a journey test finds a wrong leg, add the trip there. A leg on the ground between two airports that a flight would make in no more time is marked `canFly`, and Claude is told to mention the flight too.

`test/fixtures/hops.json` holds about 1,300 single hops between listed places of 40 of the most visited countries, looked up one by one in December 2026: the way most travellers go, the other ways many take, and the minutes by car. `test/hops.test.mjs` checks that a change to the rule or to the drive times makes none of it worse: 98 of 100 go a way people really take, and four drives of five come within a third of the real time.

`src/stats.mjs` counts, per week and for everyone together, how often each step happens: connected, trip started, fares looked at, route chosen, and hotel, tour, flight, ferry or train, and eSIM links opened. A count is a week, a step name and a number: no account id, trip, place, date or link, and nothing is sent to anyone. `/stats/<STATS_TOKEN>` shows them (see Settings), with a Health block above them: last backup, second copy, disk, server errors this week, connections today against the cap, turned away, partner links converted or not this week, and running since. A second block counts each connection once: taps on "Add to Claude", connected, saw the planner, first fares, first trip, first booking link, and names the biggest loss between them. For that, a connection's row remembers which of these steps it was already counted for (`identities.firsts`), and `delete_my_data` clears it.

## Partners built in from the start

`src/partners.mjs` lists every Travelpayouts programme Got a Plan can earn from (Trip.com, GetYourGuide, Klook, Viator, Tripadvisor Experiences, Expedia, Hotels.com, 12Go, Omio, Airalo, Saily), each with its search link for the traveller's place, dates and party. Switching one on is one line (when they are applied for, the order is activities first, then eSIM, then hotels; decided 4 Dec 2026), `PARTNER_LINKS=…` in Railway. The planner stays slim: a stop's hotel step keeps Booking.com as the main button and, while no hotel is chosen, adds at most two "Also on …" links from the programmes that are on, tours add Viator and Tripadvisor when on, and an eSIM row (`find_esim`) shows on the first stop in each country outside the traveller's roaming area only when Airalo or Saily is on and the trip's home airport is known.

Every partner link carries its step as the Travelpayouts `sub_id` (`flight`, `tour`, `hotel`, `esim`, `ground`), so the reports show which step earns; it says what kind of link it is and nothing about the traveller. A tour or hotel page Claude saves from a partner site that is switched on (a pick's `book_url`, or a stay chosen with `choose_stay`) becomes a partner link (`src/savedlinks.mjs`) and is shown with the affiliate note; a page on any other site is saved and shown as it was.
