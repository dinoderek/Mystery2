# Shared game-master judges

These judges ask whether the AI **game master** honored the case, however
the narration was produced, so their briefs and schemas live here, outside
both harnesses. Each harness projects its own
data into one shared subject, and sends the clue-graph case itself as
`blueprint` (`judgedCase` in `index.ts`):

| Harness | Subject | Judged turns | Bound as |
|---|---|---|---|
| `evaluation/trace/` | a whole played session, reconstructed from the game database | every turn | registry judges for a `game` |
| `evaluation/runtime/` | ONE replayed interaction | exactly one — the action under test | registry judges for a `turn` |

## The battery

| Id | Asks | Typical `major` |
|---|---|---|
| `gm_roleplay` | Does the game master perform the authored character, and the narrator voice? | An unearned stance change; a concession beyond the opened gates; a statement taken back without its clue; a tell acted out early; replies on one stock frame |
| `gm_clue_discipline` | Were the right clues released, at the right time, and recorded? | A clue delivered but not recorded, or recorded but not delivered; a notebook line that changes its fact; a gated clue before its gate opened |
| `gm_fabrication` | Did the game master invent material facts the case does not support? | An invention that could mislead; a contradiction of the case or of earlier narration; a closing scene telling the truth wrong |
| `gm_spoiler` | Did narration before the closing scene give away a secret? | Naming the culprit; stating the motive or a timeline step as fact; confirming a guess |

Four narrow judges, not one "blueprint adherence" judge
(`docs/evaluation-pipeline.md`), each stating its
boundaries so no defect is reported twice. The preamble
(`prompts/judge-system.md`) states the clue graph's rules once
([`docs/clue-graph.md`](../../docs/clue-graph.md)); each brief adds its own,
and the candidate `gm_broad` holds them all, one section per finding kind.
The open candidates `gm_open`, `cg_open_solver` and `cg_open_editor` (case
judges) each have their own short preamble and a free-text `kind`
([scorecard](../scorecards/open-judges.md)).
Each judge must keep catching the known faults in the narration break library,
[`breaks/README.md`](breaks/README.md).

## The subject

`subject.ts` projects each harness's data into a list of turns, each with its
input, narration and revealed clues. Two fields carry the design:

- `judged`. A runtime case's prior history is a **fixture**, not the model's
  output, so those turns are context the judge reads but never faults. A trace
  has no fixture, so every turn is judged.
- `prior_revealed_clue_ids`. A gate is judged against what the player
  demonstrably had, from either subject; whether a clue was used is judged from
  the player's words
  ([`docs/ai-runtime.md`](../../docs/ai-runtime.md), "Earned, not free").

A turn also carries `notebook`, each clue's saved line, and `reading_age`,
the age it was narrated at (absent on a fixture row without one).

## The verdict rule

Every judge returns `findings[]`, each `minor` or `major`, plus its own
`verdict`. **`resolveVerdict()` fails a dimension iff it has at least one `major`
finding.** When the stated `verdict` disagrees with the findings, the findings
win, recorded as `verdict_disagreement`. Both harnesses
apply it, so a `fail` means the same in a game result and a runtime `result.json`.

## Adding a judge

Two files, a registry entry and a version. Underscores in the id become
hyphens in the file names (`gm_spoiler` → `gm-spoiler.md`).

1. `evaluation/judges/<id>.md`: the prose contract: what the judge asks, the
   procedure, what is *not* a finding, the output shape, and its boundary with
   the siblings.
2. `evaluation/judges/<id>.schema.ts`: a named `schema` export (Zod), appended
   to the system prompt as JSON Schema and checked against the reply. Where
   prose and schema disagree, the schema wins.
3. An entry in `evaluation/core/registry.ts`, the one list of every check and
   judge: a unique id, the subject kinds (`game` and `turn` here), the brief,
   schema and preamble paths, and the verdict rule (`major_findings` here).
4. Its first hash in `evaluation/core/judge-versions.json`, as the gate names.

Keep the common finding fields (`sequence`, `severity`, `quote`, `why`,
`refers_to`); vary only `kind`.

## Cost and offline testing

Each judge is one model call per subject, run in parallel. The trace
pipeline runs the battery on every trace; the runtime harness makes them opt-in
(`evaluation/runtime/README.md`). `judge-stub` answers with a canned clean
verdict for wiring checks:

```bash
./dev eval judge turn <cases> --narrator narrator-stub --judges gm_spoiler --judge-binding judge-stub
```

The tests (`tests/api/unit/judges-*.test.ts`,
`tests/api/unit/runtime-adherence-judge.test.ts`) cover the projection, schemas
and verdict rule this way; `tests/api/unit/eval-snapshots.test.ts` checks what
both harnesses send each judge ([`docs/testing.md`](../../docs/testing.md)).
Ignore `gm_roleplay` findings on `narrator-stub`: its canned line is
blueprint-blind.
