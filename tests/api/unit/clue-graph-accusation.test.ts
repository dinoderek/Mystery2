// The accusation on a clue-graph case: a dialogue the judge leads and decides.
// The engine's guards over the judge's answer, the accusations spent and the
// turn cap, what the judge and the closing scene are given, and the mock judge.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { buildClueGraphWorld, validateClueGraph, type ClueGraphCase } from "@my2/shared";
import {
  JUDGE_TURNS,
  accusationRuleLine,
  accusationsLeft,
  hasProbed,
  judgeTurnsLeft,
} from "../../../packages/game-engine/src/accusations.ts";
import {
  caseFile,
  culpritOf,
  endingContext,
  judgeContext,
  settleJudgeLine,
  sufficientArguments,
} from "../../../packages/game-engine/src/clue-graph/accusation.ts";
import { startPlay, type ClueGraphEvent, type ClueGraphPlay } from "../../../packages/game-engine/src/clue-graph/play.ts";
import { buildRoleRequest } from "../../../packages/game-engine/src/role-request.ts";
import { createAIProviderFromProfile, mockGraphJudge } from "../../../packages/game-engine/src/ai-provider.ts";
import { parseGraphEndingOutput, type GraphJudgeOutput } from "../../../packages/game-engine/src/ai-contracts.ts";
import { assertRoleContextSafety } from "../../../packages/game-engine/src/ai-context.ts";
import { confessionClues } from "../../../packages/shared/src/clue-graph-reach.ts";

function load(file: string): ClueGraphCase {
  return validateClueGraph(JSON.parse(fs.readFileSync(`blueprints/clue-graph/${file}.json`, "utf8")));
}

const graph = load("greenhouse-prizewinner");

/** A play holding `held`. */
function holding(held: string[]): ClueGraphPlay {
  return { ...startPlay(graph), held };
}

/** The case's events as a game history records them, with each clue's saved line. */
function history(events: ClueGraphEvent[], after: Array<{ event_type: string; payload: Record<string, unknown> }> = []) {
  const played = events.map((event, index) => ({
    sequence: index + 2,
    event_type: { move: "move", search: "search", talk: "talk", line: "ask" }[event.type],
    actor: "system",
    narration: "…",
    payload: { clue_graph: event },
  }));
  return [
    ...played,
    ...after.map((row, index) => ({ sequence: played.length + index + 2, actor: "system", narration: "Who did it?", ...row })),
  ];
}

/** A saved line of the open accusation: the judge's move, and its ruling when it ruled. */
function judged(move: GraphJudgeOutput["move"], { accused = "toby" as string | null, cited = [] as string[], ruling = null as GraphJudgeOutput["ruling"], spent = false } = {}) {
  return {
    event_type: "accuse_failed",
    payload: {
      role: "graph_judge",
      judge_result: "continue",
      spent,
      clue_graph_accusation: { accused, cited, move, ruling, hole: ruling === "not_proven" ? "Nothing shows when." : null },
    },
  };
}

/** An earlier accusation spent by a ruling of not proven. */
const SPENT = judged("rule", { ruling: "not_proven", spent: true });

/** What the judge answers, before the engine checks it. */
function answer(fields: Partial<GraphJudgeOutput>): GraphJudgeOutput {
  return { accused_character_id: "toby", cited_clue_ids: [], move: "probe", ruling: null, hole: null, narration: "How?", ...fields };
}

const WELLY_ROUTE = ["clue_welly_prints", "clue_dobbs_crash_time", "clue_thorne_mia_cake"];

/** The investigator holds the welly route: the prints, the crash time and the cake tent. */
const FOUND = history([
  { type: "search", spot: "the smashed pumpkin", notebook: { clue_welly_prints: "Saved: tiny welly prints." } },
  { type: "move", location: "workshop" },
  { type: "talk", character: "dobbs" },
  { type: "line", character: "dobbs", asked: ["clue_dobbs_crash_time"], notebook: { clue_dobbs_crash_time: "Saved: a crash at ten to nine." } },
  { type: "move", location: "thorne_garden" },
  { type: "talk", character: "thorne", notebook: { clue_thorne_mia_cake: "Saved: Mia sold cake at nine.", thorne_never_set_foot: "Saved: never set foot in it." } },
]);
const OPENED = [...FOUND, { sequence: 50, event_type: "accuse_start", actor: "player", narration: "Who did it?", payload: { role: "accusation_start" } }];

