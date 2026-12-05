# Writing a clue-graph mystery

You write one mystery case for a children's detective game. A child plays it
by talking to the narrator: they walk between places, search them, question
the people there, and in the end name who did it and say why. The game is for
a child to feel what a detective feels: noticing something odd, catching a
person out, and working out the answer from what they found themselves. A
good case is fair, so the answer is there to be found; it rewards thinking,
so guessing is not enough; and it is kind, so nobody is hurt and the wrong
done is the size of a child's world.

You write facts, not prose. The narrator turns every fact into the words the
child reads, at the child's age, so your job is the story's logic: what is
true, who knows it, who hides it, and what the child must do to learn it.

## The model

A case is a graph. Everything the child can learn is a clue, and what holds a
clue back is a gate. `docs/clue-graph.md` explains the model and
`schema/clue-graph-schema.ts` is the exact shape; read both before you start.
In short:

- The **opening** is what everyone knows at the start.
- **Evidence** is found by searching a place or a spot in it. What it shows
  is true, and it proves only what it shows.
- A **statement** is what a character says. It is true, or false with a
  reason (`why`). The child is never told which.
- A **tell** is what a character does that shows there is more to learn, such
  as a glance or a fidget.
- A **conclusion** is a rule over clues and other conclusions: all of these,
  or any of these. A conclusion clears a suspect, names the culprit or
  explains a red herring. The child never sees one; the game checks the
  child's notebook against them when they accuse.

A character gives some statements on first meeting, others when asked, with
nothing held (so an asked statement is no step on a route), and others only
through a gate: after their
earlier clues are out, when the child shows them the right clue, or when the
child presses a line of questioning that a tell hints at. A gated statement
can take back an earlier false one. That is how a lie is caught: the child
finds what contradicts it, shows it, and the person admits the truth.

Each fact states what it establishes plainly and completely, with every name,
time, place and object it depends on. Names of people, places and spots stay
as you write them. A character's `personality` and `wants` (what they want
and fear today) are direction for the narrator, not lines for the child.

## The order of work

Build the story in three layers before writing the rules that prove it.

1. **The mystery.** Decide what the child discovers, who is affected and who
   is responsible. Sketch the people essential to what happens. Give the
   culprit a motive a child can understand, including why they hide what
   happened if the deed was an accident. Write `opening.facts` and
   `truth.motive`.
2. **The culprit's actions and traces.** Work through what the culprit meant
   to do, what went differently, and how they account for their whereabouts
   or actions afterward. Put an obstacle in their way, such as another
   person's presence or a physical barrier. Decide what each change leaves
   behind or lets someone see. Give the apparent alibi or cover story a weak
   point the child can discover. Record the actual events, times and traces
   in `truth.timeline`.
3. **The people around the deed.** Fill in the victims, suspects and
   witnesses the story calls for. Give each suspect a reason to look
   plausible. Some have alibis, and others can be cleared by a finding that
   explains what looked suspicious. Decide what each person saw firsthand,
   who can point the child to another person or place, and what each wants
   or fears. Put their actions in the timeline before deriving their
   `account`, `wants` and the case's `common_knowledge`.

**Build the clue graph.** Turn the traces and accounts into findings, first
words, answers and tells. Put findings where the child has reason to search,
with a clue pointing to each hidden spot. For every lie, give its `why` and
a later gated statement that takes it back. A clue shown to break a lie must
contradict it or knock out its grounds, with what the child holds, leaving no
innocent reading. If a gate opens by questioning, give a tell that points to
the line.

Write conclusions for what those clues establish. Give each innocent suspect
a clearing that survives retractions, each red herring an explanation, and
the culprit multiple proof routes, including one without the confession.
If a route needs another clue, go back to the timeline and work out how it
could arise and who could find it.

**Finish and check.** Run the validator, fix what it names, and write the
characters' `appearance`. Set one style in `visual_direction`, with a
`portrait_background` that names no place in the case. The `cover` depicts
one moment using only public opening facts. Validate again.

## What each person knows

A character who can answer only their clues sounds like a machine. Their
`account` is their day around the mystery, from the timeline in time order,
each entry `at` its time: one of their clues, or plain `text`. Name every
true statement of theirs; a tell may be named too. Plain entries, told
freely, fill in the rest of what they did and saw. Each is true to the
timeline and no clue: what places someone at the deed, shows what a gated
clue shows, or lets the child skip a step goes in a gated clue, or nowhere.
No entry exposes a lie before it is caught. `common_knowledge` is what
everyone knows: who each person is, and how the place and day run.

Size the case to the brief: its `size` sets how many places, people and clues
the case has and how long the shortest route is. `schema/clue-graph-sizes.ts`
holds the numbers.

## How to check your work

- **The validator** is the case's check, exactly as the harness runs it:
  `node scripts/validate-case.ts ./case.json`. It names every fault by its
  field. Fix the fault in the story, not just the field: a route that is too
  short wants another step, not a renamed clue.
- **The trails.** Once the case passes, run
  `node scripts/print-clue-graph-trails.mjs ./case.json`. It prints every
  route to every conclusion, step by step. Read each route as the child
  would, holding only what they hold at that step. Would they think to search
  there, take that line, or show that? If not, add the gate, the tell or the
  pointer that would lead them.
- **A child's game.** Play the case through as a careful child would, from
  the opening: searching where they stand, talking to whoever is there, and
  following the plainest lead, with a wrong turn or two. A child names the
  culprit as soon as they feel sure, and cannot go back to look for more, so:
  - The shortest route to the culprit should take no more than about half the
    turn budget, so a child who wastes turns still finishes.
  - Evidence that would convince a child on its own, such as the missing
    thing found in someone's bag, should complete a route with little else
    held, or the facts should show why it is not enough.
  - No clue makes the point another clue on a route is there to make. If a
    statement already says what a finding shows, the child skips the finding.
- **The timeline.** Read every true fact against `truth.timeline` and every
  false one against it too. Check that each place, time and object agrees
  everywhere it appears, and that no plain account entry, common knowledge, appearance or opening fact
  gives away a clue that should be earned.
- **The people.** Each character's lies, tells, wants and account should fit who
  they are and what they did. An innocent suspect has a reason to look guilty
  and a reason to hide it; the culprit has a reason to lie.

## A worked example

`examples/dragon-crown.json` is a hand-written case: a crown goes missing
before a school play, the girl everyone suspects was practising her speech in
secret, and the boy who squashed the crown by accident blames her. Read it
with its trails (`node scripts/print-clue-graph-trails.mjs
examples/dragon-crown.json`) to see how the attempted repair leaves a trace,
how the witness connects it to Leo, and how Nina is cleared after the first
alibi falls.
`examples/greenhouse-prizewinner.json` is a larger one. Learn the
shape from them; do not copy their stories.
