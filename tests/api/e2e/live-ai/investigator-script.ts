import { ACCUSATIONS, JUDGE_TURNS } from "../../../../packages/game-engine/src/accusations.ts";
import { MOCK_CASE_ID } from "../../../testkit/src/mock-case";

/** One typed line, as the player would type it, and the mode it should leave the game in. */
export interface InvestigatorStep {
  input: string;
  expect_mode?: "explore" | "talk" | "accuse" | "ended";
}

export interface InvestigatorScriptCase {
  case_id: string;
  blueprint_id: string;
  max_turns: number;
  steps: InvestigatorStep[];
}

const ARGUMENTS = [
  "accuse Alice: her floury fingerprints are on the empty cookie jar, and Bob's score sheet shows he was playing his board game.",
  "accuse Alice, because the cookie jar is empty and Bob was busy with his board game all through noon.",
  "accuse Alice: the jar and Bob's score sheet point to her, and nobody else was in the kitchen.",
];

export const investigatorScript: InvestigatorScriptCase = {
  case_id: "default-cookie-case",
  blueprint_id: MOCK_CASE_ID,
  max_turns: 6 + ACCUSATIONS * JUDGE_TURNS,
  steps: [
    { input: "search the pantry shelf", expect_mode: "explore" },
    { input: "go to living room", expect_mode: "explore" },
    { input: "look around", expect_mode: "explore" },
    { input: "talk to bob", expect_mode: "talk" },
    { input: "What did you see of Alice?", expect_mode: "talk" },
    { input: "bye", expect_mode: "explore" },
    // The judge leads each accusation and rules by its sixth line. A line that
    // starts with `accuse` answers the judge in an open accusation and opens a
    // new one after a ruling of not proven, so eighteen reach the end either way.
    ...Array.from({ length: ACCUSATIONS * JUDGE_TURNS }, (_, index) => ({ input: ARGUMENTS[index % ARGUMENTS.length] })),
  ],
};
