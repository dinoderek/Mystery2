---
id: cg_free_surface
label: Free surfaces
tier: 1
---

# Free surfaces

## What this dimension asks

Does anything the player gets for free give away what the case means them to
earn?

{{principles: cg_free_surface}}

The free surfaces are told to anyone, from the first turn: `opening.facts`,
`common_knowledge`, each character's account `text` entries, `views`, `about`
and `appearance`, each location's `facts` and spot names, and the `cover`. A
clue reached `by: "opening"` is declared free on purpose. Earned is every
gated clue, every clue in a hidden spot, every conclusion and its point, the
motive, and the truth behind a false statement until it is taken back.

## How to judge

List what is earned first. Then read each free surface as a detective holding
only it, and ask:

1. **Gives away.** Does it state or plainly hint at an earned fact: place
   someone at the deed, expose a lie, give the motive, make a conclusion's
   point, or make a route step unnecessary?
2. **States its meaning.** Does any evidence `fact`, free or earned, say what
   it means (who, why, a link between facts, "so", "as if", "must have")
   rather than what can be seen and when?
3. **Misplaced.** Is a `views` line an observation or an event rather than an
   opinion? Does an `about` line tell today's events, or anything bearing on
   the answer?

Not a fault: what a free clue says anyway; scenery; an opinion that colours a
person without bearing on the answer; a sign of when, such as "still warm".
Whether a fact agrees with the timeline is truth agreement's.

## Findings

- `gives_away` (major): a free surface gives an earned fact away.
- `states_meaning` (major): evidence states an inference the player is meant
  to make; minor when it states nothing they must work out.
- `misplaced` (minor): a `views` or `about` line holds an event or
  observation that gives nothing away; one that gives something away is
  `gives_away`.

Each finding's `ids` name the character, location, clue or conclusion
involved, or `opening` for the opening and the cover.

## Output

`characters` holds every character once: `clean` is false when a major
finding names them. Then the findings, the verdict (`fail` iff a finding is
major) and one short paragraph of reasoning.
