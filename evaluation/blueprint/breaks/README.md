# The break library

Known faults the clue-graph judges must keep catching. Each `<id>.json` sets a
fault into a real case in `blueprints/clue-graph/`; its shape is
`BreakEntrySchema` in `evaluation/blueprint/breaks.ts`.

## Running it

`./dev eval judge breaks` judges each entry's broken copy with the entry's
judge, which must fail it with a major finding naming one of its `cites`. Each
of those judges must also pass the clean cases it has entries for.
`--samples <n>` (default 1) judges every subject n times: an entry must be
caught, a clean case passed, in every sample; the summary gives each entry's
catch rate (caught k of n) and the clean cases' false alarms. `--entries`,
`--judges` and `--parallelism <n>` narrow or speed a run.
`--judge-as <id>` has one judge, battery or candidate, stand in for every
entry's judge on the library it fits; known misses then count. Each run
ends with every judge's calls, time and cost. Exit 2 means a miss or a
false alarm, 1 a run that broke; the run records a `breaks` perf loop with its
`samples`.
`node evaluation/blueprint/breaks.ts <entry> <out>` writes one copy.

`--library blueprint` selects this library; else narration too.

## When

- After changing a judge's brief, schema, system prompt or model, or adding an
  entry.
- A judge version is appended to `judge-versions.json` after a green run,
  which the PR names.

## Keeping it true

- A fault found in play becomes an entry. A change only replaces a value; to add a
  key, replace its parent.
- `npm test` checks every entry still applies: each `was` is what its case
  holds there, the copy is a valid case, its `cites` exist, every case but
  `mock-case` has an entry for each case judge, and every entry names its
  `fault`. Editing a case where an entry breaks it fails the gate, naming it:
  update the entry, or delete it.
- A missed entry is kept as a `known_miss` with its reason, or deleted. A
  `known_miss: "<why>"` entry never fails a run; caught in every sample (not
  under `--judge-as`), the summary says "now caught: remove known_miss"; an entry caught
  in some runs and missed in others stays one.

## Fault types

`fault` is one of `FAULT_IDS` in `breaks.ts`, each set in two cases or more,
by main judge:

- cg_truth_agreement: `undated-evidence`, evidence with no sign of when;
  `gate-off-the-lie`, a gate opened by a clue not bearing on the lie;
  `true-statement-off-timeline`, a true statement the timeline contradicts.
- cg_soundness: `innocent-explanation-open`, never ruled out;
  `said-not-shown-conclusion`, drawn from a claim said, not shown.
- cg_step_sense: `narrow-trigger`, too narrow for the natural question;
  `unled-question`, nothing leads the player to it.
- cg_character_knowledge: `knows-leaks-held-back`, a `knows` fact leaks a
  held-back statement; `thin-character`, too thin to talk.
- cg_character_grounding: `persona-contradicts-facts`, personality or look
  contradicts the facts.
