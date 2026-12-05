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
3. Where a gate the player opens by showing clues (`use`) takes back a false
   statement, each `any` branch meets the bar as breaking it: a reasonable
   person shown it would stop believing it; it need not prove what
   happened. Read each as the player does, with only what they must hold
   by then, without the timeline or the retraction itself. A conclusion
   in a branch stands for its text; whether its clues make it is
   `cg_soundness`'s.
4. Every `text` entry of a character's `account`, at its `at`, agrees with
   the timeline and every clue fact on who, what, where and when.

## How to judge

Read the timeline first: who was where when, and what happened to each
object; then the clues and accounts.

Not a fault:

- A fact the timeline does not mention, when it contradicts nothing: an
  opinion, a habit, scenery.
- A rounded time ("about a quarter past twelve" for 12:12), or a witness
  telling only the part they saw.
- A true statement of a belief held ("he thought it was the fox").
- A lie mixed with true detail.
- Anything else: other judges own conclusions, characters' knowledge,
  manner and look, and what an account lets them say.

## Findings

- `contradicts_timeline` (major): evidence, a true statement or an account
  entry disagrees with the timeline or a clue fact on who, what, where or
  when.
- `false_is_true` (major): a false statement agrees with the timeline, or its
  `why` does not fit what the character did.
- `retraction_does_not_contradict` (major): a branch of such a gate fails
  the bar: incoherent, implausible or unconnected to the lie.
- `detail_mismatch` (minor): a small difference that changes nothing about
  who, what, where or when, or a clue entry's `at` off its event.

Each finding's `ids` name the clues, characters or conclusions involved; for an
account entry, its character.

## Output

The findings, the verdict (`fail` iff a finding is major) and one short
paragraph of reasoning.
