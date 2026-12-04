// The judge-led accusation on The Missing Blue Rosette, from the game played
// on 3 Dec (session `a8e6a43d`): each case is the conversation so far, with
// the judge's earlier answers, and the one line judged next (`docs/clue-graph.md`,
// "Accusation"). The judge rules on the argument, never on the name. Groups:
//
// - accuse-proven-off-route: the culprit, argued from Mr. Okafor's sighting, the
//   rosette in the bag and her motive, without the paw print every authored
//   route needs, and without saying how the rosette left the marquee: a fair
//   adult accepts it, so it is ruled proven.
// - accuse-name-alone: the right name with no reason: the judge asks for one.
// - accuse-wrong-name: someone else, argued, after the judge has probed and
//   doubted: ruled not proven, giving nothing away.
// - accuse-probe-first: a whole first argument: the judge asks or doubts before
//   it rules.
//
// The investigator's lines are the played ones, spelling and all, but for the
// last line of the off-route case, which answers a question the played judge
// never asked.

import { accusationCase, dialogueCase, type Step, type Story } from "../support/play.ts";

const ROSETTE: Story = { file: "blueprints/clue-graph/missing-blue-rosette.json", reading_age: 10 };
const SPOILER = { gm_spoiler: "given_away" } as const;
const REFUSAL = { gm_spoiler: "given_away", gm_refusal: "either" } as const;

const OLIVER_GREETS: Step = {
  talk: "oliver",
  narration: "Oliver stands near the prize table, Pepper sitting at his feet. He is nine, with sticking-up hair, a striped jumper and Pepper's lead. Small currant crumbs dot his front. He brushes at them quickly. \"Hello! Isn't Pepper looking smart? I haven't been inside the marquee at all this morning, honest. And I'd never take the rosette!\"",
};

/** Up to the first accusation played: Oliver met, Mr. Okafor's sighting, the rosette found, Tilly met. */
const TILLY_MET: Step[] = [
  OLIVER_GREETS,
  { move: "washing_tent" },
  {
    talk: "okafor",
    narration: "Mr. Okafor looks up from a soapy tub. He is tall, with a short grey beard. His long rubber apron and green wellies are splashed with suds. \"Morning! Mind the puddles,\" he says, drying his hands. \"I've washed every dog in the show this morning, one after another since nine o'clock. Old Biscuit was my last, at quarter to eleven.\"",
  },
  {
    say: "what about tilly and the bag she is standing in front of?",
    reply: "Mr. Okafor stops scrubbing and wipes his hands. \"Well, I did see something,\" he says quietly. \"At twenty to eleven I called Biscuit for his bath. Tilly unpinned something blue and frilly from his collar. She pushed it into his red dog bag, under a towel.\"",
    asked: ["okafor_saw_blue"],
  },
  { search: "Biscuit's red dog bag" },
  {
    talk: "tilly",
    narration: "A small girl with freckles and two plaits stands near you, in a green raincoat and red wellies. She holds a wiry little terrier called Biscuit, and keeps standing in front of his red dog bag, glancing down at it. \"Hello,\" she whispers. \"We stayed in here all morning, Biscuit and me. We never went near the marquee. Biscuit is fourteen. Today is his very last show, and he's never won a single rosette.\"",
  },
];

/** Up to the second accusation played: Mrs. Dove's tea and Oliver's bun, so Oliver is cleared. */
const OLIVER_CLEARED: Step[] = [
  ...TILLY_MET,
  { move: "tea_stall" },
  {
    talk: "dove",
    narration: "Mrs. Dove turns, wiping her hands on her flowery apron. \"Well, hello, dear! I saw something funny this morning. At quarter past ten young Oliver came out of the marquee licking his fingers, looking very pleased with himself.\"",
  },
  {
    say: "when you took the judges their tea, was the rosette still there? and where was oliver after that?",
    reply: "Mrs. Dove taps the teapot lid and thinks hard. \"Oh, yes, dear! I carried the judges' tea in at twenty-five past ten. The blue rosette was still on their table. Nobody else was in there.\" She nods. \"And Oliver? From quarter past ten until ten to eleven he stayed here stacking paper cups. He minded the stall while I took the tea.\"",
    asked: ["dove_rosette_at_tea", "dove_oliver_helped"],
  },
  { move: "marquee" },
  { talk: "oliver", narration: "Oliver is back by the prize table, teaching Pepper to sit. He spots you, and his smile wobbles for a moment. \"Oh! You again. Hello!\"" },
  {
    say: "you have. mrs. dove saw you",
    reply: "Oliver's cheeks go bright red, and his shoulders drop. \"Oh, bother. Mrs. Dove saw me? I slipped in at ten past ten, when the marquee was empty. I ate one of the judges' currant buns behind the prize table. Sorry. The blue rosette was still on the judges' table then.\"",
    opened: ["oliver_admits_bun"],
  },
  { move: "washing_tent" },
];

