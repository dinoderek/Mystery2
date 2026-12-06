/** A paired comparison of generated facts and human-accessible solution routes. */
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { ClueGraphBriefSchema, type ClueGraphBrief } from "../../packages/blueprint-generator/src/clue-graph-brief.ts";
import { coreTruthIssues, hiddenTruthIssues, projectHiddenTruth } from "../../packages/blueprint-generator/src/hidden-truth.ts";
import type { HiddenTruthSeed } from "../../packages/blueprint-generator/src/hidden-truth.ts";
import { readJsonFile, STORED_BLUEPRINT, STORED_BRIEF } from "../blueprint/inputs.ts";
import { InputError } from "../core/errors.ts";
import type { ModelCall, Result, Verdict } from "../core/result.ts";
import { canonicalJson } from "../core/suite-attributes.ts";
import { generationCost, generationJudgeCalls, measureHumanRoutes } from "./comparison-metrics.ts";
import type { GenerationCost, HumanRouteAnalysis } from "./comparison-metrics.ts";

import { GENERATION_STRATEGIES } from "./strategy.ts";
import type { GenerationStrategy } from "./strategy.ts";
export type { GenerationStrategy } from "./strategy.ts";

export interface ComparisonSettings {
  repair?: number;
  judge?: boolean;
  model?: string | null;
}

export interface ComparisonArmInput {
  strategy: GenerationStrategy;
  directory: string;
  result: Result;
}

export interface GenerationComparisonInput {
  directory: string;
  brief: ClueGraphBrief;
  truthSeed: HiddenTruthSeed;
  arms: readonly ComparisonArmInput[];
  settings?: ComparisonSettings;
}

interface FindingCounts {
  total: number;
  major: number;
  minor: number;
  other: number;
}

interface SnapshotVerdict extends Pick<Verdict, "id" | "tier" | "status"> {
  /** Null means no findings array was reported, rather than zero findings. */
  finding_counts: FindingCounts | null;
}

interface Snapshot extends HumanRouteAnalysis {
  path: string | null;
  artifact_error: string | null;
  truth_sha256: string | null;
  truth_issues: string[];
  passed: boolean;
  verdicts: SnapshotVerdict[];
}

interface ArmSettings {
  generator_models: Array<string | null>;
  generator_bindings: Record<string, Result["run"]["bindings"][string] | null>;
  judge_models: Array<string | null>;
  judge_bindings: Record<string, Result["run"]["bindings"][string] | null>;
  judge_ids: string[];
  judge_versions: Record<string, number | null>;
  repair_limit: number | null;
}

export interface GenerationComparisonArm {
  strategy: GenerationStrategy;
  /** Paths relative to comparison.json, so the run can be moved as a unit. */
  directory: string;
  result_path: string;
  input_issues: string[];
  settings: ArmSettings;
  first_pass: Snapshot;
  final: Snapshot;
  repairs_completed: number;
  run_error: Result["run_error"];
  cost: GenerationCost;
}

export interface GenerationComparison {
  schema_version: "mystery-generation-comparison/1";
  truth_sha256: string;
  truth_seed: HiddenTruthSeed;
  truth_mode?: "creative-expansion";
  brief_sha256: string;
  settings: ComparisonSettings;
  comparable: boolean;
  comparability_issues: string[];
  first_pass_comparable: boolean;
  first_pass_comparability_issues: string[];
  arms: GenerationComparisonArm[];
  artifacts: { json: "comparison.json"; markdown: "comparison.md" };
}

const hash = (value: unknown): string => createHash("sha256").update(canonicalJson(value)).digest("hex");
const portable = (value: string): string => value.split(path.sep).join("/");
const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error);

function containedFile(directory: string, file: string): string {
  const resolved = path.resolve(directory, file);
  const relative = path.relative(path.resolve(directory), resolved);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
    throw new InputError(`case path leaves its subject directory: ${file}`);
  return resolved;
}

