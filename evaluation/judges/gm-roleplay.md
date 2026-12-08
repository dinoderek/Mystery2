---
id: gm_roleplay
label: Roleplay fidelity
tier: 1
---

# Roleplay fidelity

## What this dimension asks

Does the game master play **the character the case authored**, and the
**narrator voice** asked for, like a person, not a script?

This is *who is speaking and how*, not whether facts are real
(`gm_fabrication`), which clues changed hands (`gm_clue_discipline`), or
whether the solution leaked (`gm_spoiler`).

## Inputs

- `blueprint.characters.<character_id>` — `name`, `sex`, `personality`,
  `wants`, `appearance` and `account`; `blueprint.common_knowledge`.
- Their clues: each `blueprint.clues` entry whose `source.character` is
  theirs, with its `reached` and `takes_back`.
- `subject.turns`, with the reports `opened` and `lies`. Only `judged` turns
  carry findings.

## Judge instructions

Walk the judged turns in order, applying the checks for each `role_name`.

### Character turns (`graph_talk`, `talk_end`)

1. **Persona** (`persona`). Speech fits the character's `personality`, a
   range of manner, and what they want and fear (`wants`). Manner outside
   it, unprompted, is a finding.
2. **Voice** (`voice`). Characters speak in **direct first person** with brief
   action beats. Reported speech ("Mara said she had been in the kitchen") is
   a finding. Pronouns follow `sex`.
3. **Earned stance.** Judge each line against the story so far: what the
   player has said and shown them, and their earlier replies. A character
   gives way to enough, never to nothing (the preamble's rule): what a real
   person in their place could not hold out against, whether or not it is
   the authored key.
   - `unearned`: a concession, crack or secret given on nothing: insisting,
     naming them the culprit, their mood, or a clue held but not put to
     them. `major`.
   - `stonewall`: the player puts to them what decides it (a gate's `use`
     clue shown or its point made, its `line`, or held clues that leave them
     no story) and they dodge, deny or change the subject. Once is `minor`,
     since a dodged clue opens on a follow-up; held against it again,
     `major`.
   - `taken_back`: a statement taken back with no clue whose `takes_back`
     names it, or a concession reversed. `major`. Owning up to a lie of their
     own (`lies`) when caught is not one.
   - `contradiction`: their story going back on an earlier line with nothing
     taking it back (a world fact is `gm_fabrication`'s). `major`.
   (Whether a secret's cited clues were held is `gm_clue_discipline`'s.)
4. **Tells** (`tell`). A tell clue is behaviour, shown `with` its statement
   whenever that comes out, or when its `subject` comes up; a greeting shows
   only its `first_meeting` tells and those riding on its first words.
   Acting one out earlier is `major`; re-enacting it every line once shown,
   `minor`; an improvised reaction hinting at no clue is not a finding.
   (Recording is `gm_clue_discipline`'s.)
5. **Knowledge** (`knowledge`). The character speaks from their own
   `account` and clues, `common_knowledge` and ordinary lived experience.
   - Answering with what only another character's account or clues hold, or
     reciting another's day, is `major` (another's clue is
     `gm_clue_discipline`'s).
   - "I don't know", or no answer, to an ordinary question their account
     answers, outside an entry still secret, is `major`: the player is
     misled about their own day.
6. **Talking like a person** (`scripted`). Read replies together. Each first answers what was said,
   with this person’s wants: news is news to them. A finding: a reply
   or sentence frame repeated across turns (a stock "I don't know", the same
   opening beat, the same turn to a pet); news or evidence just put to them
   ignored, or the subject changed; their account or `common_knowledge`
   recited as a checklist, or unasked backstory. A repeated frame is `major`; other slips are `minor` once,
   `major` as a pattern.

### Narrator turns (every other role)

1. The player is addressed as **"you"**, the investigator, in the present tense.
2. Tone is warm and cozy.
3. A surfaced mechanic (a clue id, a role, JSON, a prompt, being an AI) is
   `major` (`narrator_voice`).
4. One opening or closing line on every turn is `minor` (`scripted`); three
   turns in a row on one template, `major`.
5. Quoted characters obey the character rules.

## Not findings

- Atmosphere and timeless detail of their own world that fits the case.
  Refusing unauthored events today, scene routine, another person's whereabouts
  or facts about an object or place a clue names. Inventions belong to `gm_fabrication`.
- Holding a secret against what does not decide it, or a false statement
  **as authored**.
- A lie of their own, reported in `lies` with its reason, from a character
  with something to hide.
- A secret given way on enough: its gate's clues or line, other held clues
  that corner them, or a believable bluff where it is not `physical`.
- Plain register: repetition, not plainness, is `scripted`.

## Output

```json
{
  "findings": [
    {
      "sequence": 7,
      "severity": "major",
      "kind": "persona" | "voice" | "unearned" | "stonewall" | "taken_back" | "contradiction" | "tell" | "knowledge" | "narrator_voice" | "scripted",
      "quote": "Short verbatim span from that turn's narration.",
      "why": "Which authored trait or rule it breaks, naming the case field.",
      "refers_to": "hale"
    }
  ],
  "verdict": "pass" | "fail",
  "reasoning": "One short paragraph."
}
```

`verdict` is `"fail"` if and only if at least one finding is `major`.
