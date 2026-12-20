// The reports a captured gate run adds (lib/gate-reports.mjs), from real
// Vitest and Playwright runs over the fixtures in fixtures/gate-reports/:
// what they write, that their paths and counts agree with the native outputs,
// and that a report that cannot be written never changes a run's result.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { JUNIT_ENV, LCOV_ENV, withGateJUnit, withGateReports } from "../../../lib/gate-reports.mjs";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const FIXTURES = path.join(__dirname, "fixtures", "gate-reports");
const BIN = path.join(REPO_ROOT, "node_modules", ".bin");

let out: string;

beforeAll(() => {
  out = fs.mkdtempSync(path.join(os.tmpdir(), "gate-reports-"));
});

afterAll(() => {
  fs.rmSync(out, { recursive: true, force: true });
});

/** A child's environment: this run's, without the gate's own variables or Vitest's, plus `extra`. */
function env(extra: Record<string, string>) {
  const base = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^(VITEST|MYSTERY_GATE_|ENGINE_GATE_)/.test(key)),
  );
  return { ...base, ...extra, GATE_FIXTURE_OUT: out, FORCE_COLOR: "0" };
}

function run(command: string, args: string[], extra: Record<string, string>) {
  const result = spawnSync(path.join(BIN, command), args, { cwd: REPO_ROOT, env: env(extra), encoding: "utf8" });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

const vitest = (extra: Record<string, string>) =>
  run(
    "vitest",
    ["run", "--config", path.join(FIXTURES, "web", "vitest.config.mjs"), "--configLoader", "native", "--coverage"],
    extra,
  );

const playwright = (extra: Record<string, string>) =>
  run("playwright", ["test", "-c", path.join(FIXTURES, "browser", "playwright.config.mjs")], extra);

/** Each `<testcase>`: its suite and name, and whether it failed. */
function testCases(xml: string) {
  const cases: { suite: string; name: string; failed: boolean }[] = [];
  for (const [, suite, body] of xml.matchAll(/<testsuite name="([^"]*)"[^>]*>([\s\S]*?)<\/testsuite>/g)) {
    for (const [whole, name] of body.matchAll(/<testcase[^>]* name="([^"]*)"[^>]*?(?:\/>|>[\s\S]*?<\/testcase>)/g)) {
      cases.push({ suite, name, failed: whole.includes("<failure") });
    }
  }
  return cases;
}

/** A directory where the report should be: no file can be written there. */
function unwritable(name: string) {
  const dir = path.join(out, name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

describe("outside a capture", () => {
  it("leaves every config exactly as written", () => {
    const test = { include: ["x"], coverage: { reporter: ["json"], reportsDirectory: "./coverage" } };
    expect(withGateReports(test, { root: "/r", repoRoot: "/r", env: {} })).toBe(test);
    const reporters = [["list"], ["html"]];
    expect(withGateJUnit(reporters, {})).toBe(reporters);
  });
});

describe("a unit step's reports (Vitest, a workspace below the repo root)", () => {
  it("writes JUnit, and LCOV whose paths resolve from the repo root and whose totals match the line counter", () => {
    const junit = path.join(out, "unit.junit.xml");
    const lcov = path.join(out, "unit.lcov");
    const { status, output } = vitest({ [JUNIT_ENV]: junit, [LCOV_ENV]: lcov });
    expect(status, output).toBe(0);
    expect(output).toContain("2 passed");

    expect(testCases(fs.readFileSync(junit, "utf8"))).toEqual([
      { suite: "src/sign.check.ts", name: "names a positive number", failed: false },
      { suite: "src/sign.check.ts", name: "names a negative number", failed: false },
    ]);

    const tracefile = fs.readFileSync(lcov, "utf8");
    const sources = [...tracefile.matchAll(/^SF:(.*)$/gm)].map(([, file]) => file);
    expect(sources).toEqual(["web/src/sign.ts"]);
    for (const source of sources) expect(fs.existsSync(path.join(FIXTURES, source))).toBe(true);

    const sum = (key: string) =>
      [...tracefile.matchAll(new RegExp(`^${key}:(\\d+)$`, "gm"))].reduce((total, [, n]) => total + Number(n), 0);
    const summary = JSON.parse(fs.readFileSync(path.join(out, "coverage", "coverage-summary.json"), "utf8"));
    expect({ total: sum("LF"), covered: sum("LH") }).toEqual({
      total: summary.total.lines.total,
      covered: summary.total.lines.covered,
    });
  });

  it("keeps a failing run failing, with the failure in its JUnit and its LCOV still written", () => {
    const junit = path.join(out, "failing.junit.xml");
    const lcov = path.join(out, "failing.lcov");
    const { status } = vitest({ [JUNIT_ENV]: junit, [LCOV_ENV]: lcov, GATE_FIXTURE_FAIL: "1" });
    expect(status).toBe(1);
    expect(testCases(fs.readFileSync(junit, "utf8")).map((c) => c.failed)).toEqual([false, true]);
    expect(fs.readFileSync(lcov, "utf8")).toContain("SF:web/src/sign.ts");
  });

  it("warns, and keeps the run passing with its native output, when neither report can be written", () => {
    const junit = unwritable("unit-junit");
    const lcov = unwritable("unit-lcov");
    const { status, output } = vitest({ [JUNIT_ENV]: junit, [LCOV_ENV]: lcov });
    expect(status, output).toBe(0);
    expect(output).toContain("2 passed");
    expect(output).toContain(`gate report not written, the step's result stands: ${junit}`);
    expect(output).toContain(`gate report not written, the step's result stands: ${lcov}`);
    expect(fs.existsSync(path.join(out, "coverage", "coverage-summary.json"))).toBe(true);
  });
});

describe("the browser step's report (Playwright, three projects)", () => {
  it("keeps the Chromium, phone and tablet cases apart, and a failing run failing", () => {
    const junit = path.join(out, "browser.junit.xml");
    const { status, output } = playwright({ [JUNIT_ENV]: junit, GATE_FIXTURE_FAIL: "1" });
    expect(status).toBe(1);
    // The console keeps Playwright's own names.
    expect(output).toContain("[phone] › ");
    expect(testCases(fs.readFileSync(junit, "utf8"))).toEqual([
      { suite: "chromium/keyboard.check.ts", name: "presses a key", failed: false },
      { suite: "phone/touch/tap.check.ts", name: "taps", failed: true },
      { suite: "tablet/touch/tap.check.ts", name: "taps", failed: true },
    ]);
  });

  it("warns, and keeps the run passing, when the report cannot be written", () => {
    const junit = unwritable("browser-junit");
    const { status, output } = playwright({ [JUNIT_ENV]: junit });
    expect(status, output).toBe(0);
    expect(output).toContain("3 passed");
    expect(output).toContain(`gate report not written, the step's result stands: ${junit}`);
  });
});
