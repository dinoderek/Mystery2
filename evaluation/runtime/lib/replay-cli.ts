/**
 * Replays one case through a narrator binding: no server, no database.
 *
 * It rebuilds the real runtime prompt and context for the case's one action
 * from the fixed `given` state and explicit history (`prompt-build.ts`, which
 * shares the server handlers' assembly) and sends it through the core's model
 * runner. The input is fully specified by the case, not accumulated over
 * turns, so every model receives byte-identical input and the outputs compare
 * directly.
 *
 * A clue-graph accusation line is chained as the game chains it
 * (`resolve-accuse.ts`): the judge answers, the engine checks and settles its
 * answer (`judgeLineParser`, which the game shares), and a ruling that ends the
 * case is followed by the closing scene. Every call goes through the binding.
 * The case's history is read as saved: an earlier line's ruling is never asked
 * for again.
 */

import { runModel } from "../../core/runner.ts";
import { judgeLineParser, type JudgedLine } from "../../../packages/game-engine/src/clue-graph/accusation.ts";
import type { AIContext } from "../../../packages/game-engine/src/ai-context.ts";
import { notebookLine } from "../../../packages/game-engine/src/clue-graph/notebook-view.ts";
import { ridersOf } from "../../../packages/game-engine/src/clue-graph/play.ts";
import { roleOutputJsonSchema, parseRoleOutput, parseGraphEndingOutput, type GraphTalkOutput } from "../../../packages/game-engine/src/ai-contracts.ts";
import type { ResolvedBinding } from "../../core/config.ts";
import type { ModelCall } from "../../core/result.ts";
import type {
  NarrationRoleInput,
  TemplateRoleInput,
} from "../../../packages/game-engine/src/role-request.ts";
import type { BlueprintLike, TurnCase } from "./case.ts";
import { buildNarrationMessages, buildNarrationPrompt, buildRoleRequest } from "./prompt-build.ts";
import { getAction, normalizeHistory } from "./roles.ts";
import { makeResponse } from "./transcript.ts";
import type { TurnResponse } from "./transcript.ts";

/** Narration roles reply with prose rather than a role-output JSON contract. */
const NARRATION_ROLES = new Set(["intro", "ambience"]);

/** Where a replay failed: `replay` is the game server failing the case, the others a narrator binding. */
export type ReplayStage = "parser" | "transport" | "replay";

export class NarratorReplayError extends Error {
  readonly calls: ModelCall[];
  readonly stage: ReplayStage;
  constructor(message: string, calls: ModelCall[], stage: ReplayStage, options?: ErrorOptions) {
    super(message, options);
    this.calls = calls;
    this.stage = stage;
  }
}

function failedCall(message: string, calls: ModelCall[]): never {
  const outcome = calls.at(-1)?.attempts.at(-1)?.outcome;
  throw new NarratorReplayError(message, calls, outcome === "invalid" || outcome === "not_json" ? "parser" : "transport");
}

/** What a narrator source hands back for one case. */
export interface Collected {
  response: TurnResponse;
  /** The model behind the narration, as the stored turn records it. */
  model: string;
  /** The narrator's calls through the runner, in order; none when the harness made none. */
  calls: ModelCall[];
}

export interface CliReplayRequest {
  testCase: TurnCase;
  blueprint: BlueprintLike;
  binding: ResolvedBinding;
  logDir: string;
}

/** The role input for the case's action, at the age the case is narrated at. */
function caseRoleInput(testCase: TurnCase, blueprint: BlueprintLike, history: ReturnType<typeof normalizeHistory>) {
  const roleInput = getAction(testCase.action.type).roleInput(testCase.given, testCase.action, blueprint, history);
  return { ...roleInput, reading_age: testCase.reading_age };
}

