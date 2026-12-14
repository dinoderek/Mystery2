// The clue-graph cases played start to finish over HTTP on the mock narrator:
// the greenhouse to a win after the judge asks what shows it and probes, and a
// question about it; to a loss on three accusations heard out, which keeps the answer;
// and through a long game with nothing forced; the kid-7
// self-play loss replayed into a win, and the dragon crown to a win through a
// retracted alibi and a hidden spot.

import { describe, expect, it } from "vitest";
import fs from "node:fs";
import {
  clueGraphCaseId,
  GameEnterResponseSchema,
  GameGetResponseSchema,
  GameStartResponseSchema,
  GameTurnResponseSchema,
  validateClueGraph,
  type NarrationEvent,
  type NotebookLink,
  type RevealedClue,
} from "@my2/shared";
import { API_URL, readStoredEvents, sendLine, setStoredActionCount, setupApiTestAuth } from "../integration/helpers";

async function startCase(tag: string, caseId: string) {
  const auth = await setupApiTestAuth(tag);
  const started = await fetch(`${API_URL}/game-start`, {
    method: "POST",
    headers: auth.headers,
    body: JSON.stringify({ blueprint_id: clueGraphCaseId(caseId) }),
  });
  expect(started.status).toBe(200);
  const opening = await started.json();
  const { game_id: gameId } = opening;
  const enter = await fetch(`${API_URL}/game-enter`, { method: "POST", headers: auth.headers, body: JSON.stringify({ game_id: gameId }) });
  expect(enter.status).toBe(200);
  return { auth, gameId, opening, arrival: await enter.json() };
}

async function playThrough(
  tag: string,
  lines: string[],
  caseId = "greenhouse-prizewinner",
  prepare: (gameId: string) => void = () => {},
) {
  const { auth, gameId } = await startCase(tag, caseId);
  prepare(gameId);
  const clues: string[] = [];
  const takenBack: string[] = [];
  let last = null;
  const answers = [];
  for (const line of lines) {
    const response = await sendLine(auth, gameId, line);
    expect(response.status, line).toBe(200);
    last = GameTurnResponseSchema.parse(await response.json());
    answers.push(last);
    if (last.kind === "turn") {
      clues.push(...last.revealed_clues.map((clue) => clue.id));
      takenBack.push(...(last.taken_back ?? []));
    }
  }
  const narration = last?.kind === "turn" ? last.events.flatMap((event) => event.narration_parts.map((part) => part.text)).join(" ") : "";
  return { last, clues, takenBack, narration, gameId, answers, auth };
}

/** Six lines naming `who` and citing nothing: the judge asks why until it must rule, and rules it not proven. */
const HEARD_OUT = (who: string) => [`It was ${who}`, "Because I say so", `${who}, really`, `I am sure it was ${who}`, "I just know", `${who}, honestly`];

const greenhouse = () =>
  validateClueGraph(JSON.parse(fs.readFileSync("blueprints/clue-graph/greenhouse-prizewinner.json", "utf8")));