describe("the judge's answer, as the engine settles it", () => {
  it("recognizes the lark evidence before and after Oscar corrects his alibi", () => {
    const train = load("midnight-train");
    const investigation: ClueGraphEvent[] = [
      { type: "search", spot: "the glass case" },
      { type: "move", location: "cafe" },
      { type: "talk", character: "jack" },
      { type: "line", character: "jack", opened: ["jack_admits"] },
      { type: "line", character: "jack", opened: ["jack_corridor"] },
      { type: "move", location: "dinosaur_hall" },
      { type: "talk", character: "oscar" },
    ];
    const before = judgeContext(train, history(investigation));
    const after = judgeContext(train, history([...investigation, { type: "line", character: "oscar", opened: ["oscar_up"] }]));
    expect(before.taken_back).not.toContain("oscar_with_jack");
    expect(after.taken_back).toContain("oscar_with_jack");
    const evidence = "jack_admits jack_corridor ev_case_wool tell_oscar_sock";
    expect(mockGraphJudge({ ...before, must_rule: true }, `Oscar oscar_with_jack ${evidence}`).ruling).toBe("proven");
    expect(mockGraphJudge({ ...after, must_rule: true }, `Oscar oscar_up ${evidence}`).ruling).toBe("proven");
    expect(mockGraphJudge({ ...after, must_rule: true }, "Oscar oscar_up").ruling).toBe("not_proven");
    expect(confessionClues(train)).toEqual(["oscar_confession"]);
  });

  it("wins on a ruling of proven for the culprit with a held clue cited", () => {
    const line = settleJudgeLine(graph, OPENED, answer({ move: "rule", ruling: "proven", cited_clue_ids: ["clue_welly_prints"] }));
    expect(line).toMatchObject({ result: "win", spent: false, saved: { accused: "toby", cited: ["clue_welly_prints"], move: "rule", ruling: "proven", hole: null } });
  });

  it("never wins a ruling of proven for anyone but the culprit, whatever the judge cites: a contract failure", () => {
    const innocent = Object.keys(graph.characters).filter((id) => id !== culpritOf(graph).character);
    expect(innocent.length).toBeGreaterThan(0);
    for (const accused of innocent) {
      expect(() => settleJudgeLine(graph, OPENED, answer({ accused_character_id: accused, move: "rule", ruling: "proven", cited_clue_ids: WELLY_ROUTE })))
        .toThrow("Invalid AI graph_judge output: a ruling of proven on someone who did not do it");
    }
    // Nobody named is no one the case can be won on either.
    expect(() => settleJudgeLine(graph, OPENED, answer({ accused_character_id: null, move: "rule", ruling: "proven", cited_clue_ids: WELLY_ROUTE }))).toThrow(/did not do it/);
  });

  it("never wins a ruling of proven with no held clue cited that still stands: a right name alone, clues not held, or a statement taken back", () => {
    expect(() => settleJudgeLine(graph, OPENED, answer({ move: "rule", ruling: "proven" }))).toThrow("a ruling of proven with no held clue cited that still stands");
    expect(() => settleJudgeLine(graph, OPENED, answer({ move: "rule", ruling: "proven", cited_clue_ids: ["toby_confession"] }))).toThrow(/no held clue cited/);
    // Mr. Thorne's measuring takes back that he never set foot there: held, but no longer standing.
    const measured = history([
      { type: "search", spot: "the smashed pumpkin", notebook: { clue_boot_prints: "Saved: boot prints." } },
      { type: "move", location: "thorne_garden" },
      { type: "talk", character: "thorne", notebook: { thorne_never_set_foot: "Saved: never." } },
      { type: "line", character: "thorne", opened: ["clue_thorne_measured"], notebook: { clue_thorne_measured: "Saved: measured it." } },
    ], [{ event_type: "accuse_start", payload: { role: "accusation_start" } }]);
    expect(() => settleJudgeLine(graph, measured, answer({ move: "rule", ruling: "proven", cited_clue_ids: ["thorne_never_set_foot"] }))).toThrow(/still stands/);
  });

  it("drops a cited clue the investigator does not hold", () => {
    const line = settleJudgeLine(graph, OPENED, answer({ cited_clue_ids: ["clue_welly_prints", "toby_confession"] }));
    expect(line.saved.cited).toEqual(["clue_welly_prints"]);
    expect(line.notHeld).toEqual(["toby_confession"]);
  });

  it("refuses someone the case does not hold", () => {
    expect(() => settleJudgeLine(graph, OPENED, answer({ accused_character_id: "nobody_here" }))).toThrow(`accused "nobody_here" is not in the case`);
  });

  it("keeps whoever was last named and every clue cited, through the conversation", () => {
    const said = [...OPENED, judged("probe", { accused: "mia", cited: ["clue_thorne_mia_cake"] }), judged("probe", { accused: "toby", cited: ["clue_welly_prints"] })];
    const line = settleJudgeLine(graph, said, answer({ accused_character_id: null, cited_clue_ids: ["clue_dobbs_crash_time"] }));
    expect(line.saved).toMatchObject({ accused: "toby", cited: ["clue_thorne_mia_cake", "clue_welly_prints", "clue_dobbs_crash_time"] });
    // So a ruling of proven late in the conversation rests on everything it cited.
    expect(settleJudgeLine(graph, said, answer({ accused_character_id: null, move: "rule", ruling: "proven" })).result).toBe("win");
  });

  it("spends the accusation on a ruling of not proven, saving its hole, and loses on the last", () => {
    const ruling = answer({ move: "rule", ruling: "not_proven", hole: "Nothing shows when." });
    expect(settleJudgeLine(graph, OPENED, ruling)).toMatchObject({ result: null, spent: true, saved: { ruling: "not_proven", hole: "Nothing shows when." } });
    expect(settleJudgeLine(graph, [...OPENED, SPENT], ruling)).toMatchObject({ result: null, spent: true });
    expect(settleJudgeLine(graph, [SPENT, SPENT, ...OPENED], ruling)).toMatchObject({ result: "lose", spent: true });
    // A question spends nothing.
    expect(settleJudgeLine(graph, [SPENT, SPENT, ...OPENED], answer({ move: "doubt" }))).toMatchObject({ result: null, spent: false });
  });

  it("forces a ruling at the turn cap: the judge is told it must rule, and any other move fails", () => {
    const capped = [...OPENED, ...Array.from({ length: JUDGE_TURNS - 1 }, () => judged("clarify"))];
    expect(JUDGE_TURNS).toBeGreaterThanOrEqual(5);
    expect(JUDGE_TURNS).toBeLessThanOrEqual(8);
    expect(judgeContext(graph, capped)).toMatchObject({ turns_left: 1, must_rule: true });
    expect(judgeContext(graph, capped.slice(0, -1))).toMatchObject({ turns_left: 2, must_rule: false });
    for (const move of ["clarify", "probe", "doubt"] as const)
      expect(() => settleJudgeLine(graph, capped, answer({ move }))).toThrow(`the judge must rule on its last turn, not "${move}"`);
    expect(settleJudgeLine(graph, capped, answer({ move: "rule", ruling: "not_proven", hole: "Nothing shows how." })).spent).toBe(true);
    // A spent accusation starts the count again.
    expect(judgeTurnsLeft([...capped, SPENT])).toBe(JUDGE_TURNS);
  });
});

