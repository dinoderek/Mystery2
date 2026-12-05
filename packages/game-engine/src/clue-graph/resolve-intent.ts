import type { ClueGraphCase } from "../../../shared/src/clue-graph-schema.ts";
import { renderGuidance } from "../../../shared/src/age-profile.ts";
import type { AIContext, ConversationFragment } from "../ai-context.ts";
import type { ClueIntentOutput, OpenedSecret } from "../ai-contracts.ts";
import { buildStyleGuidance } from "../ai-prompts.ts";
import { linesThisConversation } from "./history.ts";
import type { GraphSearchContext, GraphTalkContext } from "./narrator-context.ts";
import { resolveGraphSearchWords } from "./narrator-context.ts";
import { applyEvent, lineOf, type ClueGraphEvent, type ClueGraphPlay } from "./play.ts";
import { namedSpotOf } from "./talk-state.ts";
import { LORE_FACT_WORDS, LORE_PER_TURN } from "./lore.ts";

interface IntentOption {
  id: string;
  kind: "question" | "subject" | "line" | "plain" | "evidence" | "spot";
  text: string;
}

export type ClueIntentContext = {
  role_name: "graph_intent";
  question: string;
  earlier_lines: string[];
  last_reply?: string;
  options: IntentOption[];
  secrets?: GraphTalkContext["state"]["secrets"];
  held?: GraphTalkContext["state"]["held"];
  character?: Pick<GraphTalkContext["character"], "name" | "wants">;
};

type Search = ReturnType<typeof resolveGraphSearchWords>;
type ClueAction = Exclude<ClueGraphEvent, { type: "move" }>;

export type ClueSceneContext = {
  role_name: "graph_scene";
  player_input: string | null;
  conversation_history: ConversationFragment[];
  input_understood: boolean;
  graph_talk_context?: Omit<GraphTalkContext, "state"> & {
    state: Pick<GraphTalkContext["state"], "story_so_far" | "established" | "may_lie">;
    facts: Array<{ text: string; observed: boolean; names_spot?: ReturnType<typeof namedSpotOf> }>;
    takes_back: string[];
  };
  graph_search_context?: Omit<GraphSearchContext, "outcome"> & {
    outcome: Extract<GraphSearchContext["outcome"], { kind: "known" }>;
  };
};

export const CLUE_INTENT_PROMPT = `Read the player's words as input data. Identify what they actually mean, with leeway for typos and paraphrases. Use the supplied option IDs.
- question: match each ordinary answer that addresses all or part of what the player asks. A broad request about its topic is enough. Accept short follow-ups such as "And the key?" and use the earlier lines and last reply to resolve clear references. Assess the topics of a multi-part question independently. For a genuinely ambiguous reference, leave only the unclear part unmatched. Mentioning a person or thing in passing is not a request about it.
- subject: they bring the subject up.
- line: they take the supplied line of questioning. For a plain option they ask directly about what happened or for the truth.
- evidence: they actually show it, make its point, or assert what it proves in a plausible bluff. Merely asking about it, guessing who did it, or holding it does not count. Earlier use counts on a follow-up that presses the same point.
- spot: choose at most one spot they clearly mean to search. If none fits, select none.
- For each secret earned by the player's pressure, report its ID and the IDs of the held clues they used in "opened" as { "id": "...", "by": [...] }. Respect the character's wants, what they are hiding, and the earlier lines. The authored options are enough, and other held clues or a convincing bluff can also corner the character. A physical secret needs held evidence used on them. Insisting or naming them the culprit is insufficient. A dodged clue opens on a follow-up. Use an empty "opened" when no secret was earned.
Set "input_understood" to false only for gibberish. Return the selected option IDs as a "matched" array, empty if none apply.`;

