/**
 * Judging a turn: the registry's checks and judges for a `turn` subject,
 * run over a captured turn.
 *
 * - `flesch` is a check: code, no model.
 * - `age_appropriate_turn` is a judge whose prompt is built from the age profile
 *   the narrator was prompted with, so narrator and judge share one source of
 *   truth per age.
 * - the `gm_*` judges are the game-master adherence judges shared with the game
 *   harness: the same briefs and the same schemas, pointed at one turn. The
 *   case's history is context the judge reads but never reports against, and
 *   the action under test is the one judged turn, so a failure found in play
 *   can be frozen into a case and judged by the same standard.
 *
 * Each model judge is one call through the core's model runner, so a case
 * running all five costs five calls per narrator. They are opt-in per case, or
 * per run with `--judges`.
 *
 * A game-master judge whose entry says so (`turnCase: "system_prompt"`) is sent
 * the case at the end of its system prompt, under `## Case`, and only its id,
 * context and subject in the user message. A case folder plays one case, so
 * every call of one judge in a run shares one system prompt, which the model
 * CLI caches. `judge game` lays the same judges out the other way round, the
 * case and the game shared by all five (`core/judge-prompt-shared.ts`): here
 * each judge passes its own answer schema to the CLI, which is cached before
 * the system prompt, so no two judges of a turn could share a prefix.
 *
 * To fill that cache once instead of four times at once, a run's first call
 * with a system prompt goes alone until it has filled the cache: until the
 * model starts answering, or the call ends, passed or failed (`WarmFirst`).
 * Calls with other system prompts are not held, and nor is one the memo
 * answers.
 */

import fs from "node:fs/promises";
import path from "node:path";

import type { ResolvedBinding } from "../../core/config.ts";
import { loadCheck, loadJudge } from "../../core/judge-loader.ts";
import type { JudgeDefinition } from "../../core/judge-loader.ts";
import { validateJudgeOutput, validateTurnAgeAnswer } from "../../core/judge-output.ts";
import {
  answerJsonSchema,
  composeJudgeSystemPrompt,
  composeJudgeUserMessage,
  composeTurnAgeSystemPrompt,
  TURN_AGE_ANSWER_SCHEMA,
} from "../../core/judge-prompt.ts";
import { getEntry, getJudgeEntry } from "../../core/registry.ts";
import type { JudgeEntry } from "../../core/registry.ts";
import type { Verdict } from "../../core/result.ts";
import { UsageLimitError } from "../../core/errors.ts";
import { promptSha256, runModel } from "../../core/runner.ts";
import type { CallMemo, ModelCallRequest, ModelCallResult } from "../../core/runner.ts";
import { judgedCase, resolveVerdict } from "../../judges/index.ts";
import { openingClues } from "../../../packages/game-engine/src/clue-graph/play.ts";
import { projectInteractionSubject } from "../../judges/subject.ts";
import { readCaseWorld, type BlueprintLike, type JudgeOptions } from "./case.ts";
import { parseFencedJson } from "./model-json.ts";
import { tellsTheTruth } from "../../lib/game-events.ts";
import { resolveRoleName } from "./roles.ts";
import type { StoredTurn } from "./turn.ts";
import type { WarmFirst } from "../../core/warm-first.ts";

export interface TurnJudging {
  /** The repo root, which a relative blueprint path is against. */
  root: string;
  /** The binding every model judge calls; null when no judge is a model judge. */
  binding: ResolvedBinding | null;
  logDir: string;
  /** The options each judge reads, by id. */
  options?: Record<string, JudgeOptions | undefined>;
  /** Finished judge calls to answer from (`CallMemo` in `core/runner.ts`). */
  memo?: CallMemo;
  /** The run's warm-first gate, shared by every turn it judges; without one, no call waits. */
  warm?: WarmFirst;
}

function failed(entry: Pick<JudgeEntry, "id">, reason: string, extra: Partial<Verdict> = {}): Verdict {
  return { id: entry.id, tier: "judge", status: "error", reason, ...extra };
}

async function loadBlueprint(turn: StoredTurn, options: JudgeOptions, root: string): Promise<BlueprintLike> {
  const blueprintPath = options.blueprintPath ?? turn.blueprint_path;
  if (!blueprintPath) {
    throw new Error(
      "no blueprint_path on the turn: these judges grade against the blueprint, so pass " +
        "judgeConfig.blueprintPath or replay the case again",
    );
  }
  const file = path.resolve(root, blueprintPath);
  return readCaseWorld(JSON.parse(await fs.readFile(file, "utf8")), file);
}

/** The heading of the case section a game-master judge's system prompt ends with. */
export const CASE_HEADING = "## Case";

/** Whether `judge turn` sends this judge the case in its system prompt. */
function caseInSystemPrompt(entry: JudgeEntry): boolean {
  return entry.turnCase === "system_prompt";
}