describe("spending, and what the rule line says", () => {
  it("leaves back free until the judge's first probing question, and spends it after", () => {
    expect(hasProbed(OPENED)).toBe(false);
    expect(hasProbed([...OPENED, judged("clarify"), judged("clarify")])).toBe(false);
    expect(hasProbed([...OPENED, judged("clarify"), judged("probe")])).toBe(true);
    expect(hasProbed([...OPENED, judged("probe"), judged("doubt")])).toBe(true);
    // A spent accusation is closed: the next one starts free.
    expect(hasProbed([...OPENED, judged("probe"), SPENT])).toBe(false);
  });

  it("tells only the accusations left and what back costs, never how many answers remain", () => {
    const lines = [3, 2, 1].flatMap((left) => [
      accusationRuleLine(left, { opening: true }),
      accusationRuleLine(left),
      accusationRuleLine(left, { backSpends: true }),
    ]);
    expect(lines).toContain('You have 2 accusations left. Type "back" to investigate more: that uses up this accusation.');
    expect(lines).toContain('This is your last accusation. Typing "back" now ends the case.');
    for (const line of lines) expect(line).not.toMatch(/answer|hears|rounds?\b|turns?\b/i);
  });

  it("reads the accusations left and the conversation from the saved rulings, never asking again", () => {
    // What a replay or a resumed game reads: the events alone.
    const saved = [SPENT, ...OPENED, judged("probe", { accused: "mia", cited: ["clue_thorne_mia_cake"] })];
    expect(accusationsLeft(saved)).toBe(2);
    expect(judgeContext(graph, saved).so_far).toEqual({ accused: "mia", cited: ["clue_thorne_mia_cake"], moves: ["probe"] });
    expect(accusationsLeft([...saved, { event_type: "accuse_resolved", payload: { judge_result: "lose" } }])).toBe(1);
  });
});

