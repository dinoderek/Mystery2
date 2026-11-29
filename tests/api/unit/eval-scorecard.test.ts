import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { FAULT_IDS } from "../../../evaluation/blueprint/breaks.ts";
import { findEntry } from "../../../evaluation/core/registry.ts";
import { NARRATION_BREAKS_DIR } from "../../../evaluation/judges/breaks.ts";

// The open-judge scorecard is a report someone reruns: it must hold a
// recommendation for each candidate, and every command it lists must still be
// one the CLI accepts, so a rerun does not stop on a renamed flag.

const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const SCORECARD = "evaluation/scorecards/open-judges.md";
const CANDIDATES = ["gm_open", "cg_open_solver", "cg_open_editor"];

const scorecard = (): string => fs.readFileSync(path.join(ROOT, SCORECARD), "utf8");

/** Every `./dev eval …` line inside the scorecard's fenced code blocks. */
const listedCommands = (text: string): string[] => {
  const blocks = [...text.matchAll(/```[a-z]*\n([\s\S]*?)```/g)].map((match) => match[1]);
  return blocks
    .flatMap((block) => block.split("\n"))
    .map((line) => line.trim())
    .filter((line) => line.startsWith("./dev eval "));
};

/** The subcommand words before the first argument, e.g. `judge breaks`. */
const subcommand = (command: string): string[] => {
  const words = command.split(/\s+/).slice(2);
  const end = words.findIndex((word) => !/^[a-z]+$/.test(word));
  return words.slice(0, end === -1 ? words.length : Math.min(end, 2));
};

const helpFlags = (words: string[]): Set<string> => {
  const ran = spawnSync(process.execPath, [path.join(ROOT, "dev"), "eval", ...words, "--help"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  expect(ran.status, `./dev eval ${words.join(" ")} --help`).toBe(0);
  // Only an option line declares a flag: `  --name <value>  what it does`.
  const declared = ran.stdout.split("\n").map((line) => /^\s+(?:-[a-z], )?(--[a-z][a-z-]*)/.exec(line)?.[1]);
  return new Set(declared.filter((flag): flag is string => flag !== undefined));
};

describe("the open-judge scorecard", () => {
  it("exists and names each candidate", () => {
    const text = scorecard();
    for (const id of CANDIDATES) expect(text, id).toContain(`\`${id}\``);
  });

  it("holds one recommendation per candidate: replace, or the fault types it misses", () => {
    const text = scorecard();
    // A miss is named by a blueprint fault id, or by a narration entry, which has none.
    const entries = fs
      .readdirSync(path.join(ROOT, NARRATION_BREAKS_DIR))
      .filter((file) => file.endsWith(".json"))
      .map((file) => path.basename(file, ".json"));
    const known = new Set<string>([...FAULT_IDS, ...entries]);
    for (const id of CANDIDATES) {
      const lines = text.split("\n").filter((line) => line.startsWith(`Recommendation for \`${id}\`:`));
      expect(lines, id).toHaveLength(1);
      const verdict = lines[0].slice(`Recommendation for \`${id}\`:`.length).trim();
      if (verdict === "replace.") continue;
      const missed = /^keep the battery; it misses (.+)\.$/.exec(verdict);
      expect(missed, verdict).not.toBeNull();
      const ids = missed?.[1].match(/\b[a-z]+(?:-[a-z]+)+\b/g) ?? [];
      expect(ids.length, verdict).toBeGreaterThan(0);
      for (const named of ids) expect(known.has(named), `${id}: ${named}`).toBe(true);
    }
  });

  it("lists the commands it was made from, each using only flags its command accepts", () => {
    const commands = listedCommands(scorecard());
    for (const words of [["judge", "breaks"], ["judge", "game"], ["judge", "blueprint"]]) {
      expect(commands.some((command) => subcommand(command).join(" ") === words.join(" ")), words.join(" ")).toBe(true);
    }
    const known = new Map<string, Set<string>>();
    for (const command of commands) {
      const words = subcommand(command);
      const key = words.join(" ");
      if (!known.has(key)) known.set(key, helpFlags(words));
      for (const flag of command.match(/(?<=\s)--[a-z][a-z-]*/g) ?? []) {
        expect(known.get(key)?.has(flag), `${command}: ${flag}`).toBe(true);
      }
      for (const [, judges] of command.matchAll(/--(?:judge-as|judges) (\S+)/g)) {
        for (const judge of judges.split(",")) expect(findEntry(judge)?.type, `${command}: ${judge}`).toBe("judge");
      }
    }
  });
});
