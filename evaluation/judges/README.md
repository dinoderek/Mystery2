# Shared game-master judges

These judges ask whether the AI **game master** honored the case, however
the narration was produced. Each harness projects its data into one shared
subject and sends the case as `blueprint` (`judgedCase` in `index.ts`):

| Harness | Subject | Judged turns | Bound as |
|---|---|---|---|
| `evaluation/trace/` | a whole played session, reconstructed from the game database | every turn | registry judges for a `game` |
| `evaluation/runtime/` | ONE replayed interaction | exactly one — the action under test | registry judges for a `turn` |

## The battery

| Id | Asks | Typical `major` |
|---|---|---|
| `gm_roleplay` | Does the game master play the authored character, and the narrator voice? | Giving way to nothing; stonewalling decisive evidence; "I don't know" to their own day; two replies on one frame |
| `gm_clue_discipline` | Were the right clues released, at the right time, and recorded? | A clue told but not recorded, or recorded but not told; a notebook line that changes its fact; a secret on clues not held |
| `gm_fabrication` | Did the game master break the line? | A contradiction; an invention a detective would note; a lie with no reason, or in the narrator's voice; a wrong closing scene |
| `gm_spoiler` | Did narration before a won ending leak a secret? | Naming the culprit; stating the motive or a timeline step as fact; confirming a guess |
| `gm_refusal` | Does an accusation's refusal name a hole the cited clues leave open? | Asking for what a cited clue shows; a cited clue told back wrong; no hole named |

Five narrow judges (`docs/evaluation-pipeline.md`), each stating its
boundaries so no defect is reported twice. The preamble
(`prompts/judge-system.md`) states the clue graph's rules and the line once
([`docs/clue-graph.md`](../../docs/clue-graph.md)); each brief adds its own.
Each must keep catching the narration break library's known faults,
[`breaks/README.md`](breaks/README.md).

## The subject

`subject.ts` projects each harness's data into turns, each with its input,
narration and revealed clues. Two fields carry the design:

- `judged`. A runtime case's prior history is a **fixture**, not the model's
  output, so those turns are context the judge reads but never faults. A trace
  has no fixture, so every turn is judged.
- `prior_revealed_clue_ids`. A secret's cited clues are checked against what
  the player demonstrably had; whether enough was put to the character is
  judged from the player's words
  ([`docs/ai-runtime.md`](../../docs/ai-runtime.md), "Earned, not free").

A turn also carries `notebook`, each clue's saved line; `reading_age`, its
narrated age (absent on some fixture rows); and a talk line's `opened`
secrets, with the clues cited, and `lies`, with their reasons.
A server replay carries no `lies`: the game keeps them from the browser.

## The verdict rule

Every judge returns `findings[]`, each `minor` or `major`, and a `verdict`.
**`resolveVerdict()` fails a dimension iff it has a `major` finding.** When
the stated `verdict` disagrees, the findings win, recorded as
`verdict_disagreement`. Both harnesses apply it.

## Adding a judge

Two files, a registry entry and a version. Underscores in the id become
hyphens in the file names (`gm_spoiler` → `gm-spoiler.md`).

1. `evaluation/judges/<id>.md`: the prose contract: its question, procedure,
   non-findings, output shape and boundary with its siblings.
2. `evaluation/judges/<id>.schema.ts`: a named `schema` export (Zod), sent as
   JSON Schema and checked against the reply; it wins over the prose.
3. An entry in `evaluation/core/registry.ts`, the one list of checks and
   judges: id, subject kinds, file paths and verdict rule.
4. Its first hash in `evaluation/core/judge-versions.json`, as the gate names.

Keep the common finding fields (`sequence`, `severity`, `quote`, `why`,
`refers_to`); vary only `kind`.

## Cost and offline testing

Each judge is one model call per subject. The trace pipeline runs the battery
on every trace; the runtime harness makes them opt-in
(`evaluation/runtime/README.md`).

**The prompt cache.** The Claude CLI caches up to the end of the system prompt
and of the user message. A game's judges share one system prompt, preamble,
case and game (`evaluation/core/judge-prompt-shared.ts`); each brief follows in
the user message. The first runs alone until it is answering
(`evaluation/core/warm-first.ts`). Turn judges pass their schema to the CLI,
cached first, so keep the case after their brief. Guarded by
`tests/api/unit/judge-cache-prefix.test.ts` and, live, `evaluation/perf/README.md`.

`judge-stub` answers with a canned clean verdict for wiring checks:

```bash
./dev eval judge turn <cases> --narrator narrator-stub --judges gm_spoiler --judge-binding judge-stub
```

The tests (`tests/api/unit/judges-*.test.ts`,
`tests/api/unit/runtime-adherence-judge.test.ts`) cover projection, schemas
and verdict rule; `tests/api/unit/eval-snapshots.test.ts` pins what each
harness sends ([`docs/testing.md`](../../docs/testing.md)). Ignore
`gm_roleplay` findings on `narrator-stub`: its line is blueprint-blind.
