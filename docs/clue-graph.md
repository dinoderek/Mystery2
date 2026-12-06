# Clue Graph

The one case format. Checks:
`packages/shared/src/clue-graph-schema.ts`; world view (`ClueGraphWorld`):
`packages/shared/src/clue-graph-case.ts`; play:
`packages/game-engine/src/clue-graph/`; cases: `blueprints/clue-graph/`,
briefs: `blueprints/clue-graph/briefs/`.

## The model

Everything a player can learn is a clue; what holds one back is a gate.

| Node | What it is | Player sees it |
|---|---|---|
| Opening | What is public at the start | Yes |
| Evidence | A true finding in a place, proving only what it shows | Yes |
| Statement | What a character says: true, or false with why | Yes, unmarked |
| Tell | What a character does, hinting at more | Yes |
| Conclusion | A named inference: its `rule` over clues and conclusions | No |

Every condition on clues is an ID, a list (any one), `{"any": [...]}` or
`{"all": [...]}`, nested. An ID may be a conclusion, used by showing its
clues or making its point.

A character's clue is reached (`reached.by`): `first_meeting`; `seen` (tells
only), `with` their statements (a line later if together) or on a `subject`;
`asked`, with nothing held, when talk reaches it; or `gated`, when its `gate`
opens: once `after` (their clues) holds, on `use` (clues shown them) or
`line` (questioning a tell hints at, `hinted_by`); `after` alone, when asked
(a confession). `physical: true` cannot be bluffed. A gated statement may `takes_back` earlier false ones.

## The bar

Every prompt judging clue logic states it verbatim
(`packages/game-engine/src/clue-graph/bar.ts`):

> Would a reasonable person, holding what the player holds, accept that these
> clues show this? It fails only when it is incoherent (it contradicts the
> truth, another clue or itself), implausible (a reasonable person would
> reject it, or would think of an innocent reading first) or unconnected (it
> does not lead to what it is said to show: a paw print in the café that
> cannot be dated does not show anyone left the dinosaur room that night).

Mrs. Okafor's order book ("Sam to carry" the rolls at six) breaks her word
that Sam never left; wool on the glass case would not open Oscar's torch
confession; undated scrape marks do not show the door was wedged this
morning, fresh ones do. In talk, a line may corner a timid character, not a
stubborn one.

## The case file

One JSON file, `"format": "clue-graph/4"`, maps keyed by ID; unknown or
removed fields and other formats are rejected by name. Facts, not narration, stating every name,
time, place and object. Beyond the schema:

- A spot with `revealed_by` is hidden until it holds.
- `personality` and `wants` (`want`, `fear`) direct the narrator.
- `account`, required: their day in time order, each entry one of their
  clues, worded only by its `fact`, or `text`. Every true statement once,
  tells optionally, lies never. Anything hidden is a clue; an entry is secret
  while it, or a tell's statement, is gated and not out.
- `common_knowledge`, per case: who people are, how the day runs.
- Optional artwork: `visual_direction`, `cover` and image IDs
  ([generation flows](blueprint-generation-flows.md)).

## Validation

`npm run validate:clue-graph -- <file>` names each fault's field.

`node scripts/print-clue-graph-trails.mjs <file>` prints
routes.

References must fit: `after`, `takes_back`, `hinted_by` and `seen.with` name the same character's clues, or conclusions on only those;
the cover names what the case holds;
`clears` names a suspect; one culprit, named by one conclusion. From the opening, without bluffs, it rejects:

- a clue never reached;
- a worded gate no tell hints at;
- a false statement never taken back, or only by a clue reached first;
- a conclusion never reached, or a suspect no conclusion clears;
- a culprit with no route in budget;
- a spot or plain search with two clues; an `after` cycle; a conclusion
  gating its own clue, or the culprit's conclusion outside a rule.

Story checks (authored cases):

- a gate the character's own clues open, lines aside;
- a suspect cleared only on retracted statements;
- a culprit with fewer than two routes, or none without the confession (the
  culprit's gated true statements, never held on it), or over 256 to check;
- a clue nothing names unless marked `colour`, or a colour clue something does;
- over four clues in five free: only a gate, a hidden spot or a held
  statement holds one back;
- a character with more first words than a greeting carries;
- an account out of order, or missing a true statement;
- a case outside its size.

A statement taken back counts as held. Routes use the game's costs
(`docs/game.md`); a conversation yields all it can reach, one begun on the
last turn only the greeting.

## Sizes

`metadata.size` holds a case to these counts
(`packages/shared/src/clue-graph-sizes.ts`); a brief's overrides travel in
`size_overrides`. No size, no checks. The first row is
exact, clues a range, the rest floors.

| | Small | Medium | Large |
|---|---|---|---|
| Turns, locations, suspects, witnesses | 8, 3, 1, 2 | 12, 4, 2, 2 | 16, 6, 3, 3 |
| Clues | 15–20 | 25–35 | 40–55 |
| Gated, false, hidden spots, routes | 3, 1, 0, 2 | 5, 2, 1, 2 | 8, 4, 2, 3 |
| Without the confession: shortest route, false alibis, suspects always cleared | 3, 0, 0 | 4, 1, 0 | 5, 1, 1 |

The shortest counts its rule's clues. A false alibi clears someone else and
is false; such a route draws on it or its retraction.

## In play

Starting saves `game_sessions.clue_graph_snapshot`, played on resume and turns without story checks. Each turn that counts saves its event in
`payload.clue_graph`; all else derives from it.

- **Talk** (`graph_talk`) plays a character from `talkState`, reporting what
  it `answered` and `opened`
  ([checked](ai-runtime.md#earned-not-free)); a tell seen with what came out
  is dropped ([checks](ai-runtime.md#trusting-the-output)).
- **Search** (`graph_search`) gives one clue: the spot's the engine names,
  else a visible spot's, the room's or none, as the narrator picks
  ([hidden spots](ai-runtime.md#what-each-role-sees)).
- **Notebook**: each clue a turn brings out saves one line in the event's
  `notebook`, which every reader uses. It lists held clues, marked if taken
  back, then the leads, new on their turn
  ([`leads.ts`](../packages/game-engine/src/clue-graph/leads.ts)). No conclusion, truth, rule or gate
  wording reaches the browser.

## Accusation

A [conversation](game.md#the-accusation) `graph_judge` leads, one call a
line, each saved: who is accused, the held clues cited, its move (`clarify`, `probe`,
`doubt`, `rule`) and with `rule` a ruling (`proven`, or `not_proven` with its
`hole`).

Before saving, the engine drops cited clues not held; the turn fails if the
sixth line does not rule, or `proven` lacks the culprit or a standing clue.

## The narrator's judgement

Talk plays a character freely behind one line: nothing said makes the truth
false, gives away an unearned secret, contradicts the case or earlier
narration, or invents what a detective would note. A secret comes out only as
its clue, told whole. Only a character with something to hide (a secret not
out, or a lie standing) tells a new lie, reported with its reason
([kept](ai-runtime.md#narration-style)), never a clue. Asked what their own
record shows, a character offers it. Other scenes add only scenery and manner;
invented detail is lore. Cases:
`evaluation/runtime/cases/clue-graph/` ([grading](../evaluation/runtime/README.md)).
