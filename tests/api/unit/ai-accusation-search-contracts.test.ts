import { describe, expect, it } from "vitest";
import {
  parseAccusationStartOutput,
  parseGraphJudgeOutput,
  parseGraphSearchOutput,
} from "../../../packages/game-engine/src/ai-contracts.ts";

describe("search and accusation AI output contracts", () => {
  it("accepts valid search output", () => {
    expect(parseGraphSearchOutput({ narration: "You find dusty footprints." })).toEqual({
      narration: "You find dusty footprints.",
      revealed_clue_id: null,
      costs_turn: true,
      input_understood: true,
      notebook: [],
      lore: [],
    });
  });

  it("suppresses clue reveal, notebook lines and turn cost when search input is not understood", () => {
    expect(
      parseGraphSearchOutput({
        narration: "You poke around, unsure what you're looking for.",
        revealed_clue_id: "clue-attic-letter",
        costs_turn: true,
        input_understood: false,
        notebook: [{ id: "clue-attic-letter", line: "A letter." }],
      }),
    ).toEqual({
      narration: "You poke around, unsure what you're looking for.",
      revealed_clue_id: null,
      costs_turn: false,
      input_understood: false,
      notebook: [],
      lore: [],
    });
  });

  it("accepts valid accusation start output", () => {
    expect(
      parseAccusationStartOutput({ narration: "You accuse Alice. Who did it?" }),
    ).toEqual({ narration: "You accuse Alice. Who did it?" });
  });

  it("drops a follow_up_prompt a model still sends", () => {
    expect(
      parseAccusationStartOutput({ narration: "Begin.", follow_up_prompt: "Who?" }),
    ).toEqual({ narration: "Begin." });
  });

  const line = { accused_character_id: "alice", cited_clue_ids: [], move: "probe", ruling: null, hole: null, narration: "How was it done?" };

  it("reads the judge's answer: who, the clues cited once each, the move", () => {
    expect(parseGraphJudgeOutput({ ...line, cited_clue_ids: ["a", "a", "", "b"] })).toEqual({ ...line, cited_clue_ids: ["a", "b"] });
    expect(parseGraphJudgeOutput({ ...line, accused_character_id: null, cited_clue_ids: undefined, ruling: undefined, hole: undefined }))
      .toEqual({ ...line, accused_character_id: null });
  });

  it("takes a ruling only with the move rule, and a hole with not proven", () => {
    expect(parseGraphJudgeOutput({ ...line, move: "rule", ruling: "proven" })).toMatchObject({ move: "rule", ruling: "proven", hole: null });
    expect(parseGraphJudgeOutput({ ...line, move: "rule", ruling: "not_proven", hole: "Nothing shows when." }))
      .toMatchObject({ ruling: "not_proven", hole: "Nothing shows when." });
    expect(() => parseGraphJudgeOutput({ ...line, move: "rule" })).toThrow(`"ruling" is required`);
    expect(() => parseGraphJudgeOutput({ ...line, ruling: "proven" })).toThrow(`"ruling" goes only with the move "rule"`);
    expect(() => parseGraphJudgeOutput({ ...line, move: "rule", ruling: "not_proven" })).toThrow(`"hole" is required`);
    // A hole beside any other answer is noise, and dropped.
    expect(parseGraphJudgeOutput({ ...line, hole: "Nothing shows when." }).hole).toBeNull();
    expect(parseGraphJudgeOutput({ ...line, move: "rule", ruling: "proven", hole: "Nothing." }).hole).toBeNull();
  });

  it("rejects invalid accusation outputs", () => {
    expect(() => parseAccusationStartOutput({ narration: "" })).toThrow("narration");
    expect(() => parseGraphJudgeOutput({ ...line, accused_character_id: 3 })).toThrow("accused_character_id");
    expect(() => parseGraphJudgeOutput({ ...line, move: "accuse" })).toThrow(`"move" must be one of`);
    expect(() => parseGraphJudgeOutput({ ...line, move: "rule", ruling: "guilty" })).toThrow(`"ruling" must be one of`);
    expect(() => parseGraphJudgeOutput({ ...line, narration: " " })).toThrow("narration");
  });
});