/**
 * The judge's system prompt for a turn on this case: its composed prompt,
 * then, for a judge whose entry says so, the case as compact JSON, the same
 * bytes `judge game` sends as `blueprint`. Exported for tests.
 */
export function buildJudgeSystemPrompt(definition: JudgeDefinition, blueprint: BlueprintLike): string {
  const composed = composeJudgeSystemPrompt(definition, null);
  if (!caseInSystemPrompt(definition.entry)) return composed;
  return `${composed}\n\n---\n\n${CASE_HEADING}\n\n\`blueprint\`, the case:\n\n\`\`\`json\n${JSON.stringify(judgedCase(blueprint))}\n\`\`\`\n`;
}

/**
 * The judge's user message for one turn: its id, no context and the subject,
 * with the case beside them unless the system prompt holds it. Exported for
 * tests and for anyone wanting to see exactly what a judge is handed.
 */
export function buildJudgeUserMessage(judgeId: string, turn: StoredTurn, blueprint: BlueprintLike): string {
  const actionType = turn.action?.type ?? null;
  // Label the judged turn with the role the model actually ran as, resolved
  // through the harness's own action map. If an action has no local mapping (or
  // its resolver needs a field this capture lacks), fall back to the action
  // type: a slightly coarser label is better than failing the judge.
  let roleName: string | null = actionType === "accuse" ? narratedRole(turn) : null;
  try {
    roleName ??=
      resolveRoleName(actionType as string, turn.given ?? {}, turn.action ?? {}, blueprint, turn.given?.history) ??
      actionType;
  } catch {
    roleName = actionType;
  }
  const subject = projectInteractionSubject(turn, { roleName, isAccusationPhase: isClosingScene(turn, roleName), initialClues: openingClues(blueprint.clue_graph) });
  const parts = caseInSystemPrompt(getJudgeEntry(judgeId)) ? { subject } : { blueprint: judgedCase(blueprint), subject };
  return composeJudgeUserMessage(judgeId, null, parts);
}

/**
 * The role an accusation's narration was worded in, as the turn saved it: a
 * clue-graph accusation line is the judge's (`graph_judge`), or ends in the
 * closing scene (`graph_ending`), and the judge reads the wording.
 * A CLI narrator's raw output names it; a played turn's saved event does.
 */
function narratedRole(turn: StoredTurn): string | null {
  const raw = turn.response?.raw as { role?: unknown; events?: Array<{ payload?: { role?: unknown } }> } | null | undefined;
  const role = Array.isArray(raw?.events) ? raw.events[0]?.payload?.role : raw?.role;
  return typeof role === "string" ? role : null;
}

/**
 * Whether the turn tells the truth: a won closing scene, or a question after
 * a win (`tellsTheTruth`). A played turn's raw answer names the event it saved
 * first; a turn replayed on a model CLI holds the line's result; a turn taken
 * from a stored game names its event as its action and keeps its result.
 */
function isClosingScene(turn: StoredTurn, roleName: string | null): boolean {
  if (roleName === "graph_case_question") return true;
  const raw = turn.response?.raw as { events?: Array<{ event_type?: unknown; payload?: { judge_result?: unknown } }>; judge_result?: unknown } | null | undefined;
  if (raw?.judge_result === "win") return true;
  const event = Array.isArray(raw?.events) ? raw.events[0] : undefined;
  const eventType = event ? event.event_type : turn.response?.action;
  return typeof eventType === "string" && tellsTheTruth(eventType, event ? event.payload?.judge_result : raw?.judge_result);
}

function narrationOf(turn: StoredTurn): string {
  return turn.response?.narration_text ?? "";
}

/**
 * One judge call through the runner, held behind the run's first call with the
 * same system prompt. A call the memo holds is answered at once and warms
 * nothing, so it neither waits nor makes others wait (one whose kept answer no
 * longer parses is made again, unheld).
 */
function callJudge<T>(id: string, request: ModelCallRequest<T>, judging: TurnJudging): Promise<ModelCallResult<T>> {
  if (!judging.warm || judging.memo?.recall(promptSha256(request.systemPrompt, request.userMessage))) return runModel(request);
  return judging.warm.run(id, request.systemPrompt, (warmed) => runModel({ ...request, onAnswering: warmed }));
}

