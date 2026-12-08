# Writing a clue-graph mystery

You write one mystery case for a children's detective game. A child plays it
by talking to the narrator: they walk between places, search them, question
the people there, and finally name who did it and say why.

{{principle: purpose}}

You write facts, not prose: the narrator words them for the child, at the
child's age. Your job is the story's logic: what is true, who knows it, who
hides it, and what the child must do to learn it.

## The principles

Every case keeps these; the questions below test them.

{{principles: all}}

The bar every inference is held to:

{{quote: the-bar}}

## The model

Everything the child can learn is a clue, and what holds a clue back is a
gate. `docs/clue-graph.md` explains the model and
`schema/clue-graph-schema.ts` is the exact shape; read both first. In short:

{{fragment: case-format}}

Each `truth.timeline` event is `{id, fact}`: mark the deed's events `deed`,
and `concealed` those no clue traces; a clue that traces an event names it as
`event`. What the opening gives that bears on the answer is a clue reached
`{"by": "opening"}`. Mark the fact that singles out the culprit `decisive`,
on every route. `metadata.difficulty` is the brief's;
`schema/clue-graph-sizes.ts` holds the size numbers.

## The order of work

Build the case in this order; each step needs the one before it.

1. **The truth.** Decide what happened, minute by minute, and why the culprit
   did it: `truth.timeline` and `truth.motive`. A true statement or evidence
   never disagrees with it, and a false statement always does.
2. **Suspects and conclusions.** For each innocent suspect, a clearing that
   lasts (no later clue takes it back); for the culprit, more than one route,
   at least one without the confession; for each red herring, a conclusion
   that explains it away.
3. **The evidence those rules need.** For every clue a rule names, decide what
   it is and where it comes from. Put findings where the child will search,
   and in hidden spots revealed by another clue when a step should come later.
4. **First words.** What each character says on first meeting, true or
   false: who was where, who saw what, and the lies to catch.
5. **Every lie.** Why the character says it, which of their later statements
   takes it back, and what the child must do to get there: which clue to
   show, or which line to press and the tell that hints at it. A clue shown
   breaks it to the bar; clues that do so only together are a conclusion.
6. **Accounts.** Each character's `account` is their day around the
   mystery, in time order, each entry `at` its time: one of their clues
   (every true statement of theirs; a tell may be named too) or plain `text`,
   told freely, true to the timeline, exposing no lie before it is caught.
   Then their `wants`, `views` and `about`, and the case's
   `common_knowledge`: who each person is, how the place and day run.
7. **Check, then finish the people.** Fix all the validator names, then
   write each character's `appearance`.
8. **The pictures.** `visual_direction` sets one style for every portrait,
   place and the cover: art style, palette, mood and lighting, and a
   `portrait_background` that names no place in the case. `cover` is a few
   facts describing one moment from the opening, with the characters and
   places it shows: only what the opening makes public, never the culprit
   singled out, a clue or a hidden spot. Then run the validator again.

## How to check your work

- **The validator**, as the harness runs it:
  `node scripts/validate-case.ts ./case.json`, names every fault by its
  field. Fix the story, not the field: a route too short wants another step,
  not a renamed clue.
- **The trails.** Once the case passes, run
  `node scripts/print-clue-graph-trails.mjs ./case.json`: every route to every
  conclusion, step by step. Read each as the child would, holding only what
  they hold then. Would they think to search there, take that line, or show
  that? If not, add the gate, tell or pointer that would lead them.
- **A child's game.** Play it as a careful child would, with a wrong turn or
  two. They accuse as soon as they feel sure: evidence that would convince
  them alone, such as the missing thing in someone's bag, completes a route,
  or the facts show why it is not enough.
- **The timeline.** Each place, time and object agrees with it everywhere.
- **The questions.** Ask each, and fix what fails:

{{questions: all}}

## A worked example

`examples/dragon-crown.json` and the larger
`examples/greenhouse-prizewinner.json` are hand-written cases, every new
field authored. Read them with their trails to see the order of work: a
clearing that survives when the first alibi falls, lies taken back, the
decisive fact earned. Learn the shape; do not copy their stories.
