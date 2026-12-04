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
import { buildRoleMessages } from "../../../packages/game-engine/src/role-request.ts";
import type { AIContext } from "../../../packages/game-engine/src/ai-context.ts";
import { notebookLine } from "../../../packages/game-engine/src/clue-graph/notebook-view.ts";
import { playOf } from "../../../packages/game-engine/src/clue-graph/history.ts";
import { buildClueScene, clueIntent, CLUE_INTENT_PROMPT, invalidIntent } from "../../../packages/game-engine/src/clue-graph/resolve-intent.ts";
import { roleOutputJsonSchema, parseRoleOutput, parseGraphEndingOutput, parseClueIntentOutput, parseClueSceneOutput, type ClueIntentOutput } from "../../../packages/game-engine/src/ai-contracts.ts";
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

async function callClueRole<T>(
  { testCase, binding, logDir }: CliReplayRequest,
  { role, prompt, context }: { role: "graph_intent" | "graph_scene"; prompt: string; context: Record<string, unknown> },
  parse: (value: unknown) => T,
) {
  const { system, user } = buildRoleMessages({ role, prompt, context });
  return runModel({
    binding, logDir,
    step: `narrate-${testCase.id}-${role === "graph_scene" ? testCase.action.type : "intent"}`,
    systemPrompt: system,
    userMessage: user,
    env: { EVAL_OUTPUT_FORMAT: "json" },
    answerSchema: roleOutputJsonSchema(role),
    output: "json",
    parse: (answer) => parse(JSON.parse(answer)),
  });
}

async function replayClueScene(replay: CliReplayRequest, context: AIContext, role: "graph_talk" | "graph_search"): Promise<Collected> {
  const { testCase, blueprint, binding } = replay;
  const graph = blueprint.clue_graph;
  const history = normalizeHistory(testCase.given.history);
  const play = playOf(graph, history);
  // An isolated runtime case can provide the position directly in "given".
  play.at = context.location_id ?? play.at;
  if (testCase.action.type === "ask") play.talking = context.character_id;
  const pending = clueIntent(context, history);
  const calls: ModelCall[] = [];
  let intent: ClueIntentOutput = { input_understood: true, matched: [], opened: [] };
  if (pending) {
    const result = await callClueRole(replay, { role: "graph_intent", prompt: CLUE_INTENT_PROMPT, context: pending }, parseClueIntentOutput);
    calls.push(result.call);
    if (!result.ok) failedCall(`clue intent failed: ${result.error}`, calls);
    intent = result.value;
    if (invalidIntent(pending, intent)) throw new NarratorReplayError("Clue intent matched unavailable options", calls, "parser");
  }
  const scene = buildClueScene(graph, play, context, intent, testCase.reading_age);
  if (scene.rejected.length > 0) throw new NarratorReplayError("The clue graph refused the reported reveals", calls, "parser");
  const result = await callClueRole(replay, scene.request, parseClueSceneOutput);
  calls.push(result.call);
  if (!result.ok) failedCall(`clue scene failed: ${result.error}`, calls);
  const speaker = getAction(testCase.action.type).speaker(testCase.given, testCase.action, blueprint);
  const line = scene.event?.type === "line" ? scene.event : null;
  const raw = {
    ...result.value,
    input_understood: intent.input_understood,
    ...(role === "graph_talk"
      ? { opened: line?.opened?.map((id) => ({ id, by: line.cited?.[id] ?? [] })) ?? [], answered: [...(line?.asked ?? []), ...(line?.seen ?? [])] }
      : { revealed_clue_id: scene.revealed[0] ?? null, costs_turn: intent.input_understood }),
    notebook: scene.revealed.map((id) => ({ id, line: notebookLine(graph, id) })),
  };
  const response = makeResponse({
    action: testCase.action.type,
    request: { ...testCase.action },
    parts: [{ text: result.value.narration, speaker }],
    prompt: scene.request.prompt,
    raw,
    outputRole: role,
  });
  return { response, model: modelLabel(binding), calls };
}

export async function replayThroughNarrator(replay: CliReplayRequest): Promise<Collected> {
  const { testCase, blueprint, binding, logDir } = replay;
  // An accusation with reasoning is a line the judge answers; without, it opens the scene.
  if (testCase.action.type === "accuse" && testCase.action.player_reasoning?.trim()) return replayGraphAccusation(replay);
  const action = getAction(testCase.action.type);
  const { request, narration } = await composeRequest(testCase, blueprint);
  if (request.role === "graph_talk" || request.role === "graph_search") {
    return replayClueScene(replay, request.context as AIContext, request.role);
  }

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
    } : (answer) => parseRoleOutput(request.role!, JSON.parse(answer)),
  });
  if (!result.ok) failedCall(`narrator ${testCase.action.type} failed: ${result.error}`, [result.call]);

  // Narration roles reply with prose; role-output roles reply with JSON whose
  // `narration` field carries the text.
  const roleOutput = result.value as Record<string, unknown>;
  const text = typeof roleOutput.narration === "string" ? roleOutput.narration : "";
  const speaker = action.speaker(testCase.given, testCase.action, blueprint);

  const response = makeResponse({
    action: testCase.action.type,
    request: { ...testCase.action },
    parts: text ? [{ text, speaker }] : [],
    prompt: request.prompt,
    raw: roleOutput,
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
