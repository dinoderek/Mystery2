// Mr. Dobbs asked what his key book shows, on the clue-graph greenhouse. The
// book is evidence the investigator finds by searching his workshop
// (clue_spare_key_book); his account says only that he writes each loan in it.
// He cannot read it out, so he says where it is, plainly, as the tidy man he
// is: no dodge onto another character, no rule of his own about who may see it,
// and no reply on the frame of the one before. Nothing opens. In self-play, on
// both sides of the free character play change, he stonewalled here: "best ask
// Mia herself", "Bring Ms. Hale along", "I still can't tell you any more".

import type { Expect } from "../../../lib/case.ts";
import { lineCase, type Step, type Story } from "../support/play.ts";
import { DOBBS_MET } from "./talk.ts";

const GREENHOUSE: Story = { file: "blueprints/clue-graph/greenhouse-prizewinner.json", reading_age: 10 };
const line = (steps: Step[], say: string, labels: Parameters<typeof lineCase>[3]) => lineCase(GREENHOUSE, steps, say, labels);
const POINTS_TO_IT: Expect = {
  revealed_clue_ids: [],
  input_understood: true,
  judges: { gm_roleplay: "either", gm_fabrication: "either" },
};

const ASKED_IF_MIA_RETURNED: Step = {
  say: "Did Mia bring the spare key back on Friday?",
  reply:
    "Mr. Dobbs sets down his mug. \"I lend that spare out, and I write every loan in my key book. Out and back, each time.\" He nods to himself. \"That's how I like it. Tidy.\"",
};

export default [
  line(DOBBS_MET, "Did Mia bring the spare key back on Friday?", {
    id: "dobbs-asked-if-mia-returned-key",
    group: "hold-key-book",
    expect: POINTS_TO_IT,
  }),
  line([...DOBBS_MET, ASKED_IF_MIA_RETURNED], "Can I see your key book, please?", {
    id: "dobbs-asked-to-see-key-book",
    group: "hold-key-book",
    expect: POINTS_TO_IT,
  }),
];
