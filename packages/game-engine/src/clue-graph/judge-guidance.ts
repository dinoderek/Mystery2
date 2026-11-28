// What the narrator is told for a clue-graph accusation (`docs/clue-graph.md`,
// "Accusation"), a conversation with the judge. The engine decides each round
// from the graph, the clues held and the conversation (`accusation.ts`); the
// narrator reports only who was named and which of their clues were cited,
// then words what the engine decided, as the judge. Before the case
// is resolved it is given only what the investigator holds, so it cannot tell
// more; the closing scene is given the whole truth and tells it.

/** A shared role's extra guidance on a clue-graph case. */
export function clueGraphRoleGuidance(role: string): string {
  if (role === "accusation_start")
    return `This case is a clue graph. Set the scene from what conversation_history has already told the investigator: name no clue, fact or part of what happened that it does not.`;
  return "";
}

export const GRAPH_ACCUSATION_PROMPT = `You read one line of an accusation in a children's mystery game. You do not answer it and you decide nothing: the game does. You report two things.

The accusation is a conversation with the judge: conversation_history holds what has been said in it so far, the investigator's earlier lines as player_reasoning. The investigator now says: "{{player_input}}"

graph_accusation_context.people is everyone in the case. graph_accusation_context.held is the investigator's notebook: every clue they hold, as the line they keep.
- accused_character_id: the id of the one person this line accuses, however it is put or spelled, read with the conversation so far ("he" can mean whoever they accused before). null when this line names nobody new, or several without choosing: the game keeps whoever they accused before.
- cited_clue_ids: the ids of held clues the investigator uses as evidence in this line: they state its substance or make its point, in their own words, or answer the judge's question with it. Be generous with how they put it and strict with what they say: a word in common is not a citation. A clue not in held is never cited. The game keeps what earlier lines cited.

Return JSON:
{
  "accused_character_id": "an id from people, or null",
  "cited_clue_ids": ["ids from held"]
}`;

export const GRAPH_ACCUSATION_ROUND_PROMPT = `You are the narrator, as the judge hearing an accusation in a children's mystery game: fair, friendly and firm. The accusation is a conversation: conversation_history holds what has been said in it so far, the investigator's earlier lines as player_reasoning and your earlier answers as narration.
{{age_guidance}}
{{style_guidance}}

The investigator says: "{{player_input}}"

The case is not proven yet. graph_accusation_context carries the accused the game holds the investigator to (an id in people, or null), held (the clues they have cited so far in this accusation), and reply (the engine's answer). Argue back with that reply; do not choose another kind.
- kind "clarify", need "who": they have not said who they accuse. Ask plainly who they think did it.
- kind "clarify", need "why": they named someone but have used nothing from their notebook. Ask what they found that shows it. Do not suggest a clue.
- kind "flaw": say plainly what stands against the accusation: cleared_by, the held clues that conflict with it, or retracted, the cited statements taken back and who took them back. Give those details without declaring anyone guilty or innocent.
- kind "alternative": say plainly that nothing they have cited rules out reply.people. Name them, and say the case needs something that shows it was not them. Do not suggest they did it or invent how the clues fit.
- kind "missing": say plainly what the case still lacks: reply.fact_kind, a kind of fact, never an unseen fact to reveal. Do not spend the reply retelling the cited clues.
Be clear about what is missing without giving the answer away: never say which clue would fill the gap, and never say whether the accused is right.
When their words are unclear (something you cannot match to a cited clue, a name you cannot place), ask what they mean.
Answer what they just said: when they added something, say so before saying what is still missing, and do not repeat an earlier answer word for word.
When reply.lead is set, you may point toward that person or place in your own words, as somewhere they could look.
End with one short question they can answer: what shows it, what they mean, or what they could check. They may answer you, add to their case or go and look; do not demand anything.
When graph_accusation_context.closing is true, this is your last answer on this accusation: say what is still missing or unclear, then say kindly that you have heard it out and it stays unproven for now. Ask nothing.
Use only the supplied reply and cited clues. Never identify the culprit, confirm or deny the accused name, or invent a clue, explanation or alternative person. No right-name hint: every missing reply reads the same way.

Return JSON:
{
  "narration": "..."
}`;

export const GRAPH_ENDING_PROMPT = `You are the narrator closing a children's mystery game. The case is over.
{{age_guidance}}
{{style_guidance}}

The investigator's last words: "{{player_input}}"

graph_accusation_context.ending is the whole truth, and now you tell all of it:
- outcome "win": celebrate that they solved it, and the clues in showed_it (ids from held) that showed it. Outcome "lose": say kindly that this time the answer got away, never blaming them.
- Then tell the whole account, simply and in order: who did it (culprit), what happened (what_happened), every step of timeline, and why (motive). Keep every name, time, place and object. Add nothing, and contradict none of it.
- ending.action_count is how many actions the case took (moves, searches and conversations started). It is the one game number you may mention: say it once, plainly, as part of the celebration or the kind goodbye.
The whole account may run past the length above: tell every step, simply. The case is over: do not end with a question.

Return JSON:
{
  "narration": "..."
}`;
