/**
 * `./dev eval judge breaks`: runs the break library (`./breaks.ts`) against
 * its judges. Each entry's judge judges that entry's broken copy, and must
 * catch it: fail, with a major finding naming one of the entry's `cites`. As a
 * control, each of those judges also judges each clean case it has an entry
 * for, and must pass it, since a judge that fails everything would otherwise
 * catch every entry.
 *
 * With `--samples <n>` every subject is judged n times and an entry is caught
 * only when every sample catches it. An entry with a `known_miss` is reported
 * with its catch rate and never fails the run.
 *
 * A broken copy's judge verdict keeps its own status and carries `expected`
 * (`core/result.ts`), so a caught entry passes its subject and a missed one
 * fails it (a known miss always passes it). Exits by the core rule: 0 every
 * entry caught in every sample and every control clean in every sample, 2 a
 * miss or a false alarm, 1 the run broke.
 *
 * Both libraries share selection, sampling, expectations and reporting.
 * Narration subjects use judge game reconstruction and judge calls; their
 * catch rule matches sequence and, optionally, refers_to.
 */

import { formatHelp, parseCommandArgs } from "../core/args.ts";
import type { OptionValue } from "../core/args.ts";
import type { EvalCommand } from "../core/dispatch.ts";
import { UsageError } from "../core/errors.ts";
import { mapPool } from "../core/pool.ts";
import { createRunFolder, resolveOutputRoot } from "../core/run-folder.ts";
import type { RunFolder } from "../core/run-folder.ts";
import { runIdentity } from "../core/run-identity.ts";
import { judgesFor } from "../core/registry.ts";
import type { Result, Verdict } from "../core/result.ts";
import { loadConfig, resolveBinding } from "../core/config.ts";
import type { ResolvedBinding } from "../core/config.ts";
import { bindingLabel, contentHash } from "../core/suite-attributes.ts";
import { createRunTimer } from "../core/timing.ts";
import { brokenCopy, catches, loadBreaks, readCase } from "./breaks.ts";
import type { BreakEntry } from "./breaks.ts";
import { judgeBindingFor } from "./commands.ts";
import { judgeBlueprint } from "./judge.ts";
import { runErrorOf, storeBlueprint, writeBlueprintResult } from "./subject.ts";
import type { BlueprintSubject } from "./subject.ts";

import {
  brokenGame,
  catchesNarration,
  loadNarrationBreaks,
  readGame,
} from "../judges/breaks.ts";
import type { NarrationBreakEntry } from "../judges/breaks.ts";
import { runGameBreak } from "../judges/breaks-run.ts";
import { GAME_JUDGE_BINDING } from "../trace/judge-game.ts";

type Entry = BreakEntry | NarrationBreakEntry;

const HELP = formatHelp({
  usage: "judge breaks",
  summary:
    "Runs the blueprint and narration break libraries: each entry's judge on its broken copy, which it must catch, and each of those judges on the clean cases it has entries for, which it must pass. Every subject is judged --samples times and must be caught (or passed) in every sample. An entry with a known_miss never fails the run. Exits 0 when every other entry is caught and every case clean, 2 on a miss or a false alarm, 1 when the run breaks.",
  options: [
    [
      "--library <blueprint|narration>",
      "run only this library (default: both)",
    ],
    ["--entries <a,b>", "only these entries"],
    ["--judges <a,b>", "only the entries for these judges"],
    ["--samples <n>", "how many times to judge each subject (default: 1)"],
    ["--parallelism <n>", "how many subjects to judge at once (default: 1)"],
    ["--quiet", "no live progress digest"],
  ],
});

/** One subject of the run: an entry's broken copy, or a clean case with the judges it is a control for. */
type Job =
  | {
      kind: "break";
      id: string;
      entry: Entry;
      blueprint: unknown;
      library?: "narration";
    }
  | {
      kind: "control";
      id: string;
      judges: string[];
      blueprint: unknown;
      library?: "narration";
    };

/** One judging of a job: its `sample`th of `samples`. */
interface Run {
  job: Job;
  sample: number;
  samples: number;
}

/** What a library's run tallies per entry or control: how its samples came out. */
export interface BreakRow {
  kind: "break" | "control";
  /** The entry's id, or the clean case's. */
  id: string;
  judge: string;
  /** An entry's `known_miss` reason. */
  knownMiss: string | null;
  samples: number;
  /** Samples that caught the entry, or passed the clean case. */
  hit: number;
  /** Samples whose run broke. */
  broke: number;
  /** Why a sample did not hit, or how a run broke; the first one. */
  why: string | null;
}

