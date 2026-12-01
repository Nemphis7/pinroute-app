# Claude directory listing: draft answers

Everything the submission portal at [claude.ai/directory/manage](https://claude.ai/directory/manage) (choose **MCP connector**) asks for, ready to paste. Placeholders in angle brackets are the owner's to fill in. Checked against Anthropic's submission guide, review criteria, authentication guide and Software Directory Policy (December 2026); see `Before you submit` at the bottom.

## 1. Connection

- **Server URL:** `https://gotaplan.app/mcp` (universal URL: everyone connects to the same address)

## 3. Listing

- **Name:** Got a Plan Trip Planner
- **One-liner (≤200):** Trip planner for Claude: find where to go for the days you're free, compare flight deals, then plan the route, flights and local favourites in one planner.
- **Description (≤2,000):**

  Got a Plan Trip Planner turns a trip idea into a day-by-day route you can see and change in the conversation. Start from the days you are free: Got a Plan ranks 77 countries by the weather in those months, the flight time and your budget, and compares flight deals for the ones you like. Or start from a country, or part of one such as Sulawesi, and see its best months, with what flights cost in each. Pick a fare and Got a Plan starts the trip around it.

  Tell Claude where you want to go and for how many nights; Got a Plan works out the dates, spots which hops are flights and which are a ferry or a drive, and shows it all in an interactive planner.

  For each flight, ask Claude to search with the flight tools you already have connected (Got a Plan asks Claude to use them only when you tap a site), then save the one you pick to your trip with its price and booking link. For each place, Claude can gather what locals and recent visitors recommend, from restaurants to beaches and viewpoints, and save each pick to the planner with its source.

  Plan straight away with no sign-up. To keep your trips and open them in any chat and on any device, including the Claude mobile apps, save them to a free Got a Plan account with your email and a six-digit code; plans never saved are deleted after 60 days unused. Got a Plan never books or pays for anything: booking happens on the airline's or booking site. Rename a trip, move it to other flights or delete it from the planner's Trip menu, or delete all your data at any time by asking Claude.

- **Categories:** Travel; Productivity (pick what the portal offers closest to these)
- **Documentation URL:** `https://gotaplan.app/help`
- **Privacy policy URL:** `https://gotaplan.app/privacy`
- **Support contact:** `hello@gotaplan.app` (must also be set as `SUPPORT_EMAIL` on Railway so /help, /privacy and /terms show it)
- **Icon:** `icon-512.png` (or `icon-1024.png`, `icon.svg`)
- **Slug (permanent once published):** `got-a-plan` (the product name; `pinroute` is only the repo name)

## 4. Use cases

- **Primary use cases:** choosing where to go for the days you are free; finding the best time and flight deals for a country; planning multi-stop trips; finding and comparing flights for each leg; collecting local recommendations per place; keeping a trip plan across chats and devices.
- **What users need first:** nothing. Connecting needs no sign-up; saving plans to an account (email and a six-digit code) is optional. No paid plan is needed.
- **Reads or writes:** both. It reads and writes the user's own trips, new-trip draft, saved fares and picks; airport lookup, weather and link tools only read.

## 5. Company

- **Name and website:** `<OPERATOR_NAME>` (the same name as `OPERATOR_NAME` on Railway), `https://gotaplan.app`
- **Primary contact:** `hello@gotaplan.app`

## 6. Authentication

- **Authentication requirement:** Required when the server asks (airport lookup works without signing in; every other tool asks Claude to connect first).
- **Method:** OAuth 2.0 with Dynamic Client Registration (no CIMD) and S256 PKCE, served by Got a Plan's own authorization server (accounts by email code through WorkOS). No client ID or secret to enter. The server returns 401 with `WWW-Authenticate` and `resource_metadata`, and publishes protected-resource metadata at `/.well-known/oauth-protected-resource/mcp` whose `resource` is `https://gotaplan.app/mcp`.

## 7. Data handling

- **Underlying API:** Got a Plan's own API for trips, the new-trip draft, picks and the planner. Tour and activity search calls Amadeus Travel Builder with Got a Plan's key under Amadeus's terms. Flight prices come from the flight sites the traveller has connected in Claude (Got a Plan's own live flight search is switched off in production); partner links come from Travelpayouts (Links API) under Got a Plan's partner account.
- **Personal health data:** no.
- **Sponsored content:** no ads, no paid placement and no sponsored results. Countries are ranked by weather, interests, flight time and budget; fares by price, deal rating or weather, never by commission. Booking links to Trip.com, GetYourGuide and Klook (and Booking.com, 12Go and Omio once approved) may carry Got a Plan's affiliate partner ID, so Got a Plan may earn a commission on a booking made through them at no extra cost. The planner, tool descriptions, help page, terms and privacy policy all say so. The policy's rule on advertising and sponsored content (4.C) does not name affiliate links, so ask `mcp-review@anthropic.com` for a ruling when submitting (see below).

## 8. Test & launch