function findingCounts(findings: readonly unknown[] | undefined): FindingCounts | null {
  if (findings === undefined) return null;
  const counts = { total: findings.length, major: 0, minor: 0, other: 0 };
  for (const finding of findings) {
    const severity = finding !== null && typeof finding === "object" && "severity" in finding ? finding.severity : null;
    if (severity === "major" || severity === "minor") counts[severity]++;
    else counts.other++;
  }
  return counts;
}

async function snapshot(directory: string, file: string | null, seed: HiddenTruthSeed, verdicts: readonly Verdict[]): Promise<Snapshot> {
  const statuses = verdicts.map(({ id, tier, status, findings }) => ({ id, tier, status, finding_counts: findingCounts(findings) }));
  const empty: Snapshot = {
    path: file, artifact_error: null, truth_sha256: null, truth_issues: [], passed: false,
    validation_issues: [], structural_issues: [], metrics: null, verdicts: statuses,
  };
  if (file === null) return { ...empty, artifact_error: "No generated case was stored." };
  let candidate: unknown;
  try {
    candidate = await readJsonFile(containedFile(directory, file), "generated case");
  } catch (error) {
    return { ...empty, artifact_error: messageOf(error) };
  }
  const truthIssues = hiddenTruthIssues(candidate, seed).map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  const analysis = measureHumanRoutes(candidate);
  return {
    ...empty, ...analysis,
    truth_sha256: truthIssues.length === 0 ? hash(projectHiddenTruth(candidate)) : null,
    truth_issues: truthIssues,
    passed: truthIssues.length === 0 && analysis.validation_issues.length === 0 && !verdicts.some((verdict) => verdict.status === "fail" || verdict.status === "error"),
  };
}

function models(calls: readonly { model: string | null }[]): Array<string | null> {
  return [...new Set(calls.map((call) => call.model))].sort((a, b) => String(a).localeCompare(String(b)));
}

function bindings(result: Result, calls: readonly ModelCall[]): ArmSettings["generator_bindings"] {
  return Object.fromEntries([...new Set(calls.map((call) => call.binding))].sort().map((name) => [name, result.run.bindings[name] ?? null]));
}

function armSettings(result: Result, settings: ComparisonSettings): ArmSettings {
  const judges = result.verdicts.filter((verdict) => verdict.tier === "judge" && verdict.status !== "skipped");
  const ids = judges.map((verdict) => verdict.id).sort();
  const recordedRepair = result.run.attributes?.options.repair;
  const productionCalls = result.production?.calls ?? [];
  const judgeCalls = generationJudgeCalls(result);
  return {
    generator_models: models(productionCalls),
    generator_bindings: bindings(result, productionCalls),
    judge_models: models(judgeCalls),
    judge_bindings: bindings(result, judgeCalls),
    judge_ids: ids,
    judge_versions: Object.fromEntries(ids.map((id) => [id, result.run.judge_versions[id] ?? null])),
    repair_limit: typeof recordedRepair === "number" ? recordedRepair : settings.repair ?? null,
  };
}