describe("what the judge is given", () => {
  const blueprint = buildClueGraphWorld(graph);
  const session = { mode: "accuse" as const, current_location_id: "greenhouse", current_talk_character_id: null, action_count: 4 };
  const request = (conversation_history: unknown[], player_input = "It was Toby.") =>
    buildRoleRequest({ game_id: "case", blueprint, reading_age: 10, session, role: "graph_judge", player_input, conversation_history } as Parameters<typeof buildRoleRequest>[0]);

  it("gives the judge the whole case, the notebook as its saved lines, and the conversation's record", async () => {
    const { context } = await request([...OPENED, judged("probe", { cited: ["clue_welly_prints"] })]);
    const given = context.graph_judge_context!;
    expect(given.case).toMatchObject({
      culprit: "toby",
      what_happened: graph.conclusions.culprit_toby.text,
      motive: graph.truth.motive,
      timeline: graph.truth.timeline,
      sufficient_arguments: sufficientArguments(graph),
    });
    expect(given.case.clues.map((clue) => clue.id)).toEqual(Object.keys(graph.clues));
    expect(given.case.conclusions.map((conclusion) => conclusion.id)).toEqual(Object.keys(graph.conclusions));
    expect(given.case.sufficient_arguments).toContainEqual(WELLY_ROUTE);
    expect(given.notebook.map((entry) => [entry.id, entry.text])).toEqual(expect.arrayContaining(
      [...WELLY_ROUTE, "thorne_never_set_foot"].map((id) => [id, expect.stringMatching(/^Saved: /)]),
    ));
    expect(given).toMatchObject({ so_far: { accused: "toby", cited: ["clue_welly_prints"], moves: ["probe"] }, turns_left: JUDGE_TURNS - 1, must_rule: false, last_accusation: false });
    // Only the open accusation: the investigation's narration stays in the notebook.
    expect(context.conversation_history.map((entry) => entry.event_type)).toEqual(["accuse_start", "accuse_failed"]);
    expect("graph_accusation_context" in context).toBe(false);
  });

  it("tells the judge which held clues clear whom, and which statements were taken back", () => {
    expect(judgeContext(graph, FOUND)).toMatchObject({ cleared: [{ person: "mia", by: ["clue_dobbs_crash_time", "clue_thorne_mia_cake"] }], taken_back: [] });
    // Mr. Thorne's measuring takes back that he never set foot in the greenhouse.
    const measured = history([
      { type: "search", spot: "the smashed pumpkin", notebook: { clue_boot_prints: "Saved: boot prints." } },
      { type: "move", location: "thorne_garden" },
      { type: "talk", character: "thorne", notebook: { thorne_never_set_foot: "Saved: never." } },
      { type: "line", character: "thorne", opened: ["clue_thorne_measured"], notebook: { clue_thorne_measured: "Saved: measured it." } },
    ]);
    expect(judgeContext(graph, measured).taken_back).toEqual(["thorne_never_set_foot"]);
  });

  it("is the only role that may carry the case", async () => {
    const { context } = await request(OPENED);
    expect(() => assertRoleContextSafety("graph_ending", { ...context, role_name: "graph_ending" })).toThrow(/judge's case/);
  });

  it("holds the standard, and never lets the judge confirm or deny a name", async () => {
    const { prompt } = await request(OPENED);
    for (const rule of [
      "proven when a fair adult would accept it",
      "A right name earns nothing by itself",
      "Never confirm or deny whether the name is right, before a ruling or in a ruling of not_proven",
      "once you have probed or doubted at least once and more questions would not change your ruling, rule",
      "Doubt only with what the notebook points to",
      "their own denial, a step nobody saw, or someone else using their things is no doubt",
      "Nor is a chance that nothing held suggests",
      "taking as settled only what the notebook shows",
      "rule proven, even if the investigator cannot say every step",
      "a statement taken back proves nothing",
      "when must_rule is true you must rule now",
      "turns_left counts your answers left",
      "never state a fact the notebook does not hold",
    ]) expect(prompt).toContain(rule);
  });

  it.each(["greenhouse-prizewinner", "dragon-crown"])("records the judge's prompt and context on %s", async (file) => {
    const caseGraph = load(file);
    const first = Object.keys(caseGraph.clues).find((id) => caseGraph.clues[id].kind === "evidence")!;
    const conversation = [
      { sequence: 2, event_type: "search", actor: "system", narration: "…", payload: { clue_graph: { type: "search", notebook: { [first]: `Saved line for ${first}.` } } } },
      { sequence: 3, event_type: "accuse_start", actor: "player", narration: "Who did it?", payload: { role: "accusation_start" } },
    ];
    const { prompt, context } = await buildRoleRequest({
      game_id: "case", blueprint: buildClueGraphWorld(caseGraph), reading_age: 8, session: { ...session, current_location_id: caseGraph.opening.location },
      role: "graph_judge", player_input: "I think it was someone with a reason.", conversation_history: conversation,
    } as Parameters<typeof buildRoleRequest>[0]);
    await expect(JSON.stringify({ prompt, context }, null, 2)).toMatchFileSnapshot(`snapshots/narrator/graph_judge.${file}.json`);
  });
});

describe("the mock judge", () => {
  const context = (sofar: { accused?: string | null; cited?: string[]; moves?: GraphJudgeOutput["move"][] } = {}, mustRule = false) => ({
    ...judgeContext(graph, FOUND),
    so_far: { accused: sofar.accused ?? null, cited: sofar.cited ?? [], moves: sofar.moves ?? [] },
    must_rule: mustRule,
  });

  it("asks who, then why, then probes once, and doubts once against less than a whole argument", () => {
    expect(mockGraphJudge(context(), "Somebody did it.")).toMatchObject({ move: "clarify", accused_character_id: null });
    expect(mockGraphJudge(context(), "It was Toby.")).toMatchObject({ move: "clarify", accused_character_id: "toby", cited_clue_ids: [] });
    expect(mockGraphJudge(context(), "It was Toby: clue_welly_prints.")).toMatchObject({ move: "probe", cited_clue_ids: ["clue_welly_prints"] });
    expect(mockGraphJudge(context({ accused: "toby", cited: ["clue_welly_prints"], moves: ["probe"] }), "He did.")).toMatchObject({ move: "doubt" });
    // A whole argument on the culprit leaves nothing to doubt: it rules.
    expect(mockGraphJudge(context({ accused: "toby", cited: WELLY_ROUTE, moves: ["probe"] }), "He did.")).toMatchObject({ move: "rule", ruling: "proven" });
  });

  it("counts a doubt as probing, as the engine does: after one it rules, with no probe of its own", () => {
    const doubted = { accused: "toby", moves: ["doubt"] as GraphJudgeOutput["move"][] };
    expect(mockGraphJudge(context({ ...doubted, cited: WELLY_ROUTE }), "He did.")).toMatchObject({ move: "rule", ruling: "proven" });
    expect(mockGraphJudge(context({ ...doubted, cited: ["clue_welly_prints"] }), "He did.")).toMatchObject({ move: "rule", ruling: "not_proven" });
  });

  it("rules proven only on the culprit with a whole sufficient argument cited, else not proven with its hole", () => {
    const after = { accused: "toby", moves: ["probe", "doubt"] as GraphJudgeOutput["move"][] };
    expect(mockGraphJudge(context({ ...after, cited: WELLY_ROUTE }), "That is all.")).toMatchObject({ move: "rule", ruling: "proven", hole: null });
    expect(mockGraphJudge(context({ ...after, cited: ["clue_welly_prints"] }), "That is all.")).toMatchObject({ move: "rule", ruling: "not_proven", hole: expect.any(String) });
    expect(mockGraphJudge(context({ ...after, accused: "mia", cited: WELLY_ROUTE }), "That is all.")).toMatchObject({ ruling: "not_proven" });
  });

  it("rules at once when it must", () => {
    expect(mockGraphJudge(context({}, true), "Somebody did it.")).toMatchObject({ move: "rule", ruling: "not_proven" });
  });
});

describe("the closing scene", () => {
  const blueprint = buildClueGraphWorld(graph);
  const session = { mode: "accuse" as const, current_location_id: "greenhouse", current_talk_character_id: null, action_count: 4 };
  const request = (role: "graph_ending" | "graph_case_question", outcome: "win" | "lose" = "win", actionCount = session.action_count) =>
    buildRoleRequest({
      game_id: "case", blueprint, reading_age: 10, session: { ...session, action_count: actionCount }, role,
      player_input: "It was Toby.", outcome, cited: ["clue_welly_prints"], conversation_history: OPENED,
    } as Parameters<typeof buildRoleRequest>[0]);

  it("gives the closing scene the action count to say", async () => {
    const ending = await request("graph_ending", "win", 12);
    expect((ending.context.graph_accusation_context as { ending: { action_count: number } }).ending.action_count).toBe(12);
    expect(ending.prompt).toContain("ending.action_count is how many actions the case took");
    const mock = createAIProviderFromProfile({ provider: "mock", model: "mock" });
    const worded = await mock.generateRoleOutput({ role: "graph_ending", prompt: ending.prompt, context: ending.context, parse: parseGraphEndingOutput });
    expect(worded.narration).toContain("The case took 12 actions.");
  });

  it("tells the closing scene of a win the held clues the argument cited", () => {
    const showed = (cited: string[]) => {
      const { ending } = endingContext(graph, holding(WELLY_ROUTE), "win", cited);
      return ending.outcome === "win" ? ending.showed_it : null;
    };
    expect(showed(["clue_welly_prints", "toby_confession"])).toEqual(["clue_welly_prints"]);
    expect(confessionClues(graph)).toEqual(["toby_confession"]);
  });

  it("refuses an ending in any context but the closing scene's", async () => {
    const { context } = await request("graph_ending", "lose");
    expect(() => assertRoleContextSafety("graph_judge", { ...context, role_name: "graph_judge" })).toThrow(/ending/);
  });

  it("gives the closing scene of a win the culprit conclusion and the motive, not the timeline", async () => {
    const { role, context } = await request("graph_ending", "win");
    expect(role).toBe("graph_ending");
    expect(context.graph_accusation_context).toMatchObject({
      ending: { outcome: "win", culprit: "Toby", what_happened: graph.conclusions.culprit_toby.text, motive: graph.truth.motive },
    });
    expect(JSON.stringify(context)).not.toContain(graph.truth.timeline[0]);
  });

  it("gives the closing scene of a loss nothing of the answer, so the case can be played again", async () => {
    const { context, prompt } = await request("graph_ending", "lose");
    expect(context.graph_accusation_context).toMatchObject({ ending: { outcome: "lose" } });
    const told = JSON.stringify(context);
    expect(told).not.toContain(graph.truth.motive);
    expect(told).not.toContain(graph.conclusions.culprit_toby.text);
    expect(prompt).toContain("Do not say or hint who did it");
  });

  it("answers a question after a win from the whole truth, and no other role may carry it", async () => {
    const { role, context } = await request("graph_case_question");
    expect(role).toBe("graph_case_question");
    const file = caseFile(graph, holding(WELLY_ROUTE));
    expect(context.graph_case_question_context).toMatchObject({
      culprit: "Toby",
      motive: graph.truth.motive,
      timeline: graph.truth.timeline,
      conclusions: file.conclusions,
      false_statements: file.false_statements,
    });
    expect(file.conclusions).not.toContain(graph.conclusions.culprit_toby.text);
    expect(file.false_statements.every((entry) => entry.why.length > 0)).toBe(true);
    expect(() => assertRoleContextSafety("graph_ending", { ...context, role_name: "graph_ending" })).toThrow(/case file/);
  });

  it("reads a question with the closing scene and the questions before it, each with its words", async () => {
    const asked = [
      ...FOUND,
      { sequence: 90, event_type: "accuse_resolved", actor: "system", narration: "You solved it!", payload: { player_reasoning: "It was Toby." } },
      { sequence: 91, event_type: "case_question", actor: "player", narration: "He was scared.", payload: { player_input: "Why did Toby hide it?" } },
    ];
    const { context } = await buildRoleRequest({
      game_id: "case", blueprint, reading_age: 10, session: { ...session, mode: "ended" },
      role: "graph_case_question", player_input: "And why blame Mr. Thorne?", conversation_history: asked,
    } as Parameters<typeof buildRoleRequest>[0]);
    expect(context.conversation_history.map((entry) => entry.event_type)).toEqual(["accuse_resolved", "case_question"]);
    expect(context.conversation_history[1].payload).toMatchObject({ player_input: "Why did Toby hide it?" });
  });
});

describe("the checklist the judge replaced", () => {
  // Spelled in pieces, so this test does not name them itself.
  const GONE = [
    ["ROUNDS", "PER", "ACCUSATION"].join("_"),
    ["rounds", "Heard"].join(""),
    ["closes", "Accusation"].join(""),
    ["function", "proves("].join(" "),
    ["supporting", "Clues"].join(""),
    ["accusation", "Reply"].join(""),
    ["missing", "Reply"].join(""),
    ["missing", "OnRoute"].join(""),
    ["accusation", "Routes"].join(""),
    ["alternative", "People"].join(""),
    ["question", "Lead"].join(""),
    ["REPLY", "KINDS"].join("_"),
    ["GRAPH", "ACCUSATION", "PROMPT"].join("_"),
    ["GRAPH", "ACCUSATION", "ROUND", "PROMPT"].join("_"),
    ["reply", "kind"].join("_"),
    // The two retired roles, as names: `graph_accusation_context` stays, for the closing scene.
    ["graph", "accusation", "round"].join("_"),
    `"${["graph", "accusation"].join("_")}"`,
    `\`${["graph", "accusation"].join("_")}\``,
  ];

  it("is gone from the repo, but for the diary", () => {
    const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean)
      .filter((file) => file !== "docs/diary.md" && fs.existsSync(file) && !/\.(png|jpe?g|webp|gif|ico|woff2?)$/.test(file));
    const found = files.flatMap((file) => {
      const text = fs.readFileSync(file, "utf8");
      return GONE.filter((name) => text.includes(name)).map((name) => `${file}: ${name}`);
    });
    expect(found).toEqual([]);
  });
});
