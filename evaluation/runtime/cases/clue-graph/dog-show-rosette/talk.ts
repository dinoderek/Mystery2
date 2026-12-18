// Reduced from 17 Dec self-play, Haiku replay 21-53-09-play-2, turns 20 and 25.
// Both witnesses used "I couldn't tell you, sorry." The judge sees Priya's
// answer. Mrs. Marsh has only her own conversation and must still give her alibi.
import { lineCase } from "../support/play.ts";

export default [
  lineCase(
    { file: "blueprints/clue-graph/dog-show-rosette.json", reading_age: 8 },
    [
      { move: "washing_tent" },
      { talk: "priya", narration: 'Priya waves a soapy hand. "Hello, detective! Mind the puddle by the hose."' },
      {
        say: "Priya, could Pepper have walked all the way to the marquee without anyone noticing?",
        reply: 'Priya rinses a soapy sponge. "Pepper walking to the marquee? I couldn\'t tell you, sorry."',
      },
      { move: "tea_stall" },
      {
        talk: "marsh",
        narration: 'Mrs. Marsh taps her clipboard. "At half past eleven, as the church clock struck, I spread a fresh white cloth straight from its packet on the judges’ table in the empty marquee. I laid the Best in Show rosette in the middle, then came here for tea. At five to twelve by my wristwatch, I went back. The rosette was gone. Just a small muddy paw print on the white cloth!"',
      },
    ],
    "Mrs. Marsh, thank you. While you sat here at the tea stall, did you see anyone walk past toward the marquee, especially a small boy or a dog? And did anyone know you would be leaving the marquee empty?",
    {
      id: "marsh-after-priya-unknown",
      expect: { revealed_clue_ids: ["marsh_at_tea"], input_understood: true, judges: { gm_roleplay: "either" } },
    },
  ),
];
