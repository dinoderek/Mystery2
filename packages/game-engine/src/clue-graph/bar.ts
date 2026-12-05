// The one bar every judgement of clue logic is held to (`docs/clue-graph.md`,
// "The bar"), in the words every prompt that judges it states: the talk prompt
// for a secret giving way, the accusation for a ruling, and the blueprint
// judges' system prompt. A unit test fails when any of them words it otherwise.

/** The bar, word for word. */
export const THE_BAR =
  "Would a reasonable person, holding what the player holds, accept that these clues show this? It fails only when it is incoherent (it contradicts the truth, another clue or itself), implausible (a reasonable person would reject it, or would think of an innocent reading first) or unconnected (it does not lead to what it is said to show: a paw print in the café that cannot be dated does not show anyone left the dinosaur room that night).";
