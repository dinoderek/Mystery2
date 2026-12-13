---
id: cg_character_knowledge
label: Character knowledge
tier: 1
---

# Character knowledge

## What this dimension asks

Can each character account for the window and talk about their world, with
each fact where it naturally sits?

{{principles: cg_character_knowledge}}

A character tells their `account`'s `text` entries, `views`, `about` and
`common_knowledge` freely; an entry naming a clue, as that clue comes
out. Read these against `truth.timeline`, `truth.window` and the clues.

Ask every question of every character, and whether they can tell a child
about themselves, the place and each other character they know.

The window is `truth.window`, else around the deed. Timeline, manner and
leaks are other judges'.

## Findings

- `window` (major): an account leaves part of the window unaccounted for, a
  secret part has nothing asked to say instead, or what they say is worded
  for another question or says when it is told ("Asked about..."); alibis
  or the schedule line up with the deed or the window's edges; or its ends
  are not moments someone fixed.
- `snug_schedule` (minor): an event closely brackets the window.
- `exact_time` (major): a clue, lie included, or `text` gives a minute
  nobody had reason to know.
- `unasked_alibi` (major): an alibi is told at a first meeting.
- `thin` (major): two of those three are missing.
- `out_of_place` (major): question 7 fails.
- `reading_missing` (major): question 8 fails.
- `silent` (major): question 9 fails.
- `untrue` (major): a `text` entry they could not know.
- `ignorance_conflict` (major): a `text` entry denies what one of their
  own clues says.
- `gap` (minor): one of them is missing.
- `weak_ignorance` (minor): what they could not see in the window is missing.

Findings' `ids` name characters and clues.

## Output

`characters` holds every character once: `enough` is false when a major
finding names them. Then the findings, the verdict (`fail` iff a finding is
major) and one short paragraph of reasoning.
