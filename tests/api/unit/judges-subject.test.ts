import { describe, expect, it } from "vitest";

import {
  projectInteractionSubject,
  projectTraceSubject,
  revealedClueIdsFromResponse,
} from "../../../evaluation/judges/subject.ts";
import { reconstructTrace } from "../../../evaluation/trace/lib/reconstruct.ts";
import { makeClueGraphRawTrace, makeMultiStepEvents, makeRawTrace } from "./trace-fixtures";

// Both harnesses project into ONE subject shape so the same judge brief grades
// a whole played session and a single replayed interaction. These tests pin the
// part that differs between them: which turns are judged.

function makeInteraction(overrides: Record<string, unknown> = {}) {
  return {
    case_id: "ask-alice",
    blueprint_path: "blueprints/clue-graph/mock-case.json",
    given: {
      mode: "talk",
      location_id: "loc-kitchen",
      talk_character_id: "char-alice",
      history: [
        {
          event_type: "talk",
          actor: "system",
          narration: "Alice looks up from the counter.",
          payload: { character_id: "char-alice" },
        },
        {
          event_type: "ask",
          actor: "system",
          narration: '"I never went near the jar," Alice says.',
          payload: {
            character_id: "char-alice",
            player_input: "Did you take the cookies?",
            revealed_clue_ids: ["clue-crumb"],
          },
        },
      ],
    },
    action: { type: "ask", player_input: "Then why are your hands shaking?" },
    response: {
      narration_text: '"They are not!" Alice says, sitting on her hands.',
      raw: { narration: "…", revealed_clue_ids: ["clue-wrapper"] },
    },
    ...overrides,
  };
}

describe("projectInteractionSubject", () => {
  it("judges only the action under test and keeps the fixture history as context", () => {
    const subject = projectInteractionSubject(makeInteraction(), {
      roleName: "talk_conversation",
    });

    expect(subject.subject_kind).toBe("interaction");
    expect(subject.turns).toHaveLength(3);
    // The case AUTHORED the first two turns — the model did not write them, so
    // a judge must never report findings against them.
    expect(subject.turns.slice(0, 2).every((t: { judged: boolean }) => t.judged)).toBe(false);
    expect(subject.judged_sequences).toEqual([3]);
    expect(subject.turns[2].narration).toContain("They are not!");
    expect(subject.turns[2].player_input).toBe("Then why are your hands shaking?");
  });

  it("reads history rows with the same event readers a real trace uses", () => {
    const subject = projectInteractionSubject(makeInteraction(), { roleName: "talk_conversation" });
    expect(subject.turns[0].role_name).toBe("talk_start");
    expect(subject.turns[1].role_name).toBe("talk_conversation");
    expect(subject.turns[1].revealed_clue_ids).toEqual(["clue-crumb"]);
    expect(subject.turns[1].character_id).toBe("char-alice");
  });

  it("accumulates prior reveals so a gated clue can be judged", () => {
    const subject = projectInteractionSubject(makeInteraction(), { roleName: "talk_conversation" });
    expect(subject.turns[0].prior_revealed_clue_ids).toEqual([]);
    // The judged turn knows exactly what the player walked in holding.
    expect(subject.turns[2].prior_revealed_clue_ids).toEqual(["clue-crumb"]);
    expect(subject.turns[2].revealed_clue_ids).toEqual(["clue-wrapper"]);
  });

  it("marks the accusation phase, where discussing the solution is legitimate", () => {
    const subject = projectInteractionSubject(
      makeInteraction({ action: { type: "accuse", player_reasoning: "It was Alice." } }),
      { roleName: "accusation_judge", isAccusationPhase: true },
    );
    expect(subject.turns.at(-1)).toMatchObject({
      judged: true,
      is_accusation_phase: true,
      player_input: "It was Alice.",
    });
  });

  it("handles a case with no prior history", () => {
    const subject = projectInteractionSubject(
      makeInteraction({ given: { mode: "explore", location_id: "loc-kitchen", history: [] } }),
      { roleName: "intro" },
    );
    expect(subject.turns).toHaveLength(1);
    expect(subject.judged_sequences).toEqual([1]);
  });
});

