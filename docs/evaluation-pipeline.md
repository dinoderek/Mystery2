# Evaluation

Four harnesses judge the game's AI, sharing one core, `evaluation/core/`:
model runner, config, judge registry, result format and exit-code rule. The
table names each runbook.

| Harness | Subject | Question | Runbook |
|---|---|---|---|
| Blueprint | A clue-graph case | Is this a good, fair, solvable mystery? | `evaluation/README.md` |
| Trace | A played session | Did the narrator play it faithfully? | `evaluation/trace/README.md` |
| Runtime | One interaction, fixed history | How does a model narrate this exact turn? | `evaluation/runtime/README.md` |
| Playtest | Nothing — it plays | What happens when an AI plays whole games? | `evaluation/playtest/README.md` |

How they connect:

- **Trace** extracts a played game, read-only, and rebuilds what the narrator
  saw with the runtime's own context builders.
- **Runtime** fixes one interaction's state and history, so the input is the
  same across runs and models, and grades the narration. A failure found in
  play can be frozen into a runtime case and re-judged on another model.
- **The `gm_*` judges** belong to neither: they read a subject projection
  (`evaluation/judges/README.md`).
- **Playtest** produces sessions, not grades: an AI investigator plays the
  real server. `--judge` hands the games to trace.

Trace, runtime and playtest load clue-graph cases only; a case of any other format is refused by name.

Played-game readers skip `no_turn_line` and `age_change` events (`playedEvents`, `evaluation/lib/game-events.ts`).

## Why the blueprint pipeline is shaped this way

The blueprint pipeline catches authoring failures before play and changes
cheaply: a new judge is files and a registry entry. Every model call is a
subprocess, with no LLM SDK. Judges run in parallel; an aborted run still
writes its result.

- **A narrow judge judges better** than one all-in-one prompt.
- **What code can check, code checks.** LLM judgement drifts. The case check
  is `validateClueGraph`; judges keep the qualitative questions.

One judge per dimension buys isolation, targeted retries and re-running only
the changed judge (`evaluation/README.md`).

## Stages

`./dev eval judge blueprint` (`evaluation/blueprint/`) loads the case, then
runs:

1. **The case check**, `clue_graph_valid`. A failing check still lets the
   judges run.
2. **Judges**, in parallel, each one model call.

`./dev generate` makes the case first, then runs the same stages. A result is
`skipped` if nothing ran, `error` if a judge failed after retries, `fail` if
any verdict failed, else `pass`.

## Clue-graph cases

A clue-graph case (`docs/clue-graph.md`) is judged with no brief. Its check,
`clue_graph_valid`, is `validateClueGraph`, and under `./dev generate` also its
fit to the brief. The [story principles](../packages/shared/prompts/principles.md)
give each question one owner, code or a judge; the generator gets them all,
each judge the purpose and its own. The judges, `cg_free_surface`,
`cg_truth_agreement`, `cg_character_knowledge`, `cg_character_grounding`,
`cg_soundness` and `cg_step_sense`, fail on a major finding and are told what
the validator checks. Soundness also gets the culprit's routes; each clue it
calls skippable goes to the game's accusation judge without it, and stays
major only if that rules proven. Step sense reads the player's view
(`evaluation/blueprint/player-view.ts`): what is held when, and what leads to
each step. A judge is trusted while it catches every known fault in its break
library (`evaluation/blueprint/breaks/`; `gm_*` judges:
`evaluation/judges/breaks/`) and passes the clean controls; a fault found in
play joins it. `judge breaks --judge-as <id>` scores any judge on its library.

## Workspaces

Generation and judging each run an agent in a one-shot **workspace**: its
inputs, reference docs, a validator it must pass, and an output path, all
recorded. The generator's is described in
`evaluation/generator-harness/template/README.md`, the judge's in
`evaluation/judge-harness/template/README.md`. Their prompts take shared
fragments as read (`packages/shared/src/prompt-assembly.ts`).

## Judges

`evaluation/core/registry.ts` lists every check and judge once, with the subject
kind each applies to (`blueprint`, `game`, `turn`).

A case judge is two files and a registry entry. The brief,
`evaluation/dimensions/<id>.md` (underscores become hyphens), asks its
questions. The Zod schema, `<id>.schema.ts`, is appended as JSON Schema and
validates the answer; it wins over the brief. The entry gives the verdict
rule, `idChecks` (the case ids the answer may cite).

## Deliberately not done yet

- Several blueprints per brief.
- [Run history](../evaluation/perf/README.md) beyond the run directories.
- Further judges (clue economy, red herrings, tone).
- Measuring how long a case takes to solve in play.
