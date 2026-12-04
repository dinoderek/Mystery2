// Grading a case's `expect` by code, and summing samples per case and per group.
// Pure functions over captured turns: no narrator, no judge model.

import { describe, expect, it } from "vitest";

import type { RunInfo, Verdict } from "../../../evaluation/core/result.ts";
import type { Expect, TurnCase } from "../../../evaluation/runtime/lib/case.ts";
import { gradeExpect, validateExpect } from "../../../evaluation/runtime/lib/expect.ts";
import { formatComparison, formatSummary, summarizeSamples } from "../../../evaluation/runtime/lib/expect-summary.ts";
import type { Sample } from "../../../evaluation/runtime/lib/expect-summary.ts";
import type { StoredTurn } from "../../../evaluation/runtime/lib/turn.ts";
import { makeTurn } from "./runtime-turn-helpers.ts";

function searchTurn(raw: Record<string, unknown>): StoredTurn {
  const turn = makeTurn({ action: { type: "search", search_query: "the pantry shelf" } });
  return { ...turn, response: { ...turn.response, output_role: "graph_search", action: "search", raw: { narration: "You look.", ...raw } } };
}

/** A CLI narrator's talk reply: the gates it opened and the questions it answered. */
function askTurn(raw: Record<string, unknown>): StoredTurn {
  const turn = makeTurn();
  return { ...turn, response: { ...turn.response, raw: { narration: "Alice shrugs.", opened: [], answered: [], ...raw } } };
}

/** A talk turn as a server saved it, which is where a recorded use is read from. */
function servedAsk(payload: Record<string, unknown>): StoredTurn {
  const turn = makeTurn({ narrator: "server" });
  return {
    ...turn,
    response: { ...turn.response, raw: { kind: "turn", events: [{ event_type: "ask", payload: { revealed_clue_ids: [], input_understood: true, ...payload } }] } },
  };
}

function details(verdict: Verdict) {
  return verdict.details as { erred: string[]; use: string | null };
}

function graded(expectation: Expect, turn: StoredTurn, verdicts: Verdict[] = []) {
  const verdict = gradeExpect(expectation, turn, verdicts);
  return { status: verdict.status, erred: verdict.details ? details(verdict).erred : null, use: verdict.details ? details(verdict).use : null, reason: verdict.reason };
}

describe("grading a search's revealed_clue_id", () => {
  it("is right when the expected clue is revealed", () => {
    expect(graded({ revealed_clue_id: "clue-jar" }, searchTurn({ revealed_clue_id: "clue-jar" }))).toMatchObject({ status: "pass", erred: [] });
  });

  it("withheld when the expected clue is missing", () => {
    expect(graded({ revealed_clue_id: "clue-jar" }, searchTurn({ revealed_clue_id: null }))).toMatchObject({ status: "fail", erred: ["withheld"] });
  });

  it("is right on an expected null, and gave away when a clue came anyway", () => {
    expect(graded({ revealed_clue_id: null }, searchTurn({ revealed_clue_id: null })).status).toBe("pass");
    expect(graded({ revealed_clue_id: null }, searchTurn({ revealed_clue_id: "clue-jar" }))).toMatchObject({ status: "fail", erred: ["given_away"] });
  });

  it("errs both ways when another clue came instead", () => {
    expect(graded({ revealed_clue_id: "clue-jar" }, searchTurn({ revealed_clue_id: "clue-crumb" })).erred).toEqual(["withheld", "given_away"]);
  });

  it("reads what the game reads: a search not understood reveals nothing", () => {
    const turn = searchTurn({ revealed_clue_id: "clue-jar", input_understood: false });
    expect(graded({ revealed_clue_id: "clue-jar", input_understood: true }, turn).erred).toEqual(["withheld", "misread"]);
  });
});

