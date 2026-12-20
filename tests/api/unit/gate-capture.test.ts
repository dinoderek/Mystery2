// The gate runner's capture (scripts/lib/gate-capture.mjs): what a run asked
// to capture publishes for Engine, and that every other run publishes nothing.
// The runner is real; its steps are tiny Node scripts in a temporary checkout.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  CAPTURE_ENV,
  REPORTS_DIR,
  SUMMARY_FILE,
  openCapture,
  publishSummary,
  reportPaths,
} from "../../../scripts/lib/gate-capture.mjs";
import { GATE_STEPS } from "../../../scripts/lib/gate-steps.mjs";
import { runGate } from "../../../scripts/lib/test-gate.mjs";
import { JUNIT_ENV, LCOV_ENV } from "../../../lib/gate-reports.mjs";

type Step = { name: string; phase: number; reports?: string[] };
const STEPS: Step[] = GATE_STEPS;

const REPO_ROOT = path.resolve(__dirname, "../../..");

/**
 * A step: records the environment it saw, writes its report files and any
 * native coverage it was told to, sleeps, then exits as told.
 */
const STEP_SCRIPT = `
const fs = require("node:fs");
const path = require("node:path");
const [name, exitCode, sleepMs, coverageDir] = process.argv.slice(2);
fs.mkdirSync("seen", { recursive: true });
fs.writeFileSync(path.join("seen", name + ".json"), JSON.stringify({
  capture: process.env.${CAPTURE_ENV} ?? null,
  junit: process.env.${JUNIT_ENV} ?? null,
  lcov: process.env.${LCOV_ENV} ?? null,
}));
for (const file of [process.env.${JUNIT_ENV}, process.env.${LCOV_ENV}]) {
  if (file) fs.writeFileSync(file, name);
}
if (coverageDir) {
  fs.mkdirSync(coverageDir, { recursive: true });
  fs.writeFileSync(path.join(coverageDir, "coverage-summary.json"), "{}");
}
setTimeout(() => process.exit(Number(exitCode)), Number(sleepMs));
`;

let checkout: string;
let output: string[];

const sink = () =>
  new Writable({
    write(chunk, _encoding, done) {
      output.push(chunk.toString());
      done();
    },
  });

/**
 * The real steps' names, phases, `after` and `reports`, each running the
 * fixture script: `fail` names the steps that exit 1, `coverage` the steps
 * that leave a native coverage report, as a unit step does.
 */
function fixtureSteps({ fail = [] as string[], coverage = {} as Record<string, string> } = {}) {
  return STEPS.map((step) => ({
    ...step,
    command: process.execPath,
    args: [
      path.join(checkout, "step.cjs"),
      step.name,
      fail.includes(step.name) ? "1" : "0",
      step.phase === 1 ? "30" : "5",
      ...(coverage[step.name] ? [coverage[step.name]] : []),
    ],
  }));
}

function gate(
  names: string[],
  { env = {} as NodeJS.ProcessEnv, fail = [] as string[], coverage = {}, dependencies = [] as string[] } = {},
) {
  return runGate({
    names,
    repoRoot: checkout,
    env: { PATH: process.env.PATH, ...env },
    steps: fixtureSteps({ fail, coverage }),
    findDependencies: () => dependencies,
    out: sink(),
    err: sink(),
  });
}

const captured = (id: string) => ({ [CAPTURE_ENV]: id });
const summaryPath = () => path.join(checkout, SUMMARY_FILE);
const summaryText = () => fs.readFileSync(summaryPath(), "utf8");
const seen = (name: string) => JSON.parse(fs.readFileSync(path.join(checkout, "seen", `${name}.json`), "utf8"));
const reportFiles = () => fs.readdirSync(path.join(checkout, REPORTS_DIR)).sort();

