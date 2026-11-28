import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { main } from "../../../scripts/dev-cli.mjs";
import {
  ensureDependencies,
  findDependencyProblems,
  nativeProblems,
  workspacePackages,
} from "../../../scripts/lib/dependencies.mjs";
import { DEPS_USAGE, runDeps } from "../../../scripts/lib/dev-deps.mjs";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const noNatives = () => [];

let sandbox: string;
let checkout: string;

/** A checkout with workspaces `packages/a` and `tools`, and nothing installed. */
beforeEach(() => {
  sandbox = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "dev-deps-")),
  );
  checkout = path.join(sandbox, "checkout");
  for (const [dir, name] of [
    ["packages/a", "@x/a"],
    ["tools", "tools"],
  ]) {
    fs.mkdirSync(path.join(checkout, dir), { recursive: true });
    fs.writeFileSync(
      path.join(checkout, dir, "package.json"),
      JSON.stringify({ name }),
    );
  }
  fs.mkdirSync(path.join(checkout, "packages", "not-a-package"));
  fs.writeFileSync(
    path.join(checkout, "package.json"),
    JSON.stringify({ workspaces: ["packages/*", "tools"] }),
  );
  fs.writeFileSync(path.join(checkout, "package-lock.json"), "{}");
});

afterEach(() => {
  fs.rmSync(sandbox, { recursive: true, force: true });
});

/** Installs as npm would: the record of the install, and a link per workspace. */
function install(root = checkout) {
  const modules = path.join(root, "node_modules");
  fs.mkdirSync(path.join(modules, "@x"), { recursive: true });
  fs.writeFileSync(path.join(modules, ".package-lock.json"), "{}");
  fs.symlinkSync("../../packages/a", path.join(modules, "@x", "a"));
  fs.symlinkSync("../tools", path.join(modules, "tools"));
  return 0;
}

describe("findDependencyProblems", () => {
  it("lists the workspace packages, skipping directories without a package.json", () => {
    expect(workspacePackages(checkout)).toEqual([
      { name: "@x/a", dir: path.join(checkout, "packages", "a") },
      { name: "tools", dir: path.join(checkout, "tools") },
    ]);
  });

  it("finds nothing wrong with an install of the checkout's own", () => {
    install();
    expect(findDependencyProblems(checkout, { natives: noNatives })).toEqual(
      [],
    );
  });

  it("names a checkout with no install of its own, even under one that has", () => {
    // The harness case: a worktree inside a checkout whose node_modules Node would find instead.
    const nested = path.join(checkout, ".claude", "worktrees", "w");
    fs.mkdirSync(nested, { recursive: true });
    install();
    const problems = findDependencyProblems(nested, { natives: noNatives });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("has no dependencies installed of its own");
  });

  it("names a workspace linked to another checkout's code, or not linked", () => {
    install();
    const other = path.join(sandbox, "other", "packages", "a");
    fs.mkdirSync(other, { recursive: true });
    fs.rmSync(path.join(checkout, "node_modules", "@x", "a"));
    fs.symlinkSync(other, path.join(checkout, "node_modules", "@x", "a"));
    fs.rmSync(path.join(checkout, "node_modules", "tools"));

    expect(findDependencyProblems(checkout, { natives: noNatives })).toEqual([
      `node_modules/@x/a is linked to ${other}, not ${path.join(checkout, "packages", "a")}`,
      `node_modules/tools is missing, not ${path.join(checkout, "tools")}`,
    ]);
  });

  it("names an install older than the lock file, and adds the native problems", () => {
    install();
    const now = Date.now() / 1000;
    fs.utimesSync(
      path.join(checkout, "package-lock.json"),
      now + 100,
      now + 100,
    );
    expect(
      findDependencyProblems(checkout, {
        natives: () => ["esbuild does not work"],
      }),
    ).toEqual([
      "package-lock.json is newer than the installed dependencies",
      "esbuild does not work",
    ]);
  });

  it("loads the native dependencies of this repository, and names them where they are absent", () => {
    expect(nativeProblems(REPO_ROOT)).toEqual([]);
    const problems = nativeProblems(checkout);
    expect(problems.map((line: string) => line.split(" ")[0])).toEqual([
      "better-sqlite3",
      "esbuild",
    ]);
    expect(problems[0]).toContain("npm install-scripts approve better-sqlite3");
  });
});