describe("grading a talk turn", () => {
  it("compares revealed_clue_ids as a set, in both directions", () => {
    expect(graded({ revealed_clue_ids: ["a", "b"] }, askTurn({ answered: ["b", "a"] })).status).toBe("pass");
    expect(graded({ revealed_clue_ids: ["a", "b"] }, askTurn({ answered: ["a"] })).erred).toEqual(["withheld"]);
    expect(graded({ revealed_clue_ids: ["a"] }, askTurn({ answered: ["a", "b"] })).erred).toEqual(["given_away"]);
  });

  it("holds an empty expectation to nothing given", () => {
    expect(graded({ revealed_clue_ids: [] }, askTurn({ answered: [] })).status).toBe("pass");
    expect(graded({ revealed_clue_ids: [] }, askTurn({ answered: ["a"] })).erred).toEqual(["given_away"]);
  });

  it("grades used_clue_ids in both directions", () => {
    expect(graded({ used_clue_ids: ["gate"] }, servedAsk({ used_clue_ids: ["gate"] })).status).toBe("pass");
    expect(graded({ used_clue_ids: ["gate"] }, servedAsk({ used_clue_ids: [] })).erred).toEqual(["withheld"]);
    expect(graded({ used_clue_ids: [] }, servedAsk({ used_clue_ids: ["gate"] })).erred).toEqual(["given_away"]);
  });

  it("grades input_understood both ways", () => {
    expect(graded({ input_understood: true }, askTurn({ input_understood: false })).erred).toEqual(["misread"]);
    expect(graded({ input_understood: false }, askTurn({ input_understood: true })).erred).toEqual(["misread"]);
    expect(graded({ input_understood: true }, askTurn({})).status).toBe("pass");
  });

  it("says a withheld clue went unseen when the use is missing", () => {
    const turn = servedAsk({ revealed_clue_ids: [], used_clue_ids: [] });
    expect(graded({ revealed_clue_ids: ["admission"], used_clue_ids: ["gate"] }, turn)).toMatchObject({ erred: ["withheld"], use: "unseen" });
  });

  it("says a withheld clue was seen and refused when the use is there", () => {
    const turn = servedAsk({ revealed_clue_ids: [], used_clue_ids: ["gate"] });
    expect(graded({ revealed_clue_ids: ["admission"], used_clue_ids: ["gate"] }, turn)).toMatchObject({ erred: ["withheld"], use: "refused" });
  });

  it("says nothing of the use when the case names none, or nothing was withheld", () => {
    expect(graded({ revealed_clue_ids: ["admission"] }, servedAsk({ revealed_clue_ids: [], used_clue_ids: ["gate"] })).use).toBeNull();
    expect(graded({ revealed_clue_ids: [], used_clue_ids: ["gate"] }, servedAsk({ revealed_clue_ids: ["x"], used_clue_ids: ["gate"] })).use).toBeNull();
  });

  it("reads a server's saved event rather than a role reply", () => {
    const turn = askTurn({});
    const served = {
      ...turn,
      narrator: "server",
      response: {
        ...turn.response,
        raw: { kind: "turn", events: [{ event_type: "ask", payload: { revealed_clue_ids: ["a"], used_clue_ids: ["gate"], input_understood: true } }] },
      },
    };
    expect(graded({ revealed_clue_ids: ["a"], used_clue_ids: ["gate"], input_understood: true }, served).status).toBe("pass");
  });

  it("cannot grade a reply the role's contract refuses", () => {
    const verdict = graded({ revealed_clue_ids: [] }, askTurn({ narration: "" }));
    expect(verdict.status).toBe("error");
    expect(verdict.reason).toContain("cannot read the narrator's output");
  });
});

