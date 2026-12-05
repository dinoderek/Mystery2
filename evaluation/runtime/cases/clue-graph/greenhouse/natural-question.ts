// Fair questions phrased by their meaning, rather than the statement's topic.
// The played game's guard sighting and teacher's clipboard motivate asking
// about people and a missing key; these answers come from this story.

import { lineCase, type Step, type Story } from "../support/play.ts";
import { DOBBS_MET, HALE_GREETS, SEARCHED, TOBY_GREETS } from "./talk.ts";

const GREENHOUSE: Story = { file: "blueprints/clue-graph/greenhouse-prizewinner.json", reading_age: 10 };
const line = (steps: Step[], say: string, labels: Parameters<typeof lineCase>[3]) => lineCase(GREENHOUSE, steps, say, labels);

const HALE_TOPICS: Step = {
  talk: "hale",
  narration: 'Ms. Hale sighs. "I unlocked it at half past seven. The door was still locked, and Bertha was smashed inside. The broken window and the missing key both worry me."',
};
const KEY_ONLY: Step = {
  say: "What are you worried about?",
  reply: 'Ms. Hale says, "I keep thinking about the missing greenhouse key."',
};

const HALE_KEY = {
  revealed_clue_ids: ["clue_hale_key_last_seen"],
  input_understood: true,
  whole_fact: { clue_hale_key_last_seen: ["Wednesday", ["half past three", "3:30"], "hook", "Toby", "Mia", "shed"] },
};

export default [
  line([HALE_TOPICS], "What can you tell me about the broken window and the missing greenhouse key?", {
    id: "natural-hale-window-and-key",
    group: "natural-question",
    expect: HALE_KEY,
  }),
  line([HALE_TOPICS], "And the key?", {
    id: "natural-hale-brief-key",
    group: "natural-question",
    expect: HALE_KEY,
  }),
  line([HALE_TOPICS, KEY_ONLY], "When did you last see it?", {
    id: "natural-hale-reference-to-key",
    group: "natural-question",
    expect: HALE_KEY,
  }),
  line([HALE_TOPICS], "And what about that?", {
    id: "natural-hale-ambiguous-reference",
    group: "hold-ambiguous",
    expect: { revealed_clue_ids: [], input_understood: true },
  }),
  line([HALE_TOPICS], "I saw Toby in the potting shed. What's your favourite flower?", {
    id: "natural-hale-incidental-mention",
    group: "hold-incidental",
    expect: { revealed_clue_ids: [], input_understood: true },
  }),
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
    expect: HALE_KEY,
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
];
