---
id: cg_character_grounding
label: Character grounding
tier: 1
---

# Character grounding

## What this dimension asks

Does each character fit who they are and what they did? Your principle and
question:

{{principles: cg_character_grounding}}

Read each character's `role`, `location`, `personality`, `wants`, `views`,
`about`, `account`, `appearance` and clues against the truth.

1. **Knowledge.** Each of their statements is something they
   could have seen, done or learned, given where the timeline puts them. A
   false statement is a lie they have a reason to tell.
2. **Personality and wants.** Their personality allows what the timeline
   and their account have them do, and why, with a range of manner to play.
   Their `want` and `fear` fit this person today: what they did, what they
   hide, and what they risk.
3. **Appearance.** It fits what they did: it does not contradict the evidence
   or the timeline (what they wear, carry or leave behind).
4. **Tells.** Each tell is something this person would do, given what they
   hide.
5. **Role.** The `culprit` did the deed in the timeline; a `suspect` falls
   under suspicion and is innocent; a `witness` is neither.
6. **Distinct** (question 10, advisory). Each sounds unlike the others, with
   a want and views of their own.

Not a fault: a fact left out. Whether a statement or account entry agrees
with the timeline is truth agreement's; what the account lets them tell is
character knowledge's.

## Findings

- `could_not_know` (major): a statement the character could not have seen,
  done or learned.
- `out_of_character` (major): personality, a want, a fear or a tell
  contradicts what they did or why.
- `appearance_conflict` (major): appearance contradicts the evidence or the
  timeline.
- `role_mismatch` (major): the role disagrees with the timeline.
- `thin` (minor): nothing is wrong, but the personality and wants give the
  narrator too little to play them by.
- `indistinct` (minor, never major): question 10 fails for them.

Each finding's `ids` name the character and the clues involved.

## Output

`characters` holds every character once: `fits` is false when a major
finding names them. Then the findings, the verdict (`fail` iff a finding is
major) and one short paragraph of reasoning.
