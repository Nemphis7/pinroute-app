# Pinroute

See README.md for what Pinroute is, its tools and how it is hosted.

## How work runs

Agents for this repo live in `.claude/agents/`. Routine work goes to cheaper models.

| Agent | Model | Use it for |
| --- | --- | --- |
| `planner` | Fable | A short plan before anything bigger than a small fix |
| `reviewer` | Fable | The review pass on every pull request before it merges |
| `executor` | Sonnet, low effort | Building: well-defined steps from a plan, edits, tests, README rows, copy |
| `explorer` | Haiku | Finding where something lives in the code |
| `docs-lookup` | Haiku | How something works, from the README, docs and tests |
| `ops-check` | Haiku | Read-only checks of Railway deploys and logs, and GitHub checks |
| `web-lookup` | Haiku | Facts and documentation from the web |

Only planning and the final review need the strong model. Everything else, including most of the coding, goes to the
cheaper agents; the main session keeps design decisions and tricky logic, and sends searches and lookups out.

1. **Plan first.** For anything bigger than a small fix (one file, obvious change), run the `planner` agent, or
   write an equally short plan yourself, before building. Post the plan in the thread.
2. **Build.** Keep design decisions and tricky logic in the main session; hand the building to `executor` and
   searches and lookups to `explorer`, `docs-lookup`, `ops-check` and `web-lookup`.
3. **Test.** Run `npm test` before a pull request. Never skip, weaken or delete a test to get green.
4. **Review before merge.** Every pull request gets a separate pass by the `reviewer` agent (or the code-review skill
   if the agent is missing). Fix its blockers and anything it says should be fixed, re-run the affected tests, then
   merge.
5. **Merge.** Once tests pass and the review is clean, merge to `main` without waiting for Constantin; he reviews
   after. A merge to `main` deploys to Railway. Other threads work in the repo at the same time, so bring the latest
   `main` into the branch before merging.

## Design and UI work

Any change to the planner's interface (`ui/`), including the weekly design suggestions and the daily improvement
tasks, follows two skills: **apple-design** (`.claude/skills/apple-design/SKILL.md`) for anything the traveller touches, and
**ux-motion** (`.claude/skills/ux-motion/SKILL.md`) for timings, easings, origins and exits everywhere else; its "In
Pinroute" section settles where they overlap. Read both before designing or reviewing UI. In short:

- A press answers on pointer-down; nothing on the input path waits.
- Anything dragged tracks the finger 1:1, can be caught mid-flight, and hands its release speed to a spring
  (`ui/motion.js`). Flicks are projected to where they are going.
- Springs settle without overshoot by default; a little bounce only after a flick.
- Enter and leave along the same path; sheets and menus come from what opened them.
- Every motion has a `prefers-reduced-motion` stand-in (a fade or nothing), and glass turns solid under
  `prefers-reduced-transparency`.
- Press and hover 80 to 140 ms, menus about 150 ms, sheets about 300 ms; closing runs faster than opening, eased in.
- Menus grow from the button that opened them; the more often something is used, the less it moves.
- Tracking tightens as type grows; build hierarchy with weight, size and leading together.

Check UI changes at phone width (390 px) and on a computer, in light and dark, and run `npm test` before a pull request.