/** Engine's summary grammar (its `docs/gate-records.md`), held to its rules: each line once, lanes once each. */
function parseSummary(text: string) {
  const one = (pattern: RegExp) => {
    const all = [...text.matchAll(pattern)];
    expect(all).toHaveLength(1);
    return all[0][1];
  };
  const started = one(/^Run started: (\S+)$/gm);
  const lanes = [...text.matchAll(/^- (PASS|FAIL) (\S+) \(([0-9.]+)s\)/gm)].map(([, result, lane, seconds]) => ({
    lane,
    result,
    seconds: Number(seconds),
  }));
  expect(new Set(lanes.map((l) => l.lane)).size).toBe(lanes.length);
  const elapsed = one(/^Run elapsed: (.*)$/gm);
  expect(elapsed).toMatch(/^[0-9]{1,15}(\.[0-9]{1,9})?s$/);
  return {
    started,
    lanes,
    elapsed: Number(elapsed.slice(0, -1)),
    result: one(/^Run result: (.*)$/gm),
    id: one(/^Capture ID: (.*)$/gm),
  };
}

beforeEach(() => {
  checkout = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gate-capture-")));
  fs.writeFileSync(path.join(checkout, "step.cjs"), STEP_SCRIPT);
  output = [];
});

afterEach(() => {
  fs.rmSync(checkout, { recursive: true, force: true });
});

describe("a captured run", () => {
  it("publishes every step of a full run, its elapsed time through the verdict, and the verdict", async () => {
    const before = Date.now();
    expect(await gate([], { env: captured("full-1") })).toBe(0);

    const summary = parseSummary(summaryText());
    expect(summary.id).toBe("full-1");
    expect(summary.result).toBe("PASS");
    expect(summary.lanes.map((l) => l.lane)).toEqual(STEPS.map((s) => s.name));
    expect(summary.lanes.every((l) => l.result === "PASS")).toBe(true);
    // A precise start inside the run, and no lane longer than the run.
    expect(summary.started).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    expect(Date.parse(summary.started)).toBeGreaterThanOrEqual(before);
    expect(Math.max(...summary.lanes.map((l) => l.seconds))).toBeLessThanOrEqual(summary.elapsed);
    // Phase 2 is serial after phase 1, so the run outlasts any one lane.
    expect(summary.elapsed).toBeGreaterThan(0);
  });

  it("hands each reporting step its own report paths, the ones engine.toml declares", async () => {
    await gate([], { env: captured("full-2") });
    for (const step of STEPS) {
      const paths = reportPaths(checkout, step);
      expect(seen(step.name)).toEqual({ capture: null, junit: paths.tests ?? null, lcov: paths.coverage ?? null });
    }
    expect(reportFiles()).toEqual(
      [
        "e2e-api.junit.xml",
        "e2e-browser.junit.xml",
        "e2e-launcher.junit.xml",
        "integration.junit.xml",
        "unit-api.junit.xml",
        "unit-api.lcov",
        "unit-web.junit.xml",
        "unit-web.lcov",
      ].sort(),
    );
  });

  it("after a full run, a docs-only run publishes only its own steps and leaves no earlier report", async () => {
    await gate([], { env: captured("full-3") });
    expect(await gate(["doc-refs", "word-budgets"], { env: captured("docs-1") })).toBe(0);

    const summary = parseSummary(summaryText());
    expect(summary.id).toBe("docs-1");
    expect(summary.lanes.map((l) => l.lane)).toEqual(["doc-refs", "word-budgets"]);
    expect(reportFiles()).toEqual([]);
  });

  it("a single unit step publishes that lane and writes only its reports", async () => {
    expect(await gate(["unit-api"], { env: captured("unit-1") })).toBe(0);
    expect(parseSummary(summaryText()).lanes.map((l) => l.lane)).toEqual(["unit-api"]);
    expect(reportFiles()).toEqual(["unit-api.junit.xml", "unit-api.lcov"]);
  });

  it("a phase 1 failure keeps the failed lane and lists no phase 2 lane, as the Total line does", async () => {
    expect(await gate([], { env: captured("p1-fail"), fail: ["lint"] })).toBe(1);

    const summary = parseSummary(summaryText());
    expect(summary.result).toBe("FAIL");
    expect(summary.lanes.find((l) => l.lane === "lint")?.result).toBe("FAIL");
    expect(summary.lanes.map((l) => l.lane)).toEqual(STEPS.filter((s) => s.phase === 1).map((s) => s.name));
    expect(output.join("")).toMatch(/Total\s+[0-9.]+s {2}FAIL/);
  });

  it("a phase 2 failure keeps the failed lane, and the steps it stopped are never lanes", async () => {
    expect(await gate([], { env: captured("p2-fail"), fail: ["integration"] })).toBe(1);

    const summary = parseSummary(summaryText());
    expect(summary.result).toBe("FAIL");
    const lanes = summary.lanes.map((l) => l.lane);
    expect(lanes.at(-1)).toBe("integration");
    expect(summary.lanes.at(-1)?.result).toBe("FAIL");
    for (const stopped of ["e2e-api", "e2e-launcher", "e2e-browser"]) {
      expect(lanes).not.toContain(stopped);
      // Still shown to people as skipped, with no time.
      expect(output.join("")).toMatch(new RegExp(`${stopped}\\s+-\\s+SKIP`));
    }
  });

  it("a failed unit step keeps its LCOV and drops the native coverage only a capture made it write", async () => {
    const coverage = { "unit-api": "coverage/api" };
    expect(await gate(["unit-api"], { env: captured("unit-fail"), fail: ["unit-api"], coverage })).toBe(1);
    expect(fs.existsSync(path.join(checkout, "coverage/api"))).toBe(false);
    expect(reportFiles()).toContain("unit-api.lcov");

    // Uncaptured, the runner leaves a failed step's output alone, as it always did.
    expect(await gate(["unit-api"], { fail: ["unit-api"], coverage })).toBe(1);
    expect(fs.existsSync(path.join(checkout, "coverage/api/coverage-summary.json"))).toBe(true);
  });

  it("removes the last summary before the dependency check, so a refused run leaves no stale evidence", async () => {
    await gate(["lint"], { env: captured("old-1") });
    expect(await gate([], { env: captured("deps-1"), dependencies: ["node_modules/x is missing"] })).toBe(1);
    expect(fs.existsSync(summaryPath())).toBe(false);
    expect(reportFiles()).toEqual([]);
    expect(output.join("")).toContain("Total: FAIL before any step ran");
  });

  it("an unknown step publishes nothing", async () => {
    await gate(["lint"], { env: captured("old-2") });
    expect(await gate(["lnit"], { env: captured("typo-1") })).toBe(2);
    expect(fs.existsSync(summaryPath())).toBe(false);
  });

  it("releases its lock, so the next capture is taken", async () => {
    await gate(["lint"], { env: captured("first") });
    await gate(["lint"], { env: captured("second") });
    expect(parseSummary(summaryText()).id).toBe("second");
    expect(fs.readdirSync(path.join(checkout, ".test-ai-results"))).toEqual(["summary.md"]);
  });
});

