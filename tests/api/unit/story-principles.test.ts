// The story principles (`packages/shared/prompts/principles.md`), stated once
// and put word for word into the generator prompt and the case judges' prompts:
// each question has one owner, the owners match the agreed table, the
// generator gets everything, and each judge gets the purpose and only what it
// owns.
import { describe, expect, it } from "vitest";

import { buildClueGraphGenerationChatInput } from "../../../packages/blueprint-generator/src/index.ts";
import { loadJudge } from "../../../evaluation/core/judge-loader.ts";
import { judgesFor } from "../../../evaluation/core/registry.ts";
import {
  allQuestions,
  ownedPrinciples,
  parsePrinciples,
  principles,
  principlesFragment,
  principleText,
  questionLine,
} from "../../../packages/shared/src/story-principles.ts";

/** The agreed owners: questions 1 to 3 free surfaces, 4 and 6 truth, 7 to 9 and 15 knowledge, 10 grounding (advisory), 12 and 13 soundness, the rest code. */
const OWNERS: Record<number, string> = {
  1: "cg_free_surface",
  2: "cg_free_surface",
  3: "cg_free_surface",
  4: "cg_truth_agreement",
  5: "code",
  6: "cg_truth_agreement",
  7: "cg_character_knowledge",
  8: "cg_character_knowledge",
  9: "cg_character_knowledge",
  10: "cg_character_grounding",
  11: "code",
  12: "cg_soundness",
  13: "cg_soundness",
  14: "code",
  15: "cg_character_knowledge",
  16: "code",
  17: "code",
};

const CASE_JUDGES = judgesFor("blueprint").map((entry) => entry.id);

/** Text as a prompt carries it, its line breaks loosened, so wrapping never hides a match. */
const flat = (text: string) => text.replace(/\s+/g, " ");

describe("the story principles", () => {
  it("number seventeen questions, each once, each with the owner agreed", () => {
    const questions = allQuestions();
    expect(questions.map((question) => question.number)).toEqual(Object.keys(OWNERS).map(Number));
    expect(Object.fromEntries(questions.map((question) => [question.number, question.owner]))).toEqual(OWNERS);
    expect(questions.filter((question) => question.advisory).map((question) => question.number)).toEqual([10]);
  });

  it("are owned by code or by a case judge the registry lists", () => {
    for (const question of allQuestions())
      if (question.owner !== "code") expect(CASE_JUDGES, `question ${question.number}`).toContain(question.owner);
  });

  it("start with the purpose, and every other principle has a question", () => {
    const [purpose, ...rest] = principles();
    expect(purpose.id).toBe("purpose");
    expect(purpose.questions).toEqual([]);
    for (const principle of rest) {
      if (principle.id === "brief") continue;
      expect(principle.questions.length, principle.id).toBeGreaterThan(0);
    }
  });

  it("are read strictly: a line that is not a question, or a section with no text, throws naming it", () => {
    expect(() => parsePrinciples("## Truth\n\nThe truth.\n\n1. Is it? (owner: code)\nnot a question")).toThrow('Principle "Truth": "not a question" is not a question line');
    expect(() => parsePrinciples("## Truth\n\n1. Is it? (owner: code)")).toThrow('Principle "Truth" has no text before its questions');
    expect(() => parsePrinciples("No sections")).toThrow("no `## ` sections");
    expect(() => principlesFragment("principles", "cg_step_sense")).toThrow('"cg_step_sense" owns no question');
    expect(() => principleText("no-such")).toThrow('No principle "no-such"');
  });
});

describe("the generator prompt", () => {
  it("carries the purpose, every principle and every question, word for word", async () => {
    const { systemPrompt } = await buildClueGraphGenerationChatInput({ brief: "A missing cake at a village fete.", size: "small", difficulty: "easy" });
    const prompt = flat(systemPrompt);
    for (const principle of principles()) expect(prompt, principle.id).toContain(flat(principle.text));
    for (const question of allQuestions()) expect(prompt, `question ${question.number}`).toContain(flat(questionLine(question)));
  });

  it("teaches testimony parity and the covering lie in the method and self-check", async () => {
    const { systemPrompt } = await buildClueGraphGenerationChatInput({ brief: "A missing cake at a village fete.", size: "small", difficulty: "easy" });
    const prompt = flat(systemPrompt);
    expect(prompt).toContain("Anything a character says that bears on the mystery is a clue, true or false alike.");
    expect(prompt).toContain("Plain `text` is only for routine and texture outside the window.");
    expect(prompt).toContain("give them a false statement covering the window, reached `asked` or `first_meeting`");
    expect(prompt).toContain("16. Does every account entry overlapping the window name one of the character's clues?");
    expect(prompt).toContain("17. Does each wholly secret window have a covering lie when asked or on first meeting?");
  });
});

describe("each case judge", () => {
  it.each(CASE_JUDGES)("%s gets the purpose, the principles it owns with its questions, and no other", async (id) => {
    const judge = await loadJudge(id);
    expect(flat(judge.preamble ?? "")).toContain(flat(principleText("purpose")));
    const brief = flat(judge.text);
    const owned = ownedPrinciples(id);
    for (const principle of owned) {
      expect(brief, principle.id).toContain(flat(principle.text));
      for (const question of principle.questions) expect(brief, `question ${question.number}`).toContain(flat(questionLine(question)));
    }
    const ownedIds = new Set(owned.map((principle) => principle.id));
    for (const principle of principles()) if (!ownedIds.has(principle.id)) expect(brief, principle.id).not.toContain(flat(principle.text));
    for (const question of allQuestions())
      if (question.owner !== id) expect(brief, `question ${question.number}`).not.toContain(flat(questionLine(question)));
  });

  it("advises on an interest question and never fails a case on it", async () => {
    const line = questionLine(allQuestions().find((question) => question.number === 10)!);
    expect(line).toContain("(advisory: it never fails a case)");
    expect(flat((await loadJudge("cg_character_grounding")).text)).toContain(line);
  });
});
