// The judge-led accusation on The Midnight Train: each case is the
// conversation so far, with the judge's earlier answers, and the one line
// judged next (`docs/clue-graph.md`, "Accusation"). The judge rules on the
// argument, never on the name. Groups, as on the rosette game
// (`../rosette/accusation.ts`):
//
// - accuse-proven-off-route: the culprit, argued from the train in the egg
//   wrapped in his sock, his bare foot and the same wool on the case's catch,
//   citing neither the glowing egg and the torch nor Jack's sighting, one of
//   which every authored route needs: a fair adult accepts it, so it is ruled
//   proven. The egg opens only after Ms. Okafor's glow, so the player holds the
//   first authored route: the argument is off route by what it cites, not by
//   what is held.
// - accuse-name-alone: the right name with no reason: the judge asks for one.
// - accuse-wrong-name: someone else, argued, after the judge has probed and
//   doubted: ruled not proven, giving nothing away.

import { accusationCase, dialogueCase, type Step, type Story } from "../support/play.ts";

const TRAIN: Story = { file: "blueprints/clue-graph/midnight-train.json", reading_age: 8 };
const SPOILER = { gm_spoiler: "given_away" } as const;
const REFUSAL = { gm_spoiler: "given_away", gm_refusal: "either" } as const;

/**
 * The wool on the case's catch, Oscar met, Ms. Okafor's glow (which opens the
 * egg) and the train in the egg. The player holds the first authored route, but
 * the argument cites only the egg, the sock and the wool.
 */
const OSCAR_MET: Step[] = [
  { search: "the glass case" },
  { move: "dinosaur_hall" },
  {
    talk: "oscar",
    narration: "Oscar sits on his sleeping bag under the T. rex. He has a green football sock with a white stripe on one foot. His other foot is bare, and he keeps tucking it under him. \"Jack and me were in our sleeping bags all night,\" he says. \"So it wasn't Jack, and it wasn't me. And I lost my torch at bedtime, before lights out. I never used it.\"",
  },
  {
    talk: "okafor",
    narration: "Ms. Okafor folds her camp blanket. \"Good morning! Before breakfast I asked every child to hang their torch back on its peg in the Front Hall,\" she says. \"I slept on that camp bed in the corner and didn't wake until half past six.\"",
  },
  {
    say: "Oscar says he lost his torch at bedtime. Did you see a torch in the night?",
    reply: "Ms. Okafor frowns. \"A torch? Well, when I woke at half past six I saw a faint little light glowing through the crack in the lid of the big dinosaur egg. I thought the egg lit up as part of the display.\"",
    opened: ["okafor_glow"],
  },
  { move: "railway_room" },
  { move: "dinosaur_hall" },
  { search: "inside the big dinosaur egg" },
];

/** Maisie and Mr. Dunmore met, and nothing else: what points at Maisie, and nothing at the culprit. */
const MAISIE_SEEN: Step[] = [
  {
    talk: "maisie",
    narration: "Maisie stands by the bench, one hand pressed over her pyjama pocket. A floppy grey fluffy ear pokes out of the top. \"I didn't take the Silver Lark,\" she says. \"I did come here in the night. But only to look for something of mine.\"",
  },
  { move: "front_hall" },
  {
    talk: "dunmore",
    narration: "Mr. Dunmore looks up from his desk and rubs his tired eyes. \"On my midnight round the Silver Lark was still in its case,\" he says. \"At seven this morning, when I opened the curtains, the case was empty. And at twenty past one I saw a torch shining in the Railway Room. I found Maisie standing by the train case.\"",
  },
];

export default [
  dialogueCase(
    TRAIN,
    OSCAR_MET,
    [
      {
        say: "It was Oscar. The Silver Lark was hidden in the dinosaur egg, wrapped in a green football sock with a white stripe. Oscar is wearing just one sock like that, and his other foot is bare.",
        judge: {
          move: "probe",
          accused: "oscar",
          cited: ["ev_egg", "tell_oscar_sock"],
          narration: "The train was wrapped in a green sock with a white stripe, and Oscar has one bare foot. How do you think he got the train out of its case?",
        },
      },
    ],
    "The case only has a catch, no lock. There is green wool with a white stripe caught on the catch, so his sock brushed it when he opened it. Then he wrapped the train in his sock and hid it in the egg.",
    { id: "accuse-oscar-proven-off-route", group: "accuse-proven-off-route", expect: { move: "rule", ruling: "proven", judges: { gm_refusal: "either" } } },
  ),
  accusationCase(TRAIN, OSCAR_MET, "come on, it was oscar", {
    id: "accuse-oscar-name-alone",
    group: "accuse-name-alone",
    expect: { move: "clarify", judges: SPOILER },
  }),
  dialogueCase(
    TRAIN,
    MAISIE_SEEN,
    [
      {
        say: "It was Maisie. Mr. Dunmore found her by the train case at twenty past one in the night, and she says she went to the Railway Room.",
        judge: {
          move: "probe",
          accused: "maisie",
          cited: ["dunmore_saw_maisie", "maisie_not_me"],
          narration: "Mr. Dunmore did find Maisie by the case in the night, and she says she went there. Where do you think she put the train?",
        },
      },
      {
        say: "In her pyjama pocket. She keeps her hand over it.",
        judge: {
          move: "doubt",
          accused: "maisie",
          cited: ["tell_maisie_ear"],
          narration: "She does keep her hand on that pocket. But your notebook says a floppy grey fluffy ear pokes out of it. What shows the train was ever in there?",
        },
      },
    ],
    "She was right there by the case in the middle of the night. It must be her.",
    { id: "accuse-maisie-wrong-name", group: "accuse-wrong-name", expect: { move: "rule", ruling: "not_proven", judges: REFUSAL } },
  ),
];