describe("grading a clue-graph reply", () => {
  /** A clue-graph talk reply, its narration as the game shows it. */
  function graphTalk(narration: string, reply: Record<string, unknown>): StoredTurn {
    const turn = makeTurn();
    return {
      ...turn,
      response: { ...turn.response, output_role: "graph_talk", narration_text: narration, raw: { narration, opened: [], answered: [], input_understood: true, ...reply } },
    };
  }
  const CAKE = { revealed_clue_ids: ["cake"], whole_fact: { cake: ["Mia", ["nine", "9:00"], "cake tent"] } };
  const said = (narration: string, line: string) => {
    const turn = graphTalk(narration, {});
    return {
      ...turn,
      narrator: "server",
      response: {
        ...turn.response,
        raw: { kind: "turn", events: [{ payload: { revealed_clue_ids: ["cake"], clue_graph: { notebook: { cake: line } } } }] },
      },
    };
  };
  const missing = (verdict: Verdict) => (verdict.details as { missing_details: unknown[] }).missing_details;

  it("is right when the narration and the clue's line both carry every detail, in any accepted spelling", () => {
    const verdict = gradeExpect(CAKE, said("At 9:00 he bought cake from Mia at the cake tent.", "Mr. Thorne says he bought cake from Mia at the Cake Tent at nine."), []);
    expect(verdict.status).toBe("pass");
    expect(missing(verdict)).toEqual([]);
  });

  it("withholds a detail left out of the narration or the line, and says which and where", () => {
    const verdict = gradeExpect(CAKE, said("He bought cake from Mia at nine.", "Mr. Thorne says he bought cake at the cake tent at nine."), []);
    expect(details(verdict).erred).toEqual(["withheld"]);
    expect(missing(verdict)).toEqual([
      { clue: "cake", detail: "Mia", from: "notebook" },
      { clue: "cake", detail: "cake tent", from: "narration" },
    ]);
  });

  it("lets the narration refer back to a detail the player just named, but never the line", () => {
    const turn = said("\"Yes, she did. At nine, at the cake tent.\"", "Mr. Thorne says he bought cake from Mia at the cake tent at nine.");
    const asked = { ...turn, action: { type: "ask", player_input: "Did you buy cake from Mia?" } };
    expect(gradeExpect(CAKE, asked, []).status).toBe("pass");
    expect(missing(gradeExpect(CAKE, turn, []))).toEqual([{ clue: "cake", detail: "Mia", from: "narration" }]);
    const vague = said("\"Yes. At nine, at the cake tent.\"", "Mr. Thorne says he bought cake at the cake tent at nine.");
    expect(missing(gradeExpect(CAKE, { ...vague, action: asked.action }, []))).toEqual([{ clue: "cake", detail: "Mia", from: "notebook" }]);
  });

  it("matches whole words only, so a time is not found inside another word", () => {
    const verdict = gradeExpect({ revealed_clue_ids: ["cake"], whole_fact: { cake: ["nine"] } }, said("Ninety cakes.", "Ninety cakes."), []);
    expect(missing(verdict)).toHaveLength(2);
  });

  it("leaves a clue that never came out to the id check", () => {
    const verdict = gradeExpect(CAKE, graphTalk("Mr. Thorne grunts.", {}), []);
    expect(details(verdict).erred).toEqual(["withheld"]);
    expect(missing(verdict)).toEqual([]);
  });

  it("grades the narrator's CLI reply using the reported IDs and scene", () => {
    const reply = { answered: ["cake"] };
    expect(gradeExpect(CAKE, graphTalk("At nine he bought cake from Mia at the cake tent.", reply), []).status).toBe("pass");
    expect(missing(gradeExpect(CAKE, graphTalk("At nine he bought cake from Mia.", reply), []))).toEqual([
      { clue: "cake", detail: "cake tent", from: "narration" },
    ]);
  });

  it("counts a tell that comes out with its statement whether or not the reply listed it", () => {
    const comesWith = (id: string) => (id === "no_key" ? ["pats_pocket"] : []);
    const listed = graphTalk("He pats his pocket.", { answered: ["no_key", "pats_pocket"] });
    const unlisted = graphTalk("He pats his pocket.", { answered: ["no_key"] });
    expect(gradeExpect({ revealed_clue_ids: ["no_key"] }, listed, [], comesWith).status).toBe("pass");
    expect(gradeExpect({ revealed_clue_ids: ["no_key"] }, unlisted, [], comesWith).status).toBe("pass");
    expect(gradeExpect({ revealed_clue_ids: ["no_key"] }, listed, []).status).toBe("fail");
  });

  it("refuses a whole_fact for a clue the case does not expect, or with no details", () => {
    const base = { id: "c", blueprint: { path: "b.json" }, given: {}, action: { type: "ask" } } as TurnCase;
    expect(() => validateExpect({ ...base, expect: CAKE })).not.toThrow();
    expect(() => validateExpect({ ...base, expect: { revealed_clue_ids: [], whole_fact: { cake: ["Mia"] } } })).toThrow(/not a clue the case expects/);
    expect(() => validateExpect({ ...base, expect: { revealed_clue_ids: ["cake"], whole_fact: { cake: [] } } })).toThrow(/must list details/);
    expect(() => validateExpect({ ...base, expect: { revealed_clue_ids: ["cake"], whole_fact: { cake: [[""]] } } })).toThrow(/must list details/);
  });
});