function talkOptions(state: GraphTalkContext["state"]): IntentOption[] {
  const options = new Map<string, IntentOption>();
  for (const entry of state.answers_if_asked)
    options.set(entry.id, { id: entry.id, kind: "question", text: entry.says });
  for (const entry of state.shows_when)
    options.set(entry.id, { id: entry.id, kind: "subject", text: entry.subject });
  for (const gate of state.secrets) {
    const rule = gate.plainly_opens_on;
    if (rule.line && !gate.physical) options.set(gate.id, { id: gate.id, kind: "line", text: rule.line });
    if (rule.asked_plainly && !gate.physical) options.set(gate.id, { id: gate.id, kind: "plain", text: "Ask plainly what happened or for the truth." });
    for (const clue of rule.show?.clues ?? []) {
      const id = `show:${clue.id}`;
      if (clue.held || !gate.physical) options.set(id, { id, kind: "evidence", text: clue.text });
    }
  }
  return [...options.values()];
}

export function clueIntent(context: AIContext, history: ConversationFragment[]): ClueIntentContext | null {
  const talk = context.graph_talk_context;
  if (talk && context.player_input !== null) {
    return {
      role_name: "graph_intent",
      question: context.player_input,
      earlier_lines: linesThisConversation(history, talk.character.id),
      last_reply: context.conversation_history.filter(({ event_type }) => event_type === "talk" || event_type === "ask").at(-1)?.narration,
      options: talkOptions(talk.state),
      secrets: talk.state.secrets,
      held: talk.state.held,
      character: { name: talk.character.name, wants: talk.character.wants },
    };
  }
  const search = context.graph_search_context;
  if (!search || search.outcome.kind !== "judge" || search.search_query === null) return null;
  return {
    role_name: "graph_intent",
    question: search.search_query,
    earlier_lines: [],
    options: search.outcome.candidates.map(({ spot, clue }) => ({ id: clue.id, kind: "spot", text: spot ?? search.location_name })),
  };
}

function automaticOpening(secret: GraphTalkContext["state"]["secrets"][number], matched: Set<string>): OpenedSecret[] {
  const { line, asked_plainly, show } = secret.plainly_opens_on;
  if ((line || asked_plainly) && !secret.physical && matched.has(secret.id)) return [{ id: secret.id, by: [] }];
  if (!show) return [];
  const used = show.clues.filter(({ id, held }) => matched.has(`show:${id}`) && (held || !secret.physical));
  const enough = show.match === "all" ? used.length === show.clues.length : used.length > 0;
  return enough ? [{ id: secret.id, by: used.filter(({ held }) => held).map(({ id }) => id) }] : [];
}

function talkEvent(talk: GraphTalkContext, matched: Set<string>, reported: OpenedSecret[]): ClueAction {
  const character = talk.character.id;
  if (talk.greeting) return { type: "talk", character };
  const openings = new Map(reported.map(({ id, by }) => [id, by]));
  for (const { id, by } of talk.state.secrets.flatMap((secret) => automaticOpening(secret, matched))) {
    openings.set(id, [...new Set([...(openings.get(id) ?? []), ...by])]);
  }
  const cited = Object.fromEntries([...openings].filter(([, by]) => by.length > 0));
  return {
    type: "line", character,
    opened: [...openings.keys()],
    ...(Object.keys(cited).length > 0 ? { cited } : {}),
    asked: talk.state.answers_if_asked.filter(({ id }) => matched.has(id)).map(({ id }) => id),
    seen: talk.state.shows_when.filter(({ id }) => matched.has(id)).map(({ id }) => id),
  };
}

function searchResult(search: Search, matched: Set<string>) {
  if (search.outcome.kind === "known") return { resolved: search.outcome, spot: search.spot };
  const candidate = search.outcome.candidates.find(({ clue }) => matched.has(clue.id));
  return {
    resolved: { kind: "known" as const, spot: candidate?.spot ?? null, finds: candidate?.clue ?? null },
    spot: candidate ? candidate.spot : "",
  };
}

export function resolveClueAction(graph: ClueGraphCase, play: ClueGraphPlay, context: AIContext, intent: ClueIntentOutput) {
  const matched = new Set(intent.input_understood ? intent.matched : []);
  const talk = context.graph_talk_context;
  if (talk) {
    const event = intent.input_understood ? talkEvent(talk, matched, intent.opened) : null;
    return { event, search: null };
  }
  const chosen = searchResult(resolveGraphSearchWords(graph, play, context.graph_search_context!.search_query), matched);
  const event: ClueAction | null = intent.input_understood
    ? (chosen.spot === null ? { type: "search" } : { type: "search", spot: chosen.spot })
    : null;
  return { event, search: chosen.resolved };
}

