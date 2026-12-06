/** Replays external repair from round zero of an archived sequential authoring run. */
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

import { buildClueGraphGenerationChatInput, ClueGraphBriefSchema } from "../../packages/blueprint-generator/src/index.ts";
import { coreTruthIssues, hiddenTruthIssues } from "../../packages/blueprint-generator/src/hidden-truth.ts";
import { storyAgentSchema, StoryReviewSchema } from "../../packages/blueprint-generator/src/story-agent-contracts.ts";
import { BLUEPRINT_JUDGE_BINDING, selectedJudgeIds } from "../blueprint/commands.ts";
import { readJsonFile, STORED_BLUEPRINT, STORED_BRIEF } from "../blueprint/inputs.ts";
import { judgeBlueprint, runMechanical } from "../blueprint/judge.ts";
import { runErrorOf, writeBlueprintResult } from "../blueprint/subject.ts";
import type { BlueprintSubject } from "../blueprint/subject.ts";
import { formatHelp, parseCommandArgs } from "../core/args.ts";
import { loadConfig, resolveBinding } from "../core/config.ts";
import type { EvalCommand } from "../core/dispatch.ts";
import { InputError, UsageError } from "../core/errors.ts";
import { judgeVersions } from "../core/judge-version.ts";
import { readResult } from "../core/result.ts";
import type { Verdict } from "../core/result.ts";
import { createRunFolder, resolveOutputRoot, RESULT_FILE } from "../core/run-folder.ts";
import { runIdentity } from "../core/run-identity.ts";
import { bindingLabel, contentHash } from "../core/suite-attributes.ts";
import { createRunTimer } from "../core/timing.ts";
import { caseParser } from "./blueprint-answer.ts";
import { GENERATOR_BINDING, parseRepair } from "./commands.ts";
import { callUsage, measureHumanRoutes } from "./comparison-metrics.ts";
import { failingVerdicts, repairCall } from "./repair.ts";
import type { RepairSettings } from "./repair.ts";
import { authorArtifact, findingChanges, makeTargetedCandidate, rejectionReasons, reviewCandidate, writeReplayJson } from "./targeted-repair.ts";
import type { ReplayCase, TargetedInput } from "./targeted-repair.ts";

const STRATEGIES = ["generalist", "targeted-multi-agent"] as const;
type Strategy = typeof STRATEGIES[number];
const PILOT_ROUNDS = 2;
const NAME = "repair replay";

const HELP = formatHelp({
  usage: NAME + " <sequential-subject-directory>",
  summary: "Compare repairs from a saved round-zero blueprint. Runs the five blueprint judges and writes to a fresh run.",
  options: [
    ["--repair-strategy <name>", "generalist or targeted-multi-agent, default both"],
    ["--repair <n>", "candidate opportunities per arm, 1 or 2 (default 2)"],
    ["--quiet", "no live progress digest"],
  ],
});

function archivedVerdicts(verdicts: Verdict[]): Verdict[] {
  return verdicts.map((verdict) => {
    const copy = { ...verdict };
    delete copy.call;
    return copy;
  });
}

