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
 * With `--judge-as <id>` one battery judge stands in for every
 * selected entry's judge: it judges each broken copy and, once per sample,
 * each clean case or game that has a selected entry. Each entry keeps its own
 * catch rule, and a `known_miss` entry counts like any other in the totals
 * but still never fails the run: the miss is the battery's own.
 *
 * Both libraries share selection, sampling, expectations and reporting.
 * Narration subjects use judge game reconstruction and judge calls; their
 * catch rule matches sequence and, optionally, refers_to. Every run ends with
 * each judge's calls, time and reported cost.
 */

import { formatHelp, parseCommandArgs } from "../core/args.ts";
import type { OptionValue } from "../core/args.ts";
import type { EvalCommand } from "../core/dispatch.ts";
import { UsageError } from "../core/errors.ts";
import { mapPool } from "../core/pool.ts";
import { WarmFirst } from "../core/warm-first.ts";
import { createRunFolder, resolveOutputRoot } from "../core/run-folder.ts";
import type { RunFolder } from "../core/run-folder.ts";
import { runIdentity } from "../core/run-identity.ts";
import { findEntry, judgesFor } from "../core/registry.ts";
import type { JudgeEntry } from "../core/registry.ts";
import { formatDuration } from "../core/progress.ts";
import { verdictCalls, type Result, type Verdict } from "../core/result.ts";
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
    "Runs the blueprint and narration break libraries: each entry's judge on its broken copy, which it must catch, and each of those judges on the clean cases it has entries for, which it must pass. Every subject is judged --samples times and must be caught (or passed) in every sample. An entry with a known_miss never fails the run. Every run ends with each judge's calls, time and reported cost. Exits 0 when every other entry is caught and every case clean, 2 on a miss or a false alarm, 1 when the run breaks.",
  options: [
    [
      "--library <blueprint|narration>",
      "run only this library (default: both)",
    ],
    ["--entries <a,b>", "only these entries"],
    ["--judges <a,b>", "only the entries for these judges"],
    [
      "--judge-as <id>",
      "judge every subject with this one judge instead of each entry's own, on the library its subjects fit",
    ],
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
      /** The judge that judges this copy: the entry's own, or the `--judge-as` stand-in. */
      judge: string;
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

/** The libraries a judge's subjects fit: a blueprint judge faces the blueprint library, a game judge the narration library. */
type LibraryName = "blueprint" | "narration";

/** What a library's run tallies per entry or control: how its samples came out. */
export interface BreakRow {
  kind: "break" | "control";
  /** The entry's id, or the clean case's. */
  id: string;
  judge: string;
  /** The entry's own judge when `--judge-as` stood another in for it; null otherwise. */
  standsInFor: string | null;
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
    const known = [...judgesFor("blueprint"), ...judgesFor("game")].map((entry) => entry.id);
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
export function breakJobs(
  root: string,
  all: readonly Entry[],
  judgeAs: string | null = null,
): Job[] {
  const entries = all.filter((entry): entry is BreakEntry => "case" in entry);
  const narration = all.filter(
    (entry): entry is NarrationBreakEntry => "game" in entry,
  );
  const games = new Map<string, Set<string>>();
  for (const entry of narration)
    games.set(
      entry.game,
      (games.get(entry.game) ?? new Set()).add(judgeAs ?? entry.judge),
    );
  const cases = new Map<string, Set<string>>();
  for (const entry of entries)
    cases.set(
      entry.case,
      (cases.get(entry.case) ?? new Set()).add(judgeAs ?? entry.judge),
    );
  return [
    ...entries.map((entry): Job => ({
      kind: "break",
      id: entry.id,
      entry,
      judge: judgeAs ?? entry.judge,
      blueprint: brokenCopy(entry, readCase(root, entry.case)),
    })),
    ...narration.map((entry): Job => ({
      kind: "break",
      id: entry.id,
      entry,
      judge: judgeAs ?? entry.judge,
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

/** What every job of a run shares: its output, and its warm-first gate (`core/warm-first.ts`). */
interface JobShared {
  quiet: boolean;
  write: (line: string) => void;
  warm: WarmFirst;
}

async function runJob(
  { job, sample, samples }: Run,
  run: RunFolder,
  binding: ResolvedBinding,
  { quiet, write, warm }: JobShared,
): Promise<Result> {
  const id = samples === 1 ? job.id : `${job.id}#${sample}`;
  const selection = job.kind === "break" ? [job.judge] : job.judges;
  if (job.library === "narration")
    return runGameBreak({
      id,
      trace: job.blueprint,
      selection,
      run,
      binding,
      warm,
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
            v.id === job.judge ? withExpectation(job.entry, v) : v,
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
    standsInFor: string | null = null,
  ): BreakRow => {
    const key = `${kind}:${id}:${judge}`;
    if (!rows.has(key))
      rows.set(key, {
        kind,
        id,
        judge,
        standsInFor,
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
    const judges = job.kind === "break" ? [job.judge] : job.judges;
    for (const judge of judges) {
      const tally =
        job.kind === "break"
          ? row(
              "break",
              job.id,
              judge,
              job.entry.known_miss ?? null,
              job.entry.judge === judge ? null : job.entry.judge,
            )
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

/** What one judge cost a run: its model calls, their summed time and, where reported, their cost. */
export interface JudgeTotal {
  judge: string;
  calls: number;
  /** The calls' durations summed, so parallel calls add up to more than the run's own wall time. */
  durationMs: number;
  /** The reported costs summed; null when no call reported one. */
  costUsd: number | null;
  /** How many of the calls reported a cost. */
  costed: number;
}

/**
 * Each judge's calls, time and reported cost over every result, in judge id
 * order. A subject whose run broke has no verdicts, so calls made in it before
 * it broke are not counted.
 */
export function judgeTotals(results: readonly Result[]): JudgeTotal[] {
  const totals = new Map<string, JudgeTotal>();
  for (const result of results)
    for (const verdict of result.verdicts)
      for (const call of verdictCalls(verdict)) {
        const total = totals.get(verdict.id) ?? {
          judge: verdict.id,
          calls: 0,
          durationMs: 0,
          costUsd: null,
          costed: 0,
        };
        total.calls += 1;
        total.durationMs += call.duration_ms;
        if (call.cost_usd !== null) {
          total.costUsd = (total.costUsd ?? 0) + call.cost_usd;
          total.costed += 1;
        }
        totals.set(verdict.id, total);
      }
  return [...totals.values()].sort((a, b) =>
    a.judge < b.judge ? -1 : a.judge > b.judge ? 1 : 0,
  );
}

function totalLine(label: string, t: Omit<JudgeTotal, "judge">): string {
  const cost =
    t.costUsd === null
      ? "no cost reported"
      : `$${t.costUsd.toFixed(2)}${t.costed < t.calls ? ` (${t.costed} of ${t.calls} calls reported a cost)` : ""}`;
  return `[eval]   ${label}: ${t.calls} call${t.calls === 1 ? "" : "s"}, ${formatDuration(t.durationMs)}, ${cost}`;
}

/** The lines that total each judge's calls, time and cost, and, with more than one judge, all of them. */
export function totalLines(totals: readonly JudgeTotal[]): string[] {
  if (totals.length === 0) return [];
  const lines = ["", "[eval] judge calls, summed call time and reported cost"];
  for (const t of totals) lines.push(totalLine(t.judge, t));
  if (totals.length > 1)
    lines.push(
      totalLine("all", {
        calls: totals.reduce((sum, t) => sum + t.calls, 0),
        durationMs: totals.reduce((sum, t) => sum + t.durationMs, 0),
        costUsd: totals.some((t) => t.costUsd !== null)
          ? totals.reduce((sum, t) => sum + (t.costUsd ?? 0), 0)
          : null,
        costed: totals.reduce((sum, t) => sum + t.costed, 0),
      }),
    );
  return lines;
}

/**
 * What the run says: each entry's catch rate, a table of the clean cases'
 * false alarms, and the totals. Under `--judge-as` a known miss is counted
 * like any entry and still labelled one.
 */
export function breakLines(
  rows: readonly BreakRow[],
  { judgeAs = false }: { judgeAs?: boolean } = {},
): string[] {
  const lines: string[] = [""];
  const entries = rows.filter((r) => r.kind === "break");
  const controls = rows.filter((r) => r.kind === "control");
  for (const r of entries) lines.push(entryLine(r, judgeAs));
  if (controls.length > 0) {
    lines.push(
      "",
      "[eval] false alarms: each clean case, judged as often as its entries",
    );
    for (const r of controls) lines.push(controlLine(r));
  }
  const counted = judgeAs
    ? entries
    : entries.filter((r) => r.knownMiss === null);
  const known = entries.length - counted.length;
  let knownNote = "";
  if (known > 0)
    knownNote = ` (${known} known miss${known === 1 ? "" : "es"} not counted)`;
  else if (judgeAs && entries.some((r) => r.knownMiss !== null))
    knownNote = " (known misses counted)";
  lines.push(
    `[eval] breaks: ${counted.filter((r) => r.hit === r.samples).length}/${counted.length} caught${knownNote}; controls: ${controls.filter((r) => r.hit === r.samples).length}/${controls.length} clean`,
  );
  return lines;
}

const rateOf = (r: BreakRow) => `${r.hit} of ${r.samples}`;
const brokeLine = (r: BreakRow, who: string) =>
  `[eval] BROKE ${who}: ${r.broke} of ${r.samples} runs broke: ${r.why}`;

/** One entry's line: how often it was caught, and why not when it was not. */
function entryLine(r: BreakRow, judgeAs: boolean): string {
  const who = `${r.id} (${r.judge}${r.standsInFor ? ` for ${r.standsInFor}` : ""})`;
  if (r.broke > 0) return brokeLine(r, who);
  if (r.knownMiss !== null) {
    const now = r.hit === r.samples && !judgeAs;
    return `[eval] known miss, caught ${rateOf(r)}: ${who}: ${now ? "now caught: remove known_miss" : r.knownMiss}`;
  }
  if (r.hit === r.samples) return `[eval] caught ${rateOf(r)}: ${who}`;
  return `[eval] MISSED, caught ${rateOf(r)}: ${who}: ${r.why}`;
}

/** One clean case's line: how often it passed, and why not when it did not. */
function controlLine(r: BreakRow): string {
  const who = `${r.id} (${r.judge})`;
  if (r.broke > 0) return brokeLine(r, who);
  if (r.hit === r.samples) return `[eval] clean ${rateOf(r)}: ${who}`;
  return `[eval] FALSE ALARM, clean ${rateOf(r)}: ${who}: ${r.why}`;
}

/** The judges `--judge-as` could name: a judge of a blueprint or a game. */
function standIns(): JudgeEntry[] {
  return [
    ...judgesFor("blueprint"),
    ...judgesFor("game"),
  ].filter((entry, index, list) => list.indexOf(entry) === index);
}

/**
 * The judge `--judge-as` names and the libraries it faces: a blueprint judge
 * the blueprint library, a game judge the narration library. An unknown id, a
 * check, a judge of neither, or a `--library` that does not fit is a usage error.
 */
export function judgeAsLibraries(
  id: string,
  library: OptionValue,
): LibraryName[] {
  const named = standIns().map((entry) => entry.id);
  const entry = findEntry(id);
  const could = `judge ids from: ${named.join(", ")}`;
  if (!entry)
    throw new UsageError(`--judge-as needs ${could} (got ${id})`);
  if (entry.type !== "judge")
    throw new UsageError(
      `--judge-as needs a judge, and "${id}" is a check: ${could}`,
    );
  const libraries: LibraryName[] = [
    ...(entry.subjects.includes("blueprint") ? ["blueprint" as const] : []),
    ...(entry.subjects.includes("game") ? ["narration" as const] : []),
  ];
  if (libraries.length === 0)
    throw new UsageError(
      `--judge-as ${id} judges no blueprint or game, so no break library fits it: ${could}`,
    );
  if (typeof library === "string" && !libraries.includes(library as LibraryName))
    throw new UsageError(
      `--judge-as ${id} faces the ${libraries.join(" and ")} library, but --library ${library} was given`,
    );
  return typeof library === "string" ? [library as LibraryName] : libraries;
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
        "judge-as": { type: "string" },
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
    const given = values["judge-as"];
    if (given !== undefined && (typeof given !== "string" || !given.trim()))
      throw new UsageError("--judge-as needs a judge id");
    const judgeAs = typeof given === "string" ? given.trim() : null;
    const libraries: LibraryName[] = judgeAs
      ? judgeAsLibraries(judgeAs, values.library)
      : values.library
        ? [values.library]
        : ["blueprint", "narration"];
    const all: Entry[] = [
      ...(libraries.includes("blueprint") ? loadBreaks(context.root) : []),
      ...(libraries.includes("narration")
        ? loadNarrationBreaks(context.root)
        : []),
    ];
    const entries = selectEntries(all, values);
    const jobs = breakJobs(context.root, entries, judgeAs);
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
      out: context.out,
      command: "judge breaks",
      argv,
      root: context.root,
      identity: runIdentity(common, context.root),
      bindings: [binding, gameBinding].filter(
        (item): item is ResolvedBinding => item !== null,
      ),
      attributes: {
        options: {
          library: values.library ?? "all",
          // Only a stand-in run has it, so a battery run's attributes stay as they were.
          ...(judgeAs ? { judge_as: judgeAs } : {}),
        },
        inputs: jobs.map((job) => ({
          id: job.id,
          hash: contentHash(job.blueprint),
        })),
        judges: judgeAs
          ? [judgeAs]
          : [...new Set(entries.map((entry) => entry.judge))].sort(),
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
      `[eval] ${entries.length} break(s) and ${jobs.length - entries.length} clean case(s), ${samples} sample(s) each, ${parallelism} at once${judgeAs ? `, all judged by ${judgeAs}` : ""}`,
    );
    const quiet = values.quiet === true || parallelism > 1;
    const warm = new WarmFirst(quiet ? undefined : (line) => context.out(`[eval] ${line}`));
    const results = await mapPool(runs, parallelism, (item) =>
      runJob(
        item,
        run,
        (item.job.library === "narration" ? gameBinding : binding)!,
        { quiet, write: context.out, warm },
      ),
    );
    const index = await run.finish();
    for (const line of [
      ...breakLines(breakRows(runs, results, samples), {
        judgeAs: judgeAs !== null,
      }),
      ...totalLines(judgeTotals(results)),
    ])
      context.out(line);
    return index.exit_code;
  },
};
