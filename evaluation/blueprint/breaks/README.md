# The break library

Known faults the clue-graph judges must keep catching. Each `<id>.json` sets a
fault into a real case in `blueprints/clue-graph/`; its shape is
`BreakEntrySchema` in `evaluation/blueprint/breaks.ts`.

## Running it

`./dev eval judge breaks` judges each entry's broken copy with the entry's
judge, which must fail it with a major finding naming one of its `cites`. Each
of those judges must also pass the clean cases it has entries for.
`--samples <n>` (default 1) judges every subject n times: an entry must be
caught, and a clean case passed, in every sample, and the summary gives each
entry's catch rate (caught k of n) and a false-alarm table for the clean cases.
`--entries` and `--judges` narrow a run; `--parallelism <n>` judges several
subjects at once. Exit 2 means a miss or a false alarm, 1 a run that broke; the
run records a `breaks` perf loop with its `samples`.
`node evaluation/blueprint/breaks.ts <entry> <out>` writes one copy.

`--library blueprint` selects this library; without it, narration breaks run too.

## When

- After changing a judge's brief or schema, the judge system prompt or the
  judge model, and when adding an entry.
- A judge version is appended to `judge-versions.json` only after a green run,
  and the PR names the run.

## Keeping it true

- A fault found in play becomes an entry. A change only replaces a value that
  is there; to add a key, replace its parent.
- `npm test` checks every entry still applies: each `was` is what its case
  holds there, the copy is a valid case, its `cites` exist, and every case
  judge has an entry. Editing a case where an entry breaks it fails the gate,
  naming the entry: update the entry, or delete it.
- A missed entry is kept as a `known_miss` with its reason, or deleted. A
  `known_miss: "<why>"` entry is neither caught nor failed, and the exit code
  ignores it; caught in every sample, the summary says "now caught: remove
  known_miss".
- An entry may carry `fault`, one id from `FAULT_IDS` in `breaks.ts`: the kind
  of fault it sets.