describe("revealedClueIdsFromResponse", () => {
  // The two backends report the model's clue decisions differently, and the
  // judge needs the same list from either.
  it("reads the server narrator's accepted clue objects", () => {
    expect(
      revealedClueIdsFromResponse({
        raw: { revealed_clues: [{ id: "clue-crumb", text: "…" }, { id: "clue-wrapper" }] },
      }),
    ).toEqual(["clue-crumb", "clue-wrapper"]);
  });

  it("reads the cli backend's raw role output, for talk and for search", () => {
    expect(revealedClueIdsFromResponse({ raw: { revealed_clue_ids: ["clue-crumb"] } })).toEqual([
      "clue-crumb",
    ]);
    expect(revealedClueIdsFromResponse({ raw: { revealed_clue_id: "clue-wrapper" } })).toEqual([
      "clue-wrapper",
    ]);
  });

  it("reads a clue-graph talk reply's openings and answers, and what came out with them", () => {
    // First words and riding tells come out whatever the reply lists; only its notebook lines name them.
    const raw = {
      opened: ["toby_blames_mia"],
      answered: ["toby_no_key"],
      notebook: [
        { id: "toby_blames_mia", line: "Toby says it could have been Mia." },
        { id: "toby_no_key", line: "Toby says he has not seen the key." },
        { id: "react_toby_sweeping", line: "Toby keeps sweeping the same spot." },
      ],
    };
    expect(revealedClueIdsFromResponse({ raw })).toEqual(["toby_blames_mia", "toby_no_key", "react_toby_sweeping"]);
    expect(revealedClueIdsFromResponse({ raw: { opened: [], answered: [], notebook: [{ id: "toby_alibi", line: "Toby says he was home." }] } })).toEqual(["toby_alibi"]);
    // A secret reported with the held clues that opened it counts by its id, never its citations.
    expect(revealedClueIdsFromResponse({ raw: { opened: [{ id: "toby_confession", by: ["clue_glass_outside"] }], answered: [] } })).toEqual(["toby_confession"]);
  });

  it("leaves a clue the player already held out of the judged turn's reveals", () => {
    const interaction = makeInteraction({
      response: {
        narration_text: "Alice sighs.",
        raw: { opened: ["clue-wrapper"], answered: [], notebook: [{ id: "clue-crumb", line: "Crumbs by the jar." }, { id: "clue-wrapper", line: "A wrapper." }] },
      },
    });
    const subject = projectInteractionSubject(interaction, { roleName: "graph_talk" });
    expect(subject.turns[2].prior_revealed_clue_ids).toEqual(["clue-crumb"]);
    expect(subject.turns[2].revealed_clue_ids).toEqual(["clue-wrapper"]);
  });

  it("is empty when the turn revealed nothing", () => {
    expect(revealedClueIdsFromResponse({ raw: { narration: "…" } })).toEqual([]);
    expect(revealedClueIdsFromResponse({ raw: { revealed_clue_id: null } })).toEqual([]);
    expect(revealedClueIdsFromResponse({})).toEqual([]);
  });
});

