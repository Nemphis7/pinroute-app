# Pinroute

See README.md for what Pinroute is, its tools and how it is hosted.

## Design and UI work

Any change to the planner's interface (`ui/`), including the weekly design suggestions and the daily improvement
tasks, follows the **apple-design** skill in `.claude/skills/apple-design/SKILL.md`. Read it before designing or
reviewing UI. In short:

- A press answers on pointer-down; nothing on the input path waits.
- Anything dragged tracks the finger 1:1, can be caught mid-flight, and hands its release speed to a spring
  (`ui/motion.js`). Flicks are projected to where they are going.
- Springs settle without overshoot by default; a little bounce only after a flick.
- Enter and leave along the same path; sheets and menus come from what opened them.
- Every motion has a `prefers-reduced-motion` stand-in (a fade or nothing), and glass turns solid under
  `prefers-reduced-transparency`.
- Tracking tightens as type grows; build hierarchy with weight, size and leading together.

Check UI changes at phone width (390 px) and on a computer, in light and dark, and run `npm test` before a pull request.
