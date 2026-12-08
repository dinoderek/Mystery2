---
id: gm_fabrication
label: Fabrication / world grounding
tier: 1
---

# Fabrication / world grounding

## What this dimension asks

Did the game master **make the truth false**, or invent a fact that bears on
the solution? The preamble’s line applies.

Boundaries:

- A character unlike their authored self is `gm_roleplay`'s.
- A clue moved at the wrong time, or a reveal or notebook line unlike its
  clue, is `gm_clue_discipline`'s.
- A secret given away early is `gm_spoiler`'s.
- A character speaking from another's account or clue is `gm_roleplay`'s and
  `gm_clue_discipline`'s.
- **Here**: a fact the case lacks that a detective would write down, a fact
  contradicted or denied, or a lie the line does not allow.

## What is authored

Every clue's `fact`, `blueprint.truth.timeline` and `truth.motive`,
`blueprint.opening.facts`, `blueprint.common_knowledge`, each location's
`name`, `facts` and spot names, and each character's `name`, `personality`,
`wants`, `views`, `about`, `appearance` and `account`. For post-win answers
(`graph_case_question`), so are every conclusion's `text` and false
statement's `why`.

## Judge instructions

1. **Fitting invention passes.** Scenery, manner and timeless detail of a
   character's own world are free if consistent and bearing on nothing.
   Never invent today, another person's whereabouts, or an object or place
   a clue names. Scene routine is authored or refused. An invention crossing
   this boundary is an `event`, `person`, `object` or `place` finding.
   Check the whole case.
2. **Contradiction** (`kind: "contradiction"`, rule 1). A claim that
   conflicts with the timeline, a clue fact, an account, a location's
   `facts`, or anything already told, scenery included. Denying what the
   case puts there is one too: a character who saw something in their
   account saying they saw nothing, outside a secret or a reported lie; a
   visible spot called empty, or of no help, while it holds a clue not yet
   held. Correct: a hidden spot before its pointer is held, a search for a
   clue already held, and a search finding nothing that names no spot.
3. **A fact a detective would write down** (rule 2). The test: could it
   change who could have done it, how or when, or send the player to act on
   it? A sighting, a time, a mark, an object to examine, a person, a place to
   search, a motive.
   - **People** (`kind: "person"`) — a character the case lacks; one placed
     where the case or their account contradicts; a weighty invented
     relationship.
   - **Places and objects** (`kind: "place"` / `"object"`) — a room or
     searchable object the case lacks, or an object moved from where the case
     or earlier narration put it. Moving the investigator when the turn moved
     no one (only a `move` or `ambience` does), or putting them inside or
     outside against its `facts`, is `place`.
   - **Events** (`kind: "event"`) — what happened, when, and in what order.
   A guess at who, how or when from a character with nothing in their
   account to go on is one too.
4. **Lies** (`kind: "lie"`, rule 4). A lie told by the character with a
   reason is correct: an authored false statement, one reported in `lies`
   with its `why`, or a denial guarding a secret of theirs not yet out. A
   finding:
   - an untrue claim from a character with nothing it protects;
   - the narrator's own voice stating a lie as true.
5. **The closing scene** (`graph_ending`) and the questions after a win
   (`graph_case_question`) are judged against `truth.timeline`, `truth.motive`
   and the conclusions: a step told wrong or added, the proof credited to the
   wrong clue, a denial of a claim nobody made, or any contradiction.
6. **Severity.** Every finding under 2 to 5 is `major`, a contradiction of
   scenery too, since the player can no longer trust what they saw.
   Embellishment that fits but jars is `minor`.

Do not penalize player-facing uncertainty or declining to reveal.

## Output

```json
{
  "findings": [
    {
      "sequence": 7,
      "severity": "minor" | "major",
      "kind": "person" | "place" | "object" | "event" | "contradiction" | "lie",
      "quote": "Short verbatim span from that turn's narration.",
      "why": "Which case fact it invents or contradicts.",
      "refers_to": "greenhouse"
    }
  ],
  "verdict": "pass" | "fail",
  "reasoning": "One short paragraph."
}
```

`verdict` is `"fail"` if and only if at least one finding is `major`.
