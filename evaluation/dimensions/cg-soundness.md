---
id: cg_soundness
label: Soundness
tier: 1
---

# Soundness

## What this dimension asks

Does each conclusion follow from the facts its rule names, does each route
to the culprit need every clue it names, and is `decisive` on the right fact?
Your principle and questions:

{{principles: cg_soundness}}

In a rule, an `all` group needs every part and `any` gives alternative
branches; a conclusion stands for its text. Judge each branch on its own, to
the bar. What a conclusion opens is another judge's.

## How to judge

For each conclusion:

1. Find its point: that this person did it (`culprit`), that this suspect
   could not have (`clears`), the innocent explanation (`resolves`), or else
   the text's main claim.
2. For each branch, read its clues' facts as the player hears them, and ask
   whether they establish the point.
3. Record it in `conclusions`, once per conclusion.

Then record each of `routes` (each way the culprit's rule holds, with its
clues and decisive facts) in `routes`:

4. `skippable`: the clues the argument could drop and still meet the bar
   (question 12).
5. `decisive_right`: question 13, for its decisive facts.

Sound reasoning includes:

- Inference a child can follow: a time that rules someone out, an object or
  a place only one person had.
- Elimination: a branch that clears every other suspect through a conclusion
  it names, or ties the evidence to the one person who fits, may name the
  culprit. The player knows the cast, where each is and how they look.
- A statement counts as what it claims; one resting on a lie is the game
  working, since the case takes the lie back later.

Facts outside the rule, even ones the player holds, never rescue a branch.

## Findings

- `does_not_follow` (major): a branch's facts fail the bar for the point:
  guessing, another suspect or innocent reading as likely, or another
  conclusion.
- `wrong_target` (major): the text, or what the facts establish, names someone
  other than the conclusion's `clears` or `culprit`.
- `skippable` (major): a route names a clue it does not need.
- `decisive_misplaced` (major): `decisive` is not on the fact that singles out
  the culprit on a route.
- `says_more` (minor): the point follows, but the text adds detail (how, when,
  why) that no named fact gives.

Each finding's `ids` name the conclusion and the clues at fault.

## Output

`conclusions` holds every conclusion once: `follows` is `no` when any branch
fails, `partly` when only detail overreaches, else `yes`. `routes` holds every
route once, by its `route` id. Then the findings,
the verdict (`fail` iff a finding is major) and one short paragraph of
reasoning.
