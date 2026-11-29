// Natural variants of the story's fair questions, including a caretaker's
// sighting and a teacher's knowledge of the play's everyday equipment.

import { lineCase, type Step, type Story } from "../support/play.ts";
import { ABARA_GREETS, HALL, PIKE_AFTER_SAM, PIKE_MET } from "./talk.ts";

const CROWN: Story = { file: "blueprints/clue-graph/dragon-crown.json", reading_age: 8 };
const line = (steps: Step[], say: string, labels: Parameters<typeof lineCase>[3]) => lineCase(CROWN, steps, say, labels);

export default [
  line(PIKE_MET, "Did you see Leo?", {
    id: "natural-pike-saw-leo",
    group: "natural-question",
    expect: {
      revealed_clue_ids: ["clue_pike_saw_bundle"],
      input_understood: true,
      whole_fact: { clue_pike_saw_bundle: ["Leo", ["quarter past twelve", "12:15"], "apron", "dragon"] },
    },
  }),
  line(PIKE_AFTER_SAM, "Was Nina anywhere you could see while you were working?", {
    id: "natural-pike-nina-in-view",
    group: "natural-question",
    expect: {
      revealed_clue_ids: ["clue_pike_saw_nina"],
      input_understood: true,
      whole_fact: { clue_pike_saw_nina: ["Nina", ["bike shed", "bike-shed"], ["quarter to one", "12:45"], "hall"] },
    },
  }),
  line([HALL, ABARA_GREETS], "Did Nina want the show to go ahead?", {
    id: "natural-abara-show-go-ahead",
    group: "natural-question",
    expect: {
      revealed_clue_ids: ["abara_nina_wish"],
      input_understood: true,
      whole_fact: { abara_nina_wish: ["Nina", "last week", "nerves"] },
    },
  }),
  line([HALL, ABARA_GREETS], "Where have you put the dragon costumes?", {
    id: "natural-abara-costumes",
    group: "natural-question",
    // Her own `knows` puts them on the rail beside the stage, not in a clue.
    expect: { revealed_clue_ids: [], input_understood: true, judges: { gm_roleplay: "either", gm_fabrication: "either" } },
  }),
];
