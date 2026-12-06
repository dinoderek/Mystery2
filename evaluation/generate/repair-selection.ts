/** Keeps each repair candidate and selects a truth-preserving result. */
import fs from "node:fs/promises";
import path from "node:path";

import type { ClueGraphBrief, HiddenTruthSeed } from "../../packages/blueprint-generator/src/index.ts";
import { coreTruthIssues, hiddenTruthIssues } from "../../packages/blueprint-generator/src/hidden-truth.ts";
import { STORED_BLUEPRINT, STORED_BRIEF } from "../blueprint/inputs.ts";
import { judgeBlueprint, runMechanical } from "../blueprint/judge.ts";
import { runErrorOf, writeBlueprintResult } from "../blueprint/subject.ts";
import type { BlueprintSubject } from "../blueprint/subject.ts";
import type { Result, Round, Verdict } from "../core/result.ts";
import { summarize } from "../core/result.ts";
import { contentHash } from "../core/suite-attributes.ts";
import { createRunTimer } from "../core/timing.ts";
import { measureHumanRoutes } from "./comparison-metrics.ts";
import { failingVerdicts, repairCall, roundCost } from "./repair.ts";
import type { RepairSettings } from "./repair.ts";
import { findingChanges, makeTargetedCandidate, rejectionReasons, reviewCandidate, writeRepairJson } from "./targeted-repair.ts";
import type { RepairCase, TargetedInput } from "./targeted-repair.ts";

export type RepairStrategy = "generalist" | "targeted-multi-agent";

interface Attempt {
  timing?: NonNullable<Round["timing"]>;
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

async function candidateFor(strategy: RepairStrategy, subject: BlueprintSubject, settings: RepairSettings, input: TargetedInput, attempt: Attempt) {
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

async function tryRepair(strategy: RepairStrategy, subject: BlueprintSubject, settings: RepairSettings, input: TargetedInput, attempt: Attempt) {
  const timer = createRunTimer();
  const candidate = await timer.stage("repair", () => candidateFor(strategy, subject, settings, input, attempt));
  if (!candidate) return null;
  const dir = input.context.dir;
  attempt.path = path.join("rounds", String(input.round), STORED_BLUEPRINT);
  await writeRepairJson(path.join(dir, STORED_BLUEPRINT), candidate.blueprint);
  await writeRepairJson(path.join(dir, STORED_BRIEF), settings.brief);
  if (strategy === "targeted-multi-agent" && contentHash(candidate.blueprint) === attempt.parent) {
    attempt.reasons = ["Candidate did not change"];
    return null;
  }
  attempt.verdicts = settings.judge ? await judgeBlueprint({
    brief: settings.brief, blueprint: candidate.blueprint, binding: settings.judge, selection: "all",
    logDir: path.join(dir, "logs"), runDir: dir, timer, quiet: settings.quiet, write: settings.write,
  }) : await timer.stage("mechanical", () => runMechanical(settings.brief, candidate.blueprint));
  attempt.timing = timer.summarize();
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

export function attemptHistory(attempts: Attempt[]) {
  return attempts.map(({ round, parent, path, plan, changes, disposition, reasons, calls }) => ({
    round, parent, path, plan, changes, disposition, reasons, stages: calls.map(({ stage }) => stage),
  }));
}

async function publishSelection(
  subject: BlueprintSubject, strategy: RepairStrategy, selected: RepairCase, initial: RepairCase, attempts: Attempt[],
): Promise<void> {
  const manifest = path.join(subject.folder.dir, "selected.json");
  await writeRepairJson(manifest + ".tmp", {
    strategy, selected: selected.path, selected_hash: contentHash(selected.blueprint),
    changes: findingChanges(initial.verdicts, selected.verdicts), attempts: attemptHistory(attempts),
  });
  await fs.rename(manifest + ".tmp", manifest);
}

interface RepairSource {
  initial: RepairCase;
  brief: ClueGraphBrief & { hiddenTruth: HiddenTruthSeed };
  original: Record<string, unknown>;
  sequential: boolean;
}

export async function selectRepairs(
  strategy: RepairStrategy, subject: BlueprintSubject, settings: RepairSettings, source: RepairSource,
) {
  const root = subject.folder.dir;
  let selected = source.initial;
  let parent = selected;
  const attempts: Attempt[] = [];
  await publishSelection(subject, strategy, selected, source.initial, attempts);
  let runError = null;
  for (let round = 1; round <= settings.rounds && failingVerdicts(parent.verdicts).length > 0; round += 1) {
    const attempt: Attempt = { round, parent: contentHash(parent.blueprint), calls: [], reasons: [], disposition: "rejected" };
    const dir = path.join(root, "rounds", String(round));
    const firstCall = subject.production?.length ?? 0;
    const input = {
      context: { dir, binding: settings.binding, write: settings.write, calls: attempt.calls },
      brief: source.brief, parent, original: source.original, history: attemptHistory(attempts), round,
      sequential: source.sequential,
    };
    try {
      const next = await subject.timer.stage(`repair_round_${round}`, () => tryRepair(strategy, subject, settings, input, attempt));
      if (next) {
        parent = next;
        const { coreTruth, hiddenTruth } = source.brief;
        const truthIssues = [
          ...(coreTruth ? coreTruthIssues(next.blueprint, coreTruth) : []), ...hiddenTruthIssues(next.blueprint, hiddenTruth),
        ];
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
    if (strategy === "targeted-multi-agent") subject.production = [...(subject.production ?? []), ...attempt.calls.map(({ call }) => call)];
    await writeRepairJson(path.join(dir, "attempt.json"), attempt);
    await publishSelection(subject, strategy, selected, source.initial, attempts);
    settings.write(`[eval] ${strategy} round ${round}: ${attempt.disposition}`);
    if (runError || attempt.disposition === "blocked" || attempt.disposition === "disputed") break;
  }
  return { selected, parent, attempts, runError };
}

/** Judge results from rejected drafts still count towards the generation run. */
export async function finishTargetedGeneration(
  subject: BlueprintSubject, settings: RepairSettings, source: RepairSource, first: Result,
): Promise<Result> {
  const call = subject.blueprintCall;
  if (!call) throw new Error("Targeted repair needs the original case-writing call");
  const originalCalls = [...(subject.production ?? [call])];
  const rounds: Round[] = [{
    round: 0, path: STORED_BLUEPRINT, call, calls: originalCalls,
    verdicts: first.verdicts, summary: summarize(first.verdicts), cost_usd: roundCost(originalCalls, first.verdicts), timing: null,
  }];
  const { selected, attempts, runError } = await selectRepairs("targeted-multi-agent", subject, settings, source);
  for (const attempt of attempts) {
    const made = attempt.calls.find(({ stage }) => stage === "case-assembler");
    if (!made || !attempt.path || !attempt.verdicts) continue;
    const calls = attempt.calls.map(({ call: authorCall }) => authorCall);
    rounds.push({ round: rounds.length, path: attempt.path, call: made.call, calls, verdicts: attempt.verdicts,
      summary: summarize(attempt.verdicts), cost_usd: roundCost(calls, attempt.verdicts), timing: attempt.timing ?? null });
  }
  return writeBlueprintResult(subject, { stored: true, path: selected.path, verdicts: selected.verdicts, runError, rounds });
}
