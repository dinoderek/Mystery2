# Mystery authoring and comparison

`./dev generate` makes case facts and a clue graph; the game's narrator turns
them into prose during play. **The detective is the human player.** None of
the authoring roles plays the game or supplies the player's decisions.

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

Every role uses the same configurable `generator-agent` binding. Claude and
Codex generation wrappers provide schema, docs, examples and local validation
tools. Plan/review stages write structured artifacts; case stages write
`case.json`. Contexts are separate; this is cooperation through saved outputs.

```bash
./dev generate blueprints/clue-graph/briefs/dog-show-rosette.brief.json --strategy multi-agent --judge --config evaluation/config.codex.json
```

`authors/` preserves each role's input, output and call record, plus the fixed
truth. Each invocation has its own workspace and logs. Failures retain completed
calls and are reported as run errors.

## Compare on the same hidden truth

```bash
./dev generate blueprints/clue-graph/briefs/dog-show-rosette.brief.json --compare --truth blueprints/clue-graph/missing-blue-rosette.json --judge --repair 2 --config evaluation/config.codex.json
```

`--truth` accepts a seed or an existing case. Only its exact `truth.timeline`,
`truth.motive`, character IDs/names/roles and location IDs/names reach any
method. Existing clues, gates, accounts and conclusions are excluded. A brief
can instead contain `hiddenTruth` with that seed shape. Conflicting inputs
are refused. Every check and repair holds the output to the lock; changing
the culprit or events cannot make a failed story pass.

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

A brief with `coreTruth` instead of `hiddenTruth` lets each strategy expand the core cast, places and events independently. The core timeline, motive and identities stay fixed; each expanded truth is then locked before repairs. Multi-agent locks at truth architecture; single-agent locks its first case projection. Reports distinguish the shared core from per-arm truth hashes. This compares creativity, not identical stories. Luigino is an input, not an installed game. The dog is the only direct witness.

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