async function readArm(input: GenerationComparisonInput, arm: ComparisonArmInput): Promise<GenerationComparisonArm> {
  const { result } = arm;
  const rounds = result.rounds ?? [];
  const firstFile = rounds[0]?.path ?? (result.subject.path === null ? null : STORED_BLUEPRINT);
  const firstVerdicts = rounds[0]?.verdicts ?? result.verdicts;
  const inputIssues: string[] = [];
  let expandedSeed = input.truthSeed;
  try {
    const rawBrief = await readJsonFile(path.join(arm.directory, STORED_BRIEF), "stored brief");
    if (input.brief.coreTruth) {
      const brief = ClueGraphBriefSchema.parse(rawBrief);
      if (!brief.hiddenTruth) inputIssues.push("Missing per-arm expanded truth lock.");
      else {
        expandedSeed = brief.hiddenTruth;
        inputIssues.push(...coreTruthIssues(expandedSeed, input.truthSeed).map((issue) => issue.path.join(".") + ": " + issue.message));
      }
      delete brief.hiddenTruth;
      if (canonicalJson(brief) !== canonicalJson(input.brief)) inputIssues.push("The stored brief differs from the comparison core brief.");
    } else if (canonicalJson(rawBrief) !== canonicalJson(input.brief)) inputIssues.push("The stored brief differs from the paired comparison's brief.");
  } catch (error) {
    inputIssues.push(messageOf(error));
  }
  const first = await snapshot(arm.directory, firstFile, expandedSeed, firstVerdicts);
  const final = result.subject.path === firstFile
    ? { ...first }
    : await snapshot(arm.directory, result.subject.path, expandedSeed, result.verdicts);
  if (result.run_error !== null) final.passed = false;
  if (input.brief.coreTruth && inputIssues.length) { first.passed = false; final.passed = false; }
  return {
    strategy: arm.strategy,
    directory: portable(path.relative(input.directory, arm.directory)),
    result_path: portable(path.relative(input.directory, path.join(arm.directory, "result.json"))),
    input_issues: inputIssues,
    settings: armSettings(result, input.settings ?? {}),
    first_pass: first, final,
    repairs_completed: Math.max(0, rounds.length - 1),
    run_error: result.run_error,
    cost: generationCost(result),
  };
}

function settingsIssues(arms: readonly GenerationComparisonArm[]): string[] {
  const issues = arms.flatMap((arm) => arm.input_issues.map((issue) => `${arm.strategy}: ${issue}`));
  const [left, ...others] = arms;
  for (const arm of arms) {
    if (arm.settings.generator_models.length === 0 || arm.settings.generator_models.includes(null)) issues.push(`${arm.strategy}: the generator model was not reported.`);
    if (arm.settings.repair_limit === null) issues.push(`${arm.strategy}: the repair limit was not recorded.`);
    for (const role of ["generator_bindings", "judge_bindings"] as const)
      if (Object.values(arm.settings[role]).includes(null)) issues.push(`${arm.strategy}: some ${role} configuration was not recorded.`);
  }
  for (const key of ["generator_models", "generator_bindings", "judge_models", "judge_bindings", "judge_ids", "judge_versions", "repair_limit"] as const)
    if (others.some((arm) => canonicalJson(left.settings[key]) !== canonicalJson(arm.settings[key]))) issues.push(`The arms differ in ${key}.`);
  return issues;
}

function snapshotIssues(arms: readonly GenerationComparisonArm[], stage: "first_pass" | "final"): string[] {
  return arms.flatMap((arm) => {
    const value = arm[stage];
    return [
      ...(value.artifact_error ? [`${arm.strategy}: ${value.artifact_error}`] : []),
      ...value.truth_issues.map((issue) => `${arm.strategy}: ${issue}`),
    ];
  });
}

function cell(value: unknown): string {
  return String(value).replaceAll("|", "\\|").replaceAll("\n", " ");
}

function costText(cost: GenerationCost): string {
  const { total } = cost;
  if (total.cost_usd !== null) return `$${total.cost_usd.toFixed(4)}`;
  const known = total.reported_cost_usd === null ? "No cost reported" : `$${total.reported_cost_usd.toFixed(4)} reported`;
  return `${known}; ${total.unreported_cost_attempts} attempt(s) unreported`;
}

function routeValue(arm: GenerationComparisonArm, key: "feasible_routes" | "no_confession_routes" | "cheapest_no_confession_turns" | "no_confession_turns_spare"): string {
  const metrics = arm.final.metrics;
  if (metrics === null || metrics[key] === null) return "Unavailable";
  return `${metrics[key]}${metrics.enumeration_at_limit ? " (enumeration at limit)" : ""}`;
}

function judgeFindings(snapshot: Snapshot): string {
  const selected = snapshot.verdicts.filter((verdict) => verdict.tier === "judge" && verdict.status !== "skipped");
  if (selected.length === 0) return "Not selected";
  const counts = selected.flatMap((verdict) => verdict.finding_counts ? [verdict.finding_counts] : []);
  const major = counts.reduce((sum, count) => sum + count.major, 0);
  const minor = counts.reduce((sum, count) => sum + count.minor, 0);
  const other = counts.reduce((sum, count) => sum + count.other, 0);
  return `${major} major / ${minor} minor / ${other} other${counts.length < selected.length ? "; some findings unreported" : ""}`;
}

