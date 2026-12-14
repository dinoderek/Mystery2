import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(__dirname, "../../..");

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
};

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    env: GIT_ENV,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function read(relative: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");
}

describe("repo wiring", () => {
  it("tracks a settings file that enables no plugins or marketplaces", () => {
    const settings = JSON.parse(read(".claude/settings.json"));
    expect(settings.enabledPlugins).toBeUndefined();
    expect(settings.extraKnownMarketplaces).toBeUndefined();
  });

  it("has a pull request template with the five parts", () => {
    const template = read(".github/pull_request_template.md");
    const headings = template
      .split("\n")
      .filter((line) => line.startsWith("## "))
      .map((line) => line.slice(3).trim());
    expect(headings).toEqual([
      "Objective",
      "Tests",
      "Independent review",
      "Reviewer focus",
      "Deviations from the task",
    ]);
  });

  it("has a Workflow section in AGENTS.md requiring an independent review, and states the measured gate duration", () => {
    const agents = read("AGENTS.md");
    expect(agents).toMatch(/^## Workflow$/m);
    expect(agents).not.toContain("about a minute");
    expect(agents).toContain("one independent review");
    expect(agents).toContain("about 80 seconds, up to two and a half");
    expect(agents.split(/\s+/).filter(Boolean).length).toBeLessThan(1000);
  });

  describe("gitignore keeps .claude/settings.json and ignores the rest of .claude/", () => {
    let dir: string;

    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "repo-wiring-"));
      git(dir, "init", "-q");
      fs.copyFileSync(
        path.join(REPO_ROOT, ".gitignore"),
        path.join(dir, ".gitignore"),
      );
      fs.mkdirSync(path.join(dir, ".claude"));
      fs.copyFileSync(
        path.join(REPO_ROOT, ".claude/settings.json"),
        path.join(dir, ".claude/settings.json"),
      );
      git(dir, "add", ".gitignore", ".claude/settings.json");
      git(dir, "-c", "commit.gpgsign=false", "commit", "-q", "-m", "init");
    });

    afterEach(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });

    it("leaves local settings and other files under .claude/ out of git status", () => {
      fs.writeFileSync(path.join(dir, ".claude/settings.local.json"), "{}\n");
      fs.writeFileSync(path.join(dir, ".claude/other.json"), "{}\n");
      expect(git(dir, "status", "--porcelain")).toBe("");
    });

    it("keeps .claude/settings.json tracked", () => {
      expect(git(dir, "ls-files", ".claude/settings.json")).toBe(
        ".claude/settings.json",
      );
      // `git check-ignore` exits 1 when the path is not ignored.
      const ignored = spawnSync(
        "git",
        ["check-ignore", "--no-index", ".claude/settings.json"],
        {
          cwd: dir,
          env: GIT_ENV,
        },
      );
      expect(ignored.status).toBe(1);
    });
  });
});
