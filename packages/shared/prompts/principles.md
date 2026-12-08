# Story principles

What a good case is, stated once. The generator receives every principle and
every question as its self-check; each case judge receives the purpose and the
principles holding the questions it owns, with those questions only; code owns
the rest. `packages/shared/src/story-principles.ts` reads this file, and
`prompt-assembly.ts` puts it into the prompts word for word. A question line is
`<number>. <question> (owner: <judge id or code>[, advisory])`.

## Purpose

The game is for a child to feel what a detective feels: noticing something
odd, catching a person out, and working out the answer from what they found
themselves. A good case delivers each of the three at least once, at the
difficulty its brief asks for. The mystery is interesting, the challenge fits,
the clue graph is coherent, grounded and reasonable, and the people are
interesting.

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

The truth is what happened, complete enough to derive everything else: what
each person did, saw and could know, and what trace each act left. The deed
could really happen as told, and each person acts as such a person would. The
motive is one the player can follow and weigh. Each innocent suspect has a
secret that makes them look guilty. The culprit hides the deed as well as the
brief's difficulty asks.

4. Is the truth plausible in the real world, in mechanism and in behaviour? (owner: cg_truth_agreement)
5. Did the culprit conceal the deed as the difficulty asks? (owner: code)
6. Are the deed markers and clue-to-event references right? (owner: cg_truth_agreement)

## Clues

A clue is a trace of the truth, found where that trace would be: a thing in the
place it was left, or words from the person who saw or knows it. Evidence
states what can be seen, including signs of when (fresh, still warm), and never
what it means. A person tells what they would naturally tell and holds back
only what they have a reason to hide. The fact that singles out the culprit is
never free. Where reading evidence needs knowledge, a character who has it
supplies the reading as a statement.

2. Does any evidence state what it means? (owner: cg_free_surface)
7. Does each fact sit where it would naturally be? (owner: cg_character_knowledge)
8. Does someone who would know supply each reading the evidence needs? (owner: cg_character_knowledge)
9. Is anyone silent on what they would obviously know, with no reason to hide it? (owner: cg_character_knowledge)
11. Is the decisive fact earned? (owner: code)

## Characters

Each person is someone, not a clue-holder. They want something today that is
their own, and it colours how they talk. They sound unlike the others. They
have a view of the people around them. They can talk about their own world
beyond the clues, and whoever would know how something works can say so. They
hold back only what they have a reason to hide. One test sorts what they tell
freely: what happened today at a time is their account; an opinion of another
person is one of their views; anything else is about them. Anything bearing on
the answer is a clue, and belongs in none of them.

3. Does any `views` or `about` line state a fact that belongs in the account or in a clue? (owner: cg_free_surface)
10. Is each character distinct, with a want and views of their own? (owner: cg_character_grounding, advisory)

## Conclusions and routes

A conclusion is what the player works out, and it follows from the clues its
rule names, by the bar. The routes to the culprit are the real ways to prove
it: each is sound, each needs every clue it names, and no sound argument is
cheaper than the cheapest of them. An accusation need not rule out the other
suspects. The fact that singles out the culprit is marked decisive, and every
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
three deep. As narrative direction, not a check: an easy case can be solved by
an 8-year-old most times, a medium one by a 10-year-old, a hard one by a
12-year-old. A move, a search and starting a talk cost one action each; lines
within a talk cost nothing.

14. Does the case meet the brief's size and difficulty, measured over its sound routes? (owner: code)