function armNotes(arm: GenerationComparisonArm): string[] {
  const lines = [`## ${arm.strategy}`, "", `Result: [result.json](${arm.result_path})`, ""];
  for (const [label, value] of [["First pass", arm.first_pass], ["Final", arm.final]] as const) {
    if (value.path !== null) lines.push(`${label} case: [${cell(value.path)}](${portable(path.join(arm.directory, value.path))})`, "");
    const issues = [...value.validation_issues, ...value.truth_issues, ...(value.artifact_error ? [value.artifact_error] : [])];
    if (issues.length > 0) lines.push(`### ${label} findings`, "", ...issues.map((issue) => `- ${cell(issue)}`), "");
  }
  if (arm.run_error) lines.push(`Run error at ${cell(arm.run_error.stage)}: ${cell(arm.run_error.message)}`, "");
  const metrics = arm.final.metrics;
  if (metrics === null) return lines;
  lines.push("### Final evidence routes", "", "| Route | Required clue IDs | Turns | Needs confession |", "|---|---|---:|---|");
  metrics.routes.forEach((route, index) => lines.push(`| ${index + 1} | ${cell(route.clues.join(", "))} | ${route.turns ?? "Does not fit"} | ${route.confession ? "Yes" : "No"} |`));
  lines.push("", `Shared leaves on feasible routes without confession: ${metrics.common_no_confession_leaves.map(cell).join(", ") || "none"}. These are rule leaves; prerequisites may impose further bottlenecks.`, "");
  return lines;
}

/** A reviewable report with no claim that graph feasibility measures human success. */
export function renderGenerationComparison(report: GenerationComparison): string {
  const rows: Array<[string, (arm: GenerationComparisonArm) => unknown]> = [
    ...(report.truth_mode === "creative-expansion" ? [["Expanded truth SHA-256", (arm: GenerationComparisonArm) => arm.final.truth_sha256 ?? "Unavailable"], ["Cast size", (arm: GenerationComparisonArm) => { const s = arm.final.metrics?.size_measurements; return s ? 1 + s.suspects + s.witnesses : "Unavailable"; }]] as Array<[string, (arm: GenerationComparisonArm) => unknown]> : []),
    ["First pass passed", (arm) => arm.first_pass.passed],
    ["Final passed", (arm) => arm.final.passed],
    ["First-pass judge findings", (arm) => judgeFindings(arm.first_pass)],
    ["Final judge findings", (arm) => judgeFindings(arm.final)],
    ["Generator models", (arm) => arm.settings.generator_models.join(", ") || "Unreported"],
    ["Repair limit / completed", (arm) => `${arm.settings.repair_limit ?? "Unknown"} / ${arm.repairs_completed}`],
    ["Feasible evidence routes", (arm) => routeValue(arm, "feasible_routes")],
    ["Routes without confession", (arm) => routeValue(arm, "no_confession_routes")],
    ["Cheapest route without confession (turns)", (arm) => routeValue(arm, "cheapest_no_confession_turns")],
    ["Turns spare on that route", (arm) => routeValue(arm, "no_confession_turns_spare")],
    ["Production / judge calls", (arm) => `${arm.cost.production.calls} / ${arm.cost.judging.calls}`],
    ["Total attempts / retries", (arm) => `${arm.cost.total.attempts} / ${arm.cost.total.retries}`],
    ["Actual cost (USD)", (arm) => costText(arm.cost)],
    ["Reported input / output tokens", (arm) => arm.cost.total.tokens ? `${arm.cost.total.tokens.input} / ${arm.cost.total.tokens.output}` : "Unreported"],
    ["Attempts without token reports", (arm) => arm.cost.total.unreported_token_attempts],
    ["Elapsed milliseconds", (arm) => arm.cost.elapsed_ms ?? "Unreported"],
    ["Final judges", (arm) => arm.final.verdicts.filter((verdict) => verdict.tier === "judge").map((verdict) => `${verdict.id}: ${verdict.status}`).join("; ") || "Not selected"],
  ];
  const lines = [
    "# Generation comparison", "",
    `Final comparison: **${report.comparable ? "comparable" : "not comparable"}**. First-pass comparison: **${report.first_pass_comparable ? "comparable" : "not comparable"}**.`, "",
    `${report.truth_mode === "creative-expansion" ? "Shared core" : "Frozen truth"} SHA-256: \`${report.truth_sha256}\`.`, "",
    (report.truth_mode === "creative-expansion" ? "All arms receive the same core and may expand the cast, places and events independently. Each expanded truth is frozen within its arm; this compares complete creative workflows, not identical mysteries." : "All arms are checked against the same hidden truth, identity roster and brief.") + " The detective remains human. Routes are minimal evidence sets costed by the game's existing movement, search and conversation rules; they are not play transcripts, independent paths, measured human success rates or a judgement of prose.", "",
    "The same repair ceiling gives all methods the same number of repair opportunities. It does not give them equal computation: all team, repair and judge calls are counted. Missing usage remains unknown. More routes alone do not establish a better mystery; read the clue graph and independent judges alongside the counts.", "",
    `| Metric | ${report.arms.map((arm) => arm.strategy).join(" | ")} |`,
    `|---|${report.arms.map(() => "---").join("|")}|`,
    ...rows.map(([label, value]) => `| ${label} | ${report.arms.map((arm) => cell(value(arm))).join(" | ")} |`), "",
  ];
  for (const [label, issues] of [["Final comparison limitations", report.comparability_issues], ["First-pass comparison limitations", report.first_pass_comparability_issues]] as const)
    if (issues.length > 0) lines.push(`## ${label}`, "", ...issues.map((issue) => `- ${cell(issue)}`), "");
  for (const arm of report.arms) lines.push(...armNotes(arm));
  return `${lines.join("\n")}\n`;
}

