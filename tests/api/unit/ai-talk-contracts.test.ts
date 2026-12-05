import { describe, expect, it } from "vitest";
import { RetriableAIError } from "../../../packages/game-engine/src/errors.ts";
import {
  parseAccusationStartOutput,
  parseGraphEndingOutput,
  parseGraphSearchOutput,
  parseGraphTalkOutput,
  parseTalkEndOutput,
  checkNarration,
  quotesBalanced,
} from "../../../packages/game-engine/src/ai-contracts.ts";

describe("talk AI output contracts", () => {
  it("shows the player quotes a model escaped twice as plain quotes, in every role", () => {
    const twice = 'Mr. Pike tips his cap. \\"Well spotted,\\" he says.';
    const plain = 'Mr. Pike tips his cap. "Well spotted," he says.';
    expect(parseTalkEndOutput({ narration: twice }).narration).toBe(plain);
    expect(parseGraphTalkOutput({ narration: twice }).narration).toBe(plain);
    expect(parseGraphSearchOutput({ narration: twice }).narration).toBe(plain);
    expect(parseAccusationStartOutput({ narration: twice }).narration).toBe(plain);
    expect(parseGraphEndingOutput({ narration: twice }).narration).toBe(plain);
    expect(parseTalkEndOutput({ narration: plain }).narration).toBe(plain);
  });

  it("refuses narration that leaves a quotation open, in every role, so the call is retried", () => {
    // The speech never closes, so the action beat after it reads as the
    // character's words.
    const open = 'Mr. Okafor stops rinsing and frowns. "I do not know where they waited," he says. "I was busy with the tubs. Bubbles drip from his apron as he shrugs.';
    const reason = /"narration" leaves a quotation unclosed/;
    expect(() => parseTalkEndOutput({ narration: open })).toThrow(reason);
    expect(() => parseGraphTalkOutput({ narration: open })).toThrow(reason);
    expect(() => parseGraphSearchOutput({ narration: open })).toThrow(reason);
    expect(() => parseAccusationStartOutput({ narration: open })).toThrow(reason);
    expect(() => parseGraphEndingOutput({ narration: open })).toThrow(reason);
    // Escaped twice and open is still open.
    expect(() => parseGraphTalkOutput({ narration: 'He says, \\"Well spotted.' })).toThrow(reason);
  });

  it("holds free narration, the opening and arrivals, to the same rule", () => {
    expect(checkNarration('Alice waves. "Come in," she says.')).toBe('Alice waves. "Come in," she says.');
    let failure: unknown;
    try {
      checkNarration('Alice waves. "Come in, the kettle is on. She smiles.');
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(RetriableAIError);
    expect(failure).toMatchObject({ details: { code: "AI_INVALID_OUTPUT", retriable: true } });
  });

  it("counts straight and curly quotation marks each on their own", () => {
    expect(quotesBalanced('"Hello," she says. "Come in."')).toBe(true);
    expect(quotesBalanced("\u201CHello,\u201D she says.")).toBe(true);
    expect(quotesBalanced("No one speaks. It's Tilly's towel.")).toBe(true);
    expect(quotesBalanced('"Hello," she says. "Come in.')).toBe(false);
    expect(quotesBalanced("\u201CHello, she says.")).toBe(false);
    expect(quotesBalanced("Hello,\u201D she says.")).toBe(false);
  });

  it("accepts a talk line with nothing earned, defaulting its lists", () => {
    expect(parseGraphTalkOutput({ narration: "I was in the kitchen." })).toEqual({
      narration: "I was in the kitchen.",
      opened: [],
      answered: [],
      notebook: [],
      input_understood: true,
      lore: [],
      lies: [],
    });
  });

  it("filters invalid and repeated ids from what a talk line earned", () => {
    const result = parseGraphTalkOutput({
      narration: "Some narration.",
      opened: ["valid-id", "", 42, null, "valid-id"],
      answered: ["another-valid"],
    });
    expect(result.opened).toEqual([{ id: "valid-id", by: [] }]);
    expect(result.answered).toEqual(["another-valid"]);
  });

  it("earns nothing on a talk line that was not understood", () => {
    expect(
      parseGraphTalkOutput({
        narration: "Sorry — what?",
        opened: ["gate"],
        answered: ["answer"],
        notebook: [{ id: "answer", line: "A line." }],
        input_understood: false,
      }),
    ).toEqual({ narration: "Sorry — what?", opened: [], answered: [], notebook: [], input_understood: false, lore: [], lies: [] });
  });

  it("reads each new lie with what was said and why, and none when the line was not understood", () => {
    const lie = { says: " Sam says he was home. ", why: "He hides the shed." };
    expect(parseGraphTalkOutput({ narration: "Hm.", lies: [lie] }).lies).toEqual([{ says: "Sam says he was home.", why: "He hides the shed." }]);
    expect(parseGraphTalkOutput({ narration: "Hm.", lies: null }).lies).toEqual([]);
    expect(parseGraphTalkOutput({ narration: "What?", input_understood: false, lies: [lie] }).lies).toEqual([]);
  });

  it("rejects a lie without what was said or a reason", () => {
    expect(() => parseGraphTalkOutput({ narration: "Hm.", lies: [{ says: "Sam says he was home." }] })).toThrow("lie why");
    expect(() => parseGraphTalkOutput({ narration: "Hm.", lies: [{ says: " ", why: "Hiding." }] })).toThrow("lie says");
    expect(() => parseGraphTalkOutput({ narration: "Hm.", lies: "he lied" })).toThrow("lies");
  });

  it("rejects a notebook entry without an id or a line", () => {
    expect(() => parseGraphTalkOutput({ narration: "Hm.", notebook: [{ id: "clue" }] })).toThrow("notebook line");
  });

  it("accepts valid talk-end output", () => {
    expect(
      parseTalkEndOutput({
        narration: "You conclude the chat and return to exploring.",
      }),
    ).toEqual({
      narration: "You conclude the chat and return to exploring.",
    });
  });

  it("rejects missing narration", () => {
    expect(() => parseGraphTalkOutput({})).toThrow("narration");
    expect(() => parseGraphTalkOutput({ narration: "" })).toThrow("narration");
    expect(() => parseTalkEndOutput({ narration: null })).toThrow("narration");
  });
});