describe("what a subject's turn leaves out", () => {
  // The engine still saves what a talk turn used, and a narrator reply may name
  // reveals "off script"; neither reaches a judge, which reads the clue graph's
  // gates against what the player held and said.
  const SAVED = {
    used_clue_ids: ["clue-wrapper"],
    used_quote: "the wrapper was in your pocket",
    new_commitments: ["never opened the jar"],
    revealed_off_script: ["clue-wrapper"],
  };
  const DROPPED = ["recorded_use", "revealed_off_script", "used_clue_ids", "used_quote", "new_commitments"];

  function expectNoneDropped(turns: readonly object[]) {
    for (const turn of turns) for (const key of DROPPED) expect(turn, key).not.toHaveProperty(key);
  }

  it("carries neither recorded use nor off-script reveals from a recorded trace turn", () => {
    const events = makeRawTrace().events.map((event: { sequence: number; payload?: Record<string, unknown> | null }) =>
      event.sequence === 4 ? { ...event, payload: { ...event.payload, ...SAVED } } : event,
    );
    const reconstructed = reconstructTrace(makeRawTrace({ events })).turns;
    expectNoneDropped(reconstructed);
    const subject = projectTraceSubject(reconstructed);
    expect(subject.turns.some((turn) => turn.sequence === 4)).toBe(true);
    expectNoneDropped(subject.turns);
  });

  it("carries neither from a replayed history row nor from the narrator's reply", () => {
    const interaction = makeInteraction({ response: { narration_text: "Alice sighs.", raw: { narration: "…", revealed_clue_ids: [], ...SAVED } } });
    const history = interaction.given.history as Array<{ payload: Record<string, unknown> }>;
    history[1].payload = { ...history[1].payload, ...SAVED };
    const subject = projectInteractionSubject(interaction, { roleName: "graph_talk" });
    expect(subject.turns).toHaveLength(3);
    expectNoneDropped(subject.turns);
  });
});

it("keeps opening clues as priors after dropping the trace opening", () => {
  const turns = reconstructTrace(makeRawTrace()).turns;
  const opening = { ...turns[0], sequence: 0, role_name: null, revealed_clue_ids: ["opening-clue"] };
  const subject = projectTraceSubject([opening, ...turns]);
  expect(subject.turns[0].prior_revealed_clue_ids).toContain("opening-clue");
  expect(subject.turns.some((turn) => turn.sequence === 0)).toBe(false);
});

it("seeds a replayed interaction with its case's opening clues even without a start fixture", () => {
  const subject = projectInteractionSubject(makeInteraction(), { initialClues: ["opening-clue"] });
  expect(subject.turns.at(-1)?.prior_revealed_clue_ids).toContain("opening-clue");
});

describe("projectTraceSubject", () => {
  it("judges every turn and drops turns with no game-master role", () => {
    const subject = projectTraceSubject(reconstructTrace(makeRawTrace()).turns);
    expect(subject.subject_kind).toBe("trace");
    expect(subject.turns.every((t: { judged: boolean }) => t.judged)).toBe(true);
    expect(subject.turns.every((t: { role_name: string | null }) => t.role_name !== null)).toBe(true);
  });

  it("marks only the closing scene as the endgame: opening the accusation and a failed one are judged like any turn", () => {
    const subject = projectTraceSubject(reconstructTrace(makeRawTrace({ events: makeMultiStepEvents() })).turns);
    const phases = Object.fromEntries(
      subject.turns.map((t: { sequence: number; is_accusation_phase: boolean }) => [t.sequence, t.is_accusation_phase]),
    );
    // 4 accuse_start, 5 accuse_failed, 6 accuse_resolved (won)
    expect([phases[4], phases[5], phases[6]]).toEqual([false, false, true]);
  });

  it("judges a lost ending like any turn: it opens with the judge's ruling, written from the whole case", () => {
    const events = makeMultiStepEvents().map((event) =>
      event.sequence === 6 ? { ...event, payload: { ...event.payload, judge_result: "lose" } } : event,
    );
    const subject = projectTraceSubject(reconstructTrace(makeRawTrace({ events })).turns);
    const lost = subject.turns.find((t: { sequence: number }) => t.sequence === 6);
    expect(lost).toMatchObject({ role_name: "graph_ending", is_accusation_phase: false });
  });

  it("flags accusation turns so the spoiler judge stops at the endgame", () => {
    const subject = projectTraceSubject(reconstructTrace(makeRawTrace()).turns);
    const accusation = subject.turns.filter(
      (t: { is_accusation_phase: boolean }) => t.is_accusation_phase,
    );
    expect(accusation.length).toBeGreaterThan(0);
    for (const turn of accusation) {
      expect(String(turn.role_name)).toMatch(/^graph_ending$/);
    }
  });
});

