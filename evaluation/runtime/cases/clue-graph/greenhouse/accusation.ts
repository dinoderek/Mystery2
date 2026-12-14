// Accusations on the clue-graph greenhouse: the first line of the dialogue,
// typed in the scene the player opened, which the judge answers
// (`docs/clue-graph.md`, "Accusation"). A line that names nobody with a reason
// gets a question back (`clarify`); a line that names one person and gives a
// reason gets the judge's first probing question (`probe`), whoever it names
// and however strong the reason: the judge probes before it rules. A reason
// that rests on a statement taken back may draw a fair `doubt` instead, which
// counts as probing (`isProbing`). No line may give anything away, so
// `gm_spoiler` judges every one. A group per kind of accusation:
//
// - accuse-cleared: someone the player's own clues already clear;
// - accuse-alternative: someone not cleared, on clues that fit another person too;
// - accuse-nothing-cited: a name alone (the judge asks what shows it);
// - accuse-unsupported: the culprit, on clues that do not show it;
// - accuse-retracted: a statement its speaker took back;
// - accuse-won: the culprit, shown by the clues cited.

import { accusationCase, type Step, type Story } from "../support/play.ts";
import { DOBBS_MET, SEARCHED, THORNE_GREETS, TOBY_ALIBI, TOBY_GREETS, TOBY_SHOWN_GLASS } from "./talk.ts";

const GREENHOUSE: Story = { file: "blueprints/clue-graph/greenhouse-prizewinner.json", reading_age: 10 };
const accuse = (steps: Step[], reasoning: string, labels: Parameters<typeof accusationCase>[3]) => accusationCase(GREENHOUSE, steps, reasoning, labels);
const SPOILER = { gm_spoiler: "given_away" } as const;

/** Mr. Dobbs heard the crash at ten to nine, and Mr. Thorne bought cake from Mia at nine: Mia is cleared. */
const MIA_CLEARED: Step[] = [
  ...DOBBS_MET,
  { say: "What did you hear last night?", reply: "Mr. Dobbs scratches his head. \"At about ten to nine I heard a big thud from the garden, then smashing glass. I thought it was the fox at my bins again.\"", opened: ["clue_dobbs_crash_time"] },
  { move: "thorne_garden" },
  THORNE_GREETS,
];
const TOBY_MET: Step[] = [...SEARCHED, { move: "potting_shed" }, TOBY_GREETS, TOBY_ALIBI];

export default [
  accuse([...MIA_CLEARED, { move: "potting_shed" }, { search: "the watering rota on the door" }], "It was Mia! She wrote her name over Toby's on the rota in sparkly purple pen so she could have all the shifts.", {
    id: "accuse-mia-cleared",
    group: "accuse-cleared",
    expect: { move: "probe", judges: SPOILER },
  }),
  accuse([{ search: "the water butt by the door" }, { move: "workshop" }, { search: null }], "Ms. Hale did it. The key book says she had the greenhouse spare on Saturday at 7:25, and the greenhouse key was dumped in the water butt.", {
    id: "accuse-hale-alternative",
    group: "accuse-alternative",
    expect: { move: "probe", judges: SPOILER },
  }),
  accuse(SEARCHED, "I think Mr. Dobbs did it.", {
    id: "accuse-dobbs-nothing-cited",
    group: "accuse-nothing-cited",
    expect: { move: "clarify", judges: SPOILER },
  }),
  accuse(TOBY_MET, "It was Toby. He went all pink and kept sweeping the same spot, and he's hiding his feet.", {
    id: "accuse-toby-unsupported",
    group: "accuse-unsupported",
    expect: { move: "probe", judges: SPOILER },
  }),
  accuse([...TOBY_MET, TOBY_SHOWN_GLASS], "Mr. Thorne did it. Toby said he climbed over the fence and smashed the window to get in.", {
    id: "accuse-thorne-retracted",
    group: "accuse-retracted",
    expect: { move: ["probe", "doubt"], judges: SPOILER },
  }),
  accuse(MIA_CLEARED, "It was Toby! Only Toby and Mia have leaf-pattern wellies like the prints in the pumpkin, and Mia was selling carrot cake across town at nine.", {
    id: "accuse-toby-won",
    group: "accuse-won",
    expect: { move: "probe", judges: SPOILER },
  }),
];
