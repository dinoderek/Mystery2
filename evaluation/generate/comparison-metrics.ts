/** Deterministic evidence routes and the actual calls spent producing a case. */
import { ZodError } from "zod";

import { culpritRoutes, MAX_ROUTES, measureCase } from "../../packages/shared/src/clue-graph-story.ts";
import type { CulpritRoute } from "../../packages/shared/src/clue-graph-story.ts";
import { validateClueGraph } from "../../packages/shared/src/clue-graph-validator.ts";
import type { ClueGraphCase } from "../../packages/shared/src/clue-graph-schema.ts";
import type { SizeCount } from "../../packages/shared/src/clue-graph-sizes.ts";
import { sumTokens } from "../core/result.ts";
import type { ModelCall, Result, Tokens } from "../core/result.ts";

export interface HumanRouteMetrics {
  time_budget: number;
  /** Minimal evidence sets, not distinct action sequences or measured human success. */
  routes: CulpritRoute[];
  enumeration_limit: number;
  /** At the limit, completeness is unknown; the count must not be called exhaustive. */
  enumeration_at_limit: boolean;
  feasible_routes: number;
  no_confession_routes: number;
  cheapest_turns: number | null;
  cheapest_no_confession_turns: number | null;
  no_confession_turns_spare: number | null;
  /** Shared rule leaves only; prerequisites may impose further bottlenecks. */
  common_no_confession_leaves: string[];
  size_measurements: Record<SizeCount, number>;
}

export interface HumanRouteAnalysis {
  validation_issues: string[];
  structural_issues: string[];
  metrics: HumanRouteMetrics | null;
}

function issuesOf(error: unknown): string[] {
  if (!(error instanceof ZodError)) throw error;
  return error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`);
}

function minimum(values: number[]): number | null {
  return values.length === 0 ? null : Math.min(...values);
}

function routeMetrics(graph: ClueGraphCase): HumanRouteMetrics {
  const routes = culpritRoutes(graph);
  const feasible = routes.filter((route) => route.turns !== null);
  const plain = feasible.filter((route) => !route.confession);
  const cheapestPlain = minimum(plain.map((route) => route.turns!));
  return {
    time_budget: graph.metadata.time_budget,
    routes,
    enumeration_limit: MAX_ROUTES,
    enumeration_at_limit: routes.length === MAX_ROUTES,
    feasible_routes: feasible.length,
    no_confession_routes: plain.length,
    cheapest_turns: minimum(feasible.map((route) => route.turns!)),
    cheapest_no_confession_turns: cheapestPlain,
    no_confession_turns_spare: cheapestPlain === null ? null : graph.metadata.time_budget - cheapestPlain,
    common_no_confession_leaves: (plain[0]?.clues ?? []).filter((id) => plain.every((route) => route.clues.includes(id))).sort(),
    size_measurements: measureCase(graph, routes),
  };
}

/**
 * Uses the validator's own route search, including movement and last-turn
 * greetings. A failed story can still be measured, but unsafe references,
 * cycles and mechanically unreachable cases never enter the route enumerator.
 */
export function measureHumanRoutes(candidate: unknown): HumanRouteAnalysis {
  let graph: ClueGraphCase;
  let validationIssues: string[] = [];
  try {
    graph = validateClueGraph(candidate);
  } catch (error) {
    validationIssues = issuesOf(error);
    try {
      graph = validateClueGraph(candidate, { story: false });
    } catch (structuralError) {
      return { validation_issues: validationIssues, structural_issues: issuesOf(structuralError), metrics: null };
    }
  }
  return { validation_issues: validationIssues, structural_issues: [], metrics: routeMetrics(graph) };
}

export interface CallUsage {
  calls: number;
  attempts: number;
  retries: number;
  /** Sum of reported values only; zero for no calls, null for calls with no reports. */
  reported_cost_usd: number | null;
  /** Full cost is unknown if even one attempt did not report its cost. */
  cost_usd: number | null;
  unreported_cost_attempts: number;
  tokens: Tokens | null;
  unreported_token_attempts: number;
  /** Summed call time, not elapsed time when calls ran in parallel. */
  call_duration_ms: number;
}

export interface GenerationCost {
  production: CallUsage;
  judging: CallUsage;
  total: CallUsage;
  elapsed_ms: number | null;
}

export function callUsage(calls: readonly ModelCall[]): CallUsage {
  const attempts = calls.flatMap((call) => call.attempts);
  const reported = calls.map((call) => call.cost_usd).filter((cost): cost is number => cost !== null);
  const missing = attempts.filter((attempt) => attempt.cost_usd === null).length;
  const reportedCost = calls.length === 0 ? 0 : reported.length === 0 ? null : reported.reduce((sum, cost) => sum + cost, 0);
  return {
    calls: calls.length,
    attempts: attempts.length,
    retries: attempts.length - calls.length,
    reported_cost_usd: reportedCost,
    cost_usd: missing === 0 ? reportedCost : null,
    unreported_cost_attempts: missing,
    tokens: sumTokens(calls.map((call) => call.tokens)),
    unreported_token_attempts: attempts.filter((attempt) => attempt.tokens === null).length,
    call_duration_ms: calls.reduce((sum, call) => sum + call.duration_ms, 0),
  };
}

/** Each round's independent judges, without counting the final verdicts twice. */
export function generationJudgeCalls(result: Result): ModelCall[] {
  const rounds = result.rounds ?? [];
  const verdicts = rounds.length > 0 ? rounds.flatMap((round) => round.verdicts) : result.verdicts;
  return verdicts.flatMap((verdict) => verdict.call ? [verdict.call] : []);
}

/**
 * Production is authoritative for all role calls, repairs and failed attempts.
 * Round.call/calls describe those same calls and are deliberately not added.
 */
export function generationCost(result: Result): GenerationCost {
  const production = result.production?.calls ?? [];
  const judging = generationJudgeCalls(result);
  return {
    production: callUsage(production),
    judging: callUsage(judging),
    total: callUsage([...production, ...judging]),
    elapsed_ms: result.timing?.total_ms ?? null,
  };
}