async function runAdherenceJudge(entry: JudgeEntry, turn: StoredTurn, judging: TurnJudging): Promise<Verdict> {
  const options = judging.options?.[entry.id] ?? {};
  if (narrationOf(turn).trim().length === 0) return failed(entry, "response has no narration text to judge");
  if (!judging.binding) throw new Error(`no judge binding for ${entry.id}`);
  const definition = await loadJudge(entry);
  const blueprint = await loadBlueprint(turn, options, judging.root);

  const result = await callJudge(entry.id, {
    binding: judging.binding,
    step: `judge-${entry.id}`,
    systemPrompt: buildJudgeSystemPrompt(definition, blueprint),
    userMessage: buildJudgeUserMessage(entry.id, turn, blueprint),
    logDir: judging.logDir,
    memo: judging.memo,
    answerSchema: answerJsonSchema(definition) ?? undefined,
    // Validated inside the retry loop: a judge that replies with prose instead
    // of its JSON object is a real, retriable model failure, not a dead run.
    parse: (answer) => {
      const shape = validateJudgeOutput(parseFencedJson(answer), definition.schema);
      if (!shape.ok) throw new Error(shape.message);
      return shape.data as Record<string, unknown>;
    },
  }, judging);
  if (!result.ok) return failed(entry, result.error, { call: result.call });

  const answer = result.value;
  const verdict = resolveVerdict(answer);
  return {
    id: entry.id,
    tier: "judge",
    status: verdict.status,
    findings: Array.isArray(answer.findings) ? answer.findings : [],
    details: {
      // The headline number: major findings. 0 is a clean turn; lower is better.
      score: verdict.major_count,
      major_count: verdict.major_count,
      minor_count: verdict.minor_count,
      model_verdict: verdict.model_verdict,
      // Surfaced rather than resolved silently: a judge that lists a major
      // finding and then says "pass" is contradicting its own evidence, and
      // that is worth seeing when iterating on a brief.
      verdict_disagreement: verdict.verdict_disagreement,
      reasoning: answer.reasoning ?? "",
    },
    call: result.call,
    answer,
  };
}

async function runAgeJudge(entry: JudgeEntry, turn: StoredTurn, judging: TurnJudging): Promise<Verdict> {
  const options = judging.options?.[entry.id] ?? {};
  const readingAge = options.readingAge ?? turn.reading_age;
  if (typeof readingAge !== "number" || !Number.isFinite(readingAge)) {
    return failed(entry, "no reading_age on the turn or in its judge options");
  }
  const narration = narrationOf(turn);
  if (narration.trim().length === 0) {
    return failed(entry, "response has no narration text to judge", { details: { reading_age: readingAge } });
  }
  if (!judging.binding) throw new Error(`no judge binding for ${entry.id}`);

  const userMessage = JSON.stringify({
    reading_age: readingAge,
    action: { type: turn.action?.type ?? null, player_input: turn.action?.player_input ?? null },
    narration,
    narration_parts: (turn.response.narration_parts ?? []).map((part) => ({
      speaker: part?.speaker?.kind ?? null,
      text: part?.text ?? "",
    })),
  });
  const result = await callJudge(entry.id, {
    binding: judging.binding,
    step: `judge-${entry.id}`,
    systemPrompt: composeTurnAgeSystemPrompt(readingAge),
    userMessage,
    logDir: judging.logDir,
    memo: judging.memo,
    answerSchema: TURN_AGE_ANSWER_SCHEMA,
    parse: (answer) => validateTurnAgeAnswer(parseFencedJson(answer)),
  }, judging);
  if (!result.ok) return failed(entry, result.error, { call: result.call, details: { reading_age: readingAge } });

  const answer = result.value;
  return {
    id: entry.id,
    tier: "judge",
    status: answer.verdict as "pass" | "fail",
    findings: answer.findings as unknown[],
    details: {
      score: answer.estimated_reading_age,
      reading_age: readingAge,
      estimated_reading_age: answer.estimated_reading_age,
      reasoning: answer.reasoning,
    },
    call: result.call,
    answer,
  };
}

async function judgeOne(id: string, turn: StoredTurn, judging: TurnJudging): Promise<Verdict> {
  const entry = getEntry(id);
  try {
    if (entry.type === "check") {
      const run = (await loadCheck(id)) as (turn: StoredTurn, options: JudgeOptions) => Verdict;
      return run(turn, judging.options?.[id] ?? {});
    }
    return entry.prompt.kind === "built"
      ? await runAgeJudge(entry, turn, judging)
      : await runAdherenceJudge(entry, turn, judging);
  } catch (error) {
    if (error instanceof UsageLimitError) throw error;
    // One judge that throws is an error verdict and leaves the others alone.
    const reason = error instanceof Error ? error.message : String(error);
    return entry.type === "check"
      ? { id, tier: "mechanical", status: "error", reason }
      : failed(entry, reason);
  }
}

/**
 * Runs the named checks and judges over a turn, returning their verdicts in
 * the order named. They are independent (each reads the same frozen turn), so
 * they run concurrently.
 */
export function judgeTurn(ids: readonly string[], turn: StoredTurn, judging: TurnJudging): Promise<Verdict[]> {
  return Promise.all(ids.map((id) => judgeOne(id, turn, judging)));
}
