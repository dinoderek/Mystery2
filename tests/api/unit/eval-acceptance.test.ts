import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ESLint } from "eslint";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { COMMANDS } from "../../../evaluation/commands.ts";
import { runEval } from "../../../evaluation/core/dispatch.ts";
import { loadJudge } from "../../../evaluation/core/judge-loader.ts";
import { getJudgeEntry, judgesFor } from "../../../evaluation/core/registry.ts";
import { readResult } from "../../../evaluation/core/result.ts";
import { NARRATION_BREAKS_DIR } from "../../../evaluation/judges/breaks.ts";

import { readFloors } from "../../../scripts/lib/coverage-floors.mjs";
import { GATE_STEPS } from "../../../scripts/lib/gate-steps.mjs";
import { SOURCE_ROOTS } from "../../../scripts/lib/source-roots.mjs";
import { countWords } from "../../../scripts/lib/word-budgets.mjs";

// The properties of the evaluation tree as a whole that no single command's
// tests can see: one bindings file, one entry point, the static checks and the
// coverage floor reaching evaluation code, and the size of its docs. The rules
// a file must keep are in eval-static-guards.test.ts; each command's main path
// on stub bindings is in that command's own test.

const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");

const trackedFiles = (): string[] =>
  spawnSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" }).stdout.split("\0").filter(Boolean);

describe("evaluation configuration", () => {
  it("is one file: no cli.json or cli.example.json is tracked, and evaluation/config.json is ignored by git", () => {
    expect(trackedFiles().filter((file) => /(^|\/)cli(\.example)?\.json$/.test(file))).toEqual([]);
    const ignored = spawnSync("git", ["check-ignore", "-q", "evaluation/config.json"], { cwd: ROOT });
    expect(ignored.status).toBe(0);
    expect(fs.existsSync(path.join(ROOT, "evaluation/config.example.json"))).toBe(true);
  });
});

describe("the entry point", () => {
  it("is ./dev eval: no standalone generator or validator script, and no eval, generate or validate npm script", () => {
    for (const script of ["scripts/generate-blueprint.mjs", "scripts/validate-blueprint.mjs"]) {
      expect(fs.existsSync(path.join(ROOT, script)), script).toBe(false);
    }
    const scripts = Object.keys(JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).scripts);
    expect(scripts.filter((name) => /^(eval(:|$)|generate:blueprint$|validate:blueprint$)/.test(name))).toEqual([]);
  });

  it("lists the evaluation commands from ./dev eval --help and exits 0", () => {
    const ran = spawnSync(process.execPath, [path.join(ROOT, "dev"), "eval", "--help"], { cwd: ROOT, encoding: "utf8" });
    expect(ran.status).toBe(0);
    for (const command of ["validate", "judge blueprint", "judge game", "judge turn", "cases", "play", "report"]) {
      expect(ran.stdout).toContain(command);
    }
  });

  it("refuses the generator's old --chat-packet mode as an unknown option, exiting 1", () => {
    const ran = spawnSync(process.execPath, [path.join(ROOT, "dev"), "generate", "brief.json", "--chat-packet"], {
      cwd: ROOT,
      encoding: "utf8",
    });
    expect(ran.status).toBe(1);
    expect(ran.stderr).toContain("--chat-packet");
  });
});

describe("the gate's static checks", () => {
  const sample = ["evaluation/core/runner.ts", "scripts/dev-cli.mjs", "lib/database-target.mjs"];

  it("run in the gate", () => {
    const names = GATE_STEPS.map((step: { name: string }) => step.name);
    expect(names).toEqual(expect.arrayContaining(["lint", "typecheck", "quality", "imports", "coverage-floors"]));
  });

  it("lint evaluation/, scripts/ and lib/", async () => {
    const eslint = new ESLint({ cwd: ROOT });
    for (const file of sample) {
      expect(fs.existsSync(path.join(ROOT, file)), file).toBe(true);
      expect(await eslint.isPathIgnored(path.join(ROOT, file)), file).toBe(false);
    }
  });

  it("type-check all of evaluation/", () => {
    const tsconfig = JSON.parse(fs.readFileSync(path.join(ROOT, "tsconfig.json"), "utf8"));
    expect(tsconfig.include).toContain("evaluation/**/*");
  });

  it("hold evaluation/, scripts/ and lib/ to the quality limits and the import rules", () => {
    expect(SOURCE_ROOTS).toEqual(expect.arrayContaining(["evaluation", "scripts", "lib"]));
  });
});

describe("evaluation coverage", () => {
  it("has a floor of at least 80% of lines and 75% of branches, over every evaluation TypeScript file", () => {
    const { evaluation } = readFloors(ROOT);
    expect(evaluation.lines).toBeGreaterThanOrEqual(80);
    expect(evaluation.branches).toBeGreaterThanOrEqual(75);
    expect(fs.readFileSync(path.join(ROOT, "vitest.config.ts"), "utf8")).toContain('"evaluation/**/*.ts"');
  });
});

describe("the evaluation docs", () => {
  const DOCS = [
    "docs/evaluation-pipeline.md",
    "evaluation/README.md",
    "evaluation/judges/README.md",
    "evaluation/trace/README.md",
    "evaluation/runtime/README.md",
    "evaluation/playtest/README.md",
  ];

  it("total at most 5,350 words, counted as wc -w counts them", () => {
    const total = DOCS.reduce((sum, doc) => sum + countWords(fs.readFileSync(path.join(ROOT, doc), "utf8")), 0);
    expect(total).toBeLessThanOrEqual(5350);
  });
});

