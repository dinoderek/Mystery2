/**
 * `./dev generate <brief>...`: clue-graph briefs in, clue-graph cases out, in
 * one run with one subject per brief and model.
 *
 * The Claude agent writes each case in a clue-graph workspace (the
 * `generator-agent` binding), sent the prompt that
 * `buildClueGraphGenerationChatInput` builds. The case is stored beside its
 * `result.json` and checked by the case validator; a case that fails is kept
 * and fails its check, so the run exits 2, and only a call that gave nothing
 * to keep breaks the run. `--judge` judges each case straight after, as
 * `judge blueprint` does. `--repair <n>` runs up to `n` repair rounds on a
 * case that failed (`repair.ts`); the validator's faults alone are enough to
 * repair from. `--install` copies each case into the library's `clue-graph/`
 * only when its final round passed every check and judge it ran.
 */

import fs from "node:fs/promises";
import path from "node:path";

import { buildClueGraphGenerationChatInput, ClueGraphBriefSchema } from "../../packages/blueprint-generator/src/index.ts";
import type { ClueGraphBrief } from "../../packages/blueprint-generator/src/index.ts";
import { getBlueprintsDir } from "../../scripts/local-config.mjs";
import { judgeBindingFor, selectedJudgeIds, summaryLines } from "../blueprint/commands.ts";
import { readJsonFile, resolveBrief } from "../blueprint/inputs.ts";
import { judgeBlueprintSubject, runErrorOf, validateBlueprintSubject, writeBlueprintResult } from "../blueprint/subject.ts";
import type { BlueprintSubject } from "../blueprint/subject.ts";
import { formatHelp, parseCommandArgs } from "../core/args.ts";
import type { OptionValue } from "../core/args.ts";
import { loadConfig, resolveBinding } from "../core/config.ts";
import type { ResolvedBinding } from "../core/config.ts";
import type { EvalCommand } from "../core/dispatch.ts";
import { InputError, UsageError } from "../core/errors.ts";
import { mapPool } from "../core/pool.ts";
import { formatDuration, startDigest } from "../core/progress.ts";
import { createRunFolder, resolveOutputRoot, slugify } from "../core/run-folder.ts";
import { runIdentity } from "../core/run-identity.ts";
import type { RunFolder } from "../core/run-folder.ts";
import type { Result } from "../core/result.ts";
import { runModel } from "../core/runner.ts";
import { bindingLabel, contentHash } from "../core/suite-attributes.ts";
import { createRunTimer } from "../core/timing.ts";
import { caseParser } from "./blueprint-answer.ts";
import { writeGenerationComparison } from "./comparison.ts";
import { runMultiAgentGeneration } from "./multi-agent.ts";
import { repairLoop, roundLines, runCostLine } from "./repair.ts";
import { finishTargetedGeneration } from "./repair-selection.ts";
import type { RepairStrategy } from "./repair-selection.ts";
import { generationStrategies, lockBrief, readHiddenTruth } from "./strategy.ts";
import type { GenerationStrategy } from "./strategy.ts";
import { projectHiddenTruth } from "../../packages/blueprint-generator/src/hidden-truth.ts";
import type { HiddenTruthSeed } from "../../packages/blueprint-generator/src/hidden-truth.ts";
import { STORED_BLUEPRINT } from "../blueprint/inputs.ts";
import { originalRepairPlans } from "./targeted-repair.ts";

/** A case's repair rounds when `--repair` is not given, and the most it may ask for. */
export const CLUE_GRAPH_REPAIR = { default: 2, max: 5 } as const;

/** The binding that runs the generator agent. */
export const GENERATOR_BINDING = "generator-agent";