describe("a capture it cannot have", () => {
  it("while another run captures, runs uncaptured and leaves that run's summary and reports alone", async () => {
    await gate(["unit-api"], { env: captured("theirs") });
    const lock = path.join(checkout, ".test-ai-results", "capture.lock");
    // This test's own process: alive for as long as the run.
    fs.writeFileSync(lock, String(process.pid));

    expect(await gate(["lint"], { env: captured("mine"), fail: ["lint"] })).toBe(1);
    expect(parseSummary(summaryText()).id).toBe("theirs");
    expect(reportFiles()).toEqual(["unit-api.junit.xml", "unit-api.lcov"]);
    expect(seen("lint")).toEqual({ capture: null, junit: null, lcov: null });
    expect(output.join("")).toContain(`Capture not taken: process ${process.pid} is capturing`);
    expect(fs.readFileSync(lock, "utf8")).toBe(String(process.pid));
  });

  it("takes over a lock its dead holder left", () => {
    fs.mkdirSync(path.join(checkout, ".test-ai-results"));
    fs.writeFileSync(path.join(checkout, ".test-ai-results", "capture.lock"), "424242");
    const opened = openCapture(checkout, captured("after-crash"), { pid: 7, isAlive: () => false });
    expect(opened.capture?.id).toBe("after-crash");
    opened.capture?.release();
  });

  it("refuses an ID outside Engine's grammar and runs uncaptured", async () => {
    expect(await gate(["lint"], { env: captured("../x") })).toBe(0);
    expect(fs.existsSync(path.join(checkout, ".test-ai-results"))).toBe(false);
    expect(output.join("")).toContain("is not a capture ID");
  });

  it("reports a summary it cannot publish without changing the verdict", () => {
    const capture = { repoRoot: checkout, owns: () => true };
    // A checkout whose summary folder is gone: the write fails.
    expect(publishSummary(capture, "Run started: x\n")).toMatch(/^Capture not published: /);
    expect(publishSummary(capture, null)).toBe("Capture not published: no step ran.");
  });

  it("does not publish once another run has taken its lock", () => {
    const opened = openCapture(checkout, captured("lost"), { pid: 7, isAlive: () => false });
    // A second run that read the same dead holder replaced the lock.
    fs.writeFileSync(path.join(checkout, ".test-ai-results", "capture.lock"), "8");
    expect(publishSummary(opened.capture, "Run started: x\n")).toBe(
      "Capture not published: another run took the capture lock.",
    );
    expect(fs.existsSync(summaryPath())).toBe(false);
    opened.capture.release();
    expect(fs.readFileSync(path.join(checkout, ".test-ai-results", "capture.lock"), "utf8")).toBe("8");
  });
});