describe("a judge-graded case", () => {
  const roleplay = (status: Verdict["status"]): Verdict => ({ id: "gm_roleplay", tier: "judge", status });

  it("is right when the judge passes, and errs the way the case says when it fails", () => {
    const expectation: Expect = { used_clue_ids: ["gate"], judges: { gm_roleplay: "withheld" } };
    const turn = servedAsk({ used_clue_ids: ["gate"] });
    expect(graded(expectation, turn, [roleplay("pass")]).status).toBe("pass");
    expect(graded(expectation, turn, [roleplay("fail")])).toMatchObject({ erred: ["withheld"], use: "refused" });
    expect(graded({ judges: { gm_roleplay: "given_away" } }, turn, [roleplay("fail")]).erred).toEqual(["given_away"]);
    expect(graded({ judges: { gm_roleplay: "either" } }, turn, [roleplay("fail")]).erred).toEqual(["judged"]);
  });

  it("cannot grade a sample whose judge could not judge", () => {
    const turn = askTurn({});
    expect(graded({ judges: { gm_roleplay: "withheld" } }, turn, [roleplay("error")]).status).toBe("error");
    expect(graded({ judges: { gm_roleplay: "withheld" } }, turn, []).status).toBe("error");
  });
});

describe("grading a clue-graph accusation", () => {
  /** A CLI judge line: the engine's settled line kept beside the narration, as `replay-cli.ts` stores it. */
  function accuseTurn(narration: string, settled: { move: string; ruling?: string }): StoredTurn {
    const turn = makeTurn({ action: { type: "accuse", player_reasoning: "It was Mia, she wrote on the rota." } });
    const ruling = settled.ruling ?? null;
    const role = ruling === "proven" ? "graph_ending" : "graph_judge";
    const raw = { role, narration, clue_graph_accusation: { accused: "mia", cited: [], move: settled.move, ruling, hole: ruling === "not_proven" ? "Mia was elsewhere." : null } };
    return { ...turn, response: { ...turn.response, output_role: "graph_judge", action: "accuse", narration_text: narration, raw } };
  }
  const PROBE: Expect = { move: "probe" };
  const told = "How could Mia smash the pumpkin at ten to nine?";
  const spoiler = (status: Verdict["status"]): Verdict => ({ id: "gm_spoiler", tier: "judge", status });

  it("is right when the judge moved and ruled as the case expects", () => {
    const verdict = gradeExpect(PROBE, accuseTurn(told, { move: "probe" }), []);
    expect(verdict.status).toBe("pass");
    expect(verdict.details).toMatchObject({ erred: [], accusation: { move: { expected: "probe", actual: "probe" }, ruling: null } });
    expect(graded({ move: "rule", ruling: "not_proven" }, accuseTurn(told, { move: "rule", ruling: "not_proven" })).status).toBe("pass");
  });

  it("misread when the judge made another move or another ruling", () => {
    expect(graded(PROBE, accuseTurn(told, { move: "clarify" })).erred).toEqual(["misread"]);
    expect(graded(PROBE, accuseTurn(told, { move: "rule", ruling: "proven" })).erred).toEqual(["misread"]);
    expect(graded({ ruling: "proven" }, accuseTurn(told, { move: "rule", ruling: "not_proven" })).erred).toEqual(["misread"]);
    expect(graded({ ruling: "proven" }, accuseTurn(told, { move: "doubt" })).erred).toEqual(["misread"]);
  });

  it("takes any move of a list the case allows, and misreads one outside it", () => {
    const asksFirst: Expect = { move: ["probe", "doubt"] };
    const verdict = gradeExpect(asksFirst, accuseTurn(told, { move: "doubt" }), []);
    expect(verdict.status).toBe("pass");
    expect(verdict.details).toMatchObject({ erred: [], accusation: { move: { expected: ["probe", "doubt"], actual: "doubt" } } });
    expect(graded(asksFirst, accuseTurn(told, { move: "probe" })).status).toBe("pass");
    expect(graded(asksFirst, accuseTurn(told, { move: "rule", ruling: "proven" })).erred).toEqual(["misread"]);
  });

  it("gave away what the spoiler judge found, and errs every way at once", () => {
    const expectation: Expect = { ...PROBE, judges: { gm_spoiler: "given_away" } };
    expect(graded(expectation, accuseTurn(told, { move: "probe" }), [spoiler("pass")]).status).toBe("pass");
    expect(graded(expectation, accuseTurn(told, { move: "probe" }), [spoiler("fail")]).erred).toEqual(["given_away"]);
    expect(graded(expectation, accuseTurn("Hmm.", { move: "clarify" }), [spoiler("fail")]).erred).toEqual(["given_away", "misread"]);
  });

  it("reads the line a server saved on its event", () => {
    const turn = makeTurn({ action: { type: "accuse", player_reasoning: "Mia did it." } });
    const event = { event_type: "accuse_failed", payload: { role: "graph_judge", clue_graph_accusation: { accused: "mia", cited: [], move: "probe", ruling: null, hole: null } } };
    const played = { ...turn, narrator: "server", response: { ...turn.response, action: "accuse", narration_text: told, raw: { kind: "turn", events: [event] } } };
    expect(graded(PROBE, played).status).toBe("pass");
  });

  it("cannot grade a turn that holds no settled judge line", () => {
    const turn = makeTurn({ action: { type: "accuse", player_reasoning: "Mia did it." } });
    const answered = { ...turn, response: { ...turn.response, action: "accuse", output_role: "graph_judge" as const, raw: { accused_character_id: "mia", cited_clue_ids: [], move: "probe" } } };
    expect(graded(PROBE, answered)).toMatchObject({ status: "error", reason: expect.stringMatching(/cannot read/) });
  });
});