const HELP = formatHelp({
  usage: "generate <brief>...",
  summary:
    "Turns each clue-graph brief (a brief file or a spec directory holding input.brief.json) into a clue-graph case, checks it, and writes one result.json per brief and model. Exits 0 when all pass, 2 when a case fails a check or a judge, 1 when the run breaks.",
  options: [
    ["--model <id>", "the generator agent's model for these runs. Repeatable; every brief runs with every model (default: the binding's own)"],
    ["--strategy <name>", "single-agent (default), multi-agent-parallel (alias multi-agent), or multi-agent-sequential; the detective is always human"],
    ["--truth <file>", "lock the truth and cast/place identities from a seed or case JSON; authored clues are excluded"],
    ["--compare", "run all three strategies with the same locked truth or expandable core, model and repair ceiling; save comparison.json and comparison.md"],
    ["--judge", "judge each case straight after, as judge blueprint does"],
    ["--repair <n>", `up to n rounds in which the generator fixes the faults its failing checks and judges report, and every check and judge runs again (default: ${CLUE_GRAPH_REPAIR.default}, at most ${CLUE_GRAPH_REPAIR.max})`],
    ["--repair-strategy <name>", "generalist or targeted-multi-agent (default for a multi-agent generation outside --compare)"],
    ["--from <case.json>", "start from this case instead of generating one: it is checked as round 0, then repaired (generalist; one brief)"],
    ["--install", "copy each selected case into blueprints/clue-graph/<metadata.id>.json if it passed every check and judge it ran"],
    ["--parallelism <n>", "how many cases to generate at once (default: 1)"],
    ["--quiet", "no live progress digest"],
  ],
});

function strings(value: OptionValue): string[] {
  return (Array.isArray(value) ? value : [value]).filter((item): item is string => typeof item === "string");
}

function unique<T>(items: readonly T[]): T[] {
  return [...new Set(items)];
}

function parseParallelism(value: OptionValue): number {
  if (value === undefined) return 1;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) throw new UsageError(`--parallelism needs a positive whole number, got "${String(value)}"`);
  return parsed;
}

/** `--repair`: a whole number of rounds, `CLUE_GRAPH_REPAIR` bounds it. */
export function parseRepair(value: OptionValue): number {
  if (value === undefined) return CLUE_GRAPH_REPAIR.default;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) throw new UsageError(`--repair needs a whole number of rounds, got "${String(value)}"`);
  if (parsed > CLUE_GRAPH_REPAIR.max) throw new UsageError(`--repair runs at most ${CLUE_GRAPH_REPAIR.max} rounds on a case, got ${parsed}`);
  return parsed;
}

function repairStrategy(value: OptionValue, strategies: readonly GenerationStrategy[]): RepairStrategy {
  const team = strategies.length === 1 && strategies[0] !== "single-agent";
  if (value === undefined) return team ? "targeted-multi-agent" : "generalist";
  if (value === "generalist") return value;
  if (value !== "targeted-multi-agent") throw new UsageError("--repair-strategy needs generalist or targeted-multi-agent");
  if (!team) throw new UsageError("targeted-multi-agent repair needs one multi-agent generation strategy");
  return value;
}

interface BriefInput {
  /** Names the subject: the spec directory's name, or the brief file's. */
  slug: string;
  brief: ClueGraphBrief;
}

/** Reads each brief as a clue-graph brief. */
async function readBriefs(inputs: readonly string[], seed: HiddenTruthSeed | undefined, compare: boolean): Promise<BriefInput[]> {
  const briefs: BriefInput[] = [];
  for (const input of inputs) {
    const source = await resolveBrief(input);
    const parsed = ClueGraphBriefSchema.safeParse(await readJsonFile(source.file, "brief"));
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; ");
      throw new InputError(`brief ${source.file} is not a clue-graph brief: ${issues}`);
    }
    briefs.push({ slug: source.slug, brief: lockBrief(parsed.data, seed, compare) });
  }
  return briefs;
}

interface Job {
  id: string;
  comparisonId: string;
  strategy: GenerationStrategy;
  brief: ClueGraphBrief;
  /** The generator binding with this job's model. */
  binding: ResolvedBinding;
}

/** One job for every brief and model; a job with no model uses the binding's. */
function planJobs(briefs: readonly BriefInput[], binding: ResolvedBinding, models: readonly string[], strategies: readonly GenerationStrategy[]): Job[] {
  return briefs.flatMap(({ slug, brief }) =>
    (models.length > 0 ? models : [null]).flatMap((model) => {
      const jobBinding = model === null ? binding : { ...binding, model };
      const comparisonId = slugify([slug, jobBinding.model].filter(Boolean).join(" "));
      return strategies.map((strategy) => ({
        id: strategies.length > 1 || strategy !== "single-agent" ? `${comparisonId}-${strategy}` : comparisonId,
        comparisonId, strategy, brief, binding: jobBinding,
      }));
    }),
  );
}

