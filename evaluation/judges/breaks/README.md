# Narration breaks

Known narration faults over whole played games. Each `<id>.json` patches a
clean trace in `games/<game>.json`, leaving the control intact. The entry schema
is `NarrationBreakEntrySchema` in `evaluation/judges/breaks.ts`.

It holds `midnight-train-ee1db378`, a played game repaired turn by turn,
whose entries restore its real faults, plus one made-up spoiler.

An entry has `id`, `game` (the fixture's file stem), a registry `gm_*` game
`judge`, `changes`, `sequences`, `what`, and optional `cites`, `known_miss`
and `fault`. Each change holds `at`, `was` and `value`; paths start with
`["events", index, ...]`. Replace existing values; to add a key, replace its
parent. Several changes may restore a pattern across turns.

## Running

`./dev eval judge breaks` runs both libraries; `--library narration|blueprint`
selects one. `--entries <a,b>` and `--judges <a,b>` narrow it;
`--samples <n>` repeats each subject (default 1), and `--parallelism <n>`
runs subjects concurrently.

The patched game is judged as `judge game` judges it, on `game-judge`.
Mechanical checks do not gate a break. A catch requires a major
finding at a listed game sequence and, when `cites` is present, a `refers_to`
matching one of those ids. Every selected judge also judges its clean game;
any major finding there is a false alarm.

Every sample must catch an entry and pass a control. Exit codes: 0 success,
2 miss or false alarm, 1 broken run. A `known_miss` is reported but never
fails; caught in every sample, it says "now caught: remove known_miss"; one
caught in some runs and missed in others stays one.

## Keeping it true

`npm test` checks clean and patched trace/case schemas, `was`, sequences and
citations. Citations may name case map ids, `opening`, event ids, explicit
id references or notebook keys in events. Prose does not supply ids.
Once a game exists, every default `gm_*` game judge needs an entry.
Failures name the stale entry. Keep misses with reasons; never tune a judge
to an entry.
