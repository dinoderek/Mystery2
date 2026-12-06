# Blueprint Generation Flows

Case format: [clue graph](clue-graph.md); narrator context:
`docs/ai-runtime.md`.
“Input” goes to the model; “attached” pairs with its output; sessions
store ids.

## Generating a clue-graph case

`./dev generate` writes `clue-graph/4` cases from a
brief (`packages/blueprint-generator/src/clue-graph-brief.ts`). The default is one
author; `--strategy multi-agent` and `--strategy multi-agent-sequential`
use cooperating authors.
Locked-truth comparisons: [generation runbook](../evaluation/generate/README.md).
Prompt: `packages/blueprint-generator/src/clue-graph-prompt.md`; workspace:
`evaluation/generator-harness/template/README.md`. `--repair <n>` runs
up to `n` rounds while anything fails, two by default and five at most
(`evaluation/generate/repair.ts`): the agent fixes the faults `repair.json`
quotes as data, and the check and, with `--judge`, every judge reruns on the
case alone. Round 0 is kept. `--install` copies a
passing final case to `blueprints/clue-graph/`.

## Generating images

`./dev gen-images` (`scripts/generate-blueprint-images.mjs`) calls OpenRouter's Images API
(`POST /api/v1/images`) and writes each image to `<image_id>.png`. The aspect
ratio, checked against OpenRouter’s list, goes to the API and into the prompt.

Each PNG also gets a full-size WebP (`scripts/lib/compress-image.mjs`), or the
target fails. The game serves the WebP unless older than the PNG.
`npm run images:compress` backfills the rest.

Three phases keep images consistent:

| Phase | Image | Blueprint input | References | Patched into |
|---|---|---|---|---|
| 1 | Character portrait | `visual_direction`, the character's `first_name`, `appearance`, `personality` | none | `portrait_image_id` |
| 2 | Location scene | `visual_direction`, the location's `name` and `description` | portraits of characters there | `location_image_id` |
| 3 | Cover | the case's `cover` facts, `visual_direction`, `metadata.title` | portraits and scenes for the `cover`'s characters and locations | `metadata.image_id` |

A missing `cover` field defaults to the opening's facts, every character and
the opening location. References not made this run are read from disk.

- A portrait's backdrop is `visual_direction.portrait_background` when set,
  otherwise a built-in bokeh wash, and never depicts a mystery location.
- References use `input_references[]` in the prompt legend’s order; past the default model's limit of 10, the first 10 go, with a warning.
- `--chat-packets` writes the prompts and references for pasting into a
  chat.
- A case committed under `blueprints/` is never patched, so tracked file and
  untracked images cannot disagree: its images get fixed names
  (`packages/shared/src/image-ids.ts`), replacing the last ones, and the engine
  fills in any id the case does not name.

Artwork is optional.

## 3D scenes

Scene recipes are not generated here. `packages/shared/src/scene-schema.ts`
bounds a procedural recipe's shapes, transforms and animations, rejecting
executable fields and unknown references. Manifests live in
`blueprint-scenes/<blueprint-id>.json`, the config root's winning over the repo's
(empty) one; the endpoint serves only these, and a case without one has none.

## Narration at play

Every row also gets the profile's `reading_age`.

| Output | Source (role) | Case input | Other input | Attached |
|---|---|---|---|---|
| Menu line | `blueprints-list` (`one_liner`) | `metadata.title`, the first opening fact | — | — |
| Opening | `game-start` (`intro`); the notebook's Story | `opening.facts` | — | `metadata.image_id` |
| Arrival | the move action, `game-enter` (`ambience`) | The destination's name, `facts` and visible spot names; each character there's public face and `personality` | The last arrival there; whether visited before; lore | `location_image_id` |
| Search | the search action (`graph_search`) | The location's name, `facts` and visible spots; the named spot's clue, or candidates | History there; `search_query`; lore | — |
| Talk | the talk and ask actions (`graph_talk`) | Their state: first words, answers, tells, secrets not out (with any conclusion text a gate names), held clues; `wants`; `account`, secrets marked; `common_knowledge`; first-meeting appearance | History with that character; the line and earlier lines; lore; their lies | `portrait_image_id` (talk) |
| Farewell | the end-talk action (`talk_end`) | Location summaries; the public roster; the character's `personality` and found clues as notebook lines | History with that character; lore | `location_image_id` |
| Accusation start | the accuse action (`accusation_start`) | Location and timing; the public roster | All history, or none | — |
| Accusation | the accuse action (`graph_judge`; `graph_ending` when it ends) | The whole case and held clues; on a win the culprit conclusion and motive; the action count | The accusation so far; turns left; reasoning | — |
| Case questions | a post-win line (`graph_case_question`) | `truth`, conclusions, false statements' `why`, held clues | Ending, earlier questions | — |

A character's **public face** is their name, `sex` and `appearance`; the rest
reaches only their own conversation. Saved lines stand for
found clues. The engine checks each accusation ruling
([clue graph](clue-graph.md)).

## Evaluation

Judging: `docs/evaluation-pipeline.md`.