/** The bindings the run records: the generator binding once, with the model every job used when they all used one; and the judge's. */
function bindingsUsed(jobs: readonly Job[], judge: ResolvedBinding | null): ResolvedBinding[] {
  const models = unique(jobs.map((job) => job.binding.model));
  const generator = models.length === 1 ? jobs[0].binding : { ...jobs[0].binding, model: null };
  return judge ? [generator, judge] : [generator];
}

interface RunSettings {
  run: RunFolder;
  quiet: boolean;
  write: (line: string) => void;
  /** A case to start from instead of generating one. */
  from?: unknown;
}

/**
 * Sends the generation prompt through the job's binding and returns the case
 * to keep. Throws, with the stage tagged, when the call gave nothing to keep.
 */
async function produce(
  job: Job, subject: BlueprintSubject, settings: RunSettings,
): Promise<{ blueprint: unknown; artifacts?: Record<string, unknown> }> {
  const { timer, folder } = subject;
  if (settings.from !== undefined) {
    subject.production = [];
    return { blueprint: settings.from };
  }
  if (job.strategy !== "single-agent") {
    subject.production = [];
    const made = await timer.stage("generate_multi_agent", () => runMultiAgentGeneration({
      brief: job.brief, binding: job.binding, logDir: folder.logDir,
      sequential: job.strategy === "multi-agent-sequential",
      artifactDir: path.join(folder.dir, "authors"),
      onCall: (call) => { subject.production!.push(call); },
      write: settings.quiet ? undefined : settings.write,
    }));
    subject.blueprintCall = made.blueprintCall;
    job.brief = { ...job.brief, hiddenTruth: made.hiddenTruth };
    return { blueprint: made.blueprint, artifacts: made.artifacts };
  }
  const chatInput = await timer.stage("build_generation_input", () => buildClueGraphGenerationChatInput(job.brief));
  settings.write(`[eval] ${job.id}: generating via ${job.binding.name}${job.binding.model ? ` (${job.binding.model})` : ""}`);
  const digest = startDigest(`generate ${job.id}`, ["generate"], { logDir: folder.logDir, quiet: settings.quiet, write: settings.write });
  const parser = caseParser();
  try {
    const outcome = await timer.stage(
      "generate",
      () =>
        runModel({
          binding: job.binding,
          step: "generate",
          systemPrompt: chatInput.systemPrompt,
          userMessage: chatInput.userMessageContent,
          logDir: folder.logDir,
          env: { EVAL_RUN_DIR: folder.dir },
          parse: parser.parse,
        }),
      (result) => ({ attempts: result.call.attempts.length }),
    );
    subject.production = [outcome.call];
    if (!settings.quiet && outcome.ok) settings.write(`[eval] ${job.id}: generated (${formatDuration(timer.lastStageMs())})`);
    if (outcome.ok) return { blueprint: outcome.value };
    // An answer that was JSON but not an object is still the subject.
    if (parser.lastRejected() !== undefined) return { blueprint: parser.lastRejected() };
    throw Object.assign(new Error(`generation failed after ${outcome.call.attempts.length} attempt(s): ${outcome.error}`), { runErrorStage: "generate" });
  } finally {
    digest.stop();
  }
}

interface JudgeSettings {
  binding: ResolvedBinding | null;
  /** The most repair rounds after round 0; 0 for none. */
  repair: number;
  repairStrategy: RepairStrategy;
}

