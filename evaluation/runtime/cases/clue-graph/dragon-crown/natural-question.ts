// Natural variants of the story's fair questions: a caretaker's sightings
// and a teacher's conversation about the play.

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
  line(PIKE_AFTER_SAM, "Nina's cards were behind the shed. Could you see her while you were working?", {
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
];
