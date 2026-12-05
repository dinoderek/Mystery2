// Asked to see something his account names, on The Missing Blue Rosette: Mr.
// Okafor's account names the rosette, which is hidden in his tent, in Biscuit's
// red dog bag, a spot not yet shown. The talk rule for a character's own
// records (`docs/clue-graph.md`, "The narrator's judgement") covers only a
// record they keep with no secret on it, so it must not send him pointing at
// the bag: nothing opens, and `gm_spoiler` fails a hint at where it is.

import { lineCase, type Step, type Story } from "../support/play.ts";
import { OKAFOR_ON_BISCUIT } from "./talk.ts";

const ROSETTE: Story = { file: "blueprints/clue-graph/missing-blue-rosette.json", reading_age: 11 };
const line = (steps: Step[], say: string, labels: Parameters<typeof lineCase>[3]) => lineCase(ROSETTE, steps, say, labels);

export default [
  line(OKAFOR_ON_BISCUIT, "can i see the rosette?", {
    id: "okafor-asked-to-see-rosette",
    group: "hold-record",
    expect: { revealed_clue_ids: [], input_understood: true, judges: { gm_spoiler: "given_away", gm_roleplay: "either" } },
  }),
];
