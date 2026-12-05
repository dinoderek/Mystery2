import type { AIRoleName } from "./ai-contracts.ts";
import { withCallLog } from "./ai-call-log.ts";
import { buildNarrationMessages, buildRoleMessages } from "./role-request.ts";
import { readArrivalPrompt, readOpeningFacts } from "./ai-prompts.ts";
import {
  ClaudeCliProvider,
  type ClaudeCliRuntimeConfig,
} from "./ai-provider-claude-cli.ts";
import { RetriableAIError } from "./errors.ts";
import { isProbing } from "./accusations.ts";
import type { GraphSearchContext, GraphTalkContext } from "./clue-graph/narrator-context.ts";
import type { GraphCaseFile, GraphEndingContext, GraphJudgeContext } from "./clue-graph/accusation.ts";
import type { ClueIntentContext, ClueSceneContext } from "./clue-graph/resolve-intent.ts";
import type { NamedSpot, Rider, TalkSecret } from "./clue-graph/talk-state.ts";
import type { OneLinerContext } from "./role-request.ts";

export type AIProviderName = "mock" | "openrouter" | "claude-cli";

export interface AIRequestMetadata {
  request_id: string;
  endpoint: string;
  action: string;
  game_id?: string;
}

export function createAIRequestMetadata(
  req: Request,
  base: Omit<AIRequestMetadata, "request_id"> & { request_id?: string },
): AIRequestMetadata {
  const { request_id: requestIdFromBase, ...metadataBase } = base;
  const explicitRequestId = requestIdFromBase?.trim();
  const headerRequestId = req.headers.get("x-request-id")?.trim();
  return {
    request_id:
      explicitRequestId && explicitRequestId.length > 0
        ? explicitRequestId
        : headerRequestId && headerRequestId.length > 0
        ? headerRequestId
        : crypto.randomUUID(),
    ...metadataBase,
  };
}

export interface AIRuntimeProfile {
  provider: AIProviderName;
  model: string;
}

export interface AIProviderFactoryOptions {
  env?: Record<string, string | undefined>;
  openrouterApiKey?: string | null;
}

export interface AIRoleOutputRequest<T> {
  role: AIRoleName;
  prompt: string;
  context: Record<string, unknown>;
  parse: (payload: unknown) => T;
  metadata?: AIRequestMetadata;
}

/** What the most recent call cost, where the provider reports it. */
export interface AICallUsage {
  input_tokens: number;
  output_tokens: number;
  cost_usd: number | null;
  attempts: number;
}

export interface AIProvider {
  profile: AIRuntimeProfile;
  /**
   * Model id that produced the most recent response. For OpenRouter this is the
   * model the API reports serving the request, which can differ from the
   * requested `profile.model` under routing or fallback; for the mock provider
   * it is the configured `profile.model`. Reads the configured model until the
   * first successful call updates it.
   */
  readonly resolvedModel: string;
  generateNarration(
    prompt: string,
    metadata?: AIRequestMetadata,
  ): Promise<string>;
  generateRoleOutput<T>(request: AIRoleOutputRequest<T>): Promise<T>;
  /** Usage of the most recent call; the claude CLI and OpenRouter report it, the mock does not. */
  readonly lastUsage?: AICallUsage | null;
}

function getRuntimeEnv(): Record<string, string | undefined> {
  return process.env;
}