async function readArchive(dir: string) {
  const read = (file: string) => readJsonFile(path.join(dir, file), "replay input");
  const [raw, result, rawBrief, archivedTruth, characters, routes, assembled, review] = await Promise.all([
    fs.readFile(path.join(dir, STORED_BLUEPRINT), "utf8"), readResult(path.join(dir, RESULT_FILE)), read(STORED_BRIEF),
    read("authors/hidden-truth.json"), read("authors/character-dramaturg/artifact.json"),
    read("authors/route-designer/artifact.json"), read("authors/case-assembler/case.json"), read("authors/story-editor/artifact.json"),
  ]);
  const blueprint: unknown = JSON.parse(raw);
  const brief = ClueGraphBriefSchema.parse(rawBrief);
  const baseline = result.rounds?.[0];
  if (!baseline || baseline.path !== STORED_BLUEPRINT || result.subject.kind !== "blueprint")
    throw new InputError("Replay requires round zero of a saved blueprint generation.");
  const ids = selectedJudgeIds("all");
  if (ids.some((id) => !baseline.verdicts.some((v) => v.id === id && (v.status === "pass" || v.status === "fail"))))
    throw new InputError("Replay requires saved verdicts from all five blueprint judges.");
  const versions = judgeVersions();
  if (ids.some((id) => !result.run.judge_versions[id] || result.run.judge_versions[id] !== versions[id]))
    throw new InputError("Saved round-zero judge versions differ from the current blueprint battery.");
  if (!brief.coreTruth || !brief.hiddenTruth || !isDeepStrictEqual(brief.hiddenTruth, archivedTruth)
    || (await runMechanical(brief, blueprint)).some(({ status }) => status !== "pass"))
    throw new InputError("Replay requires a valid case with matching archived core and expanded truth locks.");

  const [routeInput, assemblyInput, editorInput] = await Promise.all(
    ["route-designer", "case-assembler", "story-editor"].map(async (role) =>
      await read(`authors/${role}/input.json`) as { collaboration?: unknown }),
  );
  if (!isDeepStrictEqual(routeInput.collaboration, { characters })
    || !isDeepStrictEqual(assemblyInput.collaboration, { characters, routes })
    || !isDeepStrictEqual(editorInput.collaboration, { blueprint: assembled }))
    throw new InputError("Saved sequential handoffs do not match their authoring artifacts.");
  const revisionPath = path.join(dir, "authors/case-revision/case.json");
  const revised = await fs.readFile(revisionPath, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  const original = { "case-assembler": assembled, "story-editor": StoryReviewSchema.parse(review),
    "case-revision": revised === null ? assembled : JSON.parse(revised) };
  if (!isDeepStrictEqual(original["case-revision"], blueprint))
    throw new InputError("Saved round zero differs from its final authoring artifact.");

  const truth = contentHash(brief.hiddenTruth);
  const characterArtifact = authorArtifact(storyAgentSchema("character-dramaturg", brief, true).parse(characters), { hiddenTruth: truth });
  const routeArtifact = authorArtifact(storyAgentSchema("route-designer", brief, true).parse(routes), {
    hiddenTruth: truth, "character-dramaturg": characterArtifact.hash,
  });
  const initial: ReplayCase = {
    blueprint, verdicts: archivedVerdicts(baseline.verdicts), path: STORED_BLUEPRINT,
    plans: { "character-dramaturg": characterArtifact, "route-designer": routeArtifact },
  };
  return { initial, brief, raw, original, sourceRun: result.run.id, subject: result.subject.id,
    coreTruth: brief.coreTruth, hiddenTruth: brief.hiddenTruth,
    hashes: { blueprint_file: createHash("sha256").update(raw).digest("hex"), core: contentHash(brief.coreTruth), expanded: truth },
  };
}

type Archive = Awaited<ReturnType<typeof readArchive>>;

async function realOutputPath(directory: string): Promise<string> {
  try {
    return await fs.realpath(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return path.join(await realOutputPath(path.dirname(directory)), path.basename(directory));
  }
}

interface Attempt {
  round: number;
  parent: string;
  path?: string;
  calls: TargetedInput["context"]["calls"];
  plan?: Awaited<ReturnType<typeof makeTargetedCandidate>>["plan"];
  verdicts?: Verdict[];
  review?: Awaited<ReturnType<typeof reviewCandidate>>;
  routes?: ReturnType<typeof measureHumanRoutes>;
  changes?: ReturnType<typeof findingChanges>;
  reasons: string[];
  disposition: "accepted" | "rejected" | "blocked" | "disputed" | "error";
}

async function candidateFor(strategy: Strategy, subject: BlueprintSubject, settings: RepairSettings, input: TargetedInput, attempt: Attempt) {
  if (strategy === "generalist") {
    const made = await repairCall(subject, settings, { round: input.round, dir: input.context.dir,
      blueprint: input.parent.blueprint, verdicts: input.parent.verdicts });
    return { blueprint: made.blueprint, plans: input.parent.plans };
  }
  const { plan, candidate } = await makeTargetedCandidate(input);
  attempt.plan = plan;
  if (!candidate) {
    attempt.disposition = plan.disposition;
    attempt.reasons = [plan.reason];
  }
  return candidate;
}

async function tryRepair(strategy: Strategy, subject: BlueprintSubject, settings: RepairSettings, input: TargetedInput, attempt: Attempt) {
  const candidate = await candidateFor(strategy, subject, settings, input, attempt);
  if (!candidate) return null;
  const dir = input.context.dir;
  attempt.path = path.join("rounds", String(input.round), STORED_BLUEPRINT);
  await writeReplayJson(path.join(dir, STORED_BLUEPRINT), candidate.blueprint);
  await writeReplayJson(path.join(dir, STORED_BRIEF), settings.brief);
  if (strategy === "targeted-multi-agent" && contentHash(candidate.blueprint) === attempt.parent) {
    attempt.reasons = ["Candidate did not change"];
    return null;
  }
  attempt.verdicts = await judgeBlueprint({
    brief: settings.brief, blueprint: candidate.blueprint, binding: settings.judge, selection: "all",
    logDir: path.join(dir, "logs"), runDir: dir, timer: createRunTimer(), quiet: settings.quiet, write: settings.write,
  });
  const next = { ...candidate, path: attempt.path, verdicts: attempt.verdicts };
  attempt.changes = findingChanges(input.parent.verdicts, next.verdicts);
  attempt.routes = measureHumanRoutes(candidate.blueprint);
  if (attempt.plan) {
    if (next.verdicts.every(({ tier, status }) => tier !== "mechanical" || status === "pass"))
      attempt.review = await reviewCandidate(input, candidate.blueprint, attempt.plan);
    attempt.reasons = rejectionReasons(input.parent, next, attempt.plan, attempt.review ?? null);
  }
  if (attempt.reasons.length > 0) return null;
  attempt.disposition = "accepted";
  return next;
}

function attemptHistory(attempts: Attempt[]) {
  return attempts.map(({ round, parent, path, plan, changes, disposition, reasons, calls }) => ({
    round, parent, path, plan, changes, disposition, reasons, stages: calls.map(({ stage }) => stage),
  }));
}

async function publishSelection(
  subject: BlueprintSubject, strategy: Strategy, selected: ReplayCase, initial: ReplayCase, attempts: Attempt[],
): Promise<void> {
  const manifest = path.join(subject.folder.dir, "selected.json");
  await writeReplayJson(manifest + ".tmp", {
    strategy, selected: selected.path, selected_hash: contentHash(selected.blueprint),
    changes: findingChanges(initial.verdicts, selected.verdicts), attempts: attemptHistory(attempts),
  });
  await fs.rename(manifest + ".tmp", manifest);
}

async function replayArm(strategy: Strategy, subject: BlueprintSubject, settings: RepairSettings, archive: Archive) {
  const root = subject.folder.dir;
  await fs.writeFile(path.join(root, STORED_BLUEPRINT), archive.raw);
  await writeReplayJson(path.join(root, STORED_BRIEF), archive.brief);
  let selected = archive.initial;
  let parent = selected;
  const attempts: Attempt[] = [];
  await publishSelection(subject, strategy, selected, archive.initial, attempts);
  let runError = null;
  for (let round = 1; round <= settings.rounds && failingVerdicts(parent.verdicts).length > 0; round += 1) {
    const attempt: Attempt = { round, parent: contentHash(parent.blueprint), calls: [], reasons: [], disposition: "rejected" };
    const dir = path.join(root, "rounds", String(round));
    const firstCall = subject.production?.length ?? 0;
    const input = {
      context: { dir, binding: settings.binding, write: settings.write, calls: attempt.calls },
      brief: archive.brief, parent, original: archive.original, history: attemptHistory(attempts), round,
    };
    try {
      const next = await subject.timer.stage(`repair_round_${round}`, () => tryRepair(strategy, subject, settings, input, attempt));
      if (next) {
        parent = next;
        const truthIssues = [...coreTruthIssues(next.blueprint, archive.coreTruth), ...hiddenTruthIssues(next.blueprint, archive.hiddenTruth)];
        if (truthIssues.length === 0) selected = next;
        else {
          attempt.disposition = "rejected";
          attempt.reasons = truthIssues.map(({ path: field, message }) => `${field.join(".")}: ${message}`);
        }
      }
    } catch (error) {
      const failure = runErrorOf(error);
      runError = { stage: failure.stage === "unknown" ? `repair_round_${round}` : failure.stage, message: failure.message };
      attempt.disposition = "error";
      attempt.reasons = [runError.message];
    }
    if (strategy === "generalist")
      attempt.calls = (subject.production ?? []).slice(firstCall).map((call) => ({ stage: "generalist", call }));
    attempts.push(attempt);
    if (strategy === "targeted-multi-agent") subject.production = attempts.flatMap(({ calls }) => calls.map(({ call }) => call));
    await writeReplayJson(path.join(dir, "attempt.json"), attempt);
    await publishSelection(subject, strategy, selected, archive.initial, attempts);
    settings.write(`[eval] ${strategy} round ${round}: ${attempt.disposition}`);
    if (runError || attempt.disposition === "blocked" || attempt.disposition === "disputed") break;
  }
  const report = {
    strategy, selected: selected.path, selected_hash: contentHash(selected.blueprint),
    last_control_candidate: strategy === "generalist" ? parent.path : null,
    verdicts: selected.verdicts, changes: findingChanges(archive.initial.verdicts, selected.verdicts),
    routes: measureHumanRoutes(selected.blueprint), attempts: attemptHistory(attempts), run_error: runError,
    usage: {
      production: callUsage(subject.production ?? []),
      judging: callUsage(attempts.flatMap(({ verdicts }) => (verdicts ?? []).flatMap(({ call }) => call ? [call] : []))),
      elapsed_ms: subject.timer.summarize().total_ms,
    },
  };
  await writeBlueprintResult(subject, { stored: true, path: selected.path, verdicts: selected.verdicts, runError });
  return report;
}

export const replayRepairCommand: EvalCommand = {
  name: NAME, summary: "Replay generalist and targeted repair on a saved sequential case", help: HELP,
  async run(argv, context) {
    const { common, positionals, values } = parseCommandArgs(argv, {
      positionals: { min: 1, max: 1 },
      options: { "repair-strategy": { type: "string" }, repair: { type: "string" }, quiet: { type: "boolean" } },
    });
    const strategy = values["repair-strategy"];
    if (strategy !== undefined && strategy !== "generalist" && strategy !== "targeted-multi-agent")
      throw new UsageError("--repair-strategy needs generalist or targeted-multi-agent");
    const rounds = parseRepair(values.repair);
    if (rounds < 1 || rounds > PILOT_ROUNDS) throw new UsageError("Replay allows one or two repair attempts per arm.");
    const source = await fs.realpath(positionals[0]);
    const outputRoot = await realOutputPath(resolveOutputRoot(common.outputRoot, context.env));
    const relative = path.relative(path.dirname(source), outputRoot);
    if (relative === "" || !relative.startsWith(".." + path.sep) && relative !== "..")
      throw new InputError("Write the replay outside the archived run directory.");
    const archive = await readArchive(source);
    const config = loadConfig({ root: context.root, configPath: common.configPath, modelOverrides: common.modelOverrides });
    const binding = resolveBinding(config, GENERATOR_BINDING, { root: context.root });
    const judge = resolveBinding(config, BLUEPRINT_JUDGE_BINDING, { root: context.root });
    const run = createRunFolder({
      outputRoot, command: NAME, argv, root: context.root, bindings: [binding, judge],
      identity: runIdentity(common, context.root, archive.sourceRun), out: context.out,
      attributes: { options: { repair: rounds, repair_strategy: strategy ?? "comparison" },
        inputs: [{ id: archive.subject, hash: contentHash(archive.initial.blueprint) }],
        judges: selectedJudgeIds("all"), models: { generator: [bindingLabel(binding)], judge: [bindingLabel(judge)] },
        samples: null, concurrency: 1 },
    });
    context.out(`[eval] run=${run.dir}`);
    const settings = {
      binding, judge, parser: caseParser, rounds, brief: archive.brief, quiet: values.quiet === true,
      write: context.out, ...await buildClueGraphGenerationChatInput(archive.brief),
    };
    const arms = [];
    const strategies: readonly Strategy[] = strategy === undefined ? STRATEGIES : [strategy];
    for (const arm of strategies) {
      const folder = run.subject({ kind: "blueprint", id: arm });
      arms.push(await replayArm(arm, { run, folder, id: arm, timer: createRunTimer() },
        { ...settings, userMessage: settings.userMessageContent }, archive));
    }
    const report = path.join(run.dir, "repair-comparison.json");
    await writeReplayJson(report, { source, source_run: archive.sourceRun, hashes: archive.hashes, arms });
    context.out(`[eval] repair comparison: ${report}`);
    return (await run.finish()).exit_code;
  },
};
