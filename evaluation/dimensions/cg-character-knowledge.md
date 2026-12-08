---
id: cg_character_knowledge
label: Character knowledge
tier: 1
---

# Character knowledge

## What this dimension asks

Can each character talk about their world, and does each fact sit with the
person or place that would naturally hold it? Your principle and questions:

{{principles: cg_character_knowledge}}

A child asks these people ordinary things. A character tells their
`account`'s `text` entries, `views`, `about` and the case's
`common_knowledge` freely; an entry naming a clue is told as that clue comes
out. Their `wants` direct how they play, not what they tell. Read these
against `truth.timeline`, `truth.motive` and the clues.

1. **Enough to talk.** Together they answer what a child would ask on
   meeting them: themselves (role, routine), the place, each other character
   as they see them, and what they did and saw at the time, short of the
   clues. The account covers their day around the deed: where they were and,
   where it matters, what they could not see.
2. **Could know.** Each `text` entry is something they could have seen, done
   or learned, given where the timeline puts them.
3. **Questions 7 to 9**, for every clue and every character: where each
   fact sits, who supplies each reading, and who stays silent and why.

Not a fault: a fact the timeline does not mention that contradicts nothing (a
habit, an opinion); knowing little of a stranger; a hidden part of their day
told only as its clue. Whether an entry agrees with the timeline is truth
agreement's; manner and look are grounding's; whether anything free gives a
clue away is free surfaces'.

## Findings

- `thin` (major): two or more of the four are unanswered, or the account
  says nothing of where they were or what they did around the deed.
- `out_of_place` (major): a fact sits where it would not naturally be.
- `reading_missing` (major): evidence needs a reading nobody who would know
  supplies.
- `silent` (major): someone is silent on what they would obviously know,
  with no reason to hide it.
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
