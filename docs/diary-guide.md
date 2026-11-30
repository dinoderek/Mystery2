# Writing the development diary

[diary.md](diary.md) tells how the cases, judges, narrator and evals change.
It is for the operator to reread and show others; it is not a changelog.

## When

A PR that changes the cases, the judges, the narrator or the evals adds to the
diary in the same PR. If the newest date span covers under four days, add to
it; otherwise start a new span above it. Add each topic to the index.

## Shape

- A date span (`## 28-29 Nov`) holds one `###` topic per unrelated piece of
  work, with its threads in italics: blueprints, judges, narrator, evals.
- A topic is four bullets, one or two lines each:
  - **Problem:** what was wrong, with one real example quoted or paraphrased.
  - **Detected:** how, and by whom.
  - **Solution:** what was done, in brief.
  - **Result:** what changed, with a number only if it carries the point, and
    "Still open:" if anything is.
- Minor items go under "Also:" as one-liners.
- PR and issue links at the foot of the span; ranges are fine.

## Who

"The operator" is the human: playtests, labels, rulings, approvals, what ships.
"Agents" build, measure, review and revert. Name no actor when the sources do
not say who.

## Sources

PR bodies hold the reasoning, numbers and the operator's rulings; issues hold
what was seen. Read them, do not guess. Correct an old entry only for a wrong
fact.