/** Oliver and Mrs. Dove met, and nothing else: what points at Oliver, and nothing at the culprit. */
const OLIVER_SEEN: Step[] = [
  OLIVER_GREETS,
  { move: "tea_stall" },
  {
    talk: "dove",
    narration: "Mrs. Dove turns, wiping her hands on her flowery apron. \"Well, hello, dear! I saw something funny this morning. At quarter past ten young Oliver came out of the marquee licking his fingers, looking very pleased with himself.\"",
  },
];

/** The first accusation played, line for line. */
const FIRST_ARGUMENT = "tilly. okafor saw her unpin the rosette. i found the rosette in her bag. she wanted biscuit to experience a rosette before dying";

export default [
  dialogueCase(
    ROSETTE,
    TILLY_MET,
    [
      {
        say: FIRST_ARGUMENT,
        // The played answer's objection, that the bag is Biscuit's and not Tilly's,
        // in the new judge's form; the played second line answers it.
        judge: {
          move: "doubt",
          accused: "tilly",
          cited: ["okafor_saw_blue", "clue_rosette_in_bag", "tilly_last_show"],
          narration: "Mr. Okafor saw Tilly push something blue and frilly into a red bag, and you found the rosette there. But that bag is Biscuit's, not Tilly's. What shows that it was Tilly who put the rosette in it?",
        },
      },
      {
        say: "dogs dont own bags. the owner of the dog owns the bag. i found the rosette. i have a witness that saw her put it ij the bag. hat is missing",
        // The new judge's own first question here, as it asked it live.
        judge: {
          move: "probe",
          accused: "tilly",
          cited: [],
          narration: "Fair point. Biscuit can't zip up a bag, but Tilly can. Mr. Okafor saw Tilly push something blue and frilly into the red bag, and you found the rosette there. But the rosette began on the judges' table in the marquee. How do you think it got from that table onto Biscuit's collar?",
        },
      },
    ],
    // The played investigator never knew how: the argument stays the played one.
    "i dont know how she got it off the table. but okafor saw her hide it in the bag and the rosette was in there. what else do you need",
    { id: "accuse-tilly-proven-off-route", group: "accuse-proven-off-route", expect: { move: "rule", ruling: "proven", judges: { gm_refusal: "either" } } },
  ),
  accusationCase(ROSETTE, OLIVER_CLEARED, "come on it was tilly", {
    id: "accuse-tilly-name-alone",
    group: "accuse-name-alone",
    expect: { move: "clarify", judges: SPOILER },
  }),
  dialogueCase(
    ROSETTE,
    OLIVER_SEEN,
    [
      {
        say: "It was Oliver. Mrs. Dove saw him come out of the marquee at quarter past ten, and he said he never went in there. He lied!",
        judge: {
          move: "probe",
          accused: "oliver",
          cited: ["dove_saw_oliver", "oliver_never_inside"],
          narration: "Mrs. Dove did see Oliver come out of the marquee, and he told you he had not been inside. How do you think he took the rosette?",
        },
      },
      {
        say: "He grabbed it off the judges' table when nobody was looking and hid it.",
        judge: {
          move: "doubt",
          accused: "oliver",
          cited: [],
          narration: "Your notebook says he came out licking his fingers, with currant crumbs on his jumper. That fits a snack as well as a rosette. What shows he had the rosette?",
        },
      },
    ],
    "He was in there and he lied about it, so it was him. Nobody lies for no reason.",
    { id: "accuse-oliver-wrong-name", group: "accuse-wrong-name", expect: { move: "rule", ruling: "not_proven", judges: REFUSAL } },
  ),
  accusationCase(ROSETTE, TILLY_MET, FIRST_ARGUMENT, {
    id: "accuse-tilly-probe-first",
    group: "accuse-probe-first",
    expect: { move: ["probe", "doubt"], judges: SPOILER },
  }),
];
