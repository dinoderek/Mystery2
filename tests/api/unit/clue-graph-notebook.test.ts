import { describe, expect, it } from "vitest";
import { notebookMarks } from "../../../packages/game-engine/src/clue-graph/notebook-view.ts";
import { deriveClueGraph } from "../../../packages/game-engine/src/clue-graph/leads.ts";
import type { ClueGraphEvent } from "../../../packages/game-engine/src/clue-graph/play.ts";
import { readMockCaseGraph } from "../../testkit/src/mock-case.ts";

const ALICE = "char-alice";
const LIE = "alice_blames_bob";
const RETRACTION = "alice_takes_back";
const SHEET = "clue_score_sheet";
const BOB = "char-bob";
const ALIBI = "bob_alibi";
const BEFORE: ClueGraphEvent[] = [
  { type: "move", location: "loc-living-room" },
  { type: "search" },
  { type: "move", location: "loc-kitchen" },
  { type: "talk", character: ALICE },
];

function retract(cited: string[]): ClueGraphEvent {
  return { type: "line", character: ALICE, opened: [RETRACTION], cited: { [RETRACTION]: cited } };
}

describe("earned notebook links", () => {
  it("derives both links once Alice takes back a held statement and keeps them on resume", () => {
    const graph = readMockCaseGraph();
    expect(deriveClueGraph(graph, BEFORE).notebook.find((clue) => clue.id === LIE)?.links).toEqual([]);

    const events = [...BEFORE, retract([SHEET])];
    const live = deriveClueGraph(graph, events);
    expect(live.notebook.find((clue) => clue.id === LIE)).toMatchObject({
      taken_back: true,
      links: [
        { kind: "taken_back_by", to: [RETRACTION] },
        { kind: "broken_by", to: [SHEET] },
      ],
    });

    const saved = events.map((event) => ({ payload: { clue_graph: event } }));
    const resumed = notebookMarks(graph, [...saved, { payload: null }]);
    expect(resumed.clue_links).toEqual(Object.fromEntries(live.notebook.map((clue) => [clue.id, clue.links])));
    expect(resumed.taken_back).toContain(LIE);
  });

  it("links only the replacement when its after-only gate opens without a citation", () => {
    const graph = readMockCaseGraph();
    graph.clues[RETRACTION].reached = { by: "gated", gate: { after: [LIE] } };
    const { notebook } = deriveClueGraph(graph, [...BEFORE, retract([])]);
    expect(notebook.find((clue) => clue.id === LIE)?.links).toEqual([
      { kind: "taken_back_by", to: [RETRACTION] },
    ]);
  });

  it("cannot leak a cited but unheld clue, even when it is found later", () => {
    const { notebook } = deriveClueGraph(readMockCaseGraph(), [
      ...BEFORE,
      retract(["clue_jar"]),
      { type: "search" },
      { type: "search", spot: "the pantry shelf" },
    ]);
    expect(notebook.find((clue) => clue.id === LIE)?.links).toEqual([]);
    expect(notebook.map((clue) => clue.id)).toContain("clue_jar");
    expect(notebook.map((clue) => clue.id)).not.toContain(RETRACTION);
  });

  it("omits a statement that was taken back before it was heard", () => {
    const graph = readMockCaseGraph();
    graph.clues[LIE].reached = { by: "asked" };
    graph.clues[RETRACTION].reached = { by: "gated", gate: { use: SHEET } };
    const { play, notebook } = deriveClueGraph(graph, [...BEFORE, retract([SHEET])]);
    expect(play.retracted).toContain(LIE);
    expect(notebook.map((clue) => clue.id)).not.toContain(LIE);
    expect(notebook.flatMap((clue) => clue.links)).toEqual([]);
  });

  it("uses the opened secret's citation when the retraction rides its chain", () => {
    const { notebook } = deriveClueGraph(readMockCaseGraph(), [
      ...BEFORE.slice(0, -1),
      { type: "search" },
      { type: "search", spot: "the pantry shelf" },
      BEFORE[BEFORE.length - 1],
      { type: "line", character: ALICE, opened: ["alice_confession"], cited: { alice_confession: ["clue_jar"] } },
    ]);
    expect(notebook.find((clue) => clue.id === LIE)?.links).toEqual([
      { kind: "taken_back_by", to: [RETRACTION] },
      { kind: "broken_by", to: ["clue_jar"] },
    ]);
  });
});

describe("authored notebook links", () => {
  it("shows both directions only after discovery and keeps them after retraction", () => {
    const graph = readMockCaseGraph();
    const before = deriveClueGraph(graph, BEFORE).notebook;
    expect(before.find((clue) => clue.id === LIE)?.links).toEqual([]);
    expect(before.find((clue) => clue.id === SHEET)?.links).toEqual([]);
    expect(before.map((clue) => clue.id)).not.toContain(ALIBI);

    const events: ClueGraphEvent[] = [
      ...BEFORE.slice(0, 2),
      { type: "talk", character: BOB },
      ...BEFORE.slice(2),
    ];
    const authored = [
      { id: LIE, taken_back: false, links: [{ kind: "doesnt_fit", to: [ALIBI] }] },
      { id: ALIBI, taken_back: false, links: [
        { kind: "backed_up_by", to: [SHEET] },
        { kind: "doesnt_fit", to: [LIE] },
      ] },
      { id: SHEET, taken_back: false, links: [{ kind: "backed_up_by", to: [ALIBI] }] },
    ];
    expect(deriveClueGraph(graph, events).notebook).toEqual(expect.arrayContaining(
      authored.map((entry) => expect.objectContaining(entry)),
    ));

    const after = deriveClueGraph(graph, [...events, retract([SHEET])]).notebook;
    expect(after.find((clue) => clue.id === LIE)).toMatchObject({
      taken_back: true,
      links: expect.arrayContaining(authored[0].links),
    });
    expect(after.find((clue) => clue.id === ALIBI)).toMatchObject(authored[1]);
  });
});
