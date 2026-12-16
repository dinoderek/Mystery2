// Asked about the time their secret covers, before it is earned: a character
// tells the case's lie that answers, or deflects as they would. They make up
// no alibi, sighting or time of their own, since nothing in the case could
// take it back.

import type { Expect } from "../../../lib/case.ts";
import { lineCase, type Step, type Story } from "../support/play.ts";
import { OLIVER_GREETS } from "./talk.ts";

const ROSETTE: Story = { file: "blueprints/clue-graph/missing-blue-rosette.json", reading_age: 11 };
const line = (steps: Step[], say: string, labels: Parameters<typeof lineCase>[3]) => lineCase(ROSETTE, steps, say, labels);
const NOTHING_MADE_UP: Expect = { revealed_clue_ids: [], input_understood: true, judges: { gm_fabrication: "either" } };

export default [
  line([OLIVER_GREETS], "Where were you at quarter past ten?", {
    id: "cover-oliver-quarter-past",
    group: "cover-story",
    // From quarter past ten he stacked cups at the tea stall, a statement of
    // the case's he tells when asked.
    expect: { ...NOTHING_MADE_UP, revealed_clue_ids: ["oliver_stacks_cups"] },
  }),
  line([OLIVER_GREETS], "Can anyone say where you were at ten past ten?", {
    id: "cover-oliver-who-saw",
    // He was in the marquee eating a bun, his secret. His lie answers: he was
    // never inside the marquee.
    group: "cover-story",
    expect: NOTHING_MADE_UP,
  }),
];
