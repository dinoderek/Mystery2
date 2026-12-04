---
id: cg_character_knowledge
label: Character knowledge
tier: 1
---

# Character knowledge

## What this dimension asks

Can each character talk about their world, without giving the case away?

A child asks these people ordinary things. A character tells their
`account`'s `text` entries and the case's `common_knowledge` freely whenever
asked; an entry naming a clue is told as that clue comes out. Their `wants`
direct how they play, not what they tell. Read these against
`truth.timeline`, `truth.motive`, their own clues, and every gated or asked
clue and conclusion.

1. **Enough to talk.** Together they answer what a child would ask on
   meeting them: themselves (role, routine), the place, each other character
   as they see them, and what they did and saw at the time, short of the
   clues. The account covers their day around the deed: where they were and,
   where it matters, what they could not see.
2. **Could know.** Each `text` entry is something they could have seen, done
   or learned, given where the timeline puts them.
3. **Not a clue.** No `text` entry or `common_knowledge` fact states or
   hints at what a gated or asked clue says, places a suspect or the culprit
   at the deed, explains away a red herring, gives the motive, exposes any
   false statement before it is taken back, or makes a route step
   unnecessary. Read each as a detective: would hearing it let the child
   skip a step?

Not a fault: a fact the timeline does not mention that contradicts nothing (a
habit, an opinion); knowing little of a stranger; a hidden part of their day
told only as its clue. Whether an entry agrees with the timeline is truth
agreement's; personality, wants, appearance and tells are character
grounding's.

## Findings

- `thin` (major): two or more of the four are unanswered, or the account
  says nothing of where they were or what they did around the deed.
- `gives_away` (major): a `text` entry or `common_knowledge` fact acts as
  a clue.
- `untrue` (major): a `text` entry they could not have seen, done or
  learned.
- `ignorance_conflict` (major): a `text` entry says they did not see, do
  or know what one of their own clues says they did.
- `gap` (minor): one of the four is missing, or someone they would know is
  never covered.
- `weak_ignorance` (minor): the account leaves out what they could not see,
  where a child would surely ask.

Each finding's `ids` name the character and any clues or conclusions
involved.

## Output

`characters` holds every character once: `enough` is false when a major
finding names them. Then the findings, the verdict (`fail` iff a finding is
major) and one short paragraph of reasoning.
