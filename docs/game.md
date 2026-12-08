# The game

A children's text mystery that makes reading and writing a challenge worth
taking: explore, question, find clues, accuse, with no time limit. Player-facing
contract; prompts: `docs/ai-runtime.md`; screens: `docs/ui.md`.

## Who is who

- **The investigator** is the child, typing commands.
- **The narrator** is the AI: it describes, speaks as each character,
  judges what searches and questions earn, never contradicting the blueprint.
- **The blueprint** is the case: who did what, why, and where the clues are
  ([clue graph](clue-graph.md)).
- **The action count** (below) is shown and limits nothing.
- **The reading age** is the profile's: chosen at creation, changed in settings
  or by `age <n>`, read on every request and recorded on each narrated event; a
  profile without one is asked before its next game.

## Starting a case

The player picks a mystery, each with a line at their age. The opening has its
own page, pointing to the notebook, until a key or tap; then the narrator
describes the arrival.

## Commands and what they count

| Command | Effect | Actions |
|---|---|---|
| `move to <place>`, `go <place>` | Arrive somewhere; see who is there | 1 |
| `search` | Search the place itself | 1 |
| `search <anything>` | Search a particular spot | 1, or 0 if nonsensical |
| `talk to <name>` | Start a conversation | 1 |
| any line while talking | Ask the character | 0 |
| `bye`, `goodbye`, `see you`, `leave`, `end` | End the conversation | 0 |
| `accuse` | Open the accusation | 0 |
| `accuse <who> because <why>`, or a line in it | A line to the judge | 0 |
| `back`, `cancel`, `never mind`, `nevermind` | Leave it; spends it once probed | 0 |
| `notebook`, `n`, `Tab` | Open the case notebook | 0 |
| `locations`, `characters` | Open the notebook at Places or People | 0 |
| `age <n>` | Set the reading age, 6 to 11 | 0 |
| `help` | Help | 0 |
| `quit`, `exit` | Leave the case | — |

Nothing forces the accusation, and no narration mentions a deadline.

Parsing is strict: an unknown command gets the commands possible; `help`
always works.

## Changing the age

`age <n>` works in every mode and, like the settings page, sets the profile's
age for all its games. A game whose last recorded age differs saves one
`age_change` line ("From now on, the story is written for age N.") before it
narrates and when it is opened. Earlier text stays as written.

## Talking

The character remembers earlier questions and never invents who, when or where.

While talking, every line is said to the character except the end-talk words,
`age <n>`, `help`, `quit`/`exit` and `notebook`/`n`. That includes `accuse …`:
"I think you took it!" is answered in character. To accuse, say `bye` first.

A character answers from their account, opinions and timeless knowledge. They
never invent today’s events or scene routine. Secrets stay hidden until the
player puts to them more than they could hold out against: clues used in the
conversation, not merely held, a line of questioning, or a convincing bluff,
unless the secret is physical. Insisting or accusing earns nothing. A secret
may bring earlier ones out, and take back what was said; the notebook marks
it ([clue graph](clue-graph.md)).

## Searching

Each location has clues in the place itself and in two to four named spots
("under the desk"), some holding none.

- `search` searches the place itself; `search <anything>` the spot it names,
  judged leniently. Each gives at most one clue; nonsense is not counted.
- Arrival names the visible spots. A search landing on no visible spot ends
  with a game line naming each as `search <spot>` takes it, hinting nothing.
- A hidden spot is invisible, and finds nothing, until its pointer is held.
- Once everything is found, searches reveal nothing new.

## Moving

Arrival describes the place and who is there, consistently across visits, and
acknowledges a return.

## The notebook

A full-screen overlay, free in every mode:
**Story** (the opening as narrated), **Places** (where everyone is),
**People** (everyone met), and **Clues** (everything discovered, a statement
taken back marked so), with leads on what to do next.

Clues are grouped by where they came from, a place or a person, never by the
line of reasoning they serve, which would tell the child which are dead ends.

## The accusation

A conversation with the judge: `accuse` sets the scene; `accuse <who> because
<why>` is its first line. The judge asks who or why, probes, doubts, then rules
proven or not ([rule](clue-graph.md#accusation)), never confirming a name; a
right name alone is not a win. The sixth line gets a ruling.

Of three accusations, a ruling of not proven, or `back` once the judge has
probed, spends one. Spending the last loses, kindly, without the answer, to replay. Either ending says how many actions it took.

## When a case ends

A win briefly explains who, why, and how the clues showed it; then each line
is a free question until `done` or `Esc`, when, as after a
loss or `quit`, input gives way to `[ NOTEBOOK ]` and
`[ MYSTERY LIST ]`; `Tab` opens the notebook, any other key the list. Finished
cases reopen read-only.
