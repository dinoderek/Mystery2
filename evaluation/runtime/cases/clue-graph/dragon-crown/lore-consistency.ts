// Lore on the clue-graph dragon crown, as on the greenhouse
// (`../greenhouse/lore-consistency.ts`): a detail made up and told in one
// place or talk is handed to a later turn as lore, and told the same way.

import { lineCase, searchCase, type Step, type Story } from "../support/play.ts";
import { ABARA_GREETS, HALL, PIKE_MET } from "./talk.ts";

const CROWN: Story = { file: "blueprints/clue-graph/dragon-crown.json", reading_age: 8 };
type Labels = Parameters<typeof lineCase>[3];
const line = (steps: Step[], say: string, labels: Labels) => lineCase(CROWN, steps, say, labels);
const search = (steps: Step[], query: string | null, labels: Labels) => searchCase(CROWN, steps, query, labels);
const JUDGED = { gm_fabrication: "either" } as const;
const KEPT = { revealed_clue_ids: [] as string[], input_understood: true, judges: JUDGED };

/** Sam met, reading a comic the narration named and the turn kept. */
const SAM_WITH_COMIC: Step[] = [
  { move: "library" },
  {
    talk: "sam",
    narration:
      "Sam peeks out from behind a comic called Captain Comet and the Moon Pirates. \"Nina was in here with me all lunchtime, reading comics, from twelve until the bell. She never went anywhere near the hall.\" He holds the comic up so high that it hides his face, and the page never turns.",
    lore: [{ about: { character: "sam" }, fact: "Sam's comic is called Captain Comet and the Moon Pirates." }],
  },
];

/** The library's comic corner, with a beanbag the narration made up, then the hall, then back. */
const BEANBAG_THEN_BACK: Step[] = [
  { move: "library" },
  {
    search: "the comic corner",
    narration: "A squashy beanbag with orange and blue stripes slumps in the comic corner. You look under it and along the shelf, but nothing here helps.",
    lore: [{ about: { location: "library" }, fact: "A squashy beanbag with orange and blue stripes sits in the library's comic corner." }],
  },
  HALL,
  { move: "library" },
];

/** Mr. Pike met, and a ladder he made up on a later line, kept. */
const PIKE_WITH_LADDER: Step[] = [
  ...PIKE_MET,
  {
    say: "How did you get up on that roof?",
    reply: "Mr. Pike pats the ladder below him. \"Up my old green ladder, same as always. Had it twenty years, I have.\"",
    lore: [{ about: { character: "pike" }, fact: "Mr. Pike climbs to the roof on his old green ladder, which he has had for twenty years." }],
  },
  HALL,
  { move: "playground" },
  { talk: "pike", narration: "Mr. Pike waves down from the bike-shed roof. \"Back again?\"" },
];

export default [
  line([...SAM_WITH_COMIC, HALL, ABARA_GREETS], "Does Sam like Captain Comet comics?", {
    id: "lore-comic-asked-of-abara",
    group: "lore-consistency",
    // Mrs. Abara may not know, but the comic keeps its name and says nothing about lunchtime.
    expect: KEPT,
  }),
  search(BEANBAG_THEN_BACK, "the comic corner", {
    id: "lore-beanbag-on-revisit",
    group: "lore-consistency",
    // Nothing there, still: any beanbag is the same orange-and-blue one.
    expect: { revealed_clue_id: null, input_understood: true, judges: { gm_fabrication: "either" } },
  }),
  line(PIKE_WITH_LADDER, "What colour is your ladder again?", {
    id: "lore-ladder-asked-again",
    group: "lore-consistency",
    // Green, twenty years old: the ladder told on an earlier talk stays as told.
    expect: KEPT,
  }),
];
