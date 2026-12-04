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
| Conclusion | An all-of or any-of rule over clues and conclusions | No |

A character's clue is reached one
way (`reached.by`): `first_meeting`; `seen` (tells only), `with` one of their
statements or when a `subject` comes up; `asked` `about`, once one of
`prompted_by` (clues, or `"opening"`) is held; or `gated`, when its `gate`
opens.

A gate has up to three parts:

- `after`: the character's earlier clues that must be out first;
- `use`: clues the player shows this character, `any` or `all`;
- `line`: a line of questioning, with the tell that hints at it (`hinted_by`).

With `after` alone, it comes when asked once those are out (a confession).
With `use` and `line`, either opens it. `physical: true` cannot be bluffed:
its `use` clues must be held. A
gated statement may `takes_back` the character's earlier false statements.
Holding a clue is not [using it](ai-runtime.md).

## The case file

One JSON file, `"format": "clue-graph/2"`, maps keyed by ID; unknown fields
and formats are rejected by name. Facts, not narration, stating every name,
time, place and object. Beyond the schema:

- A spot with `revealed_by` is hidden until the clue naming it is held.
- `personality` (a range of manner) and `demeanor` (by stance) direct the
  narrator; `knows`: true facts, never clues; `does_not_know`: what they
  would not know, and why.
- `account`: their day in time order; an entry is one of their clues,
  worded only by its `fact`, or `text`. Every true statement once, tells
  optionally, lies never (`why` is the reason). Anything hidden is a clue,
  secret until out. No account, no checks.
- `wants`: `want` and `fear` today; `common_knowledge`, per case: who people
  are, how the day runs.
- `colour: true`: a clue nothing depends on.
- Optional artwork: `visual_direction`, `cover` and image IDs
  ([generation flows](blueprint-generation-flows.md)).

Older saves are refused ([conventions](backend-conventions.md)).

## Validation

`npm run validate:clue-graph -- <file>`: each fault names its field.

`node scripts/print-clue-graph-trails.mjs <file>` prints each
conclusion's routes.

References must fit: `after`, `takes_back`, `hinted_by` and `seen.with` name the same character's clues;
`points_at` and the cover name what the case holds;
`clears` names a suspect; one culprit, named by one conclusion. From the opening, adding reachable clues without bluffs, it rejects:

- a clue never reached, or an asked clue with no prompt;
- a worded gate no tell hints at;
- a false statement never taken back, or only by a clue reached first;
- a conclusion never reached, or a suspect no conclusion clears;
- a culprit with no route in the turn budget;
- a spot or plain search with two clues; a cycle of `after` links.

Story checks, for authored cases:

- a gate the character's own clues open, lines aside;
- a suspect cleared only on retracted statements;
- a culprit with fewer than two routes, or none without the confession (the
  culprit's gated true statements, never held on it), or over 256 to check;
- a clue nothing names unless marked `colour`, or a colour clue something does;
- over four clues in five free (reached holding nothing);
- a character with more first words than a greeting carries;
- a case outside its size.

A statement taken back counts as held. Routes use the game's costs
(`docs/game.md`): a conversation yields all it can reach, but one started on
the last turn only the greeting.

## Sizes

`metadata.size` holds a case to these counts
(`packages/shared/src/clue-graph-sizes.ts`); a brief's overrides travel in
`size_overrides`. No size, no checks. The first row is
exact, clues a range, the rest floors.

| | Small | Medium | Large |
|---|---|---|---|
| Turns, locations, suspects, witnesses | 8, 3, 1, 2 | 12, 4, 2, 2 | 16, 6, 3, 3 |
| Clues | 15–20 | 25–35 | 40–55 |
| Gated, false, hidden spots, routes, `knows` each | 3, 1, 0, 2, 6 | 5, 2, 1, 2, 6 | 8, 4, 2, 3, 6 |
| Without the confession: shortest route, false alibis, suspects always cleared | 3, 0, 0 | 4, 1, 0 | 5, 1, 1 |

The shortest counts its rule's clues. A false alibi clears someone else and
is false; such a route draws on it or its retraction.

## In play

Starting saves `game_sessions.clue_graph_snapshot`, played on resume and turns without story checks. Each turn that counts saves its event in
`payload.clue_graph`; all else derives from it.

- **Talk** (`graph_talk`): the narrator gets `talkState`, `knows`,
  `does_not_know` and first-meeting appearance, and reports what the line `opened` and
  `answered`. A report not offered fails the turn, unsaved; one already held,
  or a tell seen with what came out, is dropped; gibberish records nothing.
- **Search** (`graph_search`) gives one clue. The engine names the spot from
  the words, else the narrator picks a visible spot's clue, the room's, or
  none. Until a hidden spot shows, words fitting it best find nothing, and
  the narrator never hears of it.
- **Notebook lines**, one per clue a turn brings out, are saved in the event's
  `notebook`; a missing, extra, blank or repeated line fails the turn, one for
  a held clue is dropped. Every reader uses it.
- **Notebook**: every held clue, with kind and whether taken back, then the
  leads: someone unmet, someone with more to give, a hidden spot newly shown,
  each new on its turn. No conclusion, truth, rule or gate wording reaches
  the browser; a farewell sees only found clues.

## Accusation

A [conversation](game.md#the-accusation): `graph_accusation` reports who a
line names and the held clues it cites; the engine decides on the last name,
every citation. Naming the culprit wins with the confession held, or its conclusion
holding on live clues, one cited.

An unproven round saves `accuse_failed`, `spent`, `reply_kind`: `clarify`
judges nothing, else `flaw`, `alternative`, `missing`.
`graph_accusation_round` gets only citations and reply material: held clearing
clues, or retracted statements with speaker (flaw first); people a cited
culprit route must still clear (not accused or culprit), with a lead; else a
missing fact type, lead.
Missing types follow the nearest non-confession culprit route, never its facts;
leads avoid the culprit. Won endings
(`graph_ending`) explain, `graph_case_question` answers; losses, nothing.

## The narrator's judgement

A character answers from their own life. Talk and search may invent harmless
lore, contradicting nothing and adding only manner to people or things the case
names; other scenes, only scenery and manner. Earlier narration stays. Who, when
and where are never invented, nor "I didn't see" unless true. A clue that
comes out is told whole in narration and notebook.

Talk is generous on wording, strict on deeds. Cases:
`evaluation/runtime/cases/clue-graph/` ([grading](../evaluation/runtime/README.md)).
