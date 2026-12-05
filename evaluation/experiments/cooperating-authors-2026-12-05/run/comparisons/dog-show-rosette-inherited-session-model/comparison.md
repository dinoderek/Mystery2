# Generation comparison

Final comparison: **comparable**. First-pass comparison: **comparable**.

Frozen truth SHA-256: `8c54f529a1a60207f1ede50f3f6e03295ccf10995b992bf0e053f16200704358`.

Both arms are checked against the same hidden truth, identity roster and brief. The detective remains human. Routes are minimal evidence sets costed by the game's existing movement, search and conversation rules; they are not play transcripts, independent paths, measured human success rates or a judgement of prose.

The same repair ceiling gives both methods the same number of repair opportunities. It does not give them equal computation: all team, repair and judge calls are counted. Missing usage remains unknown. More routes alone do not establish a better mystery; read the clue graph and independent judges alongside the counts.

| Metric | single-agent | multi-agent |
|---|---|---|
| First pass passed | false | false |
| Final passed | false | true |
| First-pass judge findings | 3 major / 3 minor / 0 other | 2 major / 2 minor / 0 other |
| Final judge findings | 3 major / 0 minor / 0 other | 0 major / 0 minor / 0 other |
| Generator models | inherited-session-model | inherited-session-model |
| Repair limit / completed | 2 / 2 | 2 / 1 |
| Feasible evidence routes | 3 | 2 |
| Routes without confession | 1 | 1 |
| Cheapest route without confession (turns) | 6 | 9 |
| Turns spare on that route | 10 | 7 |
| Production / judge calls | 3 / 15 | 6 / 10 |
| Total attempts / retries | 18 / 0 | 16 / 0 |
| Actual cost (USD) | No cost reported; 18 attempt(s) unreported | No cost reported; 16 attempt(s) unreported |
| Reported input / output tokens | Unreported | Unreported |
| Attempts without token reports | 18 | 16 |
| Elapsed milliseconds | 1769931 | 2013303 |
| Final judges | cg_soundness: fail; cg_truth_agreement: fail; cg_character_grounding: pass; cg_character_knowledge: pass; cg_step_sense: fail | cg_soundness: pass; cg_truth_agreement: pass; cg_character_grounding: pass; cg_character_knowledge: pass; cg_step_sense: pass |

## single-agent

Result: [result.json](../../dog-show-rosette-inherited-session-model-single-agent/result.json)

First pass case: [blueprint.json](../../dog-show-rosette-inherited-session-model-single-agent/blueprint.json)

Final case: [rounds/2/blueprint.json](../../dog-show-rosette-inherited-session-model-single-agent/rounds/2/blueprint.json)

### Final evidence routes

| Route | Required clue IDs | Turns | Needs confession |
|---|---|---:|---|
| 1 | tilly_confession | 6 | Yes |
| 2 | dove_last_saw_rosette, okafor_blue_item, tilly_admits_blue, oliver_stall_account, dove_cup_work | 6 | Yes |
| 3 | recovered_rosette, okafor_blue_item, dove_last_saw_rosette, oliver_stall_account, dove_cup_work | 6 | No |

Shared leaves on feasible routes without confession: dove_cup_work, dove_last_saw_rosette, okafor_blue_item, oliver_stall_account, recovered_rosette. These are rule leaves; prerequisites may impose further bottlenecks.

## multi-agent

Result: [result.json](../../dog-show-rosette-inherited-session-model-multi-agent/result.json)

First pass case: [blueprint.json](../../dog-show-rosette-inherited-session-model-multi-agent/blueprint.json)

Final case: [rounds/1/blueprint.json](../../dog-show-rosette-inherited-session-model-multi-agent/rounds/1/blueprint.json)

### Final evidence routes

| Route | Required clue IDs | Turns | Needs confession |
|---|---|---:|---|
| 1 | tilly_taking, tilly_storage, recovered_rosette | 3 | Yes |
| 2 | table_paw_print, tent_mud, okafor_washing_history, dove_last_rosette, oliver_stall_account, dove_busy_stall, oliver_bun_admission, okafor_blue_frill, recovered_rosette, tilly_denial | 9 | No |

Shared leaves on feasible routes without confession: dove_busy_stall, dove_last_rosette, okafor_blue_frill, okafor_washing_history, oliver_bun_admission, oliver_stall_account, recovered_rosette, table_paw_print, tent_mud, tilly_denial. These are rule leaves; prerequisites may impose further bottlenecks.
