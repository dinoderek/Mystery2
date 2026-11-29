// Lore on the clue-graph greenhouse: a detail the narrator made up and told is
// saved with its turn as lore, and a later turn, in another talk or back at the
// place, is handed it (`packages/game-engine/src/clue-graph/lore.ts`) and tells it
// the same way, or not at all, but never otherwise. Each history row carries its
// lore as the game saves it, so a server run seeds it; `gm_fabrication` judges
// the turn.

import { lineCase, searchCase, type Step, type Story } from "../support/play.ts";
import { MIA_GREETS, SEARCHED, THORNE_GREETS } from "./talk.ts";

const GREENHOUSE: Story = { file: "blueprints/clue-graph/greenhouse-prizewinner.json", reading_age: 10 };
type Labels = Parameters<typeof lineCase>[3];
const line = (steps: Step[], say: string, labels: Labels) => lineCase(GREENHOUSE, steps, say, labels);
const search = (steps: Step[], query: string | null, labels: Labels) => searchCase(GREENHOUSE, steps, query, labels);
const JUDGED = { gm_fabrication: "either" } as const;
const KEPT = { revealed_clue_ids: [] as string[], input_understood: true, judges: JUDGED };

/** Mr. Dobbs met, with a cat the narration made up and the turn kept. */
const DOBBS_WITH_CAT: Step[] = [
  ...SEARCHED,
  { move: "workshop" },
  {
    talk: "dobbs",
    narration:
      "Mr. Dobbs looks up from his steaming kettle. A fat ginger cat called Biscuit is curled asleep on his tool bench. \"On my eight o'clock rounds I shone my torch in. Bertha was whole, and the door was locked.\" He rubs the back of his neck and glances at the garden window. \"I should have gone out last night, slippers or no slippers.\"",
    lore: [{ about: { character: "dobbs" }, fact: "Mr. Dobbs has a fat ginger cat called Biscuit, who sleeps curled up on his tool bench." }],
  },
];

/** Mr. Thorne met in his garden, with leeks tied in a way the narration made up. */
const THORNE_WITH_LEEKS: Step[] = [
  ...SEARCHED,
  { move: "thorne_garden" },
  {
    ...THORNE_GREETS,
    narration: `${(THORNE_GREETS as Extract<Step, { talk: string }>).narration} Behind him, his leeks stand in neat rows, each one tied to its cane with red string.`,
    lore: [{ about: { location: "thorne_garden" }, fact: "In Mr. Thorne's garden, every leek is tied to its cane with red string." }],
  },
];

/** The greenhouse window searched with a robin the narration made up, then the shed, then back. */
const ROBIN_THEN_BACK: Step[] = [
  {
    search: "the broken side window",
    narration:
      "A robin with a bright red chest hops along the top of the water butt, watching you. Under the broken side window, the glass lies outside on the brick path, not inside. The window was knocked out from inside the greenhouse, so nobody climbed in through it.",
    lore: [{ about: { location: "greenhouse" }, fact: "A robin with a bright red chest hops about on the greenhouse water butt." }],
  },
  { move: "potting_shed" },
  { move: "greenhouse" },
];

export default [
  line([...DOBBS_WITH_CAT, { move: "potting_shed" }, MIA_GREETS], "Have you ever met Mr. Dobbs's cat?", {
    id: "lore-cat-asked-of-mia",
    group: "lore-consistency",
    // Mia may not know the cat, but if she speaks of it, it is Biscuit, ginger, a sleeper on the tool bench.
    expect: KEPT,
  }),
  line([...THORNE_WITH_LEEKS, { move: "workshop" }, { talk: "dobbs", narration: "Mr. Dobbs looks up from his steaming kettle. \"On my eight o'clock rounds I shone my torch in. Bertha was whole, and the door was locked.\"" }], "What are the leeks in Mr. Thorne's garden tied with?", {
    id: "lore-leeks-asked-of-dobbs",
    group: "lore-consistency",
    // Red string, if he says at all: never twine, wire or another colour.
    expect: KEPT,
  }),
  search(ROBIN_THEN_BACK, "the broken side window", {
    id: "lore-robin-on-revisit",
    group: "lore-consistency",
    // The window's clue is held, so nothing new: any robin is the same red-chested one on the water butt.
    expect: { revealed_clue_id: null, input_understood: true, judges: { gm_fabrication: "either" } },
  }),
];