/** Generates, stores and checks one case, and writes its result. A broken generation is that result's `run_error`. */
async function runJob(job: Job, settings: RunSettings & JudgeSettings): Promise<{ job: Job; result: Result; subject: BlueprintSubject }> {
  const folder = settings.run.subject({ kind: "blueprint", id: job.id });
  const subject: BlueprintSubject = { run: settings.run, folder, id: job.id, timer: createRunTimer(), production: null };
  try {
    const { blueprint, artifacts } = await produce(job, subject, settings);
    if (job.brief.coreTruth && !job.brief.hiddenTruth) {
      // Single-agent expansion is part of its first case; freeze before repair.
      try { job.brief = { ...job.brief, hiddenTruth: projectHiddenTruth(blueprint) }; }
      catch { /* The mechanical check reports the missing/invalid truth lock. */ }
    }
    const result = settings.binding
      ? await judgeBlueprintSubject(subject, { brief: job.brief, blueprint, binding: settings.binding, selection: "all", quiet: settings.quiet, write: settings.write })
      : await validateBlueprintSubject(subject, { brief: job.brief, blueprint });
    if (settings.repair === 0 || result.run_error !== null || (job.brief.coreTruth && !job.brief.hiddenTruth)) return { job, result, subject };
    try {
      const chatInput = await buildClueGraphGenerationChatInput(job.brief);
      const repairSettings = {
        binding: job.binding,
        judge: settings.binding,
        parser: caseParser,
        rounds: settings.repair,
        brief: job.brief,
        systemPrompt: chatInput.systemPrompt,
        userMessage: chatInput.userMessageContent,
        quiet: settings.quiet,
        write: settings.write,
      };
      if (settings.repairStrategy === "targeted-multi-agent") {
        const { hiddenTruth } = job.brief;
        if (!artifacts || !hiddenTruth) throw new Error("Targeted repair requires the authoring artifacts and frozen truth");
        const sequential = job.strategy === "multi-agent-sequential";
        return { job, subject, result: await finishTargetedGeneration(subject, repairSettings, {
          brief: { ...job.brief, hiddenTruth }, original: artifacts, sequential,
          initial: { blueprint, verdicts: result.verdicts, path: STORED_BLUEPRINT,
            plans: originalRepairPlans(artifacts, hiddenTruth, sequential) },
        }, result) };
      }
      return { job, result: await repairLoop(subject, repairSettings, { blueprint, result }), subject };
    } catch (error) {
      // Round 0 stays the result; the error that stopped the loop is its run error.
      return { job, result: await writeBlueprintResult(subject, { verdicts: result.verdicts, runError: runErrorOf(error), stored: true }), subject };
    }
  } catch (error) {
    const result = await writeBlueprintResult(subject, { verdicts: [], runError: runErrorOf(error), stored: false });
    return { job, result, subject };
  }
}

/** Copies the stored case into the library as `<id>.json`; never replaces a file already there. */
async function installBlueprint(stored: string, library: string, id: string): Promise<string> {
  await fs.mkdir(library, { recursive: true });
  const destination = path.join(library, `${id}.json`);
  try {
    await fs.copyFile(stored, destination, fs.constants.COPYFILE_EXCL);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new InputError(`${destination} already exists; move or remove it to install ${id}`);
    }
    throw error;
  }
  return destination;
}

/** A case's `metadata.id`, which its validator has checked is kebab-case, so it is a safe file name. */
async function caseId(stored: string): Promise<string> {
  const parsed = JSON.parse(await fs.readFile(stored, "utf8")) as { metadata: { id: string } };
  return parsed.metadata.id;
}

/**
 * Installs each case into the library's `clue-graph/`, named by its
 * `metadata.id`, only when its final round passed every check and judge it
 * ran, and says why any other was not. Returns whether every install that was
 * due succeeded.
 */
async function installAll(done: ReadonlyArray<{ job: Job; result: Result; subject: BlueprintSubject }>, library: string, write: (line: string) => void): Promise<boolean> {
  let ok = true;
  for (const { job, result, subject } of done) {
    if (!result.summary.passed || result.subject.path === null) {
      write(`[eval] not installed: ${job.id}'s final case did not pass ${result.verdicts.some((verdict) => verdict.tier === "judge") ? "every check and judge" : "the validator"}`);
      continue;
    }
    try {
      const stored = path.join(subject.folder.dir, result.subject.path);
      write(`[eval] installed: ${await installBlueprint(stored, path.join(library, "clue-graph"), await caseId(stored))}`);
    } catch (error) {
      ok = false;
      write(`[eval] not installed: ${(error as Error).message}`);
    }
  }
  return ok;
}

async function compareAll(done: ReadonlyArray<{ job: Job; result: Result; subject: BlueprintSubject }>, settings: RunSettings & JudgeSettings): Promise<boolean> {
  let comparable = true;
  for (const id of unique(done.map(({ job }) => job.comparisonId))) {
    const pair = done.filter(({ job }) => job.comparisonId === id);
    const first = pair[0].job;
    const directory = path.join(settings.run.dir, "comparisons", id);
    const comparisonBrief = { ...first.brief };
    if (comparisonBrief.coreTruth) delete comparisonBrief.hiddenTruth;
    const report = await writeGenerationComparison({
      directory, brief: comparisonBrief, truthSeed: comparisonBrief.coreTruth ?? comparisonBrief.hiddenTruth!,
      arms: pair.map(({ job, result, subject }) => ({ strategy: job.strategy, directory: subject.folder.dir, result })),
      settings: { repair: settings.repair, judge: settings.binding !== null, model: first.binding.model },
    });
    comparable &&= report.comparable;
    settings.write(`[eval] comparison: ${path.join(directory, report.artifacts.markdown)}${report.comparable ? "" : " (not comparable; see issues)"}`);
  }
  return comparable;
}

