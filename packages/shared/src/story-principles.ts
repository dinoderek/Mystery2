/**
 * The story principles (`packages/shared/prompts/principles.md`): what a good
 * case is, each principle with the questions that test it and each question
 * with its one owner, a case judge or code. Read here, and put into prompts by
 * `prompt-assembly.ts`:
 *
 * - `{{principle: <id>}}`: one principle's text (the purpose, at the top of
 *   the generator prompt and the judges' preamble).
 * - `{{principles: all}}`: every principle but the purpose, each under its
 *   title, for the generator.
 * - `{{questions: all}}`: every question, numbered, the generator's self-check.
 * - `{{principles: <judge id>}}`: the principles holding that judge's
 *   questions, each with those questions only, for the judge's brief.
 *
 * The file is parsed strictly: a section it cannot read throws, naming it.
 */

import fs from "node:fs";
import { fileURLToPath } from "node:url";

/** The principles file. */
export const PRINCIPLES_FILE = fileURLToPath(new URL("../prompts/principles.md", import.meta.url));

/** Who answers a question: a case judge, by its registry id, or code (a validator or story check). */
export type QuestionOwner = string;

export interface PrincipleQuestion {
  number: number;
  text: string;
  owner: QuestionOwner;
  /** An interest question: it advises and never fails a case. */
  advisory: boolean;
}

export interface Principle {
  /** The section title, slugged: `purpose`, `conclusions-and-routes`. */
  id: string;
  title: string;
  /** The principle, one paragraph, its lines joined. */
  text: string;
  questions: PrincipleQuestion[];
}

const QUESTION = /^(\d+)\. (.+) \(owner: (code|[a-z][a-z0-9_]*)(, advisory)?\)$/;

function slug(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** The principles in a principles file's text, in file order. Throws, naming the section, on a part it cannot read. */
export function parsePrinciples(source: string): Principle[] {
  const sections = source.split(/^## /m).slice(1);
  if (sections.length === 0) throw new Error("The principles file has no `## ` sections");
  return sections.map((section) => {
    const [heading, ...rest] = section.split("\n");
    const title = heading.trim();
    const blocks = rest
      .join("\n")
      .split(/\n\s*\n/)
      .map((block) => block.trim())
      .filter(Boolean);
    const [paragraph, ...lists] = blocks;
    if (!paragraph || QUESTION.test(paragraph.split("\n")[0]))
      throw new Error(`Principle "${title}" has no text before its questions`);
    if (lists.length > 1) throw new Error(`Principle "${title}" holds more than one paragraph and one list of questions`);
    const questions = (lists[0] ?? "")
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const match = QUESTION.exec(line);
        if (!match) throw new Error(`Principle "${title}": "${line}" is not a question line`);
        return { number: Number(match[1]), text: match[2], owner: match[3], advisory: match[4] !== undefined };
      });
    return { id: slug(title), title, text: paragraph.replace(/\s*\n\s*/g, " "), questions };
  });
}

let cached: Principle[] | null = null;

/** The principles, read once from the principles file. */
export function principles(): Principle[] {
  cached ??= parsePrinciples(fs.readFileSync(PRINCIPLES_FILE, "utf8"));
  return cached;
}

/** Every question, in number order. */
export function allQuestions(list: Principle[] = principles()): PrincipleQuestion[] {
  return list.flatMap((principle) => principle.questions).sort((a, b) => a.number - b.number);
}

/** A question as a prompt states it: its number and text, and `(advisory)` for an interest question. */
export function questionLine(question: PrincipleQuestion): string {
  return `${question.number}. ${question.text}${question.advisory ? " (advisory: it never fails a case)" : ""}`;
}

/** One principle's text. Throws for an id with no principle. */
export function principleText(id: string, list: Principle[] = principles()): string {
  const found = list.find((principle) => principle.id === id);
  if (!found) throw new Error(`No principle "${id}": the principles are ${list.map((p) => p.id).join(", ")}`);
  return found.text;
}

/** The principles holding the questions an owner answers, each with only that owner's questions. */
export function ownedPrinciples(owner: QuestionOwner, list: Principle[] = principles()): Principle[] {
  return list
    .map((principle) => ({ ...principle, questions: principle.questions.filter((question) => question.owner === owner) }))
    .filter((principle) => principle.questions.length > 0);
}

/** A list of principles as a prompt states them: each title in bold before its text, then its questions. */
function render(list: Principle[], withQuestions: boolean): string {
  return list
    .map((principle) => {
      const text = `**${principle.title}.** ${principle.text}`;
      if (!withQuestions) return text;
      return [text, principle.questions.map(questionLine).join("\n")].join("\n\n");
    })
    .join("\n\n");
}

/**
 * What a principles marker puts in a prompt: `principle` names one principle;
 * `principles` names `all` (every principle but the purpose, no questions) or
 * an owner (its principles with its questions); `questions` names `all`.
 * Throws for an owner with no question.
 */
export function principlesFragment(kind: "principle" | "principles" | "questions", name: string): string {
  const list = principles();
  if (kind === "principle") return principleText(name, list);
  if (kind === "questions") {
    if (name !== "all") throw new Error(`{{questions: ${name}}}: only "all" is a question list`);
    return allQuestions(list).map(questionLine).join("\n");
  }
  if (name === "all") return render(list.filter((principle) => principle.id !== "purpose"), false);
  const owned = ownedPrinciples(name, list);
  if (owned.length === 0) throw new Error(`{{principles: ${name}}}: "${name}" owns no question`);
  return render(owned, true);
}
