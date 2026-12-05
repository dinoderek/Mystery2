# Playtest harness

An **AI investigator** plays against the real server, saving transcripts and
[replay](#replay) scripts. Options: `./dev eval play --help`; output layout:
`evaluation/README.md`.
Only a clue-graph case ([`docs/clue-graph.md`](../../docs/clue-graph.md)) plays, by path, ID or title.

## Quick start

```bash
./dev eval play --blueprint greenhouse-prizewinner
./dev eval play --blueprint greenhouse-prizewinner --persona kid-7 --games 3
./dev eval play --replay <run>/<game>/script.json
./dev eval play --blueprint greenhouse-prizewinner --judge
./dev eval report <run>
```

Narrator and investigator both default to Haiku, the model players get.
With no narrator option the `haiku` AI from `ai.json` narrates through
OpenRouter, billed per token; when `ai.json` lacks it or its key, the logged-in
`claude` CLI narrates on `haiku`, and the run's first line says which.
`--ai-profile <name>` seeds another named `ai.json` AI; `--narrator claude` with
`--narrator-model <m>` narrates through the CLI. The investigator and judge
bindings are configured separately.
It builds on a free port against a throwaway database. `--narrator mock` checks plumbing. Open `<run>/report.html`, or read `transcript.md`.

The investigator is the `investigator` binding. Its wrapper,
`evaluation/playtest/wrappers/claude-investigator.sh`, runs the CLI isolated from
the repo with the reply schema, on `haiku`; `--model-override investigator=<model>` picks
another model. Exit 0 when every game ran and passed, 1 when a game could not be
played, 2 when a judge failed a game.

## How a turn works

- **The runner makes no choices.** Every input comes from the investigator. The
  only step the runner takes itself is the browser's: `game-enter` (the "press
  any key") after `game-start` narrates the opening.
- **The investigator sees what a player sees, and no more.** Its view comes from
  the session state the API returns to the browser, never from the blueprint. A
  clue-graph view adds leads, and taken-back and noticed marks. It shows
  accusations left and the mode.
- **The engine reads every line.** Each line is posted as typed to `game-turn`,
  which answers `turn` (played), `refused` (its hint, no turn), `view` (help or
  the notebook, no turn) or `quit`. Failed calls are retried by the web store's
  own rule (`web/src/lib/domain/store.retry.ts`).
- **No hidden memory.** Each call gets the whole view and history, so any step
  reads back from `steps.jsonl`.

A game stops when the case ends, the investigator quits or fails, three calls
fail in a row, `--max-steps` runs out, or a replay runs out of script or diverges. Its folder is written
either way, with `stop_reason` in `summary.json`. Narrator calls are capped at 90s; a slow turn fails as a turn.

## A run folder

Each game is a subject of the run, in a folder named after its game id (`game-<n>`
if it could not start). Its `result.json` holds the investigator's and narrator's model calls and,
when graded, the verdicts. Beside it are `transcript.md` (the investigator's plan
in italics), `script.json` to replay, `steps.jsonl`, `events.json`, `summary.json`
(outcome, stop reason, accusations spent, clues and costs) and `logs/`. The run also keeps the
throwaway `game.db` and every narrator call the server made.

`report.html` opens from disk: the verdicts side by side, with accusations spent
and wins on the third, then each game turn by turn, with every judge finding
beside the turn it cites and each narration's reading level. `play` writes it last; `report` rebuilds it after a hand grade.

## Replay

`--replay <script.json>` types a recorded game's inputs again, with no investigator
calls. Change something (an edited prompt, another `--narrator-model`), replay, and
read the transcripts side by side. Replaying one script with `--games 3` shows how
much the narration varies on its own.

Narration varies, so an input may no longer mean what it did. Each input is saved
with a checkpoint of the game just before it, which the replay compares with the live game. If the mode, place, talk partner or people there differ, or
the game ends with script left, the replay stops as `diverged` and records what
differed. If only the clues differ, it carries on and records the first such step
as `clue_drift`. A script without checkpoints replays with a warning and no checks.

## Grading

Off by default. With `--judge`, each game is graded as soon as it ends, while the
next ones play, by the game command (`evaluation/trace/README.md`) on a trace
extracted read-only from a database copy. That gives the
mechanical checks and the five `gm_*` judges, one Opus call each. Games are graded
one at a time, so at most five judge calls run at once. Each narrated event is then
scored by `flesch` (no model call) at its own `reading_age`, refused without
one; engine lines are not scored. Every game's profile reads at 8.

The verdicts go into the game's `result.json`, `summary.json` and transcript. A
game that cannot be graded says why there. Exit 2 means a judge failed a game:
a finding, not a broken run. Without the `game-judge` binding, `--judge`
stops before playing. An earlier game is graded by hand with `judge game
<game id> --database <run>/game.db`; then rebuild the report.

## Personas

`personas/*.md`, spliced into `prompts/investigator.md`. `detective` explores
methodically and accuses with evidence; `kid-7` types short, misspelled lines and
wanders off topic, which exercises the narrator's handling of input it cannot
understand. Add a file to add a persona.

## Safeguard refusals

Do not ask a model to report its reasoning. A field named `thinking` ("what
you are doing next and why") was refused by the API's safeguards about three turns
in eight; the same content as `plan`, a note for the log, went through 8 of 8. A
persistent refusal is retried twice by the binding, then the game stops with
`stop_reason: investigator-error`. A refused narrator fails the turn.

## Cost

Input grows each turn. CLI costs are in `summary.json`; OpenRouter narrator
usage comes from the experiment's transport ledger, since its server summary
lacks usage. Budget against that ledger.

## Tests

`tests/api/unit/playtest-*.test.ts` and `tests/api/integration/playtest*.test.ts`:
a mock game is played, replayed, graded and reported with a stub investigator and
judge, so no model is called. The investigator's CLI arguments are compared with
the snapshot (`docs/testing.md`).
