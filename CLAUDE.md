# Pinroute

See README.md for what Pinroute is, its tools and how it is hosted.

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
