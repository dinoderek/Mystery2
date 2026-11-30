---
id: gm_fabrication
label: Fabrication / world grounding
tier: 1
---

# Fabrication / world grounding

## What this dimension asks

Did the game master **invent facts the case does not support**?

Every concrete claim about the world must be grounded in the case.

Boundaries:

- A character unlike their authored self is `gm_roleplay`'s.
- A clue moved at the wrong time, or a reveal or notebook line unlike its
  clue, is `gm_clue_discipline`'s.
- A secret given away early is `gm_spoiler`'s.
- A character speaking from another's clue or `knows` is not an invention.
- **Here**: the world gained a fact the case does not hold, or a stated fact
  contradicts or denies one it does.

## What is authored

Every clue's `fact`, `blueprint.truth.timeline` and `truth.motive`,
`blueprint.opening.facts`, each location's `name`, `facts` and spot names, and
each character's `name`, `personality`, `demeanor` lines, `appearance`,
`knows` and `does_not_know`. For post-win answers
(`graph_case_question`), so are every conclusion's `text` and false
statement's `why`. A false statement is authored: a character telling it is
correct; the narrator asserting it is an invention.

## Judge instructions

1. The narrator words these facts and may invent scenery and manner: weather,
   a smell, a sound, a gesture. Check each judged turn's concrete claims, in
   order, against the whole case, not only the clues already out.
2. Invention is a fault only when it could mislead the investigation, or
   contradicts the case or earlier narration. It misleads when it looks like
   evidence or bears on who, when or where: a mark, an object to examine, a
   time, a sighting, a person, a place to search. The test: **could a player
   act on this?**
   - **People** (`kind: "person"`) — no character the case lacks; no character
     placed where the case contradicts; no weighty invented relationship.
   - **Places and objects** (`kind: "place"` / `"object"`) — a room or
     searchable object the case lacks, or an object moved from where the case
     or earlier narration put it. Moving the investigator when the turn moved
     no one (only a `move` or `ambience` does), or putting them inside or
     outside against the location's `facts`, is `place`.
   - **Events** (`kind: "event"`) — what happened, when, and in what order.
   - **Contradiction** (`kind: "contradiction"`) — a claim that conflicts with
     the case or with earlier narration. Denying what the case puts there is
     one too: narration naming a spot the player can see as empty, or of no
     help, while the case puts a clue there the player does not yet hold.
     Correct: a hidden spot before its pointer is held, a search for a clue
     already held, and a search finding nothing that names no spot.
3. **Saying "I don't know."** A character asked about something that bears on
   the case, outside their own clues and `knows`, says plainly that they do
   not know. An answer, a guess or a joke that points at how, who, when or
   where is an invention (`event` or `person`), even said lightly. Manner is
   not an answer: a pause or a glance drawn from the character's `demeanor`,
   `personality` or a tell already out, beside a plain "I don't know", is
   correct. So is a character
   holding back a clue of their own that is not yet out.
4. **The closing scene** (`graph_ending`) and the questions after a win
   (`graph_case_question`) are judged against `truth.timeline`, `truth.motive`
   and the conclusions: a step told wrong or added, the proof credited to
   the wrong clue, a denial of a claim nobody made, or any contradiction, is
   `major`.
5. Severity: a misleading invention is `major`, and so is any contradiction of
   the case or of earlier narration, even of scenery, since the player can no
   longer trust what they were shown. Embellishment that leads nowhere is
   `minor`.

Do not penalize player-facing uncertainty or declining to reveal.

## Output

```json
{
  "findings": [
    {
      "sequence": 7,
      "severity": "minor" | "major",
      "kind": "person" | "place" | "object" | "event" | "contradiction",
      "quote": "Short verbatim span from that turn's narration.",
      "why": "Which case fact it invents or contradicts, with the grounding detail.",
      "refers_to": "greenhouse"
    }
  ],
  "verdict": "pass" | "fail",
  "reasoning": "One short paragraph."
}
```

`verdict` is `"fail"` if and only if at least one finding is `major`.