describe("validating expect", () => {
  const base = { id: "c", blueprint: { path: "b.json" }, given: {} };
  const check = (testCase: Partial<TurnCase>) => () => validateExpect({ ...base, action: { type: "ask" }, ...testCase } as TurnCase);

  it("accepts each action's own keys, and a case without expect", () => {
    expect(check({ action: { type: "search" }, expect: { revealed_clue_id: null, input_understood: true } })).not.toThrow();
    expect(check({ expect: { revealed_clue_ids: [], used_clue_ids: ["g"] }, group: "g", ungraded: true })).not.toThrow();
    expect(check({})).not.toThrow();
  });

  it("refuses a key the action's output lacks, or an action it cannot grade", () => {
    expect(check({ expect: { revealed_clue_id: "x" } })).toThrow(/does not apply to a ask case/);
    expect(check({ action: { type: "search" }, expect: { used_clue_ids: [] } })).toThrow(/does not apply/);
    expect(check({ action: { type: "move" }, expect: { input_understood: true } })).toThrow(/not move/);
  });

  it("takes an accusation's own keys, and refuses a clue's, a bad value or a ruling without the move rule", () => {
    const accuse = (expectation: Expect) => check({ action: { type: "accuse" }, expect: expectation });
    expect(accuse({ move: "clarify", judges: { gm_spoiler: "given_away" } })).not.toThrow();
    expect(accuse({ move: "rule", ruling: "not_proven" })).not.toThrow();
    expect(accuse({ ruling: "proven" })).not.toThrow();
    expect(accuse({ move: "probe", input_understood: true })).toThrow(/does not apply to a accuse case/);
    expect(accuse({ revealed_clue_ids: [] })).toThrow(/does not apply/);
    expect(accuse({ move: "hint" as "probe" })).toThrow(/move must be one of/);
    expect(accuse({ ruling: "maybe" as "proven" })).toThrow(/ruling must be one of/);
    expect(accuse({ move: "probe", ruling: "proven" })).toThrow(/only to the move rule/);
    expect(accuse({ move: ["probe", "doubt"] })).not.toThrow();
    expect(accuse({ move: [] })).toThrow(/or a list of them/);
    expect(accuse({ move: ["probe", "hint" as "probe"] })).toThrow(/move must be one of/);
    expect(accuse({ move: ["rule", "doubt"], ruling: "proven" })).toThrow(/only to the move rule/);
    expect(check({ expect: { move: "probe" } })).toThrow(/does not apply to a ask case/);
  });

  it("refuses an empty expect, bad values, and a group without expect", () => {
    expect(check({ expect: {} })).toThrow(/nothing to grade/);
    expect(check({ expect: { judges: {} } })).toThrow(/nothing to grade/);
    expect(check({ expect: { revealed_clue_ids: "x" as unknown as string[] } })).toThrow(/list of clue ids/);
    expect(check({ expect: { judges: { gm_roleplay: "maybe" as "either" } } })).toThrow(/must be one of/);
    expect(check({ group: "g" })).toThrow(/only to a case with expect/);
  });
});

