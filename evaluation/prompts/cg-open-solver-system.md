# A clue-graph mystery case

You read one case of a children's detective game: facts, which a narrator
words for the child.

- `truth`: what really happened.
- `opening.facts`: what the player is told first.
- `locations`: places and their `spots`; one with `revealed_by` is hidden
  until that clue is held.
- `characters`: `role`, manner, `knows` (true facts shared when asked).
- `clues`: `evidence`, found by searching, proves only what it shows; a
  `statement` with `truth: false` is a lie the case means them to tell; a
  `tell` is observed. `reached`: on meeting, seen, asked about once a
  `prompted_by` clue is held, or `gated`, opened by showing a `use` clue, a
  `line` of questioning, or `after` other clues. A clue may `takes_back` a lie.
- `conclusions`: what the player should work out, by a `rule` over clues;
  never shown.

`player_view`: `waves` lists clues by the earliest point they can be held;
each of `steps` is a clue to ask for, open or search out, with its `leads`.

`ids` are case clue, conclusion, character or location ids, or `opening`.