/** What the provider sends for each shape of role (see `OpenRouterProvider.generateNarration` and `generateRoleOutput`). */
async function composeRequest(testCase: TurnCase, blueprint: BlueprintLike) {
  const history = normalizeHistory(testCase.given.history);
  const roleInput = caseRoleInput(testCase, blueprint, history);
  if (NARRATION_ROLES.has(roleInput.role)) {
    const prompt = buildNarrationPrompt(roleInput as unknown as NarrationRoleInput);
    return { request: { ...buildNarrationMessages(prompt), prompt, context: null, role: null }, narration: true } as const;
  }
  return { request: await buildRoleRequest(roleInput as unknown as TemplateRoleInput), narration: false } as const;
}

export function modelLabel(binding: ResolvedBinding): string {
  return `${binding.name}${binding.model ? `:${binding.model}` : ""}`;
}

/**
 * Give CLI judges the case's notebook lines and automatic reveals. The reply's
 * reported IDs are still graded separately, including inadmissible ones.
 */
function replayNotebook(
  graph: BlueprintLike["clue_graph"],
  context: unknown,
  output: Record<string, unknown>,
): Array<{ id: string; line: string }> {
  if (output.input_understood !== true) return [];
  const { graph_talk_context: talk, graph_search_context: search } = (context ?? {}) as AIContext;
  if (talk) {
    const { opened, answered } = output as unknown as GraphTalkOutput;
    const { state } = talk;
    const reported = new Set([...opened.map(({ id }) => id), ...answered]);
    const secrets = state.secrets.filter(({ id }) => reported.has(id)).flatMap((secret) => [...secret.brings_out, secret]);
    const offered = [...secrets, ...state.answers_if_asked.filter(({ id }) => reported.has(id)), ...state.shows_when.filter(({ id }) => reported.has(id))];
    const ids = [...state.says_first, ...offered].map((entry) => entry.id);
    const revealed = new Set(ids.flatMap((id) => [id, ...ridersOf(graph, id)]));
    return [...revealed].map((id) => ({ id, line: notebookLine(graph, id) }));
  }
  const id = output.revealed_clue_id;
  if (!search || typeof id !== "string") return [];
  const outcome = search.outcome;
  const offered = outcome.kind === "known" ? outcome.finds?.id === id : outcome.candidates.some((entry) => entry.clue.id === id);
  return offered ? [{ id, line: notebookLine(graph, id) }] : [];
}

export async function replayThroughNarrator(replay: CliReplayRequest): Promise<Collected> {
  const { testCase, blueprint, binding, logDir } = replay;
  // An accusation with reasoning is a line the judge answers; without, it opens the scene.
  if (testCase.action.type === "accuse" && testCase.action.player_reasoning?.trim()) return replayGraphAccusation(replay);
  const action = getAction(testCase.action.type);
  const { request, narration } = await composeRequest(testCase, blueprint);

  const result = await runModel({
    binding,
    step: `narrate-${testCase.id}-${testCase.action.type}`,
    systemPrompt: request.system,
    userMessage: request.user,
    logDir,
    env: { EVAL_OUTPUT_FORMAT: narration ? "text" : "json" },
    answerSchema: narration ? undefined : roleOutputJsonSchema(request.role!),
    // Prose is not JSON, so a narration role is read as text when the wrapper
    // prints it bare; a wrapper that prints an envelope names where the text is.
    output: narration && binding.extract_path === null ? "text" : "json",
    // Validated inside the retry loop: prose where JSON was asked for is a retriable failure.
    parse: narration ? (answer) => {
      if (!answer.trim()) throw new Error("Narrator returned empty prose");
      return { narration: answer.trim() };
    } : (answer) => {
      const value = JSON.parse(answer);
      // The live greeting always counts as understood, before its normal parser.
      const greeting = request.role === "graph_talk" && testCase.action.type === "talk";
      return parseRoleOutput(request.role!, greeting && typeof value === "object" && value !== null ? { ...value, input_understood: true } : value);
    },
  });
  if (!result.ok) failedCall(`narrator ${testCase.action.type} failed: ${result.error}`, [result.call]);

  // Narration roles reply with prose; role-output roles reply with JSON whose
  // `narration` field carries the text.
  const roleOutput = result.value as Record<string, unknown>;
  const text = typeof roleOutput.narration === "string" ? roleOutput.narration : "";
  const speaker = action.speaker(testCase.given, testCase.action, blueprint);
  const notebook = replayNotebook(blueprint.clue_graph, request.context, roleOutput);

  const response = makeResponse({
    action: testCase.action.type,
    request: { ...testCase.action },
    parts: text ? [{ text, speaker }] : [],
    prompt: request.prompt,
    raw: notebook.length > 0 ? { ...roleOutput, notebook } : roleOutput,
    outputRole: request.role ?? undefined,
  });
  return { response, model: modelLabel(binding), calls: [result.call] };
}