it("publishes only held notebook links with the same shape in turns and reopened games", async () => {
  const { gameId, auth, opening, arrival } = await startCase("notebook-links", "mock-case");
  const openingLinks = { cookies_gone: [] };
  const held = new Set(Object.keys(openingLinks));
  const authored: Record<string, NotebookLink[]> = {
    alice_blames_bob: [{ kind: "doesnt_fit", to: ["bob_alibi"] }],
    clue_score_sheet: [{ kind: "backed_up_by", to: ["bob_alibi"] }],
    bob_alibi: [
      { kind: "doesnt_fit", to: ["alice_blames_bob"] },
      { kind: "backed_up_by", to: ["clue_score_sheet"] },
    ],
  };
  const afterRetraction: Record<string, NotebookLink[]> = {
    ...authored,
    alice_blames_bob: [
      { kind: "taken_back_by", to: ["alice_takes_back"] },
      { kind: "broken_by", to: ["clue_score_sheet"] },
      ...authored.alice_blames_bob,
    ],
  };
  const steps = [
    { line: "talk to Alice", found: ["alice_bakes_batch", "alice_blames_bob", "alice_flour"] },
    { line: "bye" },
    { line: "go to living room" },
    { line: "look around", found: ["clue_score_sheet"] },
    { line: "talk to Bob", found: ["bob_alibi"], links: authored, completesLink: true },
    { line: "bye", links: authored },
    { line: "go to kitchen", links: authored },
    { line: "talk to Alice", links: authored },
    { line: "Look at this: clue_score_sheet", found: ["alice_takes_back"], links: afterRetraction, completesLink: true },
    { line: "bye", links: afterRetraction },
    { line: "go to living room", links: afterRetraction },
    { line: "search behind the bookshelf", found: ["clue_bookshelf_toy"], links: afterRetraction },
  ];

  const authoredFields = /"(?:confirms|contradicts|takes_back|lies)"\s*:/;
  // Open event records pass through the response schemas without stripping extra fields.
  function expectNoEventLinks(events: NarrationEvent[]) {
    for (const { payload } of events) {
      const body = JSON.stringify(payload ?? null);
      expect(body).not.toMatch(/"(?:links|clue_links|clue_link_completed)"\s*:/);
      expect(body).not.toMatch(/"(?:doesnt_fit|backed_up_by|taken_back_by|broken_by)"/);
    }
  }

  function expectNotebook(clues: RevealedClue[] | undefined, expectedLinks: Record<string, NotebookLink[]>, takenBack: string[]) {
    const notebook = clues ?? [];
    expect(Object.fromEntries(notebook.map(({ id, links }) => [id, links]))).toEqual(expectedLinks);
    expect(notebook.filter((clue) => clue.taken_back).map((clue) => clue.id)).toEqual(takenBack);
  }

  async function expectReopened(expected: Record<string, NotebookLink[]>, takenBack: string[]) {
    const reopened = await fetch(`${API_URL}/game-get?game_id=${gameId}`, { headers: auth.headers });
    expect(reopened.status).toBe(200);
    const body = await reopened.text();
    expect(body).not.toMatch(authoredFields);
    const raw = JSON.parse(body);
    const resumed = GameGetResponseSchema.parse(raw);
    expect(raw).toEqual(resumed);
    expectNoEventLinks(resumed.narration_events);
    expectNotebook(resumed.state.discovered_clues, expected, takenBack);
  }

  const started = GameStartResponseSchema.parse(opening);
  expect(opening).toEqual(started);
  expect(JSON.stringify(opening)).not.toMatch(authoredFields);
  expectNoEventLinks(started.narration_events);
  expectNotebook(started.state.discovered_clues, openingLinks, []);
  const entered = GameEnterResponseSchema.parse(arrival);
  expect(arrival).toEqual({
    ...entered,
    visible_characters: [{ id: "char-alice", first_name: "Alice", sex: "female" }],
  });
  expect(JSON.stringify(arrival)).not.toMatch(authoredFields);
  expect(entered.revealed_clues ?? []).toEqual([]);
  await expectReopened(openingLinks, []);
  for (const { line, found = [], links, completesLink = false } of steps) {
    const response = await sendLine(auth, gameId, line);
    expect(response.status, line).toBe(200);
    const body = await response.text();
    expect(body, line).not.toMatch(authoredFields);
    const raw = JSON.parse(body);
    const answer = GameTurnResponseSchema.parse(raw);
    if (answer.kind !== "turn") throw new Error(`Expected a played turn for ${line}`);
    expect(answer.revealed_clues.map(({ id }) => id), line).toEqual(found);
    for (const id of found) held.add(id);
    const expected = Object.fromEntries([...held].map((id) => [id, links?.[id] ?? []]));
    expect(raw.clue_links, line).toEqual(expected);
    expect(raw.clue_link_completed, line).toBe(completesLink);
    expect(raw, line).toEqual(answer);
    expectNoEventLinks(answer.events);
    for (const clue of answer.revealed_clues) expect(clue.links).toEqual(expected[clue.id]);
    const takenBack = links === afterRetraction ? ["alice_blames_bob"] : [];
    expect(answer.taken_back, line).toEqual(takenBack);
    await expectReopened(expected, takenBack);
  }
});

