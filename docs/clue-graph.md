# Clue Graph

The one case format. Checks:
`packages/shared/src/clue-graph-schema.ts`; the world view:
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

Every condition on clues is an ID, a list (any of them), `{"any": [...]}` or
`{"all": [...]}`, nested. An ID may name a conclusion: an
inference written once, used by name (`"use": ["print_after_wipe",
"okafor_saw_blue"]`); the player uses it by showing its clues or making its
point.

A character's clue is reached (`reached.by`): `first_meeting`; `seen` (tells
only), `with` their statements (or a line later, if together) or when a
`subject` comes up; `asked`, with nothing held, when the talk reaches it; or
`gated`, when its `gate` opens:

- `after`: the character's earlier clues, out first;
- `use`: clues shown to this character;
- `line`: a line of questioning, hinted at by a tell (`hinted_by`).

With `after` alone, it comes when asked once those are out (a confession).
`use` or `line` opens it. `physical: true` cannot be bluffed. A gated statement may `takes_back` earlier false ones. [In play](#in-play) a
gate shows what plainly opens a secret.

## The case file

One JSON file, `"format": "clue-graph/4"`, maps keyed by ID; unknown or
removed fields and other formats are rejected by name. Facts, not narration,
stating every name, time, place and object. Beyond the schema:

- A spot with `revealed_by` is hidden until it holds.
- `personality` (a range of manner) and `wants`
  direct the narrator.
- `account`, required: their day in time order, each entry one of their
  clues, worded only by its `fact`, or `text`. Every true statement once,
  tells optionally, lies never. Anything hidden is a clue; an entry is secret
  while it, or a tell's statement, is gated and not out.
- `common_knowledge`: who people are, how the day runs.
- `colour: true`: a clue nothing depends on.
- Optional artwork: `visual_direction`, `cover` and image IDs
  ([generation flows](blueprint-generation-flows.md)).

## Validation

`npm run validate:clue-graph -- <file>`: each fault names its field.

`node scripts/print-clue-graph-trails.mjs <file>` prints
routes.

References must fit: `after`, `takes_back`, `hinted_by` and `seen.with` name the same character's clues, a conclusion there resting only on them;
the cover names what the case holds;
`clears` names a suspect; one culprit, named by one conclusion. From the opening, adding reachable clues without bluffs, it rejects:

- a clue never reached;
- a worded gate no tell hints at;
- a false statement never taken back, or only by a clue reached first;
- a conclusion never reached, or a suspect no conclusion clears;
- a culprit with no route in the turn budget;
- a spot or plain search with two clues; a cycle of `after` links, or a
  condition whose conclusion needs its own clue.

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
(`docs/game.md`); a last-turn talk gives only the greeting.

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

- **Talk** (`graph_talk`): the narrator gets `talkState` and
  [more](ai-runtime.md#what-each-role-sees). It reports what it `answered`,
  and each secret `opened` with the held clues `cited`
  ([checked](ai-runtime.md#earned-not-free)); one
  ahead of its `after` chain brings the chain out. A report refused or not
  offered fails the turn, unsaved; one already held, or a tell seen with what
  came out, is dropped; gibberish records nothing.
- **Search** (`graph_search`) gives one clue. The engine names the spot from
  the words, else the narrator picks a visible spot's clue, the room's, or
  none ([hidden spots](ai-runtime.md#what-each-role-sees)).
- **Notebook lines**, one per clue a turn brings out, are saved in the event's
  `notebook`; a missing, extra, blank or repeated line fails the turn, one for
  a held clue is dropped.
- **Notebook**: every held clue, with kind and whether taken back, then the
  leads: someone unmet, someone with more, a hidden spot newly shown,
  each new on its turn. No conclusion, truth, rule or gate wording reaches
  the browser.

## Accusation

A [conversation](game.md#the-accusation) `graph_judge` leads: one call a line,
reading the case, notebook, conversation and turns left.
Each line returns and saves who is accused, the held clues cited, its move (`clarify`, `probe`,
`doubt`, `rule`) and with `rule` a ruling (`proven`, `not_proven`, with the
`hole` it names).

The engine checks it before saving: cited clues not held are dropped; at the
sixth line it must rule; `proven` needs the culprit named and a standing clue
cited. Else the turn fails.
Won endings (`graph_ending`) explain, `graph_case_question` answers; losses,
nothing.

## The narrator's judgement

Talk plays a character freely behind one line: nothing said may make the
truth false, or give away an unearned secret. Nothing contradicts the case or
earlier narration; nothing a detective would note is invented; a secret comes
out only as its clue, told whole. A lie is the character's, never the
narrator's: only one with something to hide (a secret not out, or a lie
standing) tells a new one, reported with its reason
([kept](ai-runtime.md#narration-style)), never a clue. Asked what their own
record shows, a character offers it. Other scenes add only scenery and manner;
invented detail is lore. Cases:
`evaluation/runtime/cases/clue-graph/` ([grading](../evaluation/runtime/README.md)).