- **Reviewer account:** none needed. Connecting from Claude creates a private anonymous account with no sign-up, and the steps below fill it with sample data. (An email-code account would need a mailbox the reviewer can read, so it is not offered.)
- **Steps:**
  1. Add the connector (from the directory once listed, else as a custom connector with the URL above).
  2. Ask: *Open my Got a Plan trip.* and choose **Connect**; the window closes by itself.
  3. Run these three prompts, in order: *I'm free from 1 to 24 March for about two weeks, flying from Frankfurt. Where is good then? Plan a new trip in Got a Plan.* then *Plan a trip in Got a Plan: Bangkok 2 nights, Khao Sok 2, Koh Lanta 4 and Ao Nang 3, for 2 adults from 14 November, then open the planner.* then *Find local favourites for Koh Lanta from recent posts and save them to my Got a Plan trip.*
  4. Try *Delete my Got a Plan data.* last: it removes everything the reviewer created.
- Confirm you've called every tool yourself as a custom connector in Claude.

## Carousel screenshots (PNG, 2× scale, cropped to the app)

| File | Paired prompt |
| --- | --- |
| `1-where.png` | I'm free from 1 to 24 March for about two weeks, flying from Frankfurt or Munich, with a budget of €6,000 for two. Where is good then? Plan a new trip in Got a Plan. |
| `2-deals.png` | Find flight deals for Sri Lanka, Vietnam, Oman and Mexico for my new Got a Plan trip and save the best ones. |
| `3-planner.png` | Plan my Thailand trip in Got a Plan: Bangkok 1 night, Khao Sok 1, Khao Lak 2, Koh Yao Noi 2, Koh Phi Phi 3, Koh Lanta 3 and Ao Nang 2, then back to Bangkok, for 2 adults from Frankfurt, and find local favourites for Koh Lanta. |
| `4-flight.png` | Find flights from Krabi to Bangkok for the last day of my Got a Plan trip and save the one I pick. |
| `5-card.png` | Open my Got a Plan trip. |
| `6-ferry-dark.png` | How do I get from Koh Lanta to Ao Nang on my Got a Plan trip? |

The images use a sample trip and sample fares; the Koh Lanta picks are real recommendations from Reddit, Instagram and travel guides. Regenerate them with `npm run screenshots`.

## Allowed link URIs

Leave this empty. Got a Plan opens airline, booking and source links that belong to other sites, and the portal only accepts origins you own. People see Claude's confirmation before each external link opens. The planner only ever opens `http(s)` and `webcal` links.

## Compliance acknowledgements (portal step 9) and the answer that fits each

| Acknowledgement | Got a Plan |
| --- | --- |
| Directory guidelines | Tool names are at most 64 characters; every tool has a title and read-only or destructive hint (checked by `test/server.test.mjs`); descriptions say what a tool does and when to use it. |
| First-party API usage | Own API for trips, drafts and picks. Tours and activities proxy Amadeus Travel Builder with Got a Plan's own key; partner links use Travelpayouts. Confirm Amadeus's terms allow this use before submitting. |
| Financial transactions | None. Got a Plan never books, pays or moves money. |
| AI media generation | None. |
| Prompt injection | Descriptions say what each tool does and when to use it. The planner can ask Claude to search flight connectors the traveller has connected, only when the traveller taps a site; nothing is fetched from elsewhere for instructions. |
| Conversation data collection | Only what Claude passes to a tool: places, dates, travellers, budget, home airport, the traveller's own trip wishes and notes, local picks with sources, and the email address if the traveller saves to an account (sent to WorkOS, not stored by Got a Plan). No chat history, memory or files are read; all listed on /privacy. |
| Public documentation | `https://gotaplan.app/help` and `/privacy`, `/terms`. |

## Before you submit (only the owner can do these)

1. Set `OPERATOR_NAME` and `SUPPORT_EMAIL=hello@gotaplan.app` on Railway. Both are unset on Railway today (checked 1 Dec 2026), so /help, /privacy and /terms show "[operator name]" and "[support email]", and the guide says a missing or incomplete privacy policy is rejected at once.
2. Decide the Impressum: `OPERATOR_ADDRESS` (a c/o or mailbox address is fine) shows it. Not a directory requirement, but German law expects it for a public service.
3. Decide the slug (recommended `got-a-plan`), and the company name and website for step 5.
4. Confirm Amadeus Travel Builder's terms allow serving live fares to other people's Claude users.
5. Ask `mcp-review@anthropic.com` (or note in the form) that the tools carry affiliate partner IDs, with the disclosure above, and ask whether that is allowed under the policy on advertising and sponsored content. A "no" would mean switching the partner IDs off (`TRAVELPAYOUTS_MARKER`, booking template) before listing.
6. Submit the form on a paid Claude plan at claude.ai/directory/manage; test every tool once as a custom connector first (the form asks you to confirm it).
7. Optional: remove the unused `MCP_SECRET` variable (still set on Railway; ignored now that sign-in is on).
8. Check that `hello@gotaplan.app` really delivers mail before listing it as support.
9. After the listing is approved, tell people in /help to find it in the directory (the page still says "Add custom connector").