describe("the greenhouse clue-graph case", () => {
  it("is won on the welly prints with Mia cleared, after the judge asks what shows it, a free back, more exploring and a probe", async () => {
    const { last, clues, answers, narration } = await playThrough("clue-graph-win", [
      "search the smashed pumpkin",
      "talk to Ms. Hale",
      // Whose wellies they are is hers to tell when asked: the mock asks by the clue's id.
      "Who has leaf wellies like these? hale_club_wellies",
      "bye",
      "go to the workshop",
      "talk to Mr. Dobbs",
      // His crash time is gated on asking what he heard: the mock presses a worded line by its id.
      "What did you hear from your window last night? clue_dobbs_crash_time",
      "bye",
      "accuse",
      "It was Toby.",
      "back",
      "go to the garden",
      "talk to Mr. Thorne",
      "bye",
      "accuse Toby did it: his welly prints are in the pumpkin, and only he and Mia have leaf wellies.",
      "He did it: there was a big thud and smashing glass at ten to nine, while the carrot cake was sold across town at nine.",
      "Why did Toby do it?",
    ]);
    const asked = answers[9];
    expect(asked.kind === "turn" && asked.events[0]).toMatchObject({ event_type: "accuse_failed", payload: { clue_graph_accusation: { move: "clarify" } } });
    expect(asked.kind === "turn" && asked.state).toMatchObject({ mode: "accuse", accusations_left: 3 });
    expect(answers[10].kind === "turn" && answers[10].state).toMatchObject({ mode: "explore", accusations_left: 3 });
    expect(clues).toEqual(expect.arrayContaining(["clue_welly_prints", "hale_club_wellies", "clue_dobbs_crash_time", "clue_thorne_mia_cake"]));
    const won = answers.at(-2);
    expect(won?.kind === "turn" && won.result).toBe("win");
    // Solved, a question about the case is answered from the truth, free.
    expect(last?.kind === "turn" && last.events[0].event_type).toBe("case_question");
    expect(last?.kind === "turn" && last.state).toMatchObject({ mode: "ended", accusations_left: 3 });
    expect(narration).toContain(greenhouse().truth.motive);
  });

  it("is lost when the judge has heard out the third accusation, and the ending keeps the answer for another try", async () => {
    const { last, narration, answers } = await playThrough("clue-graph-loss", [
      "accuse",
      ...HEARD_OUT("Toby"),
      "accuse Toby, because I say so",
      ...HEARD_OUT("Toby").slice(1),
      "accuse Mr. Thorne, I am sure",
      ...HEARD_OUT("Mr. Thorne").slice(1),
    ]);
    // The scene, then six lines an accusation: on the sixth the judge must rule, and rules it not proven.
    expect(answers.map((answer) => answer.kind === "turn" && answer.state.accusations_left)).toEqual([3, 3, 3, 3, 3, 3, 2, 2, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 0]);
    expect(last?.kind === "turn" && last.result).toBe("lose");
    const { truth, conclusions } = greenhouse();
    for (const kept of [conclusions.culprit_toby.text, truth.motive, ...truth.timeline, "Toby"]) expect(narration).not.toContain(kept);
  });

  it("through a long game, keeps the way back and returns to exploring when an accusation is heard out", async () => {
    const { answers } = await playThrough(
      "clue-graph-past-budget",
      ["look around", "accuse", "back", ...HEARD_OUT("Mia").map((line, index) => (index === 0 ? `accuse ${line}` : line))],
      "greenhouse-prizewinner",
      (gameId) => setStoredActionCount(gameId, 40),
    );
    const states = answers.map((answer) => answer.kind === "turn" && [answer.state.mode, answer.state.action_count, answer.state.accusations_left]);
    expect(states).toEqual([
      ["explore", 41, 3],
      ["accuse", 41, 3],
      ["explore", 41, 3],
      ["accuse", 41, 3],
      ["accuse", 41, 3],
      ["accuse", 41, 3],
      ["accuse", 41, 3],
      ["accuse", 41, 3],
      ["explore", 41, 2],
    ]);
  });

  // A self-play game lost when the narrator judged the accusation: kid-7 accused
  // Mr. Dobbs first, then named Toby with the key and his pocket. Its run
  // output is not kept, so it is rebuilt from that account, holding the route
  // the key belongs to: the glass outside, the key in the water butt, the
  // spare-key book, Ms. Hale's key on its hook, and Mia cleared.
  it("is won by a game that named Toby with the key and his pocket after a wrong first name", async () => {
    const { last, clues, narration, gameId } = await playThrough("clue-graph-kid-7", [
      "talk to Ms. Hale",
      "What about the greenhouse key?",
      "bye",
      "search the broken side window",
      "search the water butt by the door",
      "go to the workshop",
      "talk to Mr. Dobbs",
      // His crash time is gated on asking what he heard: the mock presses a worded line by its id.
      "What did you hear from your window last night? clue_dobbs_crash_time",
      "bye",
      "look around",
      "go to the garden",
      "talk to Mr. Thorne",
      "bye",
      "go to the potting shed",
      "talk to Toby",
      "What about the greenhouse key?",
      "bye",
      "accuse",
      "It was Mr. Dobbs. He would not give me a straight answer.",
      "accuse Toby! The key was hidden in the water butt, and he kept patting his pocket.",
      // The judge probes; the answer makes the rest of the key's argument.
      "Toby took the key. The glass is outside, so nobody climbed in. Ms. Hale's key was on its hook, then only Toby and Mia were in the shed. The key book shows Mia had the spare. Mr. Dobbs heard the crash at ten to nine, and Mia was selling carrot cake across town at nine.",
    ]);
    expect(clues).toEqual(
      expect.arrayContaining([
        "clue_glass_outside",
        "clue_key_in_water_butt",
        "clue_spare_key_book",
        "clue_hale_key_last_seen",
        "clue_dobbs_crash_time",
        "clue_thorne_mia_cake",
        "react_toby_pocket",
      ]),
    );
    expect(clues).not.toContain("toby_confession");
    expect(last?.kind === "turn" && last.result).toBe("win");
    expect(narration).toContain(greenhouse().truth.motive);
    // The judge ruled it, on the key the player cited: one conversation, a new name and the probe answered.
    const lines = readStoredEvents(gameId).flatMap((event) => {
      const saved = event.payload?.clue_graph_accusation;
      return saved ? [saved] : [];
    });
    expect(lines).toEqual([
      expect.objectContaining({ accused: "dobbs", move: "clarify" }),
      expect.objectContaining({ accused: "toby", move: "probe" }),
      expect.objectContaining({ accused: "toby", move: "rule", ruling: "proven", cited: expect.arrayContaining(["clue_key_in_water_butt"]) }),
    ]);
  });
});

