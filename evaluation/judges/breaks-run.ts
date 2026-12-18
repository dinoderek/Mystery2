/** Whole-game subjects for the shared break runner, on judge game's reconstruction and judge calls. */
import fs from "node:fs/promises";
import path from "node:path";
import type { ResolvedBinding } from "../core/config.ts";
import { getJudgeEntry } from "../core/registry.ts";
import {
  RESULT_SCHEMA_VERSION,
  summarize,
  writeResult,
} from "../core/result.ts";
import type { Result, Verdict } from "../core/result.ts";
import type { RunFolder } from "../core/run-folder.ts";
import { createRunTimer } from "../core/timing.ts";
import type { WarmFirst } from "../core/warm-first.ts";
import { runErrorOf } from "../blueprint/subject.ts";
import { judgeOne, prepareGameJudging } from "../trace/judge-game.ts";

/**
 * Each job's trace is one object every sample shares, and reconstructing it
 * replays the game once per turn: do it once per trace, not once per sample.
 */
const prepared = new WeakMap<object, ReturnType<typeof prepareGameJudging>>();
function prepareOnce(trace: unknown): ReturnType<typeof prepareGameJudging> {
  if (trace === null || typeof trace !== "object") return prepareGameJudging(trace);
  let ready = prepared.get(trace);
  if (!ready) {
    ready = prepareGameJudging(trace);
    prepared.set(trace, ready);
  }
  return ready;
}

export async function runGameBreak(options: {
  id: string;
  trace: unknown;
  selection: string[];
  run: RunFolder;
  binding: ResolvedBinding;
  expect: (verdict: Verdict) => Verdict;
  /** The run's warm-first gate, so a game's later judges and samples read what its first cached (`core/warm-first.ts`). */
  warm: WarmFirst;
}): Promise<Result> {
  const { id, trace, selection, run, binding, warm } = options;
  const folder = run.subject({ kind: "game", id });
  const timer = createRunTimer();
  let verdicts: Verdict[] = [];
  let runError = null;
  let stored = false;
  try {
    await timer.stage("write_trace", () =>
      fs.writeFile(
        path.join(folder.dir, "trace.json"),
        JSON.stringify(trace, null, 2),
        "utf8",
      ),
    );
    stored = true;
    const ready = await timer.stage("reconstruct", () => prepareOnce(trace));
    verdicts = await timer.stage("judges", () =>
      Promise.all(
        selection.map(async (judge) => {
          const { verdict } = await judgeOne(getJudgeEntry(judge), {
            ...ready,
            binding,
            logDir: folder.logDir,
            warm,
          });
          return options.expect(verdict);
        }),
      ),
    );
  } catch (error) {
    runError = runErrorOf(error);
  }
  return writeResult(folder.resultFile, {
    schema_version: RESULT_SCHEMA_VERSION,
    run: run.info(),
    subject: { kind: "game", id, path: stored ? "trace.json" : null },
    production: null,
    verdicts,
    summary: summarize(verdicts, runError),
    run_error: runError,
    timing: timer.summarize(),
  });
}