/** Reads generated artifacts and writes the paired report; never alters a case. */
export async function writeGenerationComparison(input: GenerationComparisonInput): Promise<GenerationComparison> {
  const strategies = new Set(input.arms.map((arm) => arm.strategy));
  const legacyPair = strategies.size === 2 && strategies.has("single-agent") && strategies.has("multi-agent");
  const fullComparison = strategies.size === GENERATION_STRATEGIES.length && GENERATION_STRATEGIES.every((strategy) => strategies.has(strategy));
  if (strategies.size !== input.arms.length || (!legacyPair && !fullComparison))
    throw new InputError("A generation comparison needs one single-agent arm and one multi-agent arm, with an optional multi-agent-sequential arm.");
  const arms = await Promise.all([...input.arms].sort((a, b) => GENERATION_STRATEGIES.indexOf(a.strategy) - GENERATION_STRATEGIES.indexOf(b.strategy)).map((arm) => readArm(input, arm)));
  const settings = settingsIssues(arms);
  const finalIssues = [...settings, ...snapshotIssues(arms, "final")];
  const firstIssues = [...settings, ...snapshotIssues(arms, "first_pass")];
  const report: GenerationComparison = {
    schema_version: "mystery-generation-comparison/1",
    ...(input.brief.coreTruth ? { truth_mode: "creative-expansion" as const } : {}),
    truth_sha256: hash(input.truthSeed), truth_seed: input.truthSeed, brief_sha256: hash(input.brief),
    settings: input.settings ?? {},
    comparable: finalIssues.length === 0, comparability_issues: finalIssues,
    first_pass_comparable: firstIssues.length === 0, first_pass_comparability_issues: firstIssues,
    arms, artifacts: { json: "comparison.json", markdown: "comparison.md" },
  };
  await fs.mkdir(input.directory, { recursive: true });
  await fs.writeFile(path.join(input.directory, report.artifacts.json), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  await fs.writeFile(path.join(input.directory, report.artifacts.markdown), renderGenerationComparison(report), "utf8");
  return report;
}
