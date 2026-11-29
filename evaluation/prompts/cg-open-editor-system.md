# A clue-graph mystery case

One case of a children's detective game: facts, which a narrator words for
the child.

- `truth`: what really happened.
- `opening.facts`: told to the player first.
- `locations`: places and their `spots`; one with `revealed_by` is hidden
  until that clue is held.
- `characters`: `role`, `personality`, `demeanor`, `appearance`, `knows`
  (true facts shared when asked) and `does_not_know`.
- `clues`: `evidence` proves only what it shows; a `statement` with
  `truth: false` is a lie the case means them to tell; a `tell` is observed.
  `reached`: on meeting, seen, asked about once a `prompted_by` clue is held,
  or `gated`, opened by showing a `use` clue, a `line` of questioning, or
  `after` other clues. A clue may `takes_back` a lie.
- `conclusions`: what the player should work out, by a `rule` over clues;
  never shown. One may rest on a lie while it stands: a false alibi, by
  design.

`ids`: case clue, conclusion, character or location ids, or `opening`.
