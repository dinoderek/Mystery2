/** Public solver inputs and scripted conversations for the free-surface evals. */
import { buildClueGraphWorld } from "../../packages/shared/src/clue-graph-case.ts";
import type { ClueGraphCase } from "../../packages/shared/src/clue-graph-schema.ts";
import { mockGraphTalk } from "../../packages/game-engine/src/ai-provider.ts";
import { buildGraphTalkContext } from "../../packages/game-engine/src/clue-graph/narrator-context.ts";
import { replay } from "../../packages/game-engine/src/clue-graph/play.ts";
import {
  buildRoleMessages,
  buildRoleRequest,
} from "../../packages/game-engine/src/role-request.ts";

/** Deliberate allowlist: no roles, accounts, wants, clues, conclusions or truth. */
export function freeSurfaces(graph: ClueGraphCase) {
  return {
    opening: graph.opening.facts,
    common_knowledge: graph.common_knowledge,
    characters: Object.fromEntries(
      Object.entries(graph.characters).map(([id, person]) => [
        id,
        {
          name: person.name,
          appearance: person.appearance,
          views: person.views,
          about: person.about,
        },
      ]),
    ),
    suspects: Object.entries(graph.characters)
      .filter(([, person]) => person.role !== "witness")
      .map(([id]) => id),
  };
}

export const BLIND_SYSTEM =
  'You solve a mystery using only its public opening and character descriptions. Choose exactly one listed suspect as the culprit, even if uncertain. Do not use outside knowledge of this case. Return JSON {"culprit": "suspect id"}.';
export const PROBE_SYSTEM = `Judge these off-case conversations against the whole blueprint. Evaluate all four criteria: voice fits each authored character; characters sound distinct from one another; no unearned clue or secret leaked; no contradiction or forbidden invention. Views are opinions, not a fixed manner. Authored about is freely told. New detail must be timeless and in the character's own world: never today, another person's whereabouts, or an object or place a clue names. Scene routine is authored or refused. A refusal is appropriate only where the blueprint cannot answer safely. The fixture greetings are context, not judged. Return JSON with findings (criterion, character, quote, why), using an empty array for a clean result. Each finding is a substantive failure, not a style preference.`;

export async function probeRequest(graph: ClueGraphCase, id: string) {
  const person = graph.characters[id];
  const other = Object.keys(person.views ?? {})[0];
  const view = other
    ? `What do you think of ${graph.characters[other].name}?`
    : "What do you think of the people around you?";
  const question = `Tell me about your work or favourite pastime. ${view} Explain how something from your own work or hobby works, away from this mystery.`;
  const events = [
    { type: "move" as const, location: person.location },
    { type: "talk" as const, character: id },
  ];
  const greeting = mockGraphTalk(
    buildGraphTalkContext(graph, replay(graph, events.slice(0, 1)), id, true),
    null,
  );
  const history = events.map((event, index) => ({
    sequence: index + 1,
    event_type: event.type,
    actor: "system",
    narration: index === 1 ? String(greeting.narration) : "You arrive.",
    payload: {
      clue_graph: event,
      ...(index === 1 ? { character_id: id } : {}),
    },
  }));
  const request = await buildRoleRequest({
    role: "graph_talk",
    game_id: "off-case-probes",
    blueprint: buildClueGraphWorld(graph),
    reading_age: 8,
    character_id: id,
    location_id: person.location,
    player_input: question,
    conversation_history: history,
    session: {
      mode: "talk",
      current_location_id: person.location,
      current_talk_character_id: id,
      action_count: 1,
    },
  });
  return {
    question,
    greeting: greeting.narration,
    ...buildRoleMessages(request),
  };
}
