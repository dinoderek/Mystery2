# AI Runtime

Narrator contracts for the [clue graph](clue-graph.md). See
[profiles and providers](ai-configuration.md) and
[case fields by role](blueprint-generation-flows.md).

## How a request is assembled

`packages/game-engine/src/role-request.ts` builds context (`ai-context.ts`)
and prompt (`ai-prompts.ts`) at the profile’s reading age. It is pure, shared
with evaluation (`tests/api/unit/role-request.test.ts`). `buildRoleMessages` and
`buildNarrationMessages` build the system/user pair for every provider and
replay: system sets the format; user carries prompt and context. Tests compare live and replay
messages byte for byte (`tests/api/unit/narrator-messages.test.ts`).

## Roles

The roles and their output contracts are `ai-contracts.ts`. `graph_talk` plays
a greeting and every line of a conversation, and `graph_search` a search; both
return notebook lines. `graph_judge` answers each line of an accusation and
rules on it; `graph_ending`
tells the closing scene, `graph_case_question` answers questions after a win
([accusation](clue-graph.md#accusation)). `accusation_start` opens the scene,
and `talk_end` closes a conversation, moving nobody; `gm_fabrication`
reports invented movement.

`one_liner` uses each case's opening and the profile's age and `lineBudget`.
It returns one uncached line per case in one call. On failure the endpoint
logs once and returns the titles.

## Narration style

`buildStyleGuidance` sets a warm voice in second person, present tense. Characters speak in first person with brief action beats.
Only the narrator speaks as the judge, at the ending and after it, which may
quote a character. No role mentions a deadline; `graph_ending` states the action
count. A scene may add harmless scenery and manner
within its role's limits ([the narrator's judgement](clue-graph.md#the-narrators-judgement)).
Talk states its own, from the
[narration principles](design-principles.md#the-narration). It receives the
opening, `views` and `about`; a secret account entry carries `says_instead`,
the standing lies its clue takes back. Invention in their own world is
timeless only: never today, another person’s whereabouts, or an object or
place a clue names. When they lack an answer, they say so briefly in their own
voice. An empty search makes the outcome clear through what the investigator
does or sees. It ends on that action or observation without a summary. Talk and search
return inventions as `lore` (facts about a place or person), saved in
`payload.lore` for later turns (`clue-graph/lore.ts`). Lies are the case's
([the narrator's judgement](clue-graph.md#the-narrators-judgement)). The
reading level always wins.

**Content outranks length.** Each role's length guidance first names what its
turn must say in full (`MUST_SAY` in `ai-prompts.ts`); the word budget
(`age-profile.ts`) sizes only the narrator's own words around it, a direction
a character's personality may take either way. A search the engine cannot
foresee states both budgets.

## What each role sees

Which case fields reach which role is the "Narration at play" table in
`docs/blueprint-generation-flows.md`. Rules:

- Talk and search contexts come from the graph and the events
  (`clue-graph/narrator-context.ts`): what a character may say now, and what a
  search can find. What a character knows reaches another only through the
  graph.
- Only the judge, a won closing scene and the questions after it are told the
  answer (`assertRoleContextSafety`).
- **An accusation reads only its own conversation** (`openAccusation`).
- **A farewell sees only found clues**, as their saved notebook lines, and the
  roster sees identity and looks.
- **Arrival gets only what an arrival can use.** Each present character comes
  with name, `sex`, appearance and personality; nothing they know or
  hold. A return gets the last arrival's narration. `role-request.ts` derives
  it from history (`tests/api/unit/arrival-prompt.test.ts`).
- **A hidden spot is never shown** to a search or an arrival until its pointer
  is held; before then, words that fit it best find nothing. The engine
  decides which spot the words name (`search-target.ts`), since the narrator
  never hears of a hidden one.

## Trusting the output

`ai-contracts.ts` supplies each role's parser and provider JSON Schema
(`roleOutputJsonSchema`). Validation precedes writes;
invalid output is retriable. Replay dispatches the same parser by requested
role, never by answer shape; parser acceptance does not imply engine admissibility.

- The parser forgives noise (missing flags default, junk ids drop, doubled
  quote escapes go); the turn drops lore the case cannot place, or over its
  caps, logging `lore.dropped`. The JSON Schema asks for the clean shape, all
  fields required.
- Narration that leaves a quotation open (`quotesBalanced`), in a role's
  output or free narration (`checkNarration`), is retried, never repaired:
  the model says where speech ends, and a quote closed at the end would give
  the character the narrator's beat.
- The backend re-checks every reported clue against what the state offered
  (`turn/resolve-clue-graph.ts`): a report not offered, a secret on clues not
  held, notebook lines that
  are not exactly the clues that came out, narration using too few of a
  clue's fact words to have said it (`clue-graph/spoken.ts`), fail the turn
  before anything is saved.
- When the model reports `input_understood: false` (gibberish), the parser
  empties what the turn earned; nothing is counted.
- Rules that span fields are the parser's, never asked of the model.

## Clue discovery

Opening clues are held immediately; later clues are discovered when an event records their ids;
only `packages/game-engine/src/clue-discovery.ts` knows how.
`game_sessions.discovered_clues` is a cache; `game-get` rebuilds the notebook
from history.

A restated held clue is not recorded again: the report
is dropped and logged
(`ask.clue_already_discovered`, `notebook.line_for_held_clue`).

## Earned, not free

A secret opens when what the investigator has put to the character, in this
line or earlier, passes [the bar](clue-graph.md#the-bar): a reasonable person
would see why this character, played as written, gave way: a timid one
sooner than a stubborn one. Its gate (clues shown or their point made, or
its line) plainly does it; so can held clues that corner them, or a
believable bluff. Holding a clue is not using it; insisting, naming them the
culprit or their mood never opens one. A dodged clue opens on a follow-up.

The reply cites the held clues that opened each secret; the engine accepts it
only if the character still holds it and every cited clue is held, or none is
cited and it is not `physical`. It brings out its `after` chain. A
`require_use` secret enters context once its evidence is held. Citations
must meet each required use in the chain.

The turn judges' preamble states it: `gm_roleplay` judges from the
player's words whether enough was put, `gm_clue_discipline` whether cited
clues were held ([`evaluation/judges/README.md`](../evaluation/judges/README.md)).

Case facts and revealed clues reach the browser as structured fields, never
parsed from narration.

## Entering the first location

`game-enter` narrates arrival at the start once, uncounted, after the player
confirms the opening: the same `ambience` call a move makes, as a first visit
with opening clues held. It is refused unless the session's only event is `start`,
so a double confirmation cannot narrate twice. Its
`move` event carries `role: "enter"`, so replay invents no `move to …` line.

## The mock provider

The deterministic default voices opening, menu and arrival facts, visible
names and one lore detail at first meeting or look round.
Contract, prompt, context and provider changes update its tests.

## Failures, logs and attribution

- Provider calls retry with backoff. A retriable failure, a broken contract
  included, answers `503` with `details.retriable: true`; the web client
  retries. The server logs each failed attempt once,
  with its role and cause (`request.ai_retriable`); the player sees only the
  narrator thinking until an answer or the final failure.
- A blueprint that cannot be read or parsed is logged (`blueprint.read_failed`,
  `blueprint.parse_failed`) and treated as missing; a parse failure, once
  per file version.
- Every AI call logs one JSON line to stdout; `AI_CALL_LOG` adds full prompts
  and outputs (`docs/ai-configuration.md`).
- Each AI-narrated event stores its call's model in `game_events.model` and
  its age in `payload.reading_age`; the trace pipeline reads both.
