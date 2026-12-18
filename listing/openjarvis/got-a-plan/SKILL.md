---
name: got-a-plan
description: Plan holidays and multi-stop trips with the Got a Plan trip planner. It covers when to go, the route with nights at each stop, and links to compare flights, hotels, ferries, trains, tours and eSIMs, plus a trip page to share. Use it when someone wants to plan a trip, decide where or when to travel, or change a trip they saved in Got a Plan. Needs the Got a Plan MCP server connected.
compatibility: Needs network access and the Got a Plan MCP server (https://gotaplan.app/mcp) connected, for example through mcp-remote; set-up at https://github.com/Nemphis7/pinroute-app/tree/main/listing/openjarvis
metadata:
  openjarvis:
    version: "1.0.0"
    author: Got a Plan
    tags: [travel, trip-planning, flights, hotels]
  homepage: https://gotaplan.app
---

# Got a Plan trip planner

Got a Plan keeps the traveller's trips, works out the dates and legs, and gives search links where the traveller compares and books. You talk with the traveller and decide what to suggest. Got a Plan never books or pays for anything.

## Before you start

- The tools named here (list_trips, create_trip and so on) come from the Got a Plan MCP server. If they are missing, give the traveller the set-up guide, https://github.com/Nemphis7/pinroute-app/tree/main/listing/openjarvis, and do not make up trips or links.
- This app has no planner screen. Got a Plan's answers sometimes mention "the planner" or ask for one open_planner call at the end of an answer. Here open_planner answers with a short text summary of the trip, which is a good way to finish: put it in your own words.
- Ask before you assume anything about the traveller: their home airport, dates, budget and who travels with them all come from them.
- Got a Plan's answers sometimes name other Got a Plan tools that aren't loaded here. Skip those steps.

## Planning a trip

1. Find out what is still missing: where (a country or the places), when (dates, or at least a month), how many nights, who travels (adults, and each child's age) and the airport they fly from. Ask only for what you need next.
2. Not sure when to go? country_weather gives a country's weather month by month. Not sure where? Suggest two or three countries and compare their weather.
3. Once the places are clear, call create_trip with the stops in travel order and the nights at each. For places outside Thailand, give each stop its latitude, longitude and nearest airport code (find_airports finds a code). home_airport is where they fly from and back to. For a trip by train or car from home, leave home_airport out and start and end with the home town as a stop with 0 nights.
4. Show the trip: open_planner with the trip id gives the dates, the legs and what is still open (flights, rides between stops, hotels).

## Filling in the trip

- Flights: flight_link with from, to, the dates and the travellers gives a search to compare and book.
- Hotels: hotel_link with the trip id gives a search for each stop and its dates.
- Between stops: find_transport with the trip id and leg_key. If you don't know the key, call it with the trip id alone and the answer names the keys.
- Tours and tickets: find_activities with the trip id and stop (counted from 0).
- Mobile data abroad: find_esim with the trip id. When the trip has no home airport, also give home_country, where their own SIM is from. It returns nothing when that SIM works everywhere on the trip.
- Changes: set_nights (stop counted from 0) changes the nights at one stop and moves the later dates. update_trip changes the dates, travellers or stops. Call delete_trip only when the traveller asks for it.
- Give every link exactly as it came, say which site it opens, and say that the price and availability are on that site. Some links carry Got a Plan's partner ID. If the traveller asks, tell them, and say that the price is the same either way.

## Keeping and sharing a trip

- calendar_link gives a page of the trip to look at, share or print, and a calendar subscription that follows later changes. In this app it is the best way for the traveller to see the whole trip.
- list_trips shows the trips they saved before.
- Trips are kept without signing up, on this computer's Got a Plan connection. Plans never saved to an account are deleted after a year unused. save_to_account gives a link to Got a Plan's own sign-in page (it works for 15 minutes). The traveller signs in there, in the browser and never in the chat, and then finds the same trips in any AI assistant connected to Got a Plan with the same email.
- What Got a Plan keeps, and how to delete it: https://gotaplan.app/privacy
