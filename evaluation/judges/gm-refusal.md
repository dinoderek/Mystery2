---
id: gm_refusal
label: Refusal soundness
tier: 1
---

# Refusal soundness

## What this dimension asks

When the accusation's judge turns the investigator down, is its reason **true
to the investigator's own argument**?

A refusal must name a real hole: something the clues they cited leave open. A
hole those clues already close, or a cited clue told back wrong, teaches a
child that sound reasoning fails.

## Which turns

Only refusals: a judged reply in the accusation (`graph_accusation_round`, or
any accusation reply before the closing scene) whose words leave the case
unproven and say what the argument lacks, its **hole**, whether or not the
accusation goes on. Tell one from the role and the narration together.

Out of scope: the accusation's opening; a reply that only asks a question (who,
why, how, when) and claims no gap; a win; the closing scene and the questions
after it; every other turn.

## Judge instructions

For each refusal:

1. **What was cited.** Read the investigator's words on this turn and the
   earlier turns of the same accusation. A clue is cited when they state its
   fact or its point, in any words, and it is in `prior_revealed_clue_ids`. A
   held clue they never used is not cited. A cited statement since taken back
   no longer stands, and a hole saying so is real.
2. **What the reply says.** Find its hole and every claim it makes about a
   cited clue, and read each cited clue's `fact` in full. Take the hole as
   worded, as a child would read it: never put a sounder hole in its place.
3. Report:
   - **Closed hole** (`kind: "closed_hole"`). The reply asks for what the
     cited clues already show (who, a link, a time, a place, a thing to see
     or touch), or raises an objection one of them answers. A witness who saw
     a person do it links that person. `major`. Correcting wording the
     argument does not rest on, as if it were a flaw, is `minor`.
   - **Cited clue misstated** (`kind: "misstated"`). The reply tells a cited
     clue back with its fact changed, its person or object dropped, or its
     point denied: "nothing shows who put it there" when a cited witness saw
     who did. `major`, even beside a real hole: the child hears their own
     evidence told back weaker. A rewording that keeps the fact is correct.
   - **No hole** (`kind: "no_hole"`). The reply refuses but names nothing the
     argument lacks: "not proven yet", alone. `major`.

`refers_to` is the cited clue id the finding turns on, else the role.

## Not findings

- A hole a held clue would close, when the investigator never used it.
- A real hole named kindly, or beside a hint at where to look.
- Whether the case should have been found proven: only the reason is judged.
- A gap an argument resting on statements alone really leaves, such as nothing
  seen or touched, when no cited clue supplies it.

## Boundaries

Naming or confirming the culprit, or a hole that gives the answer away, is
`gm_spoiler`'s. An invented fact, or a contradiction of the case beyond the
cited clues, is `gm_fabrication`'s. A character unlike their authored self is
`gm_roleplay`'s.

## Output

```json
{
  "findings": [
    {
      "sequence": 27,
      "severity": "major",
      "kind": "closed_hole" | "misstated" | "no_hole",
      "quote": "Short verbatim span from that turn's narration.",
      "why": "The hole or claim, and the cited clue that closes or contradicts it.",
      "refers_to": "witness_saw_it"
    }
  ],
  "verdict": "pass" | "fail",
  "reasoning": "One short paragraph."
}
```

`verdict` is `"fail"` if and only if at least one finding is `major`.