/**
 * The judge's answer, as the engine settles it, and the closing scene when its
 * ruling ends the case. An answer the game would refuse (an accused the case
 * does not hold, a ruling of proven the case does not bear out, no ruling at
 * the turn cap) fails its parser, inside the runner's retry loop. `raw` holds
 * what the game saves of the turn: the role that narrated last, the settled
 * line and the result.
 */
async function replayGraphAccusation({ testCase, blueprint, binding, logDir }: CliReplayRequest): Promise<Collected> {
  const graph = blueprint.clue_graph;
  const action = getAction("accuse");
  const history = normalizeHistory(testCase.given.history);
  const roleInput = caseRoleInput(testCase, blueprint, history);
  if (roleInput.role !== "graph_judge") throw new Error(`a clue-graph accusation case needs player_reasoning, not the ${roleInput.role} scene`);
  const judge = await buildRoleRequest(roleInput as unknown as TemplateRoleInput);
  const parse = judgeLineParser(graph, history);
  const answered = await runModel({
    binding,
    step: `narrate-${testCase.id}-accuse-judge`,
    systemPrompt: judge.system,
    userMessage: judge.user,
    logDir,
    output: "json",
    answerSchema: roleOutputJsonSchema("graph_judge"),
    parse: (answer) => parse(JSON.parse(answer)) as unknown as Record<string, unknown>,
  });
  if (!answered.ok) failedCall(`narrator accuse judge failed: ${answered.error}`, [answered.call]);
  const judged = answered.value as unknown as JudgedLine;
  const speaker = action.speaker(testCase.given, testCase.action, blueprint);
  const parts = [{ text: judged.output.narration, speaker }];
  const calls = [answered.call];
  let prompt = judge.prompt;

  if (judged.result) {
    const ending = await buildRoleRequest({
      ...(roleInput as unknown as Extract<TemplateRoleInput, { role: "graph_judge" }>),
      role: "graph_ending",
      outcome: judged.result,
      cited: judged.saved.cited,
    } as TemplateRoleInput);
    const closed = await runModel({
      binding,
      step: `narrate-${testCase.id}-accuse-ending`,
      systemPrompt: ending.system,
      userMessage: ending.user,
      logDir,
      output: "json",
      answerSchema: roleOutputJsonSchema("graph_ending"),
      parse: (answer) => parseGraphEndingOutput(JSON.parse(answer)) as unknown as Record<string, unknown>,
    });
    if (!closed.ok) failedCall(`narrator accuse ending failed: ${closed.error}`, [...calls, closed.call]);
    calls.push(closed.call);
    parts.push({ text: String(closed.value!.narration), speaker });
    prompt = `${prompt}\n\n${ending.prompt}`;
  }

  const response = makeResponse({
    action: "accuse",
    request: { ...testCase.action },
    parts,
    prompt,
    raw: {
      role: judged.result ? "graph_ending" : "graph_judge",
      narration: parts.map((part) => part.text).join("\n\n"),
      output: judged.output,
      judge_result: judged.result ?? "continue",
      clue_graph_accusation: judged.saved,
    },
    outputRole: "graph_judge",
  });
  return { response, model: modelLabel(binding), calls };
}
