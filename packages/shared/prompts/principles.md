# Story principles

What a good case is, stated once. The generator gets all of it as its
self-check; each judge, the purpose and the sections holding its questions.
`packages/shared/src/story-principles.ts` puts it into the prompts word for word. A question line is
`<number>. <question> (owner: <judge id or code>[, advisory])`.

## Purpose

The game is for a child to feel what a detective feels: noticing something
odd, catching a person out, and working out the answer themselves. A good case delivers each at least once, at its brief's
difficulty, with an interesting mystery and people.

## Brief

The brief gives the story, its size and its difficulty. A brief's causal
claims are for the case to prove or correct, never to repeat in the opening.

## Opening

The opening frames the mystery and is where the player starts: what happened,
where, roughly when, how the investigator heard of it, and who they will meet
first or who is under suspicion. Whatever in it bears on the answer is a clue
given for free, and is declared as one. It never gives the cause, a link
between facts, or the fact that singles out the culprit.

1. Does anything free give away what is earned? (owner: cg_free_surface)

## Truth

The truth is what happened, complete enough to derive the rest: what each
person did, saw and could know, and what trace each act left. The deed
could really happen as told, and each person acts as such a person would. The
motive is one the player can follow and weigh. Each innocent suspect has a
secret that makes them look guilty. The culprit hides the deed as the difficulty
asks. The window, last known safe to found gone, is what a detective asks
everyone about; both ends are moments someone could fix, as by a clock.

4. Is the truth plausible in the real world, in mechanism and in behaviour? (owner: cg_truth_agreement)
5. Did the culprit conceal the deed as the difficulty asks? (owner: code)
6. Are the deed markers and clue-to-event references right? (owner: cg_truth_agreement)

## Clues

A clue is a trace of the truth, found where it would be: a thing where it was
left, or words from whoever saw or knows it. Evidence
states what can be seen, including signs of when (fresh, still warm), and never
what it means. A person tells what they would naturally tell and holds back
only what they have a reason to hide. Where reading evidence needs knowledge, a character who has it
supplies the reading as a statement.

2. Does any evidence state what it means? (owner: cg_free_surface)
7. Does each fact sit where it would naturally be? (owner: cg_character_knowledge)
8. Does someone who would know supply each reading the evidence needs? (owner: cg_character_knowledge)
9. Is anyone silent on what they would obviously know, with no reason to hide it? (owner: cg_character_knowledge)
11. Is the decisive fact earned? (owner: code)

## Characters

Each person has a distinct voice, a want and views of others. They account
for the window in rough time. Their schedules needn't line up with the deed.
Exact minutes need a reason, even in a lie.
Anything a character says that bears on the mystery is a clue, true or false
alike. Plain `text` is only for routine and texture outside the window. Give
alibis when asked. If that time is wholly secret, answer "where were you?"
with a covering lie. The account holds today's events, `views` holds
opinions and `about` holds timeless facts.

3. Does any `views` or `about` line state a fact that belongs in the account or in a clue? (owner: cg_free_surface)
10. Is each character distinct, with a want and views of their own? (owner: cg_character_grounding, advisory)
15. Can each character say where they were through the window, what they did and what they could not see? (owner: cg_character_knowledge)
16. Does every account entry overlapping the window name one of the character's clues? (owner: code)
17. Does each wholly secret window have a covering lie reached `asked`? (owner: code)
18. Can the player find what takes back each lie: a fact, or an approach a tell hints at? (owner: code)

## Conclusions and routes

A conclusion is what the player works out, and it follows from the clues its
rule names, by the bar. The routes to the culprit are the real ways to prove
it: each is sound, each needs every clue it names, and no sound argument is
cheaper than the cheapest of them. An accusation need not clear the others. The fact that singles out the culprit is marked decisive, and every
route holds one.

12. Can any clue on a route be skipped, logically or practically? (owner: cg_soundness)
13. Is `decisive` on the right fact: with everything but it, would the case fit another suspect equally well? (owner: cg_soundness)

## Sizes, difficulty and cost

Size counts the characters (suspects and witnesses), the places, the clues,
and the shortest route to the culprit in clues. Difficulty has three levers,
each the fewest over the sound routes without the confession: barriers before
the decisive fact (a gate or a hidden spot), lies that must be caught, and
chained inferences. Easy needs no barrier; medium needs one barrier or one
caught lie on every route; hard needs two on every route, and an inference
three deep. As direction, not a check: an 8-year-old usually solves an easy
case, a 10-year-old a medium one, a 12-year-old a hard one. A move, a search or starting a talk costs one action; lines in a
talk are free.

14. Does the case meet the brief's size and difficulty, measured over its sound routes? (owner: code)