// The open judges, end to end, on the libraries and registry as they are.
// What each part already proves on its own fixtures is cited, not repeated:
// --judge-as's catch rules and rates in eval-judge-as.test.ts, the candidates'
// schemas and runs in eval-candidate-judges.test.ts, and the scorecard's
// recommendations and commands in eval-scorecard.test.ts.

const OPEN_JUDGES = ["gm_open", "cg_open_solver", "cg_open_editor"];

describe("judge breaks --judge-as on judge-stub", () => {
  let dir = "";
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "eval-acceptance-judge-as-"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("runs only the stand-in, on every entry and clean control of its library, each sample, and prints its totals", async () => {
    const example = JSON.parse(fs.readFileSync(path.join(ROOT, "evaluation/config.example.json"), "utf8"));
    const config = path.join(dir, "config.json");
    fs.writeFileSync(config, JSON.stringify({ "game-judge": example["judge-stub"], "blueprint-judge": example["judge-stub"] }));
    const outputRoot = path.join(dir, "out");
    const out: string[] = [];
    const argv = ["judge", "breaks", "--judge-as", "gm_open", "--samples", "2", "--parallelism", "8", "--config", config, "--output-root", outputRoot, "--quiet"];
    // The stub passes everything: every entry is missed and every control clean.
    const code = await runEval(argv, { root: ROOT, env: {}, out: (s) => out.push(s), err: (s) => out.push(s) }, COMMANDS);
    expect(code, out.join("\n")).toBe(2);

    const entries = fs.readdirSync(path.join(ROOT, NARRATION_BREAKS_DIR)).filter((file) => file.endsWith(".json"));
    const controls = fs.readdirSync(path.join(ROOT, NARRATION_BREAKS_DIR, "games")).filter((file) => file.endsWith(".json"));
    const results = await Promise.all(
      fs.globSync("**/result.json", { cwd: outputRoot }).map((file) => readResult(path.join(outputRoot, file))),
    );
    expect(results).toHaveLength(2 * (entries.length + controls.length));
    // Each sample's subject is `<entry or clean game>#<sample>`.
    const subjects = new Set(results.map((result) => result.subject.id.replace(/#\d+$/, "")));
    expect(subjects).toEqual(new Set([...entries, ...controls].map((file) => path.basename(file, ".json"))));
    expect(results.every((result) => result.subject.kind === "game")).toBe(true);
    const judged = results.flatMap((result) => result.verdicts.filter((v) => v.tier === "judge" && v.status !== "skipped"));
    expect(new Set(judged.map((v) => v.id))).toEqual(new Set(["gm_open"]));
    expect(judged).toHaveLength(results.length);

    expect(out.some((line) => line.includes(`breaks: 0/${entries.length} caught (known misses counted); controls: ${controls.length}/${controls.length} clean`))).toBe(true);
    expect(out).toContain("[eval] judge calls, summed call time and reported cost");
    expect(out.some((line) => new RegExp(`^\\[eval\\] {3}gm_open: ${results.length} calls, .*no cost reported$`).test(line))).toBe(true);
  });
});

// eval-candidate-judges.test.ts checks the limit for the open candidates it
// finds in the registry; this names the three, so dropping one fails here.
describe("the open candidates", () => {
  it.each(OPEN_JUDGES)("%s is a registered candidate, its brief and preamble 300 words or fewer together", async (id) => {
    const entry = getJudgeEntry(id);
    expect(entry.candidate).toBe(true);
    for (const subject of entry.subjects) expect(judgesFor(subject).map((judge) => judge.id)).not.toContain(id);
    const { text, preamble } = await loadJudge(id);
    expect(preamble, id).toBeTruthy();
    expect(countWords(`${text}\n${preamble}`)).toBeLessThanOrEqual(300);
  });
});

describe("the open-judge scorecard's reproduction", () => {
  const text = fs.readFileSync(path.join(ROOT, "evaluation/scorecards/open-judges.md"), "utf8");
  const section = /^## Reproduced on `main`\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(text)?.[1] ?? "";

  it("reruns at --samples 3 on a commit in this branch's history", () => {
    expect(section, "a '## Reproduced on `main`' section").not.toBe("");
    expect(section).toContain("`--samples 3`");
    const commit = /commit `([0-9a-f]{7,40})`/.exec(section)?.[1];
    expect(commit, "the rerun's commit").toBeDefined();
    const ancestor = spawnSync("git", ["merge-base", "--is-ancestor", commit!, "HEAD"], { cwd: ROOT });
    expect(ancestor.status, `${commit} is in HEAD's history`).toBe(0);
  });

  // Each candidate's recommendation itself is checked in eval-scorecard.test.ts.
  it.each(OPEN_JUDGES)("says whether the rerun overturns %s's recommendation", (id) => {
    const lines = section.split("\n").filter((line) => line.startsWith(`- \`${id}\`: `));
    expect(lines, id).toHaveLength(1);
    expect(lines[0]).toMatch(/^- `[a-z_]+`: (stands|overturned)\b/);
  });
});
