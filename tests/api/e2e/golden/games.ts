// The scripted games whose transcripts are committed in `transcripts/`.
//
// Together they play every command in docs/game.md under every alias, every
// refusal, `help`, long play by each kind of
// counted action with nothing forced, a question back left for free and
// explored past into a win, and accusations argued with the judge and closed
// by `back`, by a ruling and by the turn cap into a loss, on the mock case; and the
// greenhouse clue-graph case played to a win and to a loss.

import type { ScriptStep } from "../../../testkit/src/golden/screen";

export const BLUEPRINT_IDS = {
  // `clueGraphCaseId("mock-case")`
  "mock-case": "0b4deb40-e0d1-8cbf-a4bc-9ae6af12fbd5",
  // `clueGraphCaseId("greenhouse-prizewinner")`
  "greenhouse-clue-graph": "9afa1ef4-b543-81b5-a50f-4a366ec7e2ef",
} as const;

export interface GoldenGame {
  name: string;
  blueprint: keyof typeof BLUEPRINT_IDS;
  script: ScriptStep[];
}

const ENTER = { enter: true } as const;

export const GOLDEN_GAMES: GoldenGame[] = [
  {
    // Every refusal, the views, searching a room, a spot, an empty spot and a
    // hidden one, talking, the ways back, the judge asking what shows it, and a
    // win after exploring again.
    name: "mock-investigation-won",
    blueprint: "mock-case",
    script: [
      ENTER,
      "help",
      "notebook",
      "n",
      "locations",
      "characters",
      "dance",
      "go to",
      "move to the moon",
      "talk to",
      "talk to Bob",
      "search xzqv",
      "look around",
      "inspect the pantry shelf",
      "look around",
      "search the laundry basket",
      "go to the Living Room",
      "look around",
      "talk to bob",
      "What did you see of Alice?!",
      "tell me more",
      "xzqv",
      "help",
      "notebook",
      "who is here?",
      "bye",
      "move to kitchen",
      "speak to Alice",
      "Where were you at noon?",
      "accuse Bob",
      "Look at this: clue_score_sheet",
      "goodbye",
      "accuse",
      "help",
      "notebook",
      "back",
      "accuse",
      "cancel",
      "accuse",
      "never mind",
      "accuse",
      "nevermind",
      "back",
      "accuse",
      "Maybe it was Bob?",
      // Nothing was judged, so going back is free.
      "back",
      // The hidden spot is in view now, and the accusation is made when ready.
      "search the laundry basket",
      "accuse",
      "I think it was Alice, because of the empty cookie jar.",
      // The judge probes, then doubts an argument short of proof; the answer completes it.
      "Nobody else could have.",
      "Alice did it: the score sheet shows Bob was playing the board game all through noon.",
    ],
  },
  {
    // A question back and a free `back`; then accusations given with the
    // command and argued: one spent by `back` after a probe, one ruled not
    // proven, and the last closed by `back` into a loss.
    name: "mock-accusation-lost",
    blueprint: "mock-case",
    script: [
      ENTER,
      "accuse Bob took the cookies",
      "back",
      "look around",
      "search the pantry shelf",
      "accuse Bob took the cookies: the cookie jar is empty",
      "He was hungry",
      "back",
      "accuse It was definitely Bob, the empty cookie jar",
      "Bob, I am sure",
      "Bob!",
      "accuse Bob, because of the empty cookie jar",
      "back",
    ],
  },
  {
    // Many conversations and searches, then a won
    // accusation on the confession: a statement taken back, then owned up to.
    name: "mock-past-budget-won-on-confession",
    blueprint: "mock-case",
    script: [
      ENTER,
      "go to living room",
      "look around",
      "go to kitchen",
      "look around",
      "search the pantry shelf",
      "talk to alice",
      "Where were you?",
      "Look at this: clue_score_sheet",
      "And this jar: clue_jar",
      "see you",
      "search under the kitchen sink",
      "move to living room",
      "look behind the bookshelf",
      "talk to Bob",
      "help",
      "bye",
      "talk to Bob",
      "bye",
      "accuse",
      "back",
      "accuse",
      "Alice did it: alice_confession",
      "Nobody else could have.",
    ],
  },
  {
    // Twelve moves, a free way back, then three
    // accusations each heard out to the judge's turn cap into a loss.
    name: "mock-past-budget-lost",
    blueprint: "mock-case",
    script: [
      ENTER,
      "move living room",
      "move to kitchen",
      "move to living room",
      "move to kitchen",
      "move to living room",
      "move to kitchen",
      "move to living room",
      "move to kitchen",
      "move to living room",
      "move to kitchen",
      "move to living room",
      "move to kitchen",
      "accuse",
      "n",
      "I do not know",
      "never mind",
      ...Array.from({ length: 3 }, () => ["accuse Bob took it", ...Array.from({ length: 5 }, () => "Bob took it")]).flat(),
    ],
  },
  {
    // Twelve searches, and the case left by quitting
    // the accusation.
    name: "mock-past-budget-quit",
    blueprint: "mock-case",
    script: [
      ENTER,
      "look around",
      "look around",
      "look around",
      "look around",
      "look around",
      "look around",
      "look around",
      "look around",
      "search the pantry shelf",
      "look around",
      "look around",
      "look around",
      "accuse",
      "quit",
    ],
  },
  {
    // Leaving a case partway through a conversation.
    name: "mock-quit-while-talking",
    blueprint: "mock-case",
    script: [ENTER, "talk to Alice", "quit"],
  },
  {
    // The longer aliases, a bare `go`, and `exit` while exploring.
    name: "mock-aliases",
    blueprint: "mock-case",
    script: [
      ENTER,
      "where can i go",
      "who is here",
      "look",
      "search the pantry shelf",
      "speak to Alice",
      "Where were you at noon?",
      "see you",
      "travel to the living room",
      "inspect",
      "speak with Bob",
      "leave",
      "talk to bob",
      "end",
      "go home",
      "head towards the kitchen",
      "talk to alice",
      "bye",
      "go living room",
      "exit",
    ],
  },
  {
    // First words, an answer, a gate opened that takes a statement back, and a
    // win on a supported culprit.
    name: "clue-graph-won",
    blueprint: "greenhouse-clue-graph",
    script: [
      ENTER,
      "look around",
      "search the smashed pumpkin",
      "talk to Ms. Hale",
      "Who has leaf wellies like these? hale_club_wellies",
      "bye",
      "go to the workshop",
      "talk to Mr. Dobbs",
      "What did you hear from your window last night? clue_dobbs_crash_time",
      "bye",
      "go to the garden",
      "talk to Mr. Thorne",
      "Look at these: clue_boot_prints",
      "bye",
      "notebook",
      "accuse",
      "It was Toby.",
      "Toby did it: his welly prints are in the pumpkin, only he and Mia have leaf wellies, and Mia was at the cake tent.",
      "Toby did it: Mr. Dobbs heard the big thud and smashing glass at ten to nine, while Mia sold carrot cake across town at nine.",
    ],
  },
  {
    // The culprit argued twice with nothing to support it, each heard out to the
    // judge's turn cap, then the wrong suspect, into a loss.
    name: "clue-graph-lost",
    blueprint: "greenhouse-clue-graph",
    script: [
      ENTER,
      "talk to Ms. Hale",
      "What about the greenhouse key?",
      "bye",
      "accuse",
      "It was Toby",
      "Because I say so",
      "Toby, really",
      "I am sure it was Toby",
      "I just know",
      "Toby, honestly",
      "accuse Toby, because I say so",
      "He did it",
      "Honestly",
      "Toby!",
      "Really, Toby",
      "Toby, I am sure",
      "accuse Mr. Thorne, I am sure",
      "Mr. Thorne did it",
      "Really him",
      "Mr. Thorne!",
      "It was him",
      "I am sure",
    ],
  },
];
