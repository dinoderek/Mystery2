# Mystery authoring, comparison and repair

`./dev generate` writes a clue graph for the human detective. The game's
narrator turns case facts into prose during play.

## Choose a strategy

The default, `--strategy single-agent`, keeps the existing generator workspace
and prompt. `--strategy multi-agent-parallel` (alias `multi-agent`) runs the planners concurrently;
`--strategy multi-agent-sequential` derives traces and character knowledge first,
then passes that artifact to the route designer. Both use the same roles:

| Role | Input and output |
|---|---|
| Truth architect | Creates a fixed timeline, motive and cast/place identities, only when none were supplied. |
| Character dramaturg | Designs motives, knowledge, innocent secrets, lies and retractions. |
| Route designer | Designs distinct evidence combinations, discoverable leads and innocent clearings. Runs alongside the dramaturg in parallel mode; receives its trace ledger and character plan in sequential mode. |
| Case assembler | Reconciles both plans with the fixed truth and writes a case. |
| Story editor | Independently reviews the actual case and fixed truth, without the plans. |
| Case revision | Makes one revision when the editor reports concrete issues. |

Roles use the configurable `generator-agent` binding in separate Claude or
Codex workspaces. Plans and reviews write structured artifacts; case stages
write `case.json`.

```bash
./dev generate blueprints/clue-graph/briefs/dog-show-rosette.brief.json --strategy multi-agent --judge --config evaluation/config.codex.json
```

`authors/` preserves role inputs, outputs, calls, logs, workspaces and fixed truth.

## Compare on the same hidden truth

```bash
./dev generate blueprints/clue-graph/briefs/dog-show-rosette.brief.json --compare --truth blueprints/clue-graph/missing-blue-rosette.json --judge --repair 2 --config evaluation/config.codex.json
```

`--truth` projects a seed or case onto its exact timeline, motive and cast
and place identities. A brief can supply `hiddenTruth` instead. Checks and
repairs enforce this lock.

`--compare` requires a fixed truth or expandable core and runs all three strategies for each brief/model
pair. It refuses `--strategy` and `--install`: all three candidates remain available
for review. The ordinary single-strategy command retains installation support.

Reports appear under `comparisons/` as `comparison.json` and `comparison.md`.
They preserve first-pass and final measurements, exact truth hashes, validation
and judge outcomes, distinct feasible culprit routes, confession dependence,
turn costs, detour allowance and common rule leaves. Common leaves are not a
complete bottleneck analysis; additional prerequisites may be shared.

The existing engine's route calculation accounts for walking, searching,
conversation and the final-turn greeting limit. It checks paths without
bluffing. Multiple orderings of the same evidence do not count as new routes.
At least two feasible routes, including one without the culprit's gated true
statements, must pass the normal validator; size requirements can demand more.
Logical reachability cannot prove that a child will notice a clue or find a
deduction convincing. The independent case judges assess those questions;
human play remains the test of the experience.


### Creative expansion

```bash
./dev generate evaluation/experiments/luigino-rum-baba/input.brief.json --compare --judge --repair 2 --config evaluation/config.codex.json
```

A brief with `coreTruth` instead of `hiddenTruth` lets each strategy expand the
core cast, places and events independently. The core timeline, motive and
identities stay fixed; each expanded truth is then locked before repairs.
Multi-agent locks at truth architecture; single-agent locks its first case
projection. Reports distinguish the shared core from per-arm truth hashes.
Luigino is an input, and the dog is the only direct witness.

## Repair replay pilot

```bash
./dev eval repair replay <saved-sequential-subject-dir> --config evaluation/config.codex.json
```

Replay starts from archived round zero and its five blueprint verdicts.
Use `--repair-strategy generalist` or `--repair-strategy targeted-multi-agent`
to run one arm. Both get two attempts by default, or one with `--repair 1`.
The coordinator diagnoses the earliest faulty role. Targeted repairs keep both
truth locks and reuse valid upstream plans. They promote only improvements
without a new major finding, lost pass or editor regression. Disputed findings
and blocked routes stay available for review.

The archive stays untouched. The new run's `repair-comparison.json` counts
all replay calls, including rejected attempts. Each arm keeps the candidates,
verdicts and selection. Replay writes no installed case.

## Fairness and accounting

All three arms receive the same brief, truth or core, model, judge battery and external
repair ceiling. The teams' planners, editor and internal revision are extra
work, explicitly counted. Equal repair limits do not mean equal computation.
One comparison is an example, not evidence of a general quality improvement.

`result.json` keeps all production calls once. A cooperating round also records
`rounds[].calls`; `rounds[].call` identifies its assembler or revision. Costs
and tokens include retries and judges; unreported amounts stay unknown. Wall
time and summed call duration are separate. The usual check, judge, repair
and exit-code rules remain in the [evaluation runbook](../README.md).
