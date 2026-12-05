---
id: cg_truth_agreement
label: Truth agreement
tier: 1
---

# Truth agreement

## What this dimension asks

Do the facts the player hears agree with what really happened, in
`truth.timeline` and `truth.motive`?

1. Every evidence fact, and every `truth: true` statement, agrees with the
   timeline on who, what, where and when.
2. Every statement with `truth: false` disagrees with it as its `why`
   explains, and is not secretly true.
3. Where a `use` gate takes back a false statement, each `any` branch, in
   turn, meets the bar as breaking it: a reasonable person shown it would
   stop believing it, or see its grounds gone; it need not prove what
   happened. Read each as the player does, with only what they must hold by
   then, without the timeline or the retraction itself. A conclusion in a
   branch stands for its text. A trace nothing dates is unconnected to a
   time when an ordinary moment explains it.
4. Every `text` entry of a character's `account`, at its `at`, agrees with
   the timeline and every clue fact on who, what, where and when.

## How to judge

Read the timeline first: who was where when, what happened to each
object; then the clues, accounts and retraction gates.

Not a fault:

- A fact the timeline does not mention, when it contradicts nothing: an
  opinion, a habit, scenery.
- A rounded time ("about a quarter past twelve" for 12:12), or a witness
  telling only the part they saw.
- A true statement of a belief held ("he thought it was the fox").
- A lie mixed with true detail.
- Anything else: other judges own conclusions, what characters know or may
  say, manner and look.

## Findings

- `contradicts_timeline` (major): evidence, a true statement or an account
  entry disagrees with the timeline or a clue fact on who, what, where or
  when.
- `false_is_true` (major): a false statement agrees with the timeline, or its
  `why` does not fit what the character did.
- `retraction_does_not_contradict` (major): a branch of such a gate fails
  the bar against the lie.
- `detail_mismatch` (minor): a small difference that changes nothing about
  who, what, where or when, or a clue entry's `at` off its event.

Each finding's `ids` name the clues, characters or conclusions involved; for an
account entry, its character.

## Output

The findings, the verdict (`fail` iff a finding is major) and one short
paragraph of reasoning.
