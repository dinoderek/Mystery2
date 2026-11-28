---
id: cg_character_knowledge
label: Character knowledge
tier: 1
---

# Character knowledge

## What this dimension asks

Can each character talk about their world, without giving the case away?

A child asks these people ordinary things. Read every character's `knows`
(true facts shared freely whenever asked) and `does_not_know` (what they
would not know, and why) against `truth.timeline`, `truth.motive`, their own
clues, and every gated or asked clue and conclusion.

1. **Enough to talk.** `knows` answers what a child would ask on meeting
   them: themselves (role, routine), the place, each other character as they
   see them (a teacher knows her pupils' interests), and what they did and
   saw at the time, short of the clues.
2. **True.** Each `knows` fact agrees with the timeline on who, where and
   when, and the character could have seen, done or learned it.
3. **Not a clue.** No `knows` fact states or hints at what a gated or asked
   clue says, places a suspect or the culprit at the deed, explains away a
   red herring, gives the motive, exposes the character's own lie before it
   is taken back, or makes a route step unnecessary. Read each as a
   detective: would hearing it let the child skip a step?
4. **Not knowing.** Each `does_not_know` entry is true, fits where the
   timeline puts them, contradicts none of their clues or `knows`, and
   together they cover what a child would ask that they could not answer.

Not a fault: a fact the timeline does not mention that contradicts nothing (a
habit, an opinion); knowing little of a stranger. Statements and evidence
against the timeline are truth agreement's; personality, demeanor,
appearance and tells are character grounding's.

## Findings

- `thin` (major): `knows` leaves two or more of the four unanswered, or holds
  fewer than four facts.
- `gives_away` (major): a `knows` fact acts as a clue.
- `untrue` (major): a `knows` fact contradicts the timeline, or they could not
  know it.
- `ignorance_conflict` (major): a `does_not_know` entry is untrue, or
  contradicts their clues or `knows`.
- `gap` (minor): one of the four is missing, or someone they would know is
  never mentioned.
- `weak_ignorance` (minor): `does_not_know` misses an obvious question, or
  its reason does not fit.

Each finding's `ids` name the character and any clues or conclusions
involved.

## Output

`characters` holds every character once: `enough` is false when a major
finding names them. Then the findings, the verdict (`fail` iff a finding is
major) and one short paragraph of reasoning.
