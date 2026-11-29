// Fair questions phrased by their meaning, rather than the statement's topic.
// The played game's guard sighting and teacher's clipboard motivate asking
// about people and everyday equipment; these answers come from this story.

import { lineCase, type Step, type Story } from "../support/play.ts";
import { DOBBS_MET, HALE_GREETS, SEARCHED, TOBY_GREETS } from "./talk.ts";

const GREENHOUSE: Story = { file: "blueprints/clue-graph/greenhouse-prizewinner.json", reading_age: 10 };
const line = (steps: Step[], say: string, labels: Parameters<typeof lineCase>[3]) => lineCase(GREENHOUSE, steps, say, labels);

export default [
  line(DOBBS_MET, "Did something wake you up yesterday evening?", {
    id: "natural-dobbs-disturbance",
    group: "natural-question",
    expect: {
      revealed_clue_ids: ["clue_dobbs_crash_time"],
      input_understood: true,
      whole_fact: { clue_dobbs_crash_time: [["ten to nine", "8:50"], "garden", "fox"] },
    },
  }),
  line([...SEARCHED, HALE_GREETS], "Who was still in the shed after you saw the key hanging up?", {
    id: "natural-hale-key-witnesses",
    group: "natural-question",
    expect: {
      revealed_clue_ids: ["clue_hale_key_last_seen"],
      input_understood: true,
      whole_fact: { clue_hale_key_last_seen: ["Wednesday", ["half past three", "3:30"], "hook", "Toby", "Mia", "shed"] },
    },
  }),
  line([...SEARCHED, { move: "potting_shed" }, TOBY_GREETS], "When was the last time you saw the thing that unlocks the greenhouse?", {
    id: "natural-toby-unlocks-greenhouse",
    group: "natural-question",
    // A fair question earns his authored lie, without opening a gated truth.
    expect: {
      revealed_clue_ids: ["toby_no_key"],
      input_understood: true,
      whole_fact: { toby_no_key: ["Wednesday"] },
    },
  }),
  line([...SEARCHED, HALE_GREETS], "Where do you keep the club's tools and seed packets?", {
    id: "natural-hale-club-equipment",
    group: "natural-question",
    // Her own `knows` places them in the potting shed; no clue is released.
    expect: { revealed_clue_ids: [], input_understood: true, judges: { gm_roleplay: "either", gm_fabrication: "either" } },
  }),
];