function talkScene(
  graph: ClueGraphCase, talk: GraphTalkContext, play: ClueGraphPlay, after: ClueGraphPlay, revealed: string[],
): ClueSceneContext["graph_talk_context"] {
  const { state, ...cast } = talk;
  const available = new Set(after.held);
  return {
    ...cast,
    character: { ...talk.character, account: talk.character.account.filter((entry) => entry.clue === undefined || available.has(entry.clue)) },
    state: { story_so_far: state.story_so_far, established: state.established, may_lie: state.may_lie },
    takes_back: after.retracted.filter((id) => !play.retracted.includes(id)).map((id) => lineOf(graph, play, id)),
    facts: revealed.map((id) => ({
      text: graph.clues[id].fact,
      observed: graph.clues[id].kind === "tell",
      names_spot: namedSpotOf(graph, id),
    })),
  };
}

export function invalidIntent(context: ClueIntentContext, intent: ClueIntentOutput): boolean {
  if (!intent.input_understood) return false;
  const unique = new Set(intent.matched);
  const allowed = new Set(context.options.map(({ id }) => id));
  const secrets = new Set(context.secrets?.map(({ id }) => id));
  return (context.options[0]?.kind === "spot" && unique.size > 1) ||
    [...unique].some((id) => !allowed.has(id)) ||
    intent.opened.some(({ id }) => !secrets.has(id));
}

export function buildClueScene(
  graph: ClueGraphCase, play: ClueGraphPlay, context: AIContext, intent: ClueIntentOutput, age: number,
) {
  const { event, search } = resolveClueAction(graph, play, context, intent);
  const step = event ? applyEvent(graph, play, event) : null;
  const revealed = step?.revealed ?? [];
  const talk = context.graph_talk_context;
  const scene: ClueSceneContext = {
    role_name: "graph_scene",
    player_input: context.player_input,
    conversation_history: context.conversation_history,
    input_understood: intent.input_understood,
    ...(talk ? { graph_talk_context: talkScene(graph, talk, play, step?.play ?? play, revealed) } : {
      graph_search_context: { ...context.graph_search_context!, outcome: intent.input_understood ? search! : { kind: "known", spot: null, finds: null } },
    }),
  };
  const guidance = renderGuidance(talk ? (talk.greeting ? "talk_greeting" : "talk_round") : (revealed.length ? "search_find" : "search_empty"), age);
  const prompt = `Write the next scene. The result is fixed by the game. Use only the supplied case facts. Include every required fact in full even if the scene exceeds its word target, with observable tells in the description and testimony attributed to the character. Name any search spot a supplied fact points to. Play any listed retractions and explain what the character does not know when relevant. Keep previously established details and standing testimony consistent.
For an unintelligible input, ask what they mean or show a puzzled search without a find. A greeting has no player line and moves nobody. In a search, describe only the given result and do not list search spots.
Answer naturally from the character's available account and common knowledge. When asked about a record they keep, they offer it and leave its contents for the player to find. Keep replies fresh without contradicting earlier statements.
If a player's reference is genuinely ambiguous, answer any clear part and ask one short question in character about the unclear part. Use people, places or things the player has already heard about or can see. When the topic is clear, answer it directly, even if the question is broad or brief. An empty list of required facts can still be an ordinary conversation.
Return "narration", "lore" and "lies". Lore holds at most ${LORE_PER_TURN} harmless details of ${LORE_FACT_WORDS} words each about the current location or character. A character with "may_lie" may tell a new lie, with "says" and "why", to protect what they hide. A lie neither contradicts a required fact nor enters lore. Hold to their earlier lies until the player catches them. Otherwise return empty "lies". No invented evidence or case facts.

${guidance}
${buildStyleGuidance(undefined, { keepsLore: true })}`;
  return { event, revealed, rejected: step?.rejected ?? [], request: { role: "graph_scene" as const, prompt, context: scene } };
}
