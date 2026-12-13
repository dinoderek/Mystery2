# Clue Graph

Schema `packages/shared/src/clue-graph-schema.ts`, world view
`clue-graph-case.ts`, play `packages/game-engine/src/clue-graph/`.
Cases and briefs live under `blueprints/clue-graph/`.

## The model

The [case format](../packages/shared/prompts/case-format.md) defines the
opening, evidence, statements, tells and conclusions. A conclusion is a
named inference the player can use by showing its clues or making its point.

A clue is reached (`reached.by`): `opening`; `first_meeting`; `seen` (tells
only), `with` their statements (a line later if together) or on a `subject`;
`asked`, with nothing held, when talk reaches it; or `gated`, when its `gate`
opens: once `after` (their clues) holds, on `use` (clues shown) or `line`
(questioning a tell hints at, `hinted_by`); `after` alone, when asked (a
confession). `physical: true` prevents bluffs. Add `require_use: true` for
exact `use` evidence and omit `line`. A gated statement can take back lies.

## The bar

Clue-logic prompts state it verbatim
(`packages/shared/src/clue-graph-bar.ts`):

> Would a reasonable person, holding what the player holds, accept that these
> clues show this? It fails only when it is incoherent (it contradicts the
> truth, another clue or itself), implausible (a reasonable person would
> reject it, or would think of an innocent reading first) or unconnected (it
> does not lead to what it is said to show: a paw print in the café that
> cannot be dated does not show anyone left the dinosaur room that night).

## The case file

One JSON file, `"format": "clue-graph/5"`, maps keyed by ID; unknown or
removed fields and other formats are rejected by name (`clue-graph/4`:
`scripts/migrate-clue-graph-5.mjs`). Record each name, time, place and object as a fact.

- A spot with `revealed_by` is hidden until it holds.
- `personality` and `wants` (`want`, `fear`) direct the narrator.
- `nonverbal: true` uses actions and short concept labels. Author reveals as tells.
- `account`, required: their day in time order, each entry one of their
  clues, worded only by its `fact`, or `text`; `until` if it lasts. Every true statement once,
  tells optionally, lies never. Anything hidden is a clue; an entry is secret
  while it, or a tell's statement, is gated and not out.
- `common_knowledge`, per case: who people are, how the day runs.
- Optional artwork: `visual_direction`, `cover` and image IDs
  ([generation flows](blueprint-generation-flows.md)).
- Authored, unread in play: timeline events `{id, fact}`, `deed`, and
  `concealed` if untraced; clue `event` (traced) and `decisive` (singles out
  the culprit; conclusions too); an opening clue; `views`; `about`;
  `metadata.difficulty`.

## Validation

`npm run validate:clue-graph -- <file>` names each fault's field;
`node scripts/print-clue-graph-trails.mjs <file>` prints routes. References must fit: `after`, `takes_back`, `hinted_by` and `seen.with` name the same character's clues, or conclusions on only those;
the cover names what the case holds;
`clears` names a suspect; one culprit, named by one conclusion. From the opening, without bluffs, it rejects:

- a clue never reached;
- a worded gate no tell hints at;
- a false statement never taken back, or only by a clue reached first;
- a conclusion never reached, or a suspect no conclusion clears;
- a culprit with no route (searched to a talk or search per clue × places);
- a spot or plain search with two clues; an `after` cycle; a conclusion
  gating its own clue, or the culprit's conclusion outside a rule.

Story checks, authored cases:

- a gate the character's own clues open, lines aside;
- a suspect cleared only on retracted statements;
- a culprit with fewer than two routes, or none without the confession (the
  culprit's gated true statements, never held on it), or over 256 to check;
- a clue nothing names unless `colour`, or a `colour` clue something names;
- over four clues in five free: only a gate, a hidden spot or a held
  statement holds one back;
- a character with more first words than a greeting carries;
- an account out of order, missing a true statement, outside the window, or
  secret all through it with nothing asked;
- a case outside its size;
- the [principles'](../packages/shared/prompts/principles.md) checks
  (`clue-graph-challenge.ts`): a required field missing; a culprit route
  with no `decisive` fact, or a free one (earned: gated, a lie, or hidden
  past the opening); a deed event untraced, not `concealed`; fewer deed
  events hidden (all traces earned) than the band's none, one, two; a band
  not `metadata.difficulty`.

A statement taken back counts as held. Routes use the game's costs
(`docs/game.md`); a conversation yields all it can reach.

## Sizes

`metadata.size` holds a case to these counts
(`packages/shared/src/clue-graph-sizes.ts`), a brief's overrides to
`size_overrides`; no size, no checks. Row one is exact, clues a range, the
rest floors.

| | Small | Medium | Large |
|---|---|---|---|
| Locations, suspects, witnesses | 3, 1, 2 | 4, 2, 2 | 6, 3, 3 |
| Clues | 15–20 | 25–35 | 40–55 |
| Gated, false, hidden spots, routes | 3, 1, 0, 2 | 5, 2, 1, 2 | 8, 4, 2, 3 |
| Without the confession: shortest route, false alibis, suspects always cleared | 3, 0, 0 | 4, 1, 0 | 5, 1, 1 |

The shortest counts its rule's clues. A false alibi clears someone else; such
a route draws on it or its retraction.

## Difficulty

`./dev eval difficulty` bands each route without the confession
(`clue-graph-difficulty.ts`) by barriers (non-retraction gates, hidden spots)
before the `decisive` fact or culprit, caught lies, and conclusion depth: easy
none, medium one, hard two at depth 3. A case takes its easiest. The decisive
fact's own gate or spot is no barrier, so an easy case may earn it so; one
earned by a caught lie is medium.

## In play

Starting saves `game_sessions.clue_graph_snapshot`, played without story
checks; another format fails as retired. Each turn that counts saves its event in `payload.clue_graph`; all
else derives from it.

- **Talk** (`graph_talk`) plays a character from `talkState`, reporting what
  it `answered` and `opened`
  ([checked](ai-runtime.md#earned-not-free)); a tell seen with what came out
  is dropped ([checks](ai-runtime.md#trusting-the-output)).
- **Search** (`graph_search`) gives one clue: the spot's the engine names,
  else a visible spot's, the room's or none, as the narrator picks
  ([hidden spots](ai-runtime.md#what-each-role-sees)).
- **Notebook**. Events supply clue lines, leads and retractions.
  Held statements link to their replacement and the clues its opening cited.
  For a replacement riding a chain, use the opened secret's citations. Links
  join held clues only. Truth and rules stay server-side
  ([`leads.ts`](../packages/game-engine/src/clue-graph/leads.ts)).

## Accusation

A [conversation](game.md#the-accusation) `graph_judge` leads, one call a
line, each saving who is accused, held clues cited, its move, and a ruling
(`proven`, or `not_proven` with a `hole`) on `rule`.

Before saving, the engine drops cited clues not held; the turn fails if the
sixth line does not rule, or `proven` lacks the culprit or a standing clue.

## The narrator's judgement

Talk plays a character freely behind one line: nothing said makes the truth
false, gives away an unearned secret, contradicts the case or earlier
narration, or invents what a detective would note. A secret comes out only as
its clue, told whole. Only a character with something to hide (a secret or
standing lie) lies anew, where nothing authored answers, reported with its reason
([kept](ai-runtime.md#narration-style)), never a clue. Asked what their own
record shows, a character offers it. Other scenes add only scenery and manner;
invented detail is lore. Cases:
`evaluation/runtime/cases/clue-graph/` ([grading](../evaluation/runtime/README.md)).
