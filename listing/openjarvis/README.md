# Got a Plan in OpenJarvis

[OpenJarvis](https://github.com/open-jarvis/OpenJarvis) is an open-source AI assistant that runs on your own computer. It can plan trips with Got a Plan like with any other MCP tool. It has no planner screen, so your assistant plans with you in text, and the trip page (ask for the trip's calendar or share link) shows the whole trip in your browser.

You need:

- OpenJarvis, set up to use a model that can call tools, and an agent that uses tools (`orchestrator` or `native_react`; the `simple` agent of the `chat-simple` preset uses none).
- [Node.js](https://nodejs.org) 22 or later, for `npx`.

## 1. Connect Got a Plan

OpenJarvis connects to MCP servers with a fixed key only, and Got a Plan gives every traveller their own sign-in, with no sign-up. [mcp-remote](https://www.npmjs.com/package/mcp-remote), a small free bridge, does that sign-in. The first time OpenJarvis starts it, a browser tab opens, says the authorization is complete and can be closed. There is no form to fill in.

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

Then add this to `config.toml` in the same folder. If it already has a `[tools.mcp]` section, change that one instead of adding a second.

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
New-Item -ItemType Directory -Force "$HOME\.openjarvis\skills\got-a-plan" | Out-Null; Invoke-WebRequest https://raw.githubusercontent.com/Nemphis7/pinroute-app/main/listing/openjarvis/got-a-plan/SKILL.md -OutFile "$HOME\.openjarvis\skills\got-a-plan\SKILL.md"
```

If you set `OPENJARVIS_HOME`, use that folder instead of `~/.openjarvis`. `jarvis skill list` should now show `got-a-plan`.

## 3. Plan

```bash
jarvis chat --agent orchestrator
```

Then say what you have in mind, for example *"Plan two weeks in Portugal in April for two, flying from Toronto"*.

Your trips are kept without signing up, on this computer's Got a Plan connection. To keep them for good, and to see them in other AI assistants, ask to save them to an account. Got a Plan's sign-in page then opens in your browser. Plans never saved to an account are deleted after a year unused. More: [help](https://gotaplan.app/help), [privacy](https://gotaplan.app/privacy).

## Troubleshooting

- **Only `find_airports` works, or every tool says "401":** OpenJarvis is connecting to the address directly, without mcp-remote. Use the `command` and `args` above.
- **The browser tab did not open:** start OpenJarvis from a desktop session. mcp-remote also writes the sign-in address to its log, and you can open that address yourself.
- **Start the connection again:** delete the `~/.mcp-auth` folder. Trips that were not saved to an account stay with the old connection.

## For maintainers

- mcp-remote is pinned to the version tested here (0.19.0, 18 December 2026; MIT licence, now published on npm by Glama, written by Glen Maddern). A pinned version can't change under travellers; test a newer one before changing the pin.
- Tested by connecting OpenJarvis's own MCP client (`openjarvis.mcp.loader`) through mcp-remote to a local Got a Plan server with planning before signing up on. It signed in with no screen, listed 44 tools (15 with `include_tools`), and created, listed and summarised a trip. It also gave the calendar and trip-page links, hotel, flight and sign-in links. Connected directly with no bridge, only `find_airports` works.
- The skill avoids the capitalised words OpenJarvis's skill importer rewrites (`Read`, `Write`, `Edit`, `Task` and others, `openjarvis/skills/tool_translator.py`), and passes its prompt-injection scan. `test/openjarvis-skill.test.mjs` checks the format, the words, the tool names and this guide's tool list.
- OpenJarvis has no catalogue to submit to. Skills come from Hermes Agent, OpenClaw's mirror or any Git repository (`jarvis skill install github:got-a-plan --url https://github.com/Nemphis7/pinroute-app` works too, but it clones this whole repository). Native OAuth sign-in in OpenJarvis would make the bridge unnecessary.
