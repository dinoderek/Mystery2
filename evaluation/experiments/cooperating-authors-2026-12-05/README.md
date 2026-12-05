# Cooperating authors: one fixed-truth comparison

The optional team workflow passed all five story judges after one external
repair. The existing single-author workflow still failed three judges after
its two allowed repairs. Both produced mechanically valid cases with the
same locked truth. This is one controlled functional comparison, not a
general quality benchmark or a human playtest.

## Result

The [generated comparison](run/comparisons/dog-show-rosette-inherited-session-model/comparison.md)
and [machine-readable report](run/comparisons/dog-show-rosette-inherited-session-model/comparison.json)
retain the cases, verdicts, routes, settings and usage accounting.

| Measurement | Existing single author | Cooperating team |
|---|---:|---:|
| First external review: judges passed | 2/5 | 3/5 |
| First external review: major / minor findings | 3 / 3 | 2 / 2 |
| Final review: judges passed | 2/5 | 5/5 |
| Final review: major / minor findings | 3 / 0 | 0 / 0 |
| Mechanical validation, first and final | Pass | Pass |
| External repairs used / allowed | 2 / 2 | 1 / 2 |
| Final feasible evidence combinations | 3 | 2 |
| Combinations without culprit admissions | 1 | 1 |
| Cheapest route without culprit admissions | 6 turns | 9 turns |
| Turn budget / spare turns on that route | 16 / 10 | 16 / 7 |
| Production calls / judge calls | 3 / 15 | 6 / 10 |
| Total model calls | 18 | 16 |

The runner exited 2 because the baseline story failed its semantic acceptance
checks. Neither arm had a run error. A failed story is an experimental result;
it is not a failed software test or evidence that its graph is unreachable.

## What was controlled

Both arms received the dog-show brief and only the truth projection of the
existing rosette case. Tilly takes the prize so fourteen-year-old Biscuit can
wear a rosette at his last show. Oliver's concealed bun theft is unrelated.
The exact timeline, motive, character IDs/names/roles and location IDs/names
were frozen. The source case's clue graph, gates, accounts and conclusions
were excluded from both inputs. All five evaluated case snapshots preserve
the lock and pass the full mechanical validator.

Truth SHA-256:
`8c54f529a1a60207f1ede50f3f6e03295ccf10995b992bf0e053f16200704358`.

Both used the same inherited session model, judge definitions and two-repair
ceiling. The report finds no comparability issues. The lock does not freeze
every detail in newly authored clues: for example, the baseline added a
distinctive paw-pad detail during repair without changing the locked events.

The team's first external review follows two planners, assembly, independent
editing and one internal revision. These extra calls are counted. The test
compares complete workflows, including their different prompts and work
budgets; it does not isolate the effect of agent count.

## What cooperation changed

The character planner developed knowledge limits, innocent secrets and earned
retractions. The route planner identified a bottleneck: concealing the prize
bag behind one witness disclosure would make apparently different routes
depend on the same reveal. The assembled case instead makes the bag visible
and searchable.

The independent editor rejected the initial non-confession argument: handling
a prize does not by itself establish taking it. Its revision request used
existing timing and Oliver's account to strengthen that inference. The
[saved editor review](run/dog-show-rosette-inherited-session-model-multi-agent/authors/story-editor/artifact.json)
shows the actual handoff and reasoning.

External judges then found two major issues: finding the prize in the bag
alone did not contradict Tilly's denial of handling it, and her free account
revealed bath timing meant to be earned as a clue. The first outer repair
required both recovery and witnessed handling for that evidence-triggered
retraction, and removed the free disclosure. All five judges then passed
with no findings.

The final baseline retained two underlying problems across three major
findings. One deduction dropped the distinctive print-shape premise needed
to identify Biscuit. Its confession gate also lacked an upper bound on when
the muddy print was made, so the evidence did not contradict Tilly's timed
alibi. Truth agreement and step sense both reported that timing issue.

## The human's routes

The [final team case](run/dog-show-rosette-inherited-session-model-multi-agent/rounds/1/blueprint.json)
offers:

1. **Earned admission and recovery:** a hinted empathetic conversation with
   Tilly, her account of taking and storing the prize, and the recovered
   rosette. The engine's optimal route costs three turns. Showing the prize
   together with the witness's handling observation is another way to earn
   the admission, not a separately counted evidence combination.
2. **Evidence without Tilly's admissions:** follow the mud, establish the
   disappearance window, resolve Oliver's bun theft and movements, obtain
   the handling observation, recover the prize and confront the denial.
   This costs nine turns, leaving seven for detours.

Both combinations include the recovered rosette. They are alternatives,
not disjoint paths; there is one non-confession combination, and it still
depends on witnesses. The visible bag avoids a shared disclosure gate.

Counts come from minimal clue sets using the existing movement, search,
conversation and final-turn rules. They are not question counts or measured
human success rates. The detective remained a human role throughout; no
agent played the investigator. No prose or narrator performance was tested.

## Backend and provenance

The native Codex attempt stopped before producing model output with
`Read-only file system (os error 30)` during app-server startup. Its
[saved error](blocked-codex-run/dog-show-rosette-gpt-6-luna-single-agent/generator/codex.stderr.txt)
and failed run records are retained separately. No environment or permission
workaround was used.

For the completed trial, a temporary subprocess bridge sent the runner's
actual requests to fresh session agents. Each had a separate context, no
model override, no nested delegation and only its assigned inputs. The
runner performed its usual validation, judging, bounded repairs and report
generation. Responses came from real agents, not fixtures. See
[provenance](provenance.json), [dispatch records](session-dispatch.json),
[configuration](session-config.json) and [bridge source](session-bridge.txt).

The exact underlying model identifier, token usage and monetary cost were
unavailable. The shared label is `inherited-session-model`. Manual dispatch
delays are included in logged durations, so those durations cannot compare
generation speed. Fewer total calls do not establish lower cost.

The archive preserves rendered prompts, raw responses, stage artifacts and
every evaluated case and review. Raw stdout/stderr copies use a text-file
extension; contents are unchanged. Ephemeral workspaces and their duplicated
schema/example files are omitted. Paths in original run metadata describe
the original execution environment.

## Verification and use

The source tree passed the complete existing `npm test` gate in
[GitHub Actions](https://github.com/dinoderek/Mystery2/actions/runs/47547263748),
including browser tests: `Total 310.1s PASS`. The
[source gate summary](ci-source-gate.txt) records the tested commit. The
[local attempt](local-gate-summary.txt) passed the other lanes but could not
launch the missing Playwright browser; its download was blocked. No gate was
skipped or weakened. Final branch checks are on
[PR #485](https://github.com/dinoderek/Mystery2/pull/485).

Use the [generation runbook](../../generate/README.md) for the supported
strategy and comparison commands. Keep this as an optional strategy: this
pair supports trying the team workflow, while more seeds and human play
are needed to assess repeatability and the actual experience.