function positiveInteger(
  flag: string,
  value: OptionValue,
  fallback: number,
): number {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1)
    throw new UsageError(
      `--${flag} needs a positive whole number, got "${String(value)}"`,
    );
  return n;
}

function names(value: OptionValue): string[] | null {
  if (typeof value !== "string") return null;
  return value
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

/** The entries `--entries` and `--judges` select; an unknown name is a usage error. */
export function selectEntries<E extends Entry>(
  all: readonly E[],
  values: Record<string, OptionValue>,
): E[] {
  const ids = names(values.entries);
  const judges = names(values.judges);
  if (ids) {
    const unknown = ids.filter((id) => !all.some((entry) => entry.id === id));
    if (ids.length === 0 || unknown.length > 0)
      throw new UsageError(
        `--entries needs entry ids from the selected break libraries (got ${unknown.join(", ") || "none"})`,
      );
  }
  if (judges) {
    const known = [
      ...judgesFor("blueprint", { candidates: true }),
      ...judgesFor("game", { candidates: true }),
    ].map((entry) => entry.id);
    const unknown = judges.filter((id) => !known.includes(id));
    if (judges.length === 0 || unknown.length > 0)
      throw new UsageError(
        `--judges needs judge ids from: ${known.join(", ")}${unknown.length > 0 ? ` (got ${unknown.join(", ")})` : ""}`,
      );
  }
  const chosen = all.filter(
    (entry) =>
      (!ids || ids.includes(entry.id)) &&
      (!judges || judges.includes(entry.judge)),
  );
  if (chosen.length === 0 && (ids || judges))
    throw new UsageError("--entries and --judges together select no entry");
  return chosen;
}

/** The run's subjects: every chosen entry's broken copy, then each case once, with the judges it is a control for. */
export function breakJobs(root: string, all: readonly Entry[]): Job[] {
  const entries = all.filter((entry): entry is BreakEntry => "case" in entry);
  const narration = all.filter(
    (entry): entry is NarrationBreakEntry => "game" in entry,
  );
  const games = new Map<string, Set<string>>();
  for (const entry of narration)
    games.set(
      entry.game,
      (games.get(entry.game) ?? new Set()).add(entry.judge),
    );
  const cases = new Map<string, Set<string>>();
  for (const entry of entries)
    cases.set(
      entry.case,
      (cases.get(entry.case) ?? new Set()).add(entry.judge),
    );
  return [
    ...entries.map((entry): Job => ({
      kind: "break",
      id: entry.id,
      entry,
      blueprint: brokenCopy(entry, readCase(root, entry.case)),
    })),
    ...narration.map((entry): Job => ({
      kind: "break",
      id: entry.id,
      entry,
      library: "narration",
      blueprint: brokenGame(entry, readGame(root, entry.game)),
    })),
    ...[...games].map(([id, judges]): Job => ({
      kind: "control",
      id,
      judges: [...judges].sort(),
      library: "narration",
      blueprint: readGame(root, id),
    })),
    ...[...cases].map(([id, judges]): Job => ({
      kind: "control",
      id,
      judges: [...judges].sort(),
      blueprint: readCase(root, id),
    })),
  ];
}

/** Whether a judge's verdict on an entry's broken copy catches it, and why not when it does not. */
export function judgedBreak(
  entry: Entry,
  verdict: Verdict | undefined,
): { caught: boolean; why: string } {
  if (!verdict) return { caught: false, why: "no verdict" };
  if (verdict.status === "pass")
    return { caught: false, why: "the judge passed the broken copy" };
  if (verdict.status !== "fail")
    return {
      caught: false,
      why: `the judge did not judge it (${verdict.status}${verdict.reason ? `: ${verdict.reason}` : ""})`,
    };
  if ("game" in entry) {
    const caught = catchesNarration(entry, verdict.findings ?? []);
    return {
      caught,
      why: `${caught ? "a" : "no"} major finding matches sequence ${entry.sequences.join(" or ")}${entry.cites ? ` and refers_to ${entry.cites.join(" or ")}` : ""}`,
    };
  }
  if (catches(entry, verdict.findings ?? []))
    return {
      caught: true,
      why: `a major finding names ${entry.cites.join(" or ")}`,
    };
  return {
    caught: false,
    why: `the judge failed it, but no major finding names ${entry.cites.join(" or ")}`,
  };
}

/** The judge verdict of a broken copy, with whether it met what was expected: a catch, or, for a known miss, anything. */
export function withExpectation(entry: Entry, verdict: Verdict): Verdict {
  const { caught, why } = judgedBreak(entry, verdict);
  if (entry.known_miss !== undefined) {
    return {
      ...verdict,
      expected: {
        status: "fail",
        met: true,
        why: `known miss, ${caught ? "caught" : "missed"} here (${entry.known_miss}): ${why}`,
      },
    };
  }
  return { ...verdict, expected: { status: "fail", met: caught, why } };
}

async function runJob(
  { job, sample, samples }: Run,
  run: RunFolder,
  binding: ResolvedBinding,
  quiet: boolean,
  write: (line: string) => void,
): Promise<Result> {
  const id = samples === 1 ? job.id : `${job.id}#${sample}`;
  const selection = job.kind === "break" ? [job.entry.judge] : job.judges;
  if (job.library === "narration")
    return runGameBreak({
      id,
      trace: job.blueprint,
      selection,
      run,
      binding,
      expect: (verdict) =>
        job.kind === "break" ? withExpectation(job.entry, verdict) : verdict,
    });
  const subject: BlueprintSubject = {
    run,
    folder: run.subject({ kind: "blueprint", id }),
    id,
    timer: createRunTimer(),
  };
  let stored = false;
  try {
    await storeBlueprint(subject, job.blueprint, null);
    stored = true;
    const judged = await judgeBlueprint({
      brief: null,
      blueprint: job.blueprint,
      binding,
      selection,
      logDir: subject.folder.logDir,
      runDir: subject.folder.dir,
      timer: subject.timer,
      quiet,
      write: (line) => write(`[${id}] ${line}`),
    });
    const verdicts =
      job.kind === "break"
        ? judged.map((v) =>
            v.id === job.entry.judge ? withExpectation(job.entry, v) : v,
          )
        : judged;
    return await writeBlueprintResult(subject, {
      verdicts,
      runError: null,
      stored,
    });
  } catch (error) {
    return writeBlueprintResult(subject, {
      verdicts: [],
      runError: runErrorOf(error),
      stored,
    });
  }
}

function firstMajor(verdict: Verdict): string {
  const finding = (verdict.findings ?? []).find(
    (raw) => (raw as { severity?: unknown } | null)?.severity === "major",
  ) as
    | {
        ids?: unknown;
        explanation?: unknown;
        sequence?: unknown;
        why?: unknown;
        refers_to?: unknown;
      }
    | undefined;
  return finding
    ? `${JSON.stringify(finding.ids ?? { sequence: finding.sequence, refers_to: finding.refers_to })} ${String(finding.explanation ?? finding.why ?? "")}`
    : (verdict.reason ?? verdict.status);
}

/** One row per entry, then one per clean case and judge, from every sample's result (`results[i]` is `runs[i]`'s). */
export function breakRows(
  runs: readonly Run[],
  results: readonly Result[],
  samples: number,
): BreakRow[] {
  const rows = new Map<string, BreakRow>();
  const row = (
    kind: BreakRow["kind"],
    id: string,
    judge: string,
    knownMiss: string | null,
  ): BreakRow => {
    const key = `${kind}:${id}:${judge}`;
    if (!rows.has(key))
      rows.set(key, {
        kind,
        id,
        judge,
        knownMiss,
        samples,
        hit: 0,
        broke: 0,
        why: null,
      });
    return rows.get(key)!;
  };
  runs.forEach(({ job }, index) => {
    const result = results[index];
    const judges = job.kind === "break" ? [job.entry.judge] : job.judges;
    for (const judge of judges) {
      const tally =
        job.kind === "break"
          ? row("break", job.id, judge, job.entry.known_miss ?? null)
          : row("control", job.id, judge, null);
      if (result.run_error) {
        tally.broke += 1;
        tally.why ??= result.run_error.message;
        continue;
      }
      const verdict = result.verdicts.find((v) => v.id === judge);
      const { caught, why } =
        job.kind === "break"
          ? judgedBreak(job.entry, verdict)
          : {
              caught: verdict?.status === "pass",
              why: verdict ? firstMajor(verdict) : "no verdict",
            };
      if (caught) tally.hit += 1;
      else tally.why ??= why;
    }
  });
  return [...rows.values()];
}

/** What the run says: each entry's catch rate, a table of the clean cases' false alarms, and the totals. */
export function breakLines(rows: readonly BreakRow[]): string[] {
  const lines: string[] = [""];
  const rate = (r: BreakRow) => `${r.hit} of ${r.samples}`;
  const entries = rows.filter((r) => r.kind === "break");
  const controls = rows.filter((r) => r.kind === "control");
  for (const r of entries) {
    const who = `${r.id} (${r.judge})`;
    if (r.broke > 0)
      lines.push(
        `[eval] BROKE ${who}: ${r.broke} of ${r.samples} runs broke: ${r.why}`,
      );
    else if (r.knownMiss !== null) {
      lines.push(
        `[eval] known miss, caught ${rate(r)}: ${who}: ${r.hit === r.samples ? "now caught: remove known_miss" : r.knownMiss}`,
      );
    } else if (r.hit === r.samples)
      lines.push(`[eval] caught ${rate(r)}: ${who}`);
    else lines.push(`[eval] MISSED, caught ${rate(r)}: ${who}: ${r.why}`);
  }
  if (controls.length > 0) {
    lines.push(
      "",
      "[eval] false alarms: each clean case, judged as often as its entries",
    );
    for (const r of controls) {
      const who = `${r.id} (${r.judge})`;
      if (r.broke > 0)
        lines.push(
          `[eval] BROKE ${who}: ${r.broke} of ${r.samples} runs broke: ${r.why}`,
        );
      else if (r.hit === r.samples)
        lines.push(`[eval] clean ${rate(r)}: ${who}`);
      else lines.push(`[eval] FALSE ALARM, clean ${rate(r)}: ${who}: ${r.why}`);
    }
  }
  const counted = entries.filter((r) => r.knownMiss === null);
  const known = entries.length - counted.length;
  lines.push(
    `[eval] breaks: ${counted.filter((r) => r.hit === r.samples).length}/${counted.length} caught${known > 0 ? ` (${known} known miss${known === 1 ? "" : "es"} not counted)` : ""}; controls: ${controls.filter((r) => r.hit === r.samples).length}/${controls.length} clean`,
  );
  return lines;
}

export const judgeBreaksCommand: EvalCommand = {
  name: "judge breaks",
  summary:
    "Run the break library: each judge must catch its entries and pass the clean cases",
  help: HELP,
  async run(argv, context) {
    const { common, values } = parseCommandArgs(argv, {
      options: {
        library: { type: "string" },
        entries: { type: "string" },
        judges: { type: "string" },
        samples: { type: "string" },
        parallelism: { type: "string" },
        quiet: { type: "boolean" },
      },
      positionals: { min: 0, max: 0 },
    });
    const parallelism = positiveInteger("parallelism", values.parallelism, 1);
    const samples = positiveInteger("samples", values.samples, 1);
    if (
      values.library !== undefined &&
      values.library !== "blueprint" &&
      values.library !== "narration"
    )
      throw new UsageError("--library needs blueprint or narration");
    const all: Entry[] = [
      ...(values.library === "narration" ? [] : loadBreaks(context.root)),
      ...(values.library === "blueprint"
        ? []
        : loadNarrationBreaks(context.root)),
    ];
    const entries = selectEntries(all, values);
    const jobs = breakJobs(context.root, entries);
    const binding = jobs.some((job) => job.library !== "narration")
      ? (judgeBindingFor("all", context, common) as ResolvedBinding)
      : null;
    const gameBinding = jobs.some((job) => job.library === "narration")
      ? resolveBinding(
          loadConfig({
            root: context.root,
            configPath: common.configPath,
            modelOverrides: common.modelOverrides,
          }),
          GAME_JUDGE_BINDING,
          { root: context.root },
        )
      : null;
    const run = createRunFolder({
      outputRoot: resolveOutputRoot(common.outputRoot, context.env),
      command: "judge breaks",
      argv,
      root: context.root,
      identity: runIdentity(common, context.root),
      bindings: [binding, gameBinding].filter(
        (item): item is ResolvedBinding => item !== null,
      ),
      attributes: {
        options: { library: values.library ?? "all" },
        inputs: jobs.map((job) => ({
          id: job.id,
          hash: contentHash(job.blueprint),
        })),
        judges: [...new Set(entries.map((entry) => entry.judge))].sort(),
        models: {
          judge: [
            ...new Set(
              [binding, gameBinding]
                .filter((item): item is ResolvedBinding => item !== null)
                .map(bindingLabel),
            ),
          ],
        },
        samples,
        concurrency: parallelism,
      },
    });
    context.out(`[eval] run=${run.dir}`);
    const runs = jobs.flatMap((job) =>
      Array.from({ length: samples }, (_, index): Run => ({
        job,
        sample: index + 1,
        samples,
      })),
    );
    context.out(
      `[eval] ${entries.length} break(s) and ${jobs.length - entries.length} clean case(s), ${samples} sample(s) each, ${parallelism} at once`,
    );
    const quiet = values.quiet === true || parallelism > 1;
    const results = await mapPool(runs, parallelism, (item) =>
      runJob(
        item,
        run,
        (item.job.library === "narration" ? gameBinding : binding)!,
        quiet,
        context.out,
      ),
    );
    const index = await run.finish();
    for (const line of breakLines(breakRows(runs, results, samples)))
      context.out(line);
    return index.exit_code;
  },
};
