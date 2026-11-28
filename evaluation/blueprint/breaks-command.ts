/**
 * `./dev eval judge breaks`: runs the break library (`./breaks.ts`) against
 * its judges. Each entry's judge judges that entry's broken copy, and must
 * catch it: fail, with a major finding naming one of the entry's `cites`. As a
 * control, each of those judges also judges each clean case it has an entry
 * for, and must pass it, since a judge that fails everything would otherwise
 * catch every entry.
 *
 * A broken copy's judge verdict keeps its own status and carries `expected`
 * (`core/result.ts`), so a caught entry passes its subject and a missed one
 * fails it. Exits by the core rule: 0 every entry caught and every control
 * clean, 2 a miss or a false alarm, 1 the run broke.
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
import type { ResolvedBinding } from "../core/config.ts";
import { bindingLabel, contentHash } from "../core/suite-attributes.ts";
import { createRunTimer } from "../core/timing.ts";
import { brokenCopy, catches, loadBreaks, readCase } from "./breaks.ts";
import type { BreakEntry } from "./breaks.ts";
import { judgeBindingFor } from "./commands.ts";
import { judgeBlueprint } from "./judge.ts";
import { runErrorOf, storeBlueprint, writeBlueprintResult } from "./subject.ts";
import type { BlueprintSubject } from "./subject.ts";

const HELP = formatHelp({
  usage: "judge breaks",
  summary:
    "Runs the break library (evaluation/blueprint/breaks/): each entry's judge on its broken copy, which it must catch, and each of those judges on the clean cases it has entries for, which it must pass. Exits 0 when every entry is caught and every case clean, 2 on a miss or a false alarm, 1 when the run breaks.",
  options: [
    ["--entries <a,b>", "only these entries"],
    ["--judges <a,b>", "only the entries for these judges"],
    ["--parallelism <n>", "how many subjects to judge at once (default: 1)"],
    ["--quiet", "no live progress digest"],
  ],
});

/** One subject of the run: an entry's broken copy, or a clean case with the judges it is a control for. */
type Job =
  | { kind: "break"; id: string; entry: BreakEntry; blueprint: unknown }
  | { kind: "control"; id: string; judges: string[]; blueprint: unknown };

function names(value: OptionValue): string[] | null {
  if (typeof value !== "string") return null;
  return value.split(",").map((id) => id.trim()).filter(Boolean);
}

/** The entries `--entries` and `--judges` select; an unknown name is a usage error. */
export function selectEntries(all: readonly BreakEntry[], values: Record<string, OptionValue>): BreakEntry[] {
  const ids = names(values.entries);
  const judges = names(values.judges);
  if (ids) {
    const unknown = ids.filter((id) => !all.some((entry) => entry.id === id));
    if (ids.length === 0 || unknown.length > 0) throw new UsageError(`--entries needs entry ids from evaluation/blueprint/breaks/ (got ${unknown.join(", ") || "none"})`);
  }
  if (judges) {
    const known = judgesFor("blueprint", { candidates: true }).map((entry) => entry.id);
    const unknown = judges.filter((id) => !known.includes(id));
    if (judges.length === 0 || unknown.length > 0) throw new UsageError(`--judges needs judge ids from: ${known.join(", ")}${unknown.length > 0 ? ` (got ${unknown.join(", ")})` : ""}`);
  }
  const chosen = all.filter((entry) => (!ids || ids.includes(entry.id)) && (!judges || judges.includes(entry.judge)));
  if (chosen.length === 0) throw new UsageError("--entries and --judges together select no entry");
  return chosen;
}

/** The run's subjects: every chosen entry's broken copy, then each case once, with the judges it is a control for. */
export function breakJobs(root: string, entries: readonly BreakEntry[]): Job[] {
  const cases = new Map<string, Set<string>>();
  for (const entry of entries) cases.set(entry.case, (cases.get(entry.case) ?? new Set()).add(entry.judge));
  return [
    ...entries.map((entry): Job => ({ kind: "break", id: entry.id, entry, blueprint: brokenCopy(entry, readCase(root, entry.case)) })),
    ...[...cases].map(([id, judges]): Job => ({ kind: "control", id, judges: [...judges].sort(), blueprint: readCase(root, id) })),
  ];
}

/** The judge verdict of a broken copy, with whether it caught its entry. */
export function withExpectation(entry: BreakEntry, verdict: Verdict): Verdict {
  let met = false;
  let why: string;
  if (verdict.status === "pass") why = "the judge passed the broken copy";
  else if (verdict.status !== "fail") why = `the judge did not judge it (${verdict.status}${verdict.reason ? `: ${verdict.reason}` : ""})`;
  else if (catches(entry, verdict.findings ?? [])) {
    met = true;
    why = `a major finding names ${entry.cites.join(" or ")}`;
  } else why = `the judge failed it, but no major finding names ${entry.cites.join(" or ")}`;
  return { ...verdict, expected: { status: "fail", met, why } };
}