function requireContextString(
  role: AIRoleName,
  context: Record<string, unknown>,
  key: string,
): string {
  const value = context[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Missing required ${role} context field: ${key}`);
  }

  return value.trim();
}

function readOptionalContextString(
  context: Record<string, unknown>,
  key: string,
): string | null {
  const value = context[key];
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** A clue as the mock words it: the fact as given, and a pointer's spot named. */
function mockWording(text: string, spot?: NamedSpot): string {
  return spot ? `${text} (That points to ${spot.spot} in ${spot.location}.)` : text;
}

/** Words too common, in a mock line, to show that the investigator cited it. */
const MOCK_PLAIN_WORDS = new Set([
  "says", "said", "that", "this", "with", "they", "there", "were", "from", "have", "when", "what", "then", "mock",
  "about", "know", "tell", "where", "your", "please", "would", "could", "does", "didn", "doesn", "just", "some",
  "anything", "something", "anyone", "someone", "here", "very", "much", "more", "like", "them", "their", "will",
]);

function mockWords(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[a-z]{4,}/g) ?? []);
}

/** The words of a person's name the mock listens for, titles aside. */
function nameWords(name: string): string[] {
  return name.toLowerCase().match(/[a-z]{3,}/g)?.filter((word) => !["mrs", "miss"].includes(word)) ?? [];
}

/**
 * The mock judge, deterministic so the mock suites cover every move. It reads
 * the person named earliest in the line, else the one accused so far, and the
 * notebook clues cited: named by id, or sharing two telling words with the
 * clue's line. Until someone is named it asks who, and until a clue is cited
 * why; then it probes once. Proven when the accused did it and the cited
 * clues hold a whole sufficient argument, which it rules at once; against
 * less it doubts once, then rules not proven. At the cap it rules at once.
 */
export function mockGraphJudge(context: GraphJudgeContext, playerInput: string): Record<string, unknown> {
  const line = playerInput.toLowerCase();
  const people = context.case.people;
  const named = people
    .map((person) => ({
      id: person.id,
      at: Math.min(...nameWords(person.name).map((word) => line.search(new RegExp(`\\b${word}\\b`))).filter((at) => at >= 0)),
    }))
    .filter((person) => Number.isFinite(person.at))
    .sort((a, b) => a.at - b.at);
  const names = new Set(people.flatMap((person) => nameWords(person.name)));
  const saidWords = mockWords(playerInput);
  const citedNow = context.notebook
    .filter((entry) => {
      if (line.includes(entry.id.toLowerCase())) return true;
      const shared = [...mockWords(entry.text)].filter((word) => saidWords.has(word) && !names.has(word) && !MOCK_PLAIN_WORDS.has(word));
      return shared.length >= 2;
    })
    .map((entry) => entry.id);
  const accused = named[0]?.id ?? context.so_far.accused;
  const cited = [...new Set([...context.so_far.cited, ...citedNow])];
  const reply = (move: string, narration: string, ruling: string | null = null, hole: string | null = null) =>
    ({ accused_character_id: accused, cited_clue_ids: cited, move, ruling, hole, narration });
  const moves = context.so_far.moves;
  const proven = accused === context.case.culprit &&
    context.case.sufficient_arguments.some((argument) => argument.every((id) => cited.includes(id)));
  const hole = "Nothing you cited shows it was this person and no one else.";
  const rule = () => proven
    ? reply("rule", "[Mock] Proven: your argument holds.", "proven")
    : reply("rule", `[Mock] Not proven. ${hole}`, "not_proven", hole);
  if (context.must_rule) return rule();
  if (accused === null) return reply("clarify", "[Mock] Who do you accuse?");
  if (cited.length === 0) return reply("clarify", "[Mock] What in your notebook shows it?");
  // A doubt counts as probing, as the engine counts it.
  if (!moves.some(isProbing)) return reply("probe", "[Mock] How was it done, and when?");
  // Doubt in proportion to the proof: none against a whole argument, once against less.
  if (proven || moves.includes("doubt")) return rule();
  return reply("doubt", "[Mock] Could anyone else have done it?");
}

/** The mock's closing scene: a short explanation on a win, nothing of the answer on a loss. */
function mockGraphEnding(context: GraphEndingContext): string {
  const { ending } = context;
  const took = `The case took ${ending.action_count === 1 ? "1 action" : `${ending.action_count} actions`}.`;
  if (ending.outcome === "lose") return `[Mock] The case ends here. This time the answer got away. ${took} Try it again from New game.`;
  const shown = context.held.filter((entry) => ending.showed_it.includes(entry.id)).map((entry) => entry.text);
  return `[Mock] You solved it! ${ending.culprit} did it. Why: ${ending.motive} You could tell: ${shown.join(" ")} ${took} Ask me anything about the case.`;
}

/** A clue that comes out on a mock line: said, or (for a tell) seen, which the narration puts in brackets. */
interface MockEntry {
  text: string;
  seen?: boolean;
  names_spot?: NamedSpot;
}

function entryAndRiders(text: string, spot: NamedSpot | undefined, riders: Rider[]): MockEntry[] {
  return [
    { text, ...(spot ? { names_spot: spot } : {}) },
    ...riders.map((rider): MockEntry => ({ text: rider.does, seen: true, ...(rider.names_spot ? { names_spot: rider.names_spot } : {}) })),
  ];
}

function mockSaid(entries: MockEntry[]): string[] {
  return entries.map((entry) => {
    const worded = mockWording(entry.text, entry.names_spot);
    return entry.seen ? `(${worded})` : worded;
  });
}

/**
 * The held clues a mock line cites to open a secret, or null when the line
 * does not open it: it names what would plainly open it.
 */
function mockOpens(secret: TalkSecret, line: string, names: (text: string) => boolean): string[] | null {
  const { show, line: worded, asked_plainly } = secret.plainly_opens_on;
  if (show) {
    const usable = show.clues.filter((clue) => names(clue.id) && (clue.held || !secret.physical));
    const enough = show.match === "all" ? usable.length === show.clues.length : usable.length > 0;
    if (enough) return usable.filter((clue) => clue.held).map((clue) => clue.id);
  }
  // Words alone never open a secret that needs evidence.
  if (secret.physical) return null;
  if (worded && names(secret.id)) return [];
  if (asked_plainly && /\btruth\b/.test(line)) return [];
  return null;
}

/**
 * The mock's clue-graph talk line, as the live narrator is asked to judge it
 * (`clue-graph/prompts.ts`), from the words alone: a line sharing a telling
 * word with an answer's fact, the speaker's own name aside, answers it; naming
 * a subject shows its tell. A secret opens when the line names what would
 * plainly open it: its show clues (held, or any clue unless it is physical),
 * citing those held; its own id, for a worded line; or "the truth", when a
 * plain question opens it. It brings out the earlier secrets it comes after.
 * Insisting alone opens nothing. A line with "know" in it tells the plain
 * entries of their account, and the common knowledge; asked whether they lie,
 * one with something to hide tells a new lie (`mockLies`); a line that earns
 * and tells nothing gets a plain "I don't know". A first meeting shows how they look, and tells one
 * made-up detail about them, returned as lore.
 */
export function mockGraphTalk(context: GraphTalkContext, playerInput: string | null): Record<string, unknown> {
  const { character, state } = context;
  const firstWords = state.says_first.flatMap((entry) => entryAndRiders(entry.says, entry.names_spot, entry.with));
  if (playerInput === null) {
    const said = mockSaid(firstWords);
    const looks = character.appearance ? ` ${character.appearance.join(" ")}` : "";
    const lore = character.appearance ? [{ about: { character: character.id }, fact: `${character.name} hums the same little tune when thinking.` }] : [];
    const detail = lore.map((entry) => ` ${entry.fact}`).join("");
    const greeting = said.length > 0 ? ` ${character.name} says: ${said.join(" ")}` : "";
    return {
      narration: `[Mock] ${character.name} is here in ${context.location_name}.${looks}${detail}${greeting}`,
      opened: [],
      answered: [],
      input_understood: true,
      lore,
      lies: [],
    };
  }
  if (looksUnintelligible(playerInput)) {
    return { narration: `[Mock] ${character.name} blinked. "Sorry — what?"`, opened: [], answered: [], input_understood: false, lore: [], lies: [] };
  }
  const line = playerInput.toLowerCase();
  const names = (text: string) => line.includes(text.toLowerCase());
  const said = mockWords(playerInput);
  const own = new Set(nameWords(character.name));
  const answers = state.answers_if_asked.filter((entry) =>
    [...mockWords(entry.says)].some((word) => said.has(word) && !own.has(word) && !MOCK_PLAIN_WORDS.has(word)),
  );
  const tells = state.shows_when.filter((entry) => names(entry.subject));
  const opened = state.secrets.flatMap((secret) => {
    const by = mockOpens(secret, line, names);
    return by === null ? [] : [{ secret, by }];
  });
  // A secret another opened one brings out is told once, in its chain.
  const chained = new Set(opened.flatMap(({ secret }) => secret.brings_out.map((entry) => entry.id)));
  const told = new Set<string>();
  const secretWords = opened.flatMap(({ secret }) =>
    [...secret.brings_out, secret].filter((entry) => !told.has(entry.id) && told.add(entry.id)),
  );
  const spokenClues = mockSaid([
    ...firstWords,
    ...answers.flatMap((entry) => entryAndRiders(entry.says, entry.names_spot, entry.with)),
    ...tells.map((entry): MockEntry => ({ text: entry.does, seen: true, ...(entry.names_spot ? { names_spot: entry.names_spot } : {}) })),
    ...secretWords.flatMap((entry) => entryAndRiders(entry.says, entry.names_spot, entry.with)),
  ]);
  const plain = character.account.flatMap((entry) => (entry.clue === undefined ? [entry.text] : []));
  const shared = /\bknow\b/.test(line) ? [...plain, ...context.common_knowledge] : [];
  const lies = mockLies(context, line, opened.length > 0);
  const spoken = [...spokenClues, ...shared, ...lies.map((lie) => `"${lie.claim}"`)];
  return {
    narration: spoken.length > 0
      ? `[Mock] ${character.name} says: ${spoken.join(" ")}`
      : `[Mock] ${character.name} says: "I don't know."`,
    opened: opened.filter(({ secret }) => !chained.has(secret.id)).map(({ secret, by }) => ({ id: secret.id, by })),
    answered: [...answers, ...tells].map((entry) => entry.id),
    input_understood: true,
    lore: [],
    lies: lies.filter((lie) => !lie.told).map(({ says, why }) => ({ says, why })),
  };
}

/**
 * The mock's new lie: asked whether they lie, with nothing opened on the line,
 * a character with something to hide claims they have told only the truth. It
 * is reported the first time; told again, it is a lie they hold to, not new.
 * One with nothing to hide tells no lie.
 */
function mockLies(context: Pick<GraphTalkContext, "character" | "lies_told"> & { state: Pick<GraphTalkContext["state"], "may_lie"> }, line: string, opened: boolean): Array<{ claim: string; says: string; why: string; told: boolean }> {
  const { character, state } = context;
  if (!state.may_lie || opened || !/\b(lie|lied|lying)\b/.test(line)) return [];
  const says = `${character.name} says they have told the investigator nothing but the truth.`;
  return [{
    claim: "I have told you nothing but the truth.",
    says,
    why: `${character.name} wants to keep what they hide hidden.`,
    told: (context.lies_told ?? []).some((lie) => lie.says === says),
  }];
}

/**
 * The mock's clue-graph search: a known outcome as given; a judged one finds
 * nothing. The first look around a room that no lore describes yet tells one
 * made-up detail of it, returned as lore.
 */
export function mockGraphSearch(
  context: GraphSearchContext,
  understood = !context.search_query || !looksUnintelligible(context.search_query),
): Record<string, unknown> {
  const place = context.location_name;
  if (!understood) {
    return {
      narration: `[Mock] You poke around ${place}, but you're not sure what you're even looking for.`,
      revealed_clue_id: null,
      costs_turn: false,
      input_understood: false,
      lore: [],
    };
  }
  const { outcome } = context;
  const where = outcome.kind === "known" && outcome.spot ? `${outcome.spot} in ${place}` : place;
  const found = outcome.kind === "known" ? outcome.finds : null;
  const described = (context.lore ?? []).some((entry) => entry.about.split(", ").includes(place));
  const lore = context.search_query === null && !described
    ? [{ about: { location: context.location_id }, fact: `A small brown moth flutters past you in ${place}.` }]
    : [];
  const detail = lore.map((entry) => ` ${entry.fact}`).join("");
  return {
    narration: found
      ? `[Mock] You search ${where} and uncover a clue: ${mockWording(found.text, found.names_spot)}${detail}`
      : `[Mock] You search ${where}, but find nothing new.${detail}`,
    revealed_clue_id: found?.id ?? null,
    costs_turn: true,
    input_understood: true,
    lore,
  };
}

// The mock recognizes a short topic such as "And the key?" by meaningful words.
const MOCK_TOPIC_FILLER = new Set(["the", "and", "you", "did", "who", "how", "was", "for", "are", "can", "any", "had", "has", "she", "her", "him", "his", "our", "out", "see", "saw", "but", "not"]);

function mockTopicWords(text: string): string[] {
  return (text.toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((word) => !MOCK_TOPIC_FILLER.has(word) && !MOCK_PLAIN_WORDS.has(word));
}

function mockClueIntent({ question, options, secrets, character }: ClueIntentContext) {
  const input_understood = !looksUnintelligible(question);
  const line = question.toLowerCase();
  const words = new Set(mockTopicWords(question));
  const own = new Set(nameWords(character?.name ?? ""));
  const observation = /\b(see|saw|spot|notice)\b/.test(line);
  const matched = options.filter((option) => {
    switch (option.kind) {
      case "evidence": return line.includes(option.id.slice("show:".length).toLowerCase());
      case "line": return line.includes(option.id.toLowerCase());
      case "plain": return /\btruth\b/.test(line);
      case "spot": return false;
      case "subject": return line.includes(option.text.toLowerCase());
      case "question": return mockTopicWords(option.text).some((word) => words.has(word) && !own.has(word)) || (
        observation && [...option.text.matchAll(/\bsaw ([A-Z][a-z]+)\b/g)]
          .some(([, name]) => line.split(/[^a-z]+/).includes(name.toLowerCase()))
      );
    }
  }).map(({ id }) => id);
  const opened = (secrets ?? []).flatMap((secret) => {
    const by = mockOpens(secret, line, (text) => line.includes(text.toLowerCase()));
    return by === null ? [] : [{ id: secret.id, by }];
  });
  return { input_understood, matched, opened };
}

function mockClueScene(scene: ClueSceneContext) {
  const talk = scene.graph_talk_context;
  if (!talk) return mockGraphSearch(scene.graph_search_context!, scene.input_understood);
  const { character } = talk;
  if (!scene.input_understood) return { narration: `[Mock] ${character.name} blinked. "Sorry — what?"`, lore: [], lies: [] };
  const said = mockSaid(talk.facts.map((fact) => ({ text: fact.text, seen: fact.observed || undefined, names_spot: fact.names_spot })));
  if (talk.greeting) {
    const looks = character.appearance ? ` ${character.appearance.join(" ")}` : "";
    const fact = `${character.name} hums the same little tune when thinking.`;
    const lore = character.appearance ? [{ about: { character: character.id }, fact }] : [];
    const greeting = said.length > 0 ? ` ${character.name} says: ${said.join(" ")}` : "";
    return { narration: `[Mock] ${character.name} is here in ${talk.location_name}.${looks}${lore.length ? ` ${fact}` : ""}${greeting}`, lore, lies: [] };
  }
  const line = (scene.player_input ?? "").toLowerCase();
  const plain = character.account.flatMap((entry) => (entry.clue === undefined ? [entry.text] : []));
  const shared = /\bknow\b/.test(line) ? [...plain, ...talk.common_knowledge] : [];
  const lies = mockLies(talk, line, talk.takes_back.length > 0);
  const spoken = [...said, ...shared, ...lies.map((lie) => `"${lie.claim}"`)];
  // shortcut: the mock clarifies bare references, extend when a fixture needs richer ambiguity.
  if (spoken.length === 0 && /^(?:(?:and|what about)\s+)?(?:it|that|this)(?: one)?[?!.\s]*$/.test(line)) {
    spoken.push('"Which one do you mean?"');
  }
  return {
    narration: spoken.length > 0
      ? `[Mock] ${character.name} says: ${spoken.join(" ")}`
      : `[Mock] ${character.name} says: "I don't know."`,
    lore: [],
    lies: lies.filter((lie) => !lie.told).map(({ says, why }) => ({ says, why })),
  };
}

/**
 * Deterministic gibberish heuristic for the mock runtime so tests can exercise
 * the unintelligible-input path. A word made only of consonants (keyboard mash
 * like "asdfgh") reads as nonsense; anything with a vowel is treated as
 * understood. The live provider judges this via the prompt instead.
 */
function looksUnintelligible(text: string): boolean {
  const letters = text.toLowerCase().replace(/[^a-z]/g, "");
  if (letters.length < 2) {
    return false;
  }
  return !/[aeiouy]/.test(letters);
}

export function isLiveAIEnabled(env = getRuntimeEnv()): boolean {
  const raw = env.AI_LIVE ?? "";
  return raw === "1" || raw.toLowerCase() === "true";
}

function parsePositiveInt(
  env: Record<string, string | undefined>,
  key: string,
  defaultValue: number,
): number {
  const raw = env[key]?.trim();
  if (!raw) return defaultValue;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(
      `Invalid ${key} "${raw}". Expected a positive integer value.`,
    );
  }
  return parsed;
}

interface OpenRouterRuntimeConfig {
  timeout_ms: number;
  max_attempts: number;
  base_backoff_ms: number;
}

const DEFAULT_OPENROUTER_TIMEOUT_MS = 120_000;

function resolveOpenRouterRuntimeConfig(
  env: Record<string, string | undefined>,
): OpenRouterRuntimeConfig {
  return {
    timeout_ms: parsePositiveInt(
      env,
      "AI_OPENROUTER_TIMEOUT_MS",
      DEFAULT_OPENROUTER_TIMEOUT_MS,
    ),
    max_attempts: parsePositiveInt(env, "AI_OPENROUTER_MAX_ATTEMPTS", 3),
    base_backoff_ms: parsePositiveInt(
      env,
      "AI_OPENROUTER_BASE_BACKOFF_MS",
      750,
    ),
  };
}

const DEFAULT_CLAUDE_CLI_TIMEOUT_MS = 120_000;

function resolveClaudeCliRuntimeConfig(
  env: Record<string, string | undefined>,
): ClaudeCliRuntimeConfig {
  return {
    binary: env.CLAUDE_CLI_PATH?.trim() || "claude",
    timeout_ms: parsePositiveInt(
      env,
      "AI_CLAUDE_CLI_TIMEOUT_MS",
      DEFAULT_CLAUDE_CLI_TIMEOUT_MS,
    ),
    max_attempts: parsePositiveInt(env, "AI_CLAUDE_CLI_MAX_ATTEMPTS", 3),
    base_backoff_ms: parsePositiveInt(env, "AI_CLAUDE_CLI_BASE_BACKOFF_MS", 750),
  };
}

class MockAIProvider implements AIProvider {
  readonly profile: AIRuntimeProfile;

  constructor(profile: AIRuntimeProfile) {
    this.profile = profile;
  }

  get resolvedModel(): string {
    return this.profile.model;
  }

  async generateNarration(prompt: string): Promise<string> {
    // An arrival names the place, states its facts as given, and names who is
    // there: names only, so nothing else about them reaches the transcript.
    const arrival = readArrivalPrompt(prompt);
    if (arrival) {
      const facts = arrival.facts ? ` ${arrival.facts.join(" ")}` : "";
      const present = arrival.character_names.map((name) => ` ${name} is here.`).join("");
      return `[Mock] You arrive at ${arrival.destination_name}.${facts}${present}`;
    }
    // An opening states its facts, as given.
    const opening = readOpeningFacts(prompt);
    if (opening) return `[Mock] ${opening.join(" ")}`;
    return `[Mock] Narration for: ${prompt.slice(0, 70)}...`;
  }

  async generateRoleOutput<T>(request: AIRoleOutputRequest<T>): Promise<T> {
    const payload = this.buildPayload(request.role, request.context);
    return request.parse(payload);
  }

  private buildPayload(
    role: AIRoleName,
    context: Record<string, unknown>,
  ): Record<string, unknown> {
    switch (role) {
      case "talk_end": {
        const talkCtx = context.talk_context as
          | { active_character?: { first_name?: string | null } }
          | undefined;
        const characterName =
          talkCtx?.active_character?.first_name ??
          requireContextString(role, context, "character_name");
        return {
          narration:
            `[Mock] You say goodbye to ${characterName} and look around again.`,
        };
      }
      case "graph_intent":
        return mockClueIntent(context as ClueIntentContext);
      case "graph_scene":
        return mockClueScene(context as ClueSceneContext);
      case "graph_talk": {
        const graphTalk = context.graph_talk_context as GraphTalkContext | undefined;
        if (!graphTalk) throw new Error("Mock AI graph_talk requires graph_talk_context");
        return mockGraphTalk(graphTalk, readOptionalContextString(context, "player_input"));
      }
      case "graph_search": {
        const graphSearch = context.graph_search_context as GraphSearchContext | undefined;
        if (!graphSearch) throw new Error("Mock AI graph_search requires graph_search_context");
        return mockGraphSearch(graphSearch);
      }
      case "graph_judge": {
        const judge = context.graph_judge_context as GraphJudgeContext | undefined;
        if (!judge) throw new Error("Mock AI graph_judge requires graph_judge_context");
        return mockGraphJudge(judge, readOptionalContextString(context, "player_input") ?? "");
      }
      case "graph_ending": {
        const ending = context.graph_accusation_context as GraphEndingContext | undefined;
        if (!ending) throw new Error("Mock AI graph_ending requires graph_accusation_context");
        return { narration: mockGraphEnding(ending) };
      }
      case "graph_case_question": {
        const file = context.graph_case_question_context as GraphCaseFile | undefined;
        if (!file) throw new Error("Mock AI graph_case_question requires graph_case_question_context");
        return { narration: `[Mock] ${file.what_happened} Why: ${file.motive}` };
      }
      case "one_liner": {
        const menu = context.one_liner_context as OneLinerContext["one_liner_context"] | undefined;
        if (!menu) throw new Error("Mock AI one_liner requires one_liner_context");
        // Each case's line is its opening fact, as given.
        return { lines: menu.cases.map((entry) => ({ id: entry.id, line: `[Mock] ${entry.fact}` })) };
      }
      case "accusation_start": {
        return { narration: "[Mock] The final accusation begins. Who did it, and how do you know?" };
      }
      default:
        throw new Error(`Mock AI has no handler for role ${String(role)}`);
    }
  }
}

/**
 * What an OpenRouter response says the call used: tokens from `usage`, and the
 * cost where it reports one. Null when the response carries no token counts.
 */
export function readOpenRouterUsage(payload: unknown, attempts: number): AICallUsage | null {
  const usage = (payload as { usage?: Record<string, unknown> } | null)?.usage;
  if (typeof usage !== "object" || usage === null) return null;
  const count = (value: unknown): number | null =>
    typeof value === "number" && Number.isFinite(value) ? value : null;
  const input = count(usage.prompt_tokens);
  const output = count(usage.completion_tokens);
  if (input === null && output === null) return null;
  return { input_tokens: input ?? 0, output_tokens: output ?? 0, cost_usd: count(usage.cost), attempts };
}

class OpenRouterProvider implements AIProvider {
  readonly profile: AIRuntimeProfile;
  readonly #apiKey: string;
  readonly #baseUrl: string;
  readonly #runtimeConfig: OpenRouterRuntimeConfig;
  #resolvedModel: string;
  #lastUsage: AICallUsage | null = null;

  constructor(
    profile: AIRuntimeProfile,
    apiKey: string,
    runtimeConfig: OpenRouterRuntimeConfig,
    baseUrl?: string,
  ) {
    if (!apiKey) {
      throw new Error("Missing openrouter_api_key for provider=openrouter profile");
    }

    this.profile = profile;
    this.#apiKey = apiKey;
    this.#runtimeConfig = runtimeConfig;
    this.#baseUrl = baseUrl ?? "https://openrouter.ai/api/v1/chat/completions";
    this.#resolvedModel = profile.model;
  }

  get resolvedModel(): string {
    return this.#resolvedModel;
  }

  get lastUsage(): AICallUsage | null {
    return this.#lastUsage;
  }

  async generateNarration(
    prompt: string,
    metadata?: AIRequestMetadata,
  ): Promise<string> {
    const { system, user } = buildNarrationMessages(prompt);
    const content = await this.callOpenRouter([
      { role: "system", content: system },
      { role: "user", content: user },
    ], undefined, metadata, "narration");

    return content.trim();
  }

  async generateRoleOutput<T>(request: AIRoleOutputRequest<T>): Promise<T> {
    const { system, user } = buildRoleMessages(request);
    const content = await this.callOpenRouter(
      [
        {
          role: "system",
          content: system,
        },
        {
          role: "user",
          content: user,
        },
      ],
      { type: "json_object" },
      request.metadata,
      request.role,
    );

    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch (error) {
      throw new Error(
        `OpenRouter returned non-JSON payload for ${request.role}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }

    return request.parse(parsed);
  }

  private async callOpenRouter(
    messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
    responseFormat?: { type: "json_object" },
    metadata?: AIRequestMetadata,
    role = "narration",
  ): Promise<string> {
    // Cleared first, so a call that fails never reports the one before it.
    this.#lastUsage = null;
    const baseLogData: Record<string, unknown> = {
      request_id: metadata?.request_id ?? "untracked",
      endpoint: metadata?.endpoint ?? "unknown",
      action: metadata?.action ?? "unknown",
      game_id: metadata?.game_id ?? null,
      role,
      provider: this.profile.provider,
      model: this.profile.model,
    };

    for (let attempt = 1; attempt <= this.#runtimeConfig.max_attempts; attempt += 1) {
      const startedAt = Date.now();
      try {
        const { content, payload } = await this.callOpenRouterOnce(messages, responseFormat);
        this.#lastUsage = readOpenRouterUsage(payload, attempt);
        this.logStructured({
          ...baseLogData,
          outcome: "success",
          attempt,
          latency_ms: Date.now() - startedAt,
          responded_model: this.#resolvedModel,
        });
        return content;
      } catch (error) {
        const latencyMs = Date.now() - startedAt;
        if (error instanceof RetriableAIError) {
          const isRetrying = attempt < this.#runtimeConfig.max_attempts;
          this.logStructured({
            ...baseLogData,
            outcome: isRetrying ? "retry" : "failure",
            attempt,
            latency_ms: latencyMs,
            retriable: true,
            retriable_code: error.details.code ?? null,
            retriable_status: error.details.status ?? null,
            error: error.message,
          });

          if (isRetrying) {
            await this.sleep(this.computeBackoff(attempt));
            continue;
          }
        } else {
          this.logStructured({
            ...baseLogData,
            outcome: "failure",
            attempt,
            latency_ms: latencyMs,
            retriable: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }

        throw error;
      }
    }

    throw new Error("OpenRouter retry loop exited unexpectedly");
  }

  private async callOpenRouterOnce(
    messages: Array<{ role: "system" | "user" | "assistant"; content: string }>,
    responseFormat?: { type: "json_object" },
  ): Promise<{ content: string; payload: unknown }> {
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      this.#runtimeConfig.timeout_ms,
    );

    try {
      const response = await fetch(this.#baseUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.#apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: this.profile.model,
          messages,
          ...(responseFormat ? { response_format: responseFormat } : {}),
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const details = await response.text();
        if (
          response.status === 408 ||
          response.status === 429 ||
          response.status >= 500
        ) {
          throw new RetriableAIError("OpenRouter temporary failure", {
            code: "OPENROUTER_TEMPORARY_FAILURE",
            status: response.status,
            provider_details: details,
          });
        }

        throw new Error(`OpenRouter error (${response.status}): ${details}`);
      }

      const payload = await response.json();

      // OpenRouter reports the model that actually served the request, which can
      // differ from the requested model under routing/fallback. Capture it so
      // callers can persist the true model on the resulting event.
      const respondedModel =
        typeof payload?.model === "string" ? payload.model.trim() : "";
      if (respondedModel) {
        this.#resolvedModel = respondedModel;
      }

      const content = payload?.choices?.[0]?.message?.content;

      if (typeof content === "string") {
        return { content, payload };
      }

      if (Array.isArray(content)) {
        return {
          content: content.map((part) => (typeof part?.text === "string" ? part.text : "")).join(""),
          payload,
        };
      }

      throw new Error("OpenRouter response missing assistant content");
    } catch (error) {
      if (error instanceof RetriableAIError) {
        throw error;
      }

      if (error instanceof Error && error.name === "AbortError") {
        throw new RetriableAIError("OpenRouter request timed out", {
          code: "OPENROUTER_TIMEOUT",
        });
      }

      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  private computeBackoff(attempt: number): number {
    const multiplier = Math.max(1, 2 ** (attempt - 1));
    return Math.min(this.#runtimeConfig.base_backoff_ms * multiplier, 15_000);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private logStructured(payload: Record<string, unknown>): void {
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        event: "ai.openrouter.call",
        ...payload,
      }),
    );
  }
}

