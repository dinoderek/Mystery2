# Evaluation runbook

Design: `docs/evaluation-pipeline.md`. Options: `./dev eval <command> --help`.

Harness runbooks:

- played games, `judge game`: `evaluation/trace/README.md`
- one turn replayed, `judge turn`, `cases` and `baseline`: `evaluation/runtime/README.md`
- self-play, `play` and `report`: `evaluation/playtest/README.md`
- the `gm_*` judges: `evaluation/judges/README.md`
- what a run records, `--suite`/`--label` and `perf push`, `sync`, `report`, `baseline`: `evaluation/perf/README.md`
- the generator agent's workspace: `evaluation/generator-harness/template/README.md`
- the judge agent's workspace: `evaluation/judge-harness/template/README.md`

## Bindings

`--config <file>` replaces `evaluation/config.json` (gitignored) and its default
`evaluation/config.example.json`. `--model-override <binding>=<model>` changes a
binding for one run. Missing or broken bindings stop the command. Wrappers can
stream to `$EVAL_STREAM_FILE`. Turn judge schemas arrive in `$EVAL_JSON_SCHEMA_FILE`.

### Codex

Use `evaluation/config.codex.json` for the investigator, replay narrator, and
turn and game judges. Self-play selects its server narrator via `--ai-profile`.

```bash
./dev eval judge turn <case> --config evaluation/config.codex.json --narrator narrator-codex --judges gm_clue_discipline
./dev eval play --blueprint greenhouse-prizewinner --config evaluation/config.codex.json --ai-profile haiku --judge
```

## Judges

`evaluation/core/registry.ts` lists the case's check and five judges; each
judge's question is its brief, `evaluation/dimensions/<id>.md` (underscores
become hyphens). `--judges` and
`--no-judges` mark unselected judges skipped.
To iterate on a judge, run `judge blueprint` on a saved case and edit its
files.

**Case judges** are scored on the break library:
`evaluation/blueprint/breaks/README.md`. **`gm_*` judges** are scored on the
narration break library: `evaluation/judges/breaks/README.md`.

**Versions.** `evaluation/core/judge-versions.json` holds each judge's hashes,
version N the Nth; runs record them. Changing a judge's registry files fails
the gate until its new hash is appended; a change outside them is named in
its entry (`turnCase`), moving the hash.

## Iterating

While changing a judge, an entry, a prompt or a case, run only what the
change touches: its entries, judges or cases, at `--samples 1` and the fewest
games. Run the sample count the task asks for once, on the final tree; those
are the numbers a PR reports.

## Generation

`./dev generate` creates clue-graph cases from clue-graph briefs, kept even
when invalid; `./dev eval judge blueprint` judges saved ones. `--install`
copies a case that passed everything into the config root's
`blueprints/clue-graph/`, never replacing files; a failed install exits 1.

**Repair** (`docs/blueprint-generation-flows.md`): round `n` is kept in
`rounds/<n>/` and `result.json`'s `rounds[]`; the result is the last round's,
installed only if it passed everything.

## Output

Runs write under `--output-root`, else `$MYSTERYEVALS_DIR`, else `~/mysteryevals`.
`<root>/<date>/<time>-<command>/` holds `run.json`, `record.json` and each subject’s
inputs, prompts, workspaces, logs and `result.json` (written even on abort).
Watch calls in `logs/<step>*.stream.jsonl`.

## Exit codes

For every command, **0**: everything passed. **1**: the run broke (a bad
file or binding, `run_error` in the result, the usage limit). **2**: a check
or judge failed, or could not judge.

## Retries

A call is retried, up to its binding's `retries`, on a non-zero exit, a
timeout, stdout that is not JSON, an `extract_path` miss, or an answer failing
its schema.

At the login's usage limit nothing is retried and no judge records an error:
the run breaks, exiting 1.