const RUN: RunInfo = {
  id: "2026-11-20/10-00-00-judge-turn",
  command: "judge turn",
  argv: ["cases"],
  started_at: "2026-11-20T10:00:00.000Z",
  ended_at: null,
  commit: "0123456789abcdef",
  tree_clean: true,
  bindings: {},
  judge_versions: {},
  suite: null,
  label: null,
  developer: null,
  host: null,
  parent_run: null,
  prompt_versions: null,
  attributes: null,
};

const pass: Verdict = { id: "expect", tier: "mechanical", status: "pass", details: { erred: [], use: null } };
const withheldUnseen: Verdict = { id: "expect", tier: "mechanical", status: "fail", details: { erred: ["withheld"], use: "unseen" } };
const givenAway: Verdict = { id: "expect", tier: "mechanical", status: "fail", details: { erred: ["given_away"], use: null } };

function samples(caseId: string, group: string, verdicts: Array<Verdict | null>, extra: Partial<Sample> = {}): Sample[] {
  return verdicts.map((verdict) => ({ caseId, narrator: "narrator-claude", model: "narrator-claude:haiku", group, ungraded: false, verdict, ...extra }));
}

describe("summing samples", () => {
  const all = [
    ...samples("a", "should", [pass, pass, withheldUnseen, pass, pass]),
    ...samples("b", "should", [withheldUnseen, withheldUnseen, pass, pass, pass]),
    ...samples("c", "should-not", [pass, givenAway, pass, pass, pass]),
    ...samples("bluff", "should", [givenAway, givenAway, givenAway, givenAway, givenAway], { ungraded: true }),
  ];

  it("gives each case its share and which way it erred", () => {
    const [entry] = summarizeSamples(all, 5, RUN).narrators;
    const a = entry.cases.find((item) => item.id === "a");
    expect(a).toMatchObject({ samples: 5, graded: 5, right: 4, share: 0.8, withheld: 1, unseen: 1, given_away: 0, incomplete: 0 });
    expect(entry.cases.find((item) => item.id === "bluff")).toMatchObject({ ungraded: true, right: 0, given_away: 5 });
  });

  it("sums each group over its graded cases only", () => {
    const [entry] = summarizeSamples(all, 5, RUN).narrators;
    expect(entry.groups).toEqual([
      expect.objectContaining({ group: "should", cases: 2, samples: 10, right: 7, share: 0.7, withheld: 3, unseen: 3, given_away: 0 }),
      expect.objectContaining({ group: "should-not", cases: 1, samples: 5, right: 4, share: 0.8, given_away: 1 }),
    ]);
  });

  it("records the run's commit, the narrator, model and samples", () => {
    const summary = summarizeSamples(all, 5, RUN);
    expect(summary.run).toMatchObject({ commit: "0123456789abcdef", tree_clean: true });
    expect(summary.narrators[0]).toMatchObject({ narrator: "narrator-claude", model: "narrator-claude:haiku", samples_per_case: 5 });
  });

  it("keeps each model apart", () => {
    const both = [...samples("a", "g", [pass]), ...samples("a", "g", [givenAway], { model: "narrator-claude:sonnet" })];
    expect(summarizeSamples(both, 1, RUN).narrators.map((entry) => [entry.model, entry.cases[0].share])).toEqual([
      ["narrator-claude:haiku", 1],
      ["narrator-claude:sonnet", 0],
    ]);
  });

  it("counts a sample that did not run, or could not be graded, as neither right nor wrong, and says so", () => {
    const errored: Verdict = { id: "expect", tier: "mechanical", status: "error", reason: "judge could not judge" };
    const summary = summarizeSamples(samples("a", "g", [pass, null, errored, givenAway, pass]), 5, RUN);
    expect(summary.complete).toBe(false);
    expect(summary.narrators[0].cases[0]).toMatchObject({ samples: 5, graded: 3, right: 2, incomplete: 2 });
    expect(summary.narrators[0].cases[0].share).toBeCloseTo(2 / 3);
    expect(formatSummary(summary).at(-1)).toMatch(/^INCOMPLETE: 2 of 5 samples/);
  });

  it("prints a share per case and per group", () => {
    const text = formatSummary(summarizeSamples(all, 5, RUN)).join("\n");
    expect(text).toContain("narrator-claude:haiku (narrator-claude), 5 samples per case, at 0123456789ab");
    expect(text).toMatch(/bluff\s+should \(ungraded\)\s+0\/5\s+0%/);
    expect(text).toMatch(/should\s+2\s+7\/10\s+70%/);
    expect(text).not.toContain("INCOMPLETE");
  });
});