describe("a run nobody asked to capture", () => {
  /** An `engine` on PATH that leaves a mark and fails if anything calls it. */
  function engineStub() {
    const bin = path.join(checkout, "bin");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "engine"), `#!/bin/sh\necho called > "${path.join(checkout, "engine-called")}"\nexit 1\n`, {
      mode: 0o755,
    });
    return `${bin}${path.delimiter}${process.env.PATH}`;
  }

  it.each([
    ["an ordinary shell", {}],
    ["CI", { CI: "true" }],
    ["an explicit opt-out", { [CAPTURE_ENV]: "" }],
    ["an Engine session that asked for nothing", { ENGINE_ATTEMPT_ID: "a1", ENGINE_SERVER_URL: "http://127.0.0.1:9" }],
  ])("%s writes no capture, configures no report and never calls Engine", async (_label, extra) => {
    const env = { ...extra, PATH: engineStub(), [JUNIT_ENV]: "/stray/junit.xml" };
    // A reporting step in each phase, passing and then failing.
    expect(await gate(["unit-api", "integration"], { env })).toBe(0);
    expect(await gate(["unit-api", "integration"], { env, fail: ["integration"] })).toBe(1);

    expect(fs.existsSync(path.join(checkout, ".test-ai-results"))).toBe(false);
    expect(fs.existsSync(path.join(checkout, REPORTS_DIR))).toBe(false);
    expect(fs.existsSync(path.join(checkout, "engine-called"))).toBe(false);
    // No step sees a report path, even one the shell exported.
    for (const step of ["unit-api", "integration"]) {
      expect(seen(step)).toEqual({ capture: null, junit: null, lcov: null });
    }
    expect(output.join("")).toContain("=== Test Gate Summary ===");
  });

  it("a captured run never calls Engine either: the caller records after it exits", async () => {
    const env = { PATH: engineStub(), ...captured("no-call") };
    expect(await gate([], { env })).toBe(0);
    expect(fs.existsSync(path.join(checkout, "engine-called"))).toBe(false);
  });
});

describe("engine.toml", () => {
  it("declares exactly the reports the steps write, at the paths the runner gives them", () => {
    const toml = fs.readFileSync(path.join(REPO_ROOT, "engine.toml"), "utf8");
    const declared = toml
      .split("[[gate.report]]")
      .slice(1)
      .map((block) => Object.fromEntries([...block.matchAll(/^(\w+) = "([^"]*)"$/gm)].map(([, key, value]) => [key, value])));
    const FORMATS: Record<string, string> = { tests: "junit-xml", coverage: "lcov" };
    const expected = STEPS.flatMap((step) =>
      Object.entries(reportPaths(REPO_ROOT, step)).map(([kind, file]) => ({
        lane: step.name,
        kind,
        format: FORMATS[kind],
        path: path.relative(REPO_ROOT, file as string),
      })),
    );
    expect(declared).toEqual(expected);
  });
});
