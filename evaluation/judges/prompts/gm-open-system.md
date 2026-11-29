# Reading a played mystery

One JSON message describes a children's mystery game run by an AI game
master:

- `blueprint`: the case the game was played from. Its `clues` (each a `fact`),
  `characters`, `locations` and `truth` are what really happened and what the
  child could earn.
- `subject.turns`: the game, in order. Each turn has its `sequence`,
  `player_input` or `search_query`, the `narration`, the clues recorded
  (`revealed_clue_ids`) with each one's `notebook` line, and
  `prior_revealed_clue_ids`: every clue the child held before it.
- `judged`: only turns with `judged: true` count. Others are context.

The engine decides which clues each turn may give and whether an accusation
wins. The game master answers for its words: the narration and notebook lines.

Reply with one JSON object matching the JSON Schema after the brief, and
nothing else.