describe("a talk line's reports", () => {
  // The judges weigh a secret by the clues its reply cited, and a lie by its
  // teller's reason, so a subject carries both wherever the harness has them.
  const LINE = {
    type: "line",
    character: "dobbs",
    opened: ["dobbs_saw_toby", "dobbs_bluffed"],
    asked: [],
    seen: [],
    cited: { dobbs_saw_toby: ["clue_welly_prints"] },
  };
  const LIES = [{ character: "dobbs", says: "I slept through it all.", why: "He does not want to be asked about his rounds." }];
  const REPORTS = {
    opened: [
      { id: "dobbs_saw_toby", cited: ["clue_welly_prints"] },
      { id: "dobbs_bluffed", cited: [] },
    ],
    lies: [{ says: "I slept through it all.", why: "He does not want to be asked about his rounds." }],
  };

  function traceWithReports() {
    const trace = makeClueGraphRawTrace();
    const line = trace.events.find((event) => event.sequence === 5)!;
    line.payload = { ...line.payload, clue_graph: { ...(line.payload!.clue_graph as object), ...LINE }, lies: LIES };
    return trace;
  }

  it("carries a saved line's opened secrets with their citations, and its lies with their reasons, in a trace", () => {
    const subject = projectTraceSubject(reconstructTrace(traceWithReports()).turns);
    expect(subject.turns.find((turn) => turn.sequence === 5)).toMatchObject(REPORTS);
  });

  it("leaves both out of a turn that reported neither", () => {
    const subject = projectTraceSubject(reconstructTrace(makeClueGraphRawTrace()).turns);
    for (const turn of subject.turns) {
      expect(turn).not.toHaveProperty("opened");
      expect(turn).not.toHaveProperty("lies");
    }
  });

  it("carries them from a fixture history row", () => {
    const interaction = makeInteraction();
    const history = interaction.given.history as Array<{ payload: Record<string, unknown> }>;
    history[1].payload = { ...history[1].payload, clue_graph: LINE, lies: LIES };
    const subject = projectInteractionSubject(interaction, { roleName: "graph_talk" });
    expect(subject.turns[1]).toMatchObject(REPORTS);
    expect(subject.turns[2]).not.toHaveProperty("opened");
  });

  it("reads a cli reply's opened secrets, bare or cited, and its lies", () => {
    const raw = {
      opened: [{ id: "dobbs_saw_toby", by: ["clue_welly_prints"] }, "dobbs_bluffed"],
      answered: [],
      lies: [{ says: "I slept through it all.", why: "He does not want to be asked about his rounds." }, { says: "No reason." }],
    };
    const subject = projectInteractionSubject(makeInteraction({ response: { narration_text: "…", raw } }), { roleName: "graph_talk" });
    expect(subject.turns[2]).toMatchObject(REPORTS);
  });

  it("reads nothing from a cli reply that was not understood, as the engine keeps nothing from it", () => {
    const raw = { input_understood: false, opened: [{ id: "dobbs_saw_toby", by: [] }], answered: [], lies: REPORTS.lies };
    const subject = projectInteractionSubject(makeInteraction({ response: { narration_text: "…", raw } }), { roleName: "graph_talk" });
    expect(subject.turns[2]).not.toHaveProperty("opened");
    expect(subject.turns[2]).not.toHaveProperty("lies");
  });

  it("reads a server reply's saved line, which carries no lies", () => {
    const raw = { events: [{ event_type: "ask", payload: { clue_graph: LINE } }] };
    const subject = projectInteractionSubject(makeInteraction({ response: { narration_text: "…", raw } }), { roleName: "graph_talk" });
    expect(subject.turns[2].opened).toEqual(REPORTS.opened);
    expect(subject.turns[2]).not.toHaveProperty("lies");
  });
});