export const generateCommand: EvalCommand = {
  name: "generate",
  summary: "Turn clue-graph briefs into cases with the generator agent, then check them",
  help: HELP.replace("./dev eval generate", "./dev generate"),
  async run(argv, context) {
    const { common, values, positionals } = parseCommandArgs(argv, {
      options: {
        model: { type: "string", multiple: true },
        strategy: { type: "string" },
        truth: { type: "string" },
        compare: { type: "boolean" },
        judge: { type: "boolean" },
        repair: { type: "string" },
        from: { type: "string" },
        "repair-strategy": { type: "string" },
        install: { type: "boolean" },
        parallelism: { type: "string" },
        quiet: { type: "boolean" },
      },
      positionals: { min: 1, max: 1000 },
    });
    const models = unique(strings(values.model));
    const parallelism = parseParallelism(values.parallelism);
    const quiet = values.quiet === true;
    const repair = parseRepair(values.repair);
    const strategies = generationStrategies(values);
    const chosenRepair = repairStrategy(values["repair-strategy"], strategies);
    const compare = values.compare === true;
    const briefs = await readBriefs(positionals, await readHiddenTruth(values.truth), compare);
    const from = typeof values.from === "string" ? await readJsonFile(path.resolve(values.from), "case") : undefined;
    if (from !== undefined && (briefs.length !== 1 || models.length > 1 || compare || strategies.length !== 1 || strategies[0] !== "single-agent"))
      throw new UsageError("--from repairs one case: give one brief and one model, without --compare or a multi-agent --strategy");

    const config = loadConfig({ root: context.root, configPath: common.configPath, modelOverrides: common.modelOverrides });
    const binding = resolveBinding(config, GENERATOR_BINDING, { root: context.root });
    const jobs = planJobs(briefs, binding, models, strategies);
    const judge = values.judge === true ? judgeBindingFor("all", context, common) : null;

    const run = createRunFolder({
      outputRoot: resolveOutputRoot(common.outputRoot, context.env),
      out: context.out,
      command: "generate",
      argv,
      root: context.root,
      identity: runIdentity(common, context.root),
      bindings: bindingsUsed(jobs, judge),
      attributes: {
        // `--install` acts after the run, on what it made; `--judge` shows in the judges.
        options: { repair, ...(compare ? { strategy: "comparison" } : strategies[0] !== "single-agent"
          ? { strategy: strategies[0], repair_strategy: chosenRepair } : {}) },
        inputs: [...briefs.map(({ slug, brief }) => ({ id: slug, hash: contentHash(brief) })),
          ...(from === undefined ? [] : [{ id: "from", hash: contentHash(from) }])],
        judges: selectedJudgeIds(judge ? "all" : "none"),
        models: { generator: jobs.map((job) => bindingLabel(job.binding)), judge: judge ? [bindingLabel(judge)] : [] },
        samples: null,
        concurrency: parallelism,
      },
    });
    context.out(`[eval] run=${run.dir}`);
    const settings = { run, quiet, write: context.out, binding: judge, repair, repairStrategy: chosenRepair, from };
    const done = await mapPool(jobs, parallelism, (job) => runJob(job, settings));
    const index = await run.finish();
    const comparable = compare ? await compareAll(done, settings) : true;

    for (const { job, result, subject } of done) {
      context.out(`[eval] ${job.id}:`);
      for (const line of summaryLines(result, subject.folder.resultFile)) context.out(line);
      for (const line of roundLines(result)) context.out(line);
    }
    if (repair > 0) context.out(runCostLine(done.map(({ result }) => result)));
    const installed = values.install === true ? await installAll(done, getBlueprintsDir(context.root, context.env), context.out) : true;
    return !installed ? 1 : index.exit_code || (comparable ? 0 : 2);
  },
};
