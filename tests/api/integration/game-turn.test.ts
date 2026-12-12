import { beforeEach, describe, expect, it } from "vitest";

import {
  clueGraphCaseId,
  GameStartResponseSchema,
  GameTurnResponseSchema,
  NO_TURN_EVENT_TYPE,
  SessionTranscriptResponseSchema,
  type GameTurnRequest,
  type GameTurnResponse,
} from "@my2/shared";
import {
  API_URL,
  MOCK_BLUEPRINT_ID,
  readStoredEvents,
  readStoredSession,
  setStoredActionCount,
  setupApiTestAuth,
  testDatabase,
  type ApiAuthContext,
} from "./helpers";

// `game-turn` plays a typed line through the engine's one turn function.

describe("game-turn endpoint", () => {
  let auth: ApiAuthContext;

  beforeEach(async () => {
    auth = await setupApiTestAuth("game-turn");
  });

  async function startCase(blueprintId: string) {
    const res = await fetch(`${API_URL}/game-start`, {
      method: "POST",
      headers: auth.headers,
      body: JSON.stringify({ blueprint_id: blueprintId }),
    });
    expect(res.status).toBe(200);
    return GameStartResponseSchema.parse(await res.json());
  }

  async function startGame(): Promise<string> {
    return (await startCase(MOCK_BLUEPRINT_ID)).game_id;
  }

  function send(body: unknown): Promise<Response> {
    return fetch(`${API_URL}/game-turn`, {
      method: "POST",
      headers: auth.headers,
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  }

  async function turn(gameId: string, input: GameTurnRequest["input"]): Promise<GameTurnResponse> {
    const res = await send({ game_id: gameId, input });
    expect(res.status, `${JSON.stringify(input)}: ${res.status}`).toBe(200);
    return GameTurnResponseSchema.parse(await res.json());
  }

  async function played(gameId: string, input: string) {
    const answer = await turn(gameId, input);
    if (answer.kind !== "turn") throw new Error(`"${input}" did not play: ${JSON.stringify(answer)}`);
    return answer;
  }

  it("plays every action, saving each with the line as typed", async () => {
    const gameId = await startGame();

    const move = await played(gameId, "go to the Living Room");
    expect(move.state).toMatchObject({ mode: "explore", action_count: 1, location: "loc-living-room" });
    expect(move.events[0]).toMatchObject({ event_type: "move", payload: { input: "go to the Living Room" } });

    const search = await played(gameId, "look around");
    expect(search.state.action_count).toBe(2);
    expect(search.revealed_clues.map((clue) => clue.id)).toEqual(["clue_score_sheet"]);

    const talk = await played(gameId, "talk to Bob");
    expect(talk.state).toMatchObject({ mode: "talk", current_talk_character: "char-bob", action_count: 3 });

    const ask = await played(gameId, "What did you see?");
    expect(ask.events[0]).toMatchObject({ event_type: "ask", payload: { player_input: "What did you see?" } });
    expect(ask.state.action_count).toBe(3);

    const bye = await played(gameId, "goodbye");
    expect(bye.state).toMatchObject({ mode: "explore", current_talk_character: null });

    const accuse = await played(gameId, "accuse");
    expect(accuse.events[0].event_type).toBe("accuse_start");
    expect(accuse.state.mode).toBe("accuse");

    const failed = await played(gameId, "Maybe it was Bob?");
    expect(failed.events[0].event_type).toBe("accuse_failed");
    expect(failed.result).toBeNull();

    const stored = readStoredEvents(gameId);
    expect(stored.map((event) => event.event_type)).toEqual([
      "start",
      "move",
      "search",
      "talk",
      "ask",
      "end_talk",
      "accuse_start",
      "accuse_failed",
    ]);
    expect(stored.slice(1).map((event) => event.payload?.input)).toEqual([
      "go to the Living Room",
      "look around",
      "talk to Bob",
      "What did you see?",
      "goodbye",
      "accuse",
      "Maybe it was Bob?",
    ]);
    // The judge asked what shows it: the conversation is still open.
    expect(readStoredSession(gameId)).toMatchObject({ mode: "accuse", action_count: 3 });
  });

  /** Spends one accusation on the mock case: a reasoned line the judge probes, then `back`. */
  async function spendOne(gameId: string) {
    // The crumbs on the kitchen floor lead to the pantry shelf, which holds the jar.
    await played(gameId, "look around");
    await played(gameId, "search the pantry shelf");
    expect((await played(gameId, "accuse Bob because of the empty cookie jar")).state.mode).toBe("accuse");
    await played(gameId, "back");
  }

  describe("three accusations", () => {
    it("starts with three, spends none on back before the judge probes, one on back after, and keeps the count on resume", async () => {
      const started = await startCase(MOCK_BLUEPRINT_ID);
      const gameId = started.game_id;
      expect(started.state.accusations_left).toBe(3);

      await played(gameId, "accuse");
      const back = await played(gameId, "back");
      expect(back.state).toMatchObject({ mode: "explore", action_count: 0, accusations_left: 3 });

      // Nothing cited: the judge asks why, and the conversation stays open.
      const asked = await played(gameId, "accuse Bob because he was in the living room");
      expect(asked.state).toMatchObject({ mode: "accuse", action_count: 0, accusations_left: 3 });
      expect((await played(gameId, "back")).state).toMatchObject({ mode: "explore", accusations_left: 3 });

      await spendOne(gameId);
      expect((await getGame(gameId)).state).toMatchObject({ mode: "explore", accusations_left: 2 });

      expect(readStoredEvents(gameId).map((event) => [event.event_type, event.payload?.judge_result ?? null])).toEqual([
        ["start", null],
        ["accuse_start", null],
        ["accuse_back", null],
        ["accuse_failed", "continue"],
        ["accuse_back", null],
        ["search", null],
        ["search", null],
        ["accuse_failed", "continue"],
        ["accuse_back", null],
      ]);
      expect(readStoredEvents(gameId)[3]?.payload).toMatchObject({
        player_reasoning: "Bob because he was in the living room",
        clue_graph_accusation: { move: "clarify" },
        spent: false,
      });
      expect(readStoredEvents(gameId).at(-1)?.payload).toMatchObject({ spent: true });
      expect(readStoredSession(gameId)).toMatchObject({ mode: "explore", outcome: null });
    });

    it("plays the same flow on a clue-graph case, a right name without support argued like any other", async () => {
      const { game_id: gameId, state } = await startCase(clueGraphCaseId("greenhouse-prizewinner"));
      expect(state.accusations_left).toBe(3);
      await played(gameId, "accuse");
      expect((await played(gameId, "never mind")).state).toMatchObject({ mode: "explore", accusations_left: 3 });

      const asked = await played(gameId, "accuse Toby");
      expect(asked.events[0]).toMatchObject({
        event_type: "accuse_failed",
        payload: { judge_result: "continue", clue_graph_accusation: { accused: "toby", move: "clarify", ruling: null } },
      });
      expect(asked.state).toMatchObject({ mode: "accuse", accusations_left: 3 });
      expect((await getGame(gameId)).state).toMatchObject({ mode: "accuse", accusations_left: 3 });
      expect((await getGame(gameId)).narration_events.find((event) => event.event_type === "accuse_failed")?.payload)
        .toMatchObject({ clue_graph_accusation: { move: "clarify" } });
    });
  });

  describe("the accusation scene tells the rule", () => {
    const partsOf = (answer: { events: Array<{ narration_parts: Array<{ text: string; speaker: { kind: string } }> }> }) =>
      answer.events.flatMap((event) => event.narration_parts);

    it("says how many accusations are left, and that back is free", async () => {
      const gameId = (await startCase(MOCK_BLUEPRINT_ID)).game_id;

      const scene = partsOf(await played(gameId, "accuse"));
      expect(scene.at(-1)).toMatchObject({
        text: 'You have 3 accusations left. Tell the judge who did it and why. Type "back" to go back: that is free.',
        speaker: { kind: "system" },
      });

      await played(gameId, "back");
      await spendOne(gameId);
      const again = partsOf(await played(gameId, "accuse"));
      expect(again.at(-1)?.text).toBe(
        'You have 2 accusations left. Tell the judge who did it and why. Type "back" to go back: that is free.',
      );
    });

    it("counts the last accusation in the singular", async () => {
      const gameId = (await startCase(MOCK_BLUEPRINT_ID)).game_id;
      await spendOne(gameId);
      await spendOne(gameId);
      const scene = partsOf(await played(gameId, "accuse"));
      expect(scene.at(-1)?.text).toContain("You have 1 accusation left.");
    });

    it("offers back however many actions the case has taken", async () => {
      const gameId = (await startCase(MOCK_BLUEPRINT_ID)).game_id;
      setStoredActionCount(gameId, 40);

      const scene = partsOf(await played(gameId, "accuse"));
      expect(scene.at(-1)).toMatchObject({
        text: 'You have 3 accusations left. Tell the judge who did it and why. Type "back" to go back: that is free.',
        speaker: { kind: "system" },
      });
    });
  });

  it("counts on through a long game, never forcing the accusation", async () => {
    const gameId = await startGame();
    setStoredActionCount(gameId, 40);

    const answer = await played(gameId, "look around");

    expect(answer.state).toMatchObject({ mode: "explore", action_count: 41 });
    expect(answer.events.map((event) => event.event_type)).toEqual(["search"]);
    expect(readStoredSession(gameId)).toMatchObject({ mode: "explore", action_count: 41 });
  });

  async function getGame(gameId: string) {
    const res = await fetch(`${API_URL}/game-get?game_id=${gameId}`, { headers: auth.headers });
    expect(res.status).toBe(200);
    return SessionTranscriptResponseSchema.parse(await res.json());
  }

  it("saves a refused line and help as lines the game does not count", async () => {
    const gameId = await startGame();
    const before = readStoredSession(gameId);

    expect(await turn(gameId, "dance")).toMatchObject({ kind: "refused", reason: "unrecognized" });
    expect(await turn(gameId, "go to")).toMatchObject({ kind: "refused", reason: "missing-target" });
    expect(await turn(gameId, "move to the moon")).toMatchObject({ kind: "refused", reason: "invalid-target" });
    expect(await turn(gameId, "talk to")).toMatchObject({ kind: "refused", reason: "missing-target" });
    expect(await turn(gameId, "talk to Bob")).toMatchObject({ kind: "refused", reason: "invalid-target" });
    expect(await turn(gameId, "help")).toEqual({ kind: "view", view: "help", section: null, note: "Help menu opened." });

    const stored = readStoredEvents(gameId);
    expect(stored.map((event) => event.event_type)).toEqual(["start", ...Array(6).fill(NO_TURN_EVENT_TYPE)]);
    expect(stored.slice(1).map((event) => event.payload)).toEqual([
      { input: "dance", answered: "refused", reason: "unrecognized" },
      { input: "go to", answered: "refused", reason: "missing-target" },
      { input: "move to the moon", answered: "refused", reason: "invalid-target" },
      { input: "talk to", answered: "refused", reason: "missing-target" },
      { input: "talk to Bob", answered: "refused", reason: "invalid-target" },
      { input: "help", answered: "help" },
    ]);
    expect(stored[6].narration_parts.map((part) => String(part.text))).toEqual(["Help menu opened."]);
    expect(readStoredSession(gameId)).toEqual(before);
  });

  it("saves nothing for the action menu, notebook, lists and quit", async () => {
    const gameId = await startGame();
    const before = readStoredSession(gameId);

    expect(await turn(gameId, "notebook")).toEqual({ kind: "view", view: "notebook", section: null, note: null });
    expect(await turn(gameId, "locations")).toEqual({ kind: "view", view: "locations", section: "places", note: null });
    expect(await turn(gameId, "characters")).toEqual({ kind: "view", view: "characters", section: "people", note: null });
    expect(await turn(gameId, "move")).toEqual({ kind: "view", view: "move", section: null, note: null });
    expect(await turn(gameId, "talk")).toEqual({ kind: "view", view: "talk", section: null, note: null });
    expect(await turn(gameId, "search")).toEqual({ kind: "view", view: "search", section: null, note: null });
    expect(await turn(gameId, "a")).toEqual({ kind: "view", view: "act", section: null, note: null });
    expect(await turn(gameId, "quit")).toEqual({ kind: "quit" });

    expect(readStoredSession(gameId)).toEqual(before);
    expect(readStoredEvents(gameId)).toHaveLength(1);
  });

  it("plays action-menu selections and validates them against the current scene and mode", async () => {
    const gameId = await startGame();
    const move = { type: "move", destination: "loc-living-room" } as const;
    const talk = { type: "talk", character_id: "char-bob" } as const;
    expect((await send({ game_id: gameId, input: talk })).status).toBe(400);

    expect(await turn(gameId, move)).toMatchObject({ kind: "turn", state: { action_count: 1, location: "loc-living-room" } });
    expect((await send({ game_id: gameId, input: { type: "search", spot: "the moon" } })).status).toBe(400);
    const searched = await turn(gameId, { type: "search", spot: null });
    expect(searched).toMatchObject({ kind: "turn", state: { action_count: 2 } });
    expect(searched.kind === "turn" && searched.search_spots[0]).toEqual({ spot: null, searched: true });
    expect(await turn(gameId, talk)).toMatchObject({ kind: "turn", state: { action_count: 3, current_talk_character: "char-bob" } });
    expect((await send({ game_id: gameId, input: { type: "move", destination: "loc-kitchen" } })).status).toBe(400);

    expect(readStoredEvents(gameId).map((event) => event.payload?.input).slice(1)).toEqual([
      "move to Living Room", "look around", "talk to Bob",
    ]);
  });

  it("returns those lines from game-get in order, among the turns", async () => {
    const gameId = await startGame();

    await turn(gameId, "dance");
    await played(gameId, "go to the Living Room");
    await turn(gameId, "help");
    await played(gameId, "look around");

    const game = await getGame(gameId);
    expect(game.narration_events.map((event) => [event.sequence, event.event_type])).toEqual([
      [1, "start"],
      [2, NO_TURN_EVENT_TYPE],
      [3, "move"],
      [4, NO_TURN_EVENT_TYPE],
      [5, "search"],
    ]);
    expect(game.narration_events[1].narration_parts.map((part) => [part.speaker.kind, part.text.startsWith("Commands:")])).toEqual([
      ["investigator", false],
      ["system", true],
    ]);
    expect(game.narration_events[1].narration_parts[0].text).toBe("dance");
    expect(game.narration_events[3].narration_parts.map((part) => part.text)).toEqual(["help", "Help menu opened."]);
    expect(game.state).toMatchObject({ mode: "explore", action_count: 2, location: "loc-living-room" });
  });

  it("lets the player step into the case after a line the game does not count", async () => {
    const gameId = await startGame();
    await turn(gameId, "help");

    const res = await fetch(`${API_URL}/game-enter`, {
      method: "POST",
      headers: auth.headers,
      body: JSON.stringify({ game_id: gameId }),
    });

    expect(res.status).toBe(200);
    expect(readStoredEvents(gameId).map((event) => [event.sequence, event.event_type])).toEqual([
      [1, "start"],
      [2, NO_TURN_EVENT_TYPE],
      [3, "move"],
    ]);
  });

  it("names the missing or wrong field in a 400", async () => {
    const gameId = await startGame();

    const cases: Array<[unknown, string | null]> = [
      [{ input: "look around" }, "game_id"],
      [{ game_id: "not-a-uuid", input: "look around" }, "game_id"],
      [{ game_id: gameId }, "input"],
      [{ game_id: gameId, input: 7 }, "input"],
      ["not json", null],
    ];
    for (const [body, field] of cases) {
      const res = await send(body);
      expect(res.status).toBe(400);
      const error = await res.json();
      expect(error.details.field).toBe(field);
      if (field) expect(error.error).toContain(field);
    }
    expect(readStoredEvents(gameId)).toHaveLength(1);
  });

  it("never repeats a sequence when two turns are sent at once", async () => {
    // Under the mock narrator nothing in a turn waits on the outside world, so
    // the server may finish one before it reads the other; the held race is in
    // `tests/api/unit/game-turn-endpoint.test.ts`. Either way, each answer is a
    // saved turn or a 409, and every saved turn has sequences of its own.
    const gameId = await startGame();

    const responses = await Promise.all([
      send({ game_id: gameId, input: "look around" }),
      send({ game_id: gameId, input: "go to the living room" }),
    ]);

    const statuses = responses.map((res) => res.status);
    for (const status of statuses) expect([200, 409]).toContain(status);
    const sequences = readStoredEvents(gameId).map((event) => event.sequence);
    expect(new Set(sequences).size).toBe(sequences.length);
    expect(sequences).toHaveLength(1 + statuses.filter((status) => status === 200).length);
  });

  it("shows the typed lines when the game is read back", async () => {
    const gameId = await startGame();
    await played(gameId, "talk to Alice");
    await played(gameId, "Where were you at noon?");
    await played(gameId, "see you");

    const res = await fetch(`${API_URL}/game-get?game_id=${gameId}`, { headers: auth.headers });
    expect(res.status).toBe(200);
    const read = SessionTranscriptResponseSchema.parse(await res.json());

    const firstLines = read.narration_events
      .slice(1)
      .map((event) => [event.narration_parts[0].speaker.kind, event.narration_parts[0].text]);
    expect(firstLines).toEqual([
      ["investigator", "talk to Alice"],
      ["investigator", "Where were you at noon?"],
      ["investigator", "see you"],
    ]);
  });

  it("reads and plays on a game whose events carry no typed line", async () => {
    const gameId = await startGame();
    await played(gameId, "move to living room");
    await played(gameId, "search behind the bookshelf");
    // Events from before the line was stored carry no `input`.
    const db = testDatabase();
    for (const event of readStoredEvents(gameId)) {
      if (!event.payload || !("input" in event.payload)) continue;
      const payload = { ...event.payload };
      delete payload.input;
      db.prepare("update game_events set payload = ? where session_id = ? and sequence = ?").run(
        JSON.stringify(payload),
        gameId,
        event.sequence,
      );
    }

    const readBack = async () =>
      (await getGame(gameId)).narration_events.slice(1).map((event) => event.narration_parts[0].text);

    expect(await readBack()).toEqual(["move to Living Room", "search behind the bookshelf"]);

    const countBefore = Number(readStoredSession(gameId)?.action_count);
    const next = await played(gameId, "go to the kitchen");
    expect(next.state).toMatchObject({ location: "loc-kitchen", action_count: countBefore + 1 });
    expect(await readBack()).toEqual(["move to Living Room", "search behind the bookshelf", "go to the kitchen"]);
  });
});