async function runJob(job: Job, run: RunFolder, binding: ResolvedBinding, quiet: boolean, write: (line: string) => void): Promise<Result> {
  const subject: BlueprintSubject = { run, folder: run.subject({ kind: "blueprint", id: job.id }), id: job.id, timer: createRunTimer() };
  const selection = job.kind === "break" ? [job.entry.judge] : job.judges;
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
      write: (line) => write(`[${job.id}] ${line}`),
    });
    const verdicts = job.kind === "break" ? judged.map((v) => (v.id === job.entry.judge ? withExpectation(job.entry, v) : v)) : judged;
    return await writeBlueprintResult(subject, { verdicts, runError: null, stored });
  } catch (error) {
    return writeBlueprintResult(subject, { verdicts: [], runError: runErrorOf(error), stored });
  }
}

function firstMajor(verdict: Verdict): string {
  const finding = (verdict.findings ?? []).find((raw) => (raw as { severity?: unknown } | null)?.severity === "major") as
    | { ids?: unknown; explanation?: unknown }
    | undefined;
  return finding ? `${JSON.stringify(finding.ids)} ${String(finding.explanation ?? "")}` : (verdict.reason ?? verdict.status);
}

/** What the run says about each subject: caught or missed, clean or a false alarm. */
export function breakLines(jobs: readonly Job[], results: readonly Result[]): string[] {
  const lines: string[] = [""];
  let misses = 0;
  let alarms = 0;
  jobs.forEach((job, index) => {
    const result = results[index];
    if (result.run_error) {
      lines.push(`[eval] BROKE ${job.id}: ${result.run_error.message}`);
      return;
    }
    if (job.kind === "break") {
      const verdict = result.verdicts.find((v) => v.id === job.entry.judge);
      if (verdict?.expected?.met) lines.push(`[eval] caught ${job.id} (${job.entry.judge})`);
      else {
        misses += 1;
        lines.push(`[eval] MISSED ${job.id} (${job.entry.judge}): ${verdict?.expected?.why ?? "no verdict"}`);
      }
      return;
    }
    for (const id of job.judges) {
      const verdict = result.verdicts.find((v) => v.id === id);
      if (verdict?.status === "pass") lines.push(`[eval] clean ${job.id} (${id})`);
      else {
        alarms += 1;
        lines.push(`[eval] FALSE ALARM ${job.id} (${id}): ${verdict ? firstMajor(verdict) : "no verdict"}`);
      }
    }
  });
  const breaks = jobs.filter((job) => job.kind === "break").length;
  const controls = jobs.reduce((sum, job) => sum + (job.kind === "control" ? job.judges.length : 0), 0);
  lines.push(`[eval] breaks: ${breaks - misses}/${breaks} caught; controls: ${controls - alarms}/${controls} clean`);
  return lines;
}

export const judgeBreaksCommand: EvalCommand = {
  name: "judge breaks",
  summary: "Run the break library: each judge must catch its entries and pass the clean cases",
  help: HELP,
  async run(argv, context) {
    const { common, values } = parseCommandArgs(argv, {
      options: {
        entries: { type: "string" },
        judges: { type: "string" },
        parallelism: { type: "string" },
        quiet: { type: "boolean" },
      },
      positionals: { min: 0, max: 0 },
    });
    const parallelism = values.parallelism === undefined ? 1 : Number(values.parallelism);
    if (!Number.isInteger(parallelism) || parallelism < 1) {
      throw new UsageError(`--parallelism needs a positive whole number, got "${String(values.parallelism)}"`);
    }
    const entries = selectEntries(loadBreaks(context.root), values);
    const jobs = breakJobs(context.root, entries);
    const binding = judgeBindingFor("all", context, common) as ResolvedBinding;
    const run = createRunFolder({
      outputRoot: resolveOutputRoot(common.outputRoot, context.env),
      command: "judge breaks",
      argv,
      root: context.root,
      identity: runIdentity(common, context.root),
      bindings: [binding],
      attributes: {
        options: {},
        inputs: jobs.map((job) => ({ id: job.id, hash: contentHash(job.blueprint) })),
        judges: [...new Set(entries.map((entry) => entry.judge))].sort(),
        models: { judge: [bindingLabel(binding)] },
        samples: null,
        concurrency: parallelism,
      },
    });
    context.out(`[eval] run=${run.dir}`);
    context.out(`[eval] ${entries.length} break(s) and ${jobs.length - entries.length} clean case(s), ${parallelism} at once`);
    const quiet = values.quiet === true || parallelism > 1;
    const results = await mapPool(jobs, parallelism, (job) => runJob(job, run, binding, quiet, context.out));
    const index = await run.finish();
    for (const line of breakLines(jobs, results)) context.out(line);
    return index.exit_code;
  },
};
