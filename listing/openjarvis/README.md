# Got a Plan in OpenJarvis

[OpenJarvis](https://github.com/open-jarvis/OpenJarvis) is an open-source AI assistant that runs on your own computer. It can plan trips with Got a Plan like with any other MCP tool. It has no planner screen, so your assistant plans with you in text, and the trip page (ask for the trip's calendar or share link) shows the whole trip in your browser.

You need:

- OpenJarvis, set up with a model that can call tools. The planning runs with an agent that uses tools (`orchestrator` or `native_react`); the `simple` agent of the `chat-simple` preset uses none.
- [Node.js](https://nodejs.org) 22 or later, for `npx`.

## 1. Connect Got a Plan

OpenJarvis connects to MCP servers with a fixed key only, and Got a Plan gives every traveller their own sign-in, with no sign-up. [mcp-remote](https://www.npmjs.com/package/mcp-remote), a small free bridge, does that sign-in. The first time your assistant uses Got a Plan, a browser tab opens, says the authorization is complete and can be closed. There is no form to fill in.

Save this as `mcp-servers.json` in your OpenJarvis folder (`~/.openjarvis/`, on Windows `%USERPROFILE%\.openjarvis\`).

macOS, Linux and WSL2:

```json
[
  {
    "name": "gotaplan",
    "command": "npx",
    "args": ["-y", "mcp-remote@0.19.0", "https://gotaplan.app/mcp"],
    "include_tools": ["list_trips", "create_trip", "update_trip", "open_planner", "set_nights", "delete_trip", "find_airports", "country_weather", "flight_link", "hotel_link", "find_transport", "find_activities", "find_esim", "calendar_link", "save_to_account"]
  }
]
```

Windows (Python can't start `npx` there without `cmd`):

```json
[
  {
    "name": "gotaplan",
    "command": "cmd",
    "args": ["/c", "npx", "-y", "mcp-remote@0.19.0", "https://gotaplan.app/mcp"],
    "include_tools": ["list_trips", "create_trip", "update_trip", "open_planner", "set_nights", "delete_trip", "find_airports", "country_weather", "flight_link", "hotel_link", "find_transport", "find_activities", "find_esim", "calendar_link", "save_to_account"]
  }
]
```

Then add this to `config.toml` in the same folder. If you set `OPENJARVIS_HOME`, or `XDG_DATA_HOME` (then it is `$XDG_DATA_HOME/openjarvis`), use that folder instead, here and in step 2. If it already has a `[tools.mcp]` section, change that one instead of adding a second.

```toml
[tools.mcp]
enabled = true
servers = "mcp-servers.json"
```

If your config lists tools under `[tools] enabled` or `[agent] tools`, or you start OpenJarvis with `--tools`, add the Got a Plan tool names there too. Otherwise every tool in `include_tools` is loaded.

`include_tools` keeps to the 15 tools that make sense without a planner screen. Together they take about 6,000 tokens of the model's context; all of Got a Plan's tools would take about 19,000. `delete_my_data` (deletes everything you saved) is left out so a small model can't call it by mistake. Add it to the list when you want it.

## 2. Add the Got a Plan skill

The skill tells your assistant how to plan with these tools. Download it into OpenJarvis's skills folder.

macOS, Linux and WSL2:

```bash
curl -fsSL --create-dirs -o ~/.openjarvis/skills/got-a-plan/SKILL.md https://raw.githubusercontent.com/Nemphis7/pinroute-app/main/listing/openjarvis/got-a-plan/SKILL.md
```

Windows PowerShell:

```powershell
New-Item -ItemType Directory -Force "$HOME\.openjarvis\skills\got-a-plan" | Out-Null; Invoke-WebRequest -UseBasicParsing https://raw.githubusercontent.com/Nemphis7/pinroute-app/main/listing/openjarvis/got-a-plan/SKILL.md -OutFile "$HOME\.openjarvis\skills\got-a-plan\SKILL.md"
```

`jarvis skill list` should now show `got-a-plan`.

## 3. Plan

```bash
jarvis ask --agent orchestrator "Plan two weeks in Portugal in April for two, flying from Toronto"
```

Go on with another `jarvis ask` for each next step, such as *"Find hotels for my Portugal trip"* or *"Add a night in Porto"*. Got a Plan keeps the trip, so your assistant picks it up each time.

`jarvis ask` is the command that loads skills. `jarvis chat` and the graphical app can use the Got a Plan tools, but in OpenJarvis today they don't load skills, so your assistant plans there without the skill's guidance.

Your trips are kept without signing up, on this computer's Got a Plan connection. To keep them for good, and to see them in other AI assistants, ask to save them to an account. Got a Plan's sign-in page then opens in your browser. Plans never saved to an account are deleted after a year unused. More: [help](https://gotaplan.app/help), [privacy](https://gotaplan.app/privacy).

## Troubleshooting

- **Only `find_airports` works, or every tool says "401":** OpenJarvis is connecting to the address directly, without mcp-remote. Use the `command` and `args` above.
- **The browser tab did not open:** sign-in happens on the first Got a Plan step and needs a browser on the same computer. Run the command again with `jarvis --verbose ask …`: the line "Please authorize this client by visiting:" has the address to open yourself, on that computer.
- **Start the connection again:** mcp-remote keeps its sign-ins in the `.mcp-auth` folder in your home folder (`%USERPROFILE%\.mcp-auth` on Windows). Deleting it signs out every server mcp-remote connects, not only Got a Plan. Trips that were not saved to an account stay with the old connection.

## For maintainers

- mcp-remote is pinned to the version tested here (0.19.0, released 17 December 2026 through npm trusted publishing; MIT licence, published by Glama, written by Glen Maddern). The pin keeps mcp-remote itself from changing under travellers; its dependencies (`open`, `undici`, `strict-url-sanitise`) still resolve to their latest compatible versions, as with any `npx` package. Test a newer version before changing the pin.
- Tested on 18 December 2026 with OpenJarvis from its main branch, through mcp-remote, against a local Got a Plan server with planning before signing up on. Its MCP client (`openjarvis.mcp.loader`) signed in on the first trip tool call with no screen. It created, listed and summarised a trip, and gave the calendar and trip-page, hotel, flight and sign-in links. `jarvis ask --agent orchestrator`, run with this exact configuration and a stand-in model, offered the model the Got a Plan tools from `include_tools` plus the skill. The skill was in its system prompt, and calling the skill and then `list_trips` worked. Connected directly with no bridge, the server's tools are listed but only `find_airports` works.
- The skill avoids the capitalised words OpenJarvis's skill importer rewrites (`Read`, `Write`, `Edit`, `Task` and others, `openjarvis/skills/tool_translator.py`), and passes its prompt-injection scan. `test/openjarvis-skill.test.mjs` checks the format, the words, the tool names and this guide's tool list.
- OpenJarvis has no catalogue to submit to. Skills come from Hermes Agent, OpenClaw's mirror or any Git repository (`jarvis skill install github:got-a-plan --url https://github.com/Nemphis7/pinroute-app` works too, but it clones this whole repository). Native OAuth sign-in in OpenJarvis would make the bridge unnecessary.