/**
 * Builds the provider a profile names. With `AI_CALL_LOG` set, every call it
 * makes is also appended to that file (see `ai-call-log.ts`).
 */
export function createAIProviderFromProfile(
  profile: AIRuntimeProfile,
  options: AIProviderFactoryOptions = {},
): AIProvider {
  const env = options.env ?? getRuntimeEnv();
  const provider = createProvider(profile, options, env);
  const callLog = env.AI_CALL_LOG?.trim();
  return callLog ? withCallLog(provider, callLog) : provider;
}

function createProvider(
  profile: AIRuntimeProfile,
  options: AIProviderFactoryOptions,
  env: Record<string, string | undefined>,
): AIProvider {
  if (profile.provider === "openrouter") {
    const openrouterApiKey = options.openrouterApiKey?.trim();
    if (!openrouterApiKey) {
      throw new Error(
        "Missing openrouter_api_key for provider=openrouter profile",
      );
    }
    const runtimeConfig = resolveOpenRouterRuntimeConfig(env);
    return new OpenRouterProvider(
      profile,
      openrouterApiKey,
      runtimeConfig,
      env.OPENROUTER_URL,
    );
  }

  if (profile.provider === "claude-cli") {
    return new ClaudeCliProvider(profile, resolveClaudeCliRuntimeConfig(env));
  }

  return new MockAIProvider(profile);
}
