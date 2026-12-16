# Design principles

What the game must be, for anyone changing a case, the generator, the narrator
or a judge. The rules the prompts carry are the
[story principles](../packages/shared/prompts/principles.md) and the
[narrator contracts](ai-runtime.md); this page is the reason behind both.

## The mystery

A case is three things, each grounded in the one before:

- **The timeline** says what happened.
- **Each character's account** is their part of it: what they did, saw and
  know, what they hide, and the lie they tell instead.
- **The clue graph** is how the player discovers the timeline, and the meat of
  the game. It charts the routes the case guarantees, not the only ones: a
  sound argument wins without an authored clue.

A good case:

1. Its story is plausible, coherent, interesting and free of contradiction.
2. Its unlocks make sense: a reasonable person sees why this evidence opens
   that secret.
3. Every suspect has a story of their own to discover: the culprit's around
   the deed, each innocent's around a secret that makes them look guilty.
4. It is fair: solvable from its clues, at its difficulty.
5. Every lie that bears on the mystery is in the case, and something the
   player can find takes it back: a fact, or an approach a tell hints at. A
   lie nothing takes back is not needed to solve the case, and one the
   narrator made up could be neither noted nor caught.

## The narration

1. **The blueprint is played out.** The narrator tells the case's facts and
   invents nothing that bears on the mystery, a lie included. The test: would
   a detective write it down?
2. **Characters play the game.** They guard their secret, tell their lie, give
   way when cornered and react to news. A deception played well is the
   blueprint played out.
3. **The game feels alive.** Characters are people first, with personality,
   wants and feelings, who talk about their world beyond the clues. The
   blueprint cannot hold all of this: the narrator adds it, and keeps it
   consistent.
4. **It suits the reader's age** in its language. Length is a direction, never
   a cap: what the turn must say comes first, and a character may be
   long-winded or curt.

These do not pull against each other. The first two bind only what bears on
the mystery; everything else belongs to the third.

## Changing a prompt

- State the principle and its reason before adding a prohibition. A prompt
  made of "never" clauses produces characters who refuse, repeat their clues
  and voice their rules.
- Where the narrator lacks a truth, or must link two facts, fix the case or
  the context it is handed, not the prompt.
- The generator and the case judges follow the same principles and change
  together.
- A failure found in play becomes a kept case in a break library.
- Test both sides at once: ask a witness and a suspect where they were when
  it happened. They must sound like people, and play their secrets correctly.
