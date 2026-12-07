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

Use `evaluation/config.codex.json` for generation, investigators, replay narration
and judges. Self-play selects its server narrator via `--ai-profile`.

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
files. `difficulty` prints each case's difficulty band and levers, with no
model ([`docs/clue-graph.md`](../docs/clue-graph.md#difficulty)).

**Case judges** are scored on the break library:
`evaluation/blueprint/breaks/README.md`. **`gm_*` judges** are scored on the
narration break library: `evaluation/judges/breaks/README.md`.

**Versions.** `evaluation/core/judge-versions.json` holds each judge's hashes,
version N the Nth; runs record them. Changing a judge's registry files fails
the gate until its new hash is appended; a change outside them is named in
its entry (`turnCase`), moving the hash.

## Iterating

Run only what a change touches, at `--samples 1` and fewest games; run the
task's count once, on the final tree.

## Generation

`./dev generate` creates cases; [authoring strategies and comparisons](generate/README.md).
`./dev eval judge blueprint` judges saved cases. `--install`
copies a case that passed everything into the config root's
`blueprints/clue-graph/`, never replacing files; a failed install exits 1.

**Repair.** Candidates are saved under `rounds/<n>/`. The result and
installation use the selected case. See [repair strategies](generate/README.md#repair-and-replay).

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