describe("ensureDependencies", () => {
  it("installs nothing when the dependencies are usable", () => {
    const ran: string[] = [];
    const log: string[] = [];
    const left = ensureDependencies(checkout, {
      log: (line: string) => log.push(line),
      install: (dir: string) => (ran.push(dir), 0),
      find: () => [],
    });
    expect([left, ran, log]).toEqual([[], [], []]);
  });

  it("installs once and checks again", () => {
    const ran: string[] = [];
    const log: string[] = [];
    const left = ensureDependencies(checkout, {
      log: (line: string) => log.push(line),
      install: (dir: string) => (ran.push(dir), install(dir)),
      find: (root: string) =>
        findDependencyProblems(root, { natives: noNatives }),
    });
    expect(left).toEqual([]);
    expect(ran).toEqual([checkout]);
    expect(log.at(-1)).toBe("...  running npm ci");
  });

  it("reports a failed install, and what is still wrong after one that did not fix it", () => {
    expect(
      ensureDependencies(checkout, {
        log: () => {},
        install: () => 1,
        find: () => ["x"],
      }),
    ).toEqual(["npm ci failed"]);
    expect(
      ensureDependencies(checkout, {
        log: () => {},
        install: () => 0,
        find: () => ["x"],
      }),
    ).toEqual(["x"]);
  });
});

describe("./dev deps", () => {
  function run(
    args: string[],
    options: {
      install?: (root: string) => number;
      find?: (root: string) => string[];
    },
  ) {
    const out: string[] = [];
    const err: string[] = [];
    const status = runDeps(args, {
      root: checkout,
      out: (text: string) => out.push(text),
      err: (text: string) => err.push(text),
      find: (root: string) =>
        findDependencyProblems(root, { natives: noNatives }),
      ...options,
    });
    return { status, out: out.join("\n"), err: err.join("\n") };
  }

  it("rejects arguments other than --hook", () => {
    expect(run(["--quiet"], {})).toEqual({
      status: 2,
      out: "",
      err: DEPS_USAGE,
    });
  });

  it("installs, and reports the outcome in its exit status", () => {
    expect(run([], { install })).toMatchObject({ status: 0, err: "" });
    expect(run([], { install: () => 0, find: () => ["broken"] })).toMatchObject(
      { status: 1, err: "FAIL broken" },
    );
  });

  it("as a hook, says nothing when the dependencies are usable", () => {
    install();
    expect(run(["--hook"], {})).toEqual({ status: 0, out: "", err: "" });
  });

  it("as a hook, tells the agent it installed them", () => {
    const result = run(["--hook"], { install });
    expect(result.status).toBe(0);
    expect(result.out).toContain("are now installed");
  });

  it("as a hook, tells the agent what is still wrong, without failing the session", () => {
    const result = run(["--hook"], { install: () => 1 });
    expect(result.status).toBe(0);
    expect(result.out).toContain("npm ci failed");
    expect(result.out).toContain("The gate and the game refuse to run");
    expect(result.err).toBe("");
  });

  it("is a ./dev verb", async () => {
    const out: string[] = [];
    const seen: string[][] = [];
    const status = await main(["deps", "--hook"], {
      root: checkout,
      out: (text: string) => out.push(text),
      deps: (args: string[]) => (seen.push(args), 0),
    });
    expect([status, seen]).toEqual([0, [["--hook"]]]);
  });
});

describe("commands that need the dependencies", () => {
  it("./dev run refuses, naming the problem and the fix, and starts nothing", async () => {
    const err: string[] = [];
    const executed: unknown[] = [];
    const status = await main(["run"], {
      root: checkout,
      err: (text: string) => err.push(text),
      execute: (command: unknown) => (executed.push(command), 0),
      findDependencies: () => ["node_modules/@x/a is missing"],
    });
    expect(status).toBe(1);
    expect(executed).toEqual([]);
    expect(err.join("\n")).toContain("node_modules/@x/a is missing");
    expect(err.join("\n")).toContain("./dev deps");
  });

  it("the gate fails before any step runs, in a checkout with no install of its own", () => {
    const result = spawnSync(
      process.execPath,
      [path.join(REPO_ROOT, "scripts", "run-test-gate.mjs")],
      {
        cwd: checkout,
        encoding: "utf8",
      },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Total: FAIL before any step ran");
    expect(fs.existsSync(path.join(checkout, "test-results"))).toBe(false);
  });

  it("npm run dev and prod check first", () => {
    const { scripts } = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"),
    );
    expect(
      scripts.dev.startsWith("node scripts/check-dependencies.mjs && "),
    ).toBe(true);
    expect(
      scripts.prod.startsWith("node scripts/check-dependencies.mjs && "),
    ).toBe(true);
    const checked = spawnSync(
      process.execPath,
      [path.join(REPO_ROOT, "scripts", "check-dependencies.mjs")],
      {
        encoding: "utf8",
      },
    );
    expect(checked.status).toBe(0);
  });

  it("Claude Code and Codex both run ./dev deps --hook when a session starts", () => {
    for (const file of [".claude/settings.json", ".codex/hooks.json"]) {
      const { hooks } = JSON.parse(
        fs.readFileSync(path.join(REPO_ROOT, file), "utf8"),
      );
      const commands = hooks.SessionStart.flatMap(
        (entry: { hooks: Array<{ command: string }> }) =>
          entry.hooks.map((hook) => hook.command),
      );
      expect(commands, file).toContain(
        'node "$(git rev-parse --show-toplevel)/dev" deps --hook',
      );
    }
  });
});
