---
id: cg_truth_agreement
label: Truth agreement
tier: 1
---

# Truth agreement

## What this dimension asks

Do the facts the player hears agree with what really happened, in
`truth.timeline` and `truth.motive`?

1. Every evidence fact, and every statement with `truth: true`, agrees with
   the timeline on who, what, where and when.
2. Every statement with `truth: false` disagrees with it, in the way its `why`
   explains, and is not secretly true.
3. Where a false statement is taken back by a gate the player opens by
   showing clues (`use`), those clues, with what the player holds by then,
   contradict it or knock out the grounds it gives, and fit no innocent
   reading. Read them as the player does, without the timeline; the
   statement that takes it back does not count.

## How to judge

Read the timeline first: who was where when, and what happened to each
object. Then go through the clues.

Not a fault:

- A fact the timeline does not mention, when it contradicts nothing: an
  opinion, a habit, scenery.
- A time a person would round ("about a quarter past twelve" for 12:12), or a
  witness telling only the part they saw.
- A true statement of a belief, such as "he thought it was the fox", when the
  character believed it.
- A false statement mixing true detail with its lie.
- Anything but clues. `knows` and `does_not_know` are character
  knowledge's. A conclusion may rest on a false statement
  while it stands: soundness judges conclusions. Appearance, personality and
  demeanor, and whether a character could know a fact, are character
  grounding's.

## Findings

- `contradicts_timeline` (major): evidence or a true statement disagrees with
  the timeline on who, what, where or when.
- `false_is_true` (major): a false statement agrees with the timeline, or its
  `why` does not fit what the character did.
- `retraction_does_not_contradict` (major): the clues shown to take back a
  false statement, with what the player holds, neither contradict it nor knock
  out its grounds, or fit an innocent reading as well.
- `detail_mismatch` (minor): a small difference from the timeline that changes
  nothing about who, what, where or when.

Each finding's `ids` name the clues, characters or conclusions involved.

## Output

The findings, the verdict (`fail` iff a finding is major) and one short
paragraph of reasoning.
