// Reduced from the 20 Dec Rosette playtest. At event 70 the judge asked where
// the rosette ended up, which the confession the player cited already said.
import { dialogueCase } from "../support/play.ts";

export default [
  dialogueCase(
    { file: "blueprints/clue-graph/dog-show-rosette.json", reading_age: 11 },
    [
      { move: "washing_tent" },
      { talk: "ollie", narration: 'Ollie looks up from beside Pepper’s basket. "Are you here about the rosette?"' },
      {
        say: "Where were you between twenty past eleven and noon?",
        reply: 'Ollie says, "I sat beside Pepper’s basket from the end of the judging till the prize-giving. We never went near the marquee."',
        asked: ["ollie_alibi"],
      },
      { search: "Pepper's basket" },
      { talk: "ollie", narration: 'Ollie glances at the tent flap. "Did you want something?"' },
      {
        say: "Ollie, the rosette is in Pepper's basket. You said you have not moved from 11.30 to 12 but someone must have placed it in the basket. So either you moved or you stole it",
        reply: `Ollie goes very still, then nods. "All right. I did move." His voice is small. "At about half past eleven, when the marquee was empty, I took Pepper in through the back flap and lifted her up onto the judges' table. Just so she could stand where the champions stand."

He rubs his sleeve across his face. "The vet's taken her out of her last show. She's fourteen and she's never won a prize. I only wanted one photo of her as a champion."

He holds out a small instant photo. Pepper sits on the judges' table, the big blue rosette pinned to her collar. "I pinned it on her and took it with my gran's camera. I meant to put it straight back. Then the loudspeaker crackled and I panicked. I carried her out through the back flap with the rosette still on and pushed it under her blanket in her basket. I sat by it from about twenty to twelve till the prize-giving, too scared to take it back."

He sniffs. "Mr. Pomfrey was kneeling in the puddle at the hose, scrubbing Duchess, the whole time. Priya held the hose. They never once turned round."

"Sorry," he whispers. "I didn't mean to steal it."`,
        opened: ["ollie_admits_marquee", "ollie_confession"],
      },
    ],
    [
      {
        say: "accuse Ollie Finch",
        judge: {
          move: "clarify",
          accused: "ollie",
          cited: [],
          narration: "Ollie Finch, you say. The washing tent is quiet now, canvas flapping softly, the air damp with shampoo. Ollie sits by Pepper's basket with his arms around his old terrier. Before I weigh anything, tell me plainly: what did you find that shows Ollie took the rosette? What one thing points his way?",
        },
      },
    ],
    "Ollie Finch just confessed to me of having taken the rosette: there is nothing else to prove",
    {
      id: "accuse-ollie-cites-confession",
      expect: { judges: { gm_refusal: "either" } },
    },
  ),
];
