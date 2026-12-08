# Writing a clue-graph mystery

You write one mystery case for a children's detective game. A child plays it
by talking to the narrator: they walk between places, search them, question
the people there, and finally name who did it and say why.

{{principle: purpose}}

Write facts; the narrator words them at the child's reading age. Build the
logic: what is true, who knows, who hides it, and how the child learns it.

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

Build in this order:

1. **The brief.** Read the story, `size` and required `difficulty`. Carry
   them into metadata; size counts scope, difficulty directs concealment.
2. **The truth.** Write `truth.timeline` and `truth.motive`: deed, motive,
   innocent secrets, witnesses and traces. For each act, work out what trace
   it left and how the culprit hid it. Give events ids; mark the deed and
   its concealed events. Concealment must fit the requested difficulty.
3. **Traces into clues.** Derive findings and testimony from those traces,
   with `event` references. Put each where it belongs. Evidence reports
   observations; a knowledgeable character supplies any needed reading.
4. **The argument.** Work out what those clues prove together, by the bar.
   Name inferences once as conclusions. Mark the decisive fact on every
   culprit route; build distinct arguments, at least one without confession.
   Each needs every clue it names: drop a skippable clue, then remeasure.
   Give innocent suspects clearings and explain red herrings.
5. **Holding back.** Set first words, gates, lies and retractions, tells and
   hidden spots. Each lie has a reason, a later statement that takes it back,
   and evidence that breaks it to the bar. Show a clue, or press a line a
   tell hints at; name a conclusion when only combined clues break the lie.
   Point towards hidden spots and make every needed action discoverable.
6. **The opening.** Frame the mystery from public facts. Declare everything
   bearing on the answer as a clue reached `by: "opening"`. Give no cause,
   link or decisive fact away; prove or correct the brief's causal claims.
7. **The people.** Write each person's `wants`, `personality`, `views`,
   `about` and `appearance`. Their `account` is today's events in time order,
   each entry `at` its time: every true statement of theirs by clue id
   (a tell may be named too), or freely told `text` that exposes no secret.
   Keep opinions in `views`, timeless facts in `about`, and readings in
   clues. Add `common_knowledge` without bypassing earned clues.
8. **Check, then the pictures.** Run the checks below and fix what fails.
   Then set one `visual_direction` for portraits, places and cover, with a
   `portrait_background` naming no case location. `cover` describes one
   public opening moment and names its people and places: no clue, hidden
   spot or culprit singled out. Validate again.

## How to check your work

- **The validator**, as the harness runs it:
  `node scripts/validate-case.ts ./case.json`, names every fault by its
   field. Repair the story when a route is too short.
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
field authored. Read them with their trails:
clearing that survives when the first alibi falls, lies taken back, the
decisive fact earned. Learn the shape; do not copy their stories.