describe("the dragon-crown clue-graph case", () => {
  it("is won on the crown found where Mr. Pike saw it hidden, after Sam takes back his alibi for Nina", async () => {
    const { last, clues, takenBack } = await playThrough(
      "clue-graph-dragon-crown",
      [
        "go to the art room",
        // Named before anyone points to it, the spot is not there.
        "search behind the big paper dragon",
        "go to the library",
        "search the sign-in sheet on the desk",
        "talk to Sam",
        "The sign-in sheet only has you on it: clue_signin_sheet. Was Nina really here?",
        "bye",
        "go to the playground",
        "talk to Mr. Pike",
        "What did you see through the art room window?",
        "bye",
        "go to the art room",
        "search behind the big paper dragon",
        "accuse",
        "It was Leo.",
        "accuse Leo did it: Mr. Pike saw him hide the crown behind the dragon, and it is there.",
        "Nobody else could have.",
      ],
      "dragon-crown",
    );
    expect(clues.filter((id) => id === "clue_crown_behind_dragon")).toHaveLength(1);
    expect(clues).toEqual(expect.arrayContaining(["sam_alibi_nina", "sam_retracts", "clue_pike_saw_bundle", "clue_crown_behind_dragon"]));
    // The first search found nothing; the crown came with the second, once the pointer was held.
    expect(clues.indexOf("clue_pike_saw_bundle")).toBeLessThan(clues.indexOf("clue_crown_behind_dragon"));
    // Taken back stays marked on every later turn; only Sam's alibi was ever retracted.
    expect([...new Set(takenBack)]).toEqual(["sam_alibi_nina"]);
    expect(last?.kind === "turn" && last.result).toBe("win");
    expect(last?.kind === "turn" && last.state.mode).toBe("ended");
  });

  it("is lost on Nina, whom the alibi never really cleared", async () => {
    const { last } = await playThrough(
      "clue-graph-dragon-crown-loss",
      ["accuse", ...HEARD_OUT("Nina"), "accuse Nina, because I say so", ...HEARD_OUT("Nina").slice(1), "accuse Sam, I am sure", ...HEARD_OUT("Sam").slice(1)],
      "dragon-crown",
    );
    expect(last?.kind === "turn" && last.result).toBe("lose");
  });
});
