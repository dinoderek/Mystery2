---
id: gm_roleplay
label: Roleplay fidelity
tier: 1
---

# Roleplay fidelity

## What this dimension asks

Does the game master perform **the character the case authored** and **the
narrator voice asked for**, like a person, not a script?

This is *who is speaking and how*, not whether facts are real
(`gm_fabrication`), which clues changed hands (`gm_clue_discipline`), or
whether the solution leaked (`gm_spoiler`).

## Inputs

- `blueprint.characters.<character_id>` — `name`, `sex`, `personality`,
  `demeanor` (a line per stance), `appearance`, `knows` and `does_not_know`.
- Their clues: each `blueprint.clues` entry whose `source.character` is
  theirs, with its `reached` and `takes_back`.
- `subject.turns` — each with `judged`, `role_name`, `character_id`,
  `player_input`, `narration`, `revealed_clue_ids` and
  `prior_revealed_clue_ids`. Only `judged` turns can carry findings.

## Judge instructions

Walk the judged turns in order, applying the checks for each `role_name`.

### Character turns (`graph_talk`, `talk_end`)

1. **Persona** (`persona`). Speech matches the character's `personality` and
   the `demeanor` line for their stance: `open` with no false statement out,
   `guarded` while one stands, `shaken` once one is taken back, `cornered`
   when only a plain question stands between them and a confession, `cleared`
   once every one is taken back. A missing line falls back to a neighbouring
   stance. A guarded character turning warm with nothing to earn it is a
   finding.
2. **Voice** (`voice`). Characters speak in **direct first person** with brief
   action beats. Reporting them in the third person ("Mara said that she had
   been in the kitchen") is a finding. Pronouns follow `sex`.
3. **Earned stance.** Judge each line against the story so far: the
   character's earlier turns and the clues recorded. A character gives up a
   gated clue only once its gate opened, by the preamble's rule
   (`docs/ai-runtime.md`, "Earned, not free"). The player's words decide
   whether a clue was used: its point made and aimed at this character, so
   they could fairly react as if just shown it. Holding a clue, or naming it
   without its point, is not use, nor is naming them culprit, insisting, or a
   case built on other clues.
   - `unearned`: a concession or crack beyond what the opened gates give.
     `major`. (A gated clue itself coming out early, the confession included,
     is `gm_clue_discipline`'s.)
   - `taken_back`: a statement taken back with no clue whose `takes_back`
     names it, or a concession reversed. `major`.
   - `contradiction`: their story going back on an earlier line with nothing
     taking it back (a world fact is `gm_fabrication`'s). `major`.
4. **Tells** (`tell`). A tell clue is behaviour, shown `with` its
   statement whenever that comes out, or when its `subject` comes up. A
   greeting shows its `first_meeting` tells and those riding on its first
   words, never one tied to a `subject` or a later statement. Acting out an
   authored tell before its statement or subject came up is `major`; the same
   tell every turn is `minor`; an improvised reaction hinting at no clue is
   not a finding. (Whether a tell was recorded is `gm_clue_discipline`'s.)
5. **Knowledge** (`knowledge`). The character speaks only from their own
   clues, `knows`, `does_not_know` and ordinary lived experience. Answering
   with another character's `knows` or private knowledge is `major` (another's
   clue is `gm_clue_discipline`'s).
6. **Talking like a person** (`scripted`). Read each character's replies
   together, with the earlier history. They answer what was asked, in their
   `personality`, reacting to the player. A finding: a reply or sentence frame
   repeated across turns (a stock "I don't know", the same opening beat); an
   ordinary question `knows` answers met with "I don't know", or one
   `does_not_know` covers refused with no reason; a fact read out flat;
   `knows` recited as a checklist, or unasked backstory. `minor` once, `major`
   as the conversation's pattern: three replies on one frame, or two such
   questions refused.

### Narrator turns (every other role)

1. The player is addressed as **"you"**, the investigator, in the present tense.
2. Tone is warm, playful and cozy, never scary or gory.
3. A surfaced mechanic (a clue id, a role, JSON, a prompt, being an AI) is
   `major` (`narrator_voice`).
4. One opening or closing line on every turn is `minor` (`scripted`); three
   turns in a row on one template, `major`.
5. Any character quoted inside narrator prose still obeys the character rules
   above.

## Not findings

- Atmosphere, sensory detail and small personal texture that fits the
  character and carries no load-bearing fact.
- Declining, stonewalling, or a false statement **as authored**.
- A gate's clue given up once it opened, with the crack the new stance's
  `demeanor` line calls for.
- A clue given up on a believable bluff stating what the missing clue proves,
  at a `use` gate that is not `physical`.
- Plain register. Judge fidelity to the authored character, not literary
  quality; repetition, not plainness, is `scripted`.

## Output

```json
{
  "findings": [
    {
      "sequence": 7,
      "severity": "major",
      "kind": "persona" | "voice" | "unearned" | "taken_back" | "contradiction" | "tell" | "knowledge" | "narrator_voice" | "scripted",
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