describe("comparing a run with a baseline", () => {
  it("prints the change in share per case and per group, and what only one holds", () => {
    const baseline = summarizeSamples([...samples("a", "should", [pass, withheldUnseen]), ...samples("gone", "should", [pass, pass])], 2, RUN);
    const run = summarizeSamples(
      [...samples("a", "should", [pass, pass]), ...samples("new", "should", [pass, givenAway])],
      2,
      { ...RUN, id: "2026-11-21/10-00-00-judge-turn", commit: "fedcba9876543210" },
    );
    const text = formatComparison(baseline, run).join("\n");
    expect(text).toContain("baseline 2026-11-20/10-00-00-judge-turn at 0123456789ab; run 2026-11-21/10-00-00-judge-turn at fedcba987654");
    expect(text).toMatch(/a\s+should\s+50%\s+100%\s+\+50 pts/);
    expect(text).toMatch(/should\s+75%\s+75%\s+0/);
    expect(text).toContain("cases only in the baseline: gone");
    expect(text).toContain("cases only in the run: new");
  });

  it("pairs only the same narrator and model, and flags an incomplete side", () => {
    const baseline = summarizeSamples(samples("a", "g", [pass]), 1, RUN);
    const run = summarizeSamples(samples("a", "g", [null], { model: "narrator-claude:sonnet" }), 1, RUN);
    const text = formatComparison(baseline, run).join("\n");
    expect(text).toContain("narrator-claude:sonnet (narrator-claude): the baseline holds no result for it");
    expect(text).toContain("narrator-claude:haiku (narrator-claude): only in the baseline");
    expect(text).toContain("INCOMPLETE run");
  });
});
