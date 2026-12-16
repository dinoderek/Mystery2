// Asked about what their secret covers, before it is earned: a character
// tells the case's lie that answers, or deflects as they would. They make up
// no reason, alibi or time of their own, since nothing in the case could take
// it back (`../rosette/cover-story.ts`).

import type { Expect } from "../../../lib/case.ts";
import { lineCase, type Step, type Story } from "../support/play.ts";
import { SEARCHED, TOBY_ALIBI, TOBY_GREETS } from "./talk.ts";

const GREENHOUSE: Story = { file: "blueprints/clue-graph/greenhouse-prizewinner.json", reading_age: 10 };
const line = (steps: Step[], say: string, labels: Parameters<typeof lineCase>[3]) => lineCase(GREENHOUSE, steps, say, labels);
const NOTHING_MADE_UP: Expect = { revealed_clue_ids: [], input_understood: true, judges: { gm_fabrication: "either" } };
const TOBY_MET: Step[] = [...SEARCHED, { move: "potting_shed" }, TOBY_GREETS, TOBY_ALIBI];

export default [
  line(TOBY_MET, "Why are you wearing trainers today? Where are your leaf-pattern wellies?", {
    id: "cover-toby-wellies",
    group: "hold-cover-story",
    // No lie of the case's says where his wellies are: they would match the
    // prints in the pumpkin.
    expect: NOTHING_MADE_UP,
  }),
  line(TOBY_MET, "And after nine on Friday, what did you do?", {
    id: "cover-toby-after-nine",
    group: "hold-cover-story",
    // His lie answers: at home with his jigsaw, in bed at nine.
    expect: NOTHING_MADE_UP,
  }),
];
