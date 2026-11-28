import { beforeEach, describe, expect, it } from "vitest";

import { GameTurnResponseSchema, SessionTranscriptResponseSchema } from "@my2/shared";
import { NARRATOR_SPEAKER, characterSpeaker } from "../../testkit/src/fixtures";
import { ROUNDS_PER_ACCUSATION } from "../../../packages/game-engine/src/accusations.ts";
import {
  API_URL,
  playLine,
  readStoredEvents,
  readStoredSession,
  sendLine,
  setStoredTimeRemaining,
  setupApiTestAuth,
  startMockGame,
  type ApiAuthContext,
} from "./helpers";

// What each action does to the game, played as typed lines through `game-turn`
// under the mock narrator. The request and answer shapes are in
// `game-turn.test.ts`; the unit suites hold the grammar and the turn arithmetic.

const SCORE_SHEET = "The board game's score sheet shows a move written in Bob's handwriting every five minutes from half past eleven to half past twelve.";
const TOY_MOUSE = "A toy mouse is wedged behind the bookshelf, covered in dust.";

describe("game-turn actions", () => {
  let auth: ApiAuthContext;

  beforeEach(async () => {
    auth = await setupApiTestAuth("game-turn-actions");
  });

  const play = (gameId: string, input: string) => playLine(auth, gameId, input);

  /** Gathers one route to the culprit: the empty jar, and the score sheet that clears Bob. */
  async function gatherCase(gameId: string) {
    await play(gameId, "search the pantry shelf");
    await play(gameId, "go to the Living Room");
    await play(gameId, "search");
  }

  describe("moving", () => {
    it("moves the player, spends a turn, and narrates the arrival as the narrator", async () => {
      const gameId = await startMockGame(auth);

      const move = await play(gameId, "go to the Living Room");

      expect(move.state).toMatchObject({ mode: "explore", location: "loc-living-room", time_remaining: 9 });
      expect(move.events).toHaveLength(1);
      expect(move.events[0].narration_parts[0]).toMatchObject({
        text: "[Mock] You arrive at Living Room. The living room is cosy, with a sofa and a tall bookshelf. A board game is laid out on the low table. Bob is here.",
        image_id: "mock-case.location-loc-living-room.png",
        speaker: NARRATOR_SPEAKER,
      });
    });

    it("allows going on to another place, and back", async () => {
      const gameId = await startMockGame(auth);
      await play(gameId, "go to the Living Room");

      const kitchen = await play(gameId, "go to the Kitchen");
      expect(kitchen.state).toMatchObject({ location: "loc-kitchen", time_remaining: 8 });
      expect(kitchen.events[0].narration_parts[0].speaker.kind).toBe("narrator");
      expect(kitchen.events[0].narration_parts[0].text).toContain("Alice is here");

      const back = await play(gameId, "go to the Living Room");
      expect(back.state).toMatchObject({ location: "loc-living-room", time_remaining: 7 });
    });

    it("persists the forced accusation when the last turn is a move", async () => {
      const gameId = await startMockGame(auth);
      setStoredTimeRemaining(gameId, 1);

      const move = await play(gameId, "go to the Living Room");

      expect(move.state).toMatchObject({ mode: "accuse", time_remaining: 0 });
      expect(move.events).toHaveLength(2);
      expect(move.events.map((event) => event.narration_parts[0].speaker.kind)).toEqual(["narrator", "narrator"]);

      const events = readStoredEvents(gameId);
      const moveEvent = events.find((event) => event.event_type === "move");
      const forced = events.find((event) => event.event_type === "forced_endgame");
      expect(moveEvent).toBeDefined();
      expect(forced).toBeDefined();
      // Each narrated event records the model that produced it: the mock profile's.
      expect(moveEvent?.model).toBe("mock/runtime-default");
      expect(forced?.model).toBe("mock/runtime-default");
      expect(forced!.sequence).toBeGreaterThan(moveEvent!.sequence);
      expect(forced?.payload?.trigger).toBe("timeout");
      expect(moveEvent?.narration_parts).toHaveLength(1);
      expect(forced?.narration_parts).toHaveLength(2); // the scene, then the rule
    });
  });

  describe("searching", () => {
    it("reveals the place's clue, then a spot's by name, then falls back to narration with none", async () => {
      const gameId = await startMockGame(auth);
      await play(gameId, "go to the Living Room");

      const first = await play(gameId, "search");
      expect(first.state).toMatchObject({ mode: "explore", time_remaining: 8 });
      expect(first.events[0].narration_parts[0].text).toContain(SCORE_SHEET);
      expect(first.events[0].narration_parts[0].speaker).toMatchObject(NARRATOR_SPEAKER);
      expect(first.revealed_clues).toHaveLength(1);
      expect(first.revealed_clues[0]).toMatchObject({
        id: "clue_score_sheet",
        text: `[Mock] ${SCORE_SHEET}`,
        source: "search",
        origin: { kind: "location" },
        off_script: false,
      });
      // Reasoning-path labels spoil the mystery and must not reach the client.
      expect(first.revealed_clues[0]).not.toHaveProperty("threads");

      const second = await play(gameId, "search behind the bookshelf");
      expect(second.state.time_remaining).toBe(7);
      expect(second.events[0].narration_parts[0].text).toContain(TOY_MOUSE);

      const third = await play(gameId, "search");
      expect(third.state.time_remaining).toBe(6);
      expect(third.events[0].narration_parts[0].text).toContain("find nothing new");
      expect(third.revealed_clues).toEqual([]);

      // Each search records what it found, and only that.
      const searches = readStoredEvents(gameId).filter((event) => event.event_type === "search");
      expect(searches[0].payload).toMatchObject({
        revealed_clue_id: "clue_score_sheet",
        revealed_clue_text: `[Mock] ${SCORE_SHEET}`,
        revealed_clue_ids: ["clue_score_sheet"],
      });
      expect(searches[1].payload).toMatchObject({
        revealed_clue_id: "clue_bookshelf_toy",
        revealed_clue_text: `[Mock] ${TOY_MOUSE}`,
        revealed_clue_ids: ["clue_bookshelf_toy"],
      });
      expect(searches[2].payload).toMatchObject({
        revealed_clue_id: null,
        revealed_clue_text: null,
        revealed_clue_ids: [],
      });
    });

    it("does not count a search that found nothing as having found a clue", async () => {
      const gameId = await startMockGame(auth);

      const pantry = await play(gameId, "search the pantry shelf");
      expect(pantry.revealed_clues.map((clue) => clue.id)).toEqual(["clue_jar"]);

      // The pantry's clue is found and the sink holds none: the search finds nothing.
      const empty = await play(gameId, "search the sink");
      expect(empty.revealed_clues).toEqual([]);

      // So the next search reveals the room's clue, and only that one.
      const next = await play(gameId, "search");
      expect(next.revealed_clues.map((clue) => clue.id)).toEqual(["clue_crumbs"]);

      const searches = readStoredEvents(gameId).filter((event) => event.event_type === "search");
      expect(searches[1].payload).toMatchObject({ revealed_clue_id: null, revealed_clue_ids: [] });
      expect(searches[2].payload).toMatchObject({
        revealed_clue_id: "clue_crumbs",
        revealed_clue_ids: ["clue_crumbs"],
      });

      const read = await fetch(`${API_URL}/game-get?game_id=${gameId}`, { headers: auth.headers });
      const { state } = SessionTranscriptResponseSchema.parse(await read.json());
      expect(state.discovered_clues?.map((clue) => clue.id)).toEqual(["clue_jar", "clue_crumbs"]);
    });

    it("persists the forced accusation when the last turn is a search", async () => {
      const gameId = await startMockGame(auth);
      setStoredTimeRemaining(gameId, 1);

      const search = await play(gameId, "search");

      expect(search.state).toMatchObject({ mode: "accuse", time_remaining: 0 });
      expect(search.events).toHaveLength(2);
      expect(search.events.map((event) => event.narration_parts[0].speaker.kind)).toEqual(["narrator", "narrator"]);

      const events = readStoredEvents(gameId);
      const searchEvent = events.find((event) => event.event_type === "search");
      const forced = events.find((event) => event.event_type === "forced_endgame");
      expect(searchEvent).toBeDefined();
      expect(forced).toBeDefined();
      expect(forced!.sequence).toBeGreaterThan(searchEvent!.sequence);
      expect(forced?.payload?.trigger).toBe("timeout");
      expect(searchEvent?.narration_parts).toHaveLength(1);
      expect(forced?.narration_parts).toHaveLength(2); // the scene, then the rule
    });
  });

  describe("talking", () => {
    it("starts a conversation as the narrator and spends a turn", async () => {
      const gameId = await startMockGame(auth);

      const talk = await play(gameId, "talk to Alice");

      expect(talk.state).toMatchObject({ mode: "talk", current_talk_character: "char-alice", time_remaining: 9 });
      const part = talk.events[0].narration_parts[0];
      expect(part.text).toContain("[Mock]");
      expect(part.text).toContain("she");
      // The greeting gives what she says first, never the truth of the case.
      expect(part.text).toContain("Alice says she saw Bob sneak into the kitchen at noon.");
      expect(part.text).not.toContain("could not resist");
      expect(part).toMatchObject({
        image_id: "mock-case.character-char-alice.png",
        speaker: NARRATOR_SPEAKER,
      });
    });

    it("persists the forced accusation, with its diagnostics, when the last turn starts a conversation", async () => {
      const gameId = await startMockGame(auth);
      setStoredTimeRemaining(gameId, 1);

      const talk = await play(gameId, "talk to Alice");

      expect(talk.state).toMatchObject({ mode: "accuse", time_remaining: 0 });
      expect(talk.events).toHaveLength(2);
      expect(talk.events.map((event) => event.narration_parts[0].speaker.kind)).toEqual(["narrator", "narrator"]);

      const events = readStoredEvents(gameId);
      const talkEvent = events.find((event) => event.event_type === "talk");
      const forced = events.find((event) => event.event_type === "forced_endgame");
      expect(talkEvent?.payload?.diagnostics).toMatchObject({
        event_type: "talk",
        action: "talk",
        event_category: "talk",
        mode: "explore",
        resulting_mode: "accuse",
        time_before: 1,
        time_after: 0,
        time_consumed: true,
        forced_endgame: true,
      });
      expect(forced?.payload?.diagnostics).toMatchObject({
        event_type: "forced_endgame",
        action: "talk",
        event_category: "forced_endgame",
        mode: "accuse",
        resulting_mode: "accuse",
        time_before: 0,
        time_after: 0,
        time_consumed: false,
        forced_endgame: true,
        related_sequence: talkEvent?.sequence,
      });
      expect(forced!.sequence).toBeGreaterThan(talkEvent!.sequence);
      expect(talkEvent?.narration_parts).toHaveLength(1);
      expect(forced?.narration_parts).toHaveLength(2); // the scene, then the rule
    });

    it("answers a question in the character's voice and spends no turn", async () => {
      const gameId = await startMockGame(auth);
      await play(gameId, "talk to Alice");

      const ask = await play(gameId, "Where were you when the cookies disappeared?");

      expect(ask.state).toMatchObject({ mode: "talk", current_talk_character: "char-alice", time_remaining: 9 });
      const part = ask.events[0].narration_parts[0];
      expect(part.text).toContain("[Mock]");
      expect(part.image_id ?? undefined).toBeUndefined();
      expect(part).toMatchObject({ speaker: characterSpeaker("Alice") });
      expect(Array.isArray(ask.revealed_clues)).toBe(true);

      const askEvent = readStoredEvents(gameId).find((event) => event.event_type === "ask");
      expect(askEvent?.payload?.diagnostics).toMatchObject({ time_consumed: false, forced_endgame: false });
    });

    it("never records a clue the player already holds", async () => {
      const gameId = await startMockGame(auth);
      await play(gameId, "talk to Alice");

      const first = (await play(gameId, "Where were you at noon?")).revealed_clues.map((clue) => clue.id);
      expect(first).toEqual(["alice_noon"]);
      const second = (await play(gameId, "Where exactly were you at noon?")).revealed_clues.map((clue) => clue.id);
      expect(second.filter((id) => first.includes(id))).toEqual([]);

      const recorded = readStoredEvents(gameId)
        .filter((event) => event.event_type === "ask")
        .flatMap((event) => (event.payload?.revealed_clue_ids as string[] | undefined) ?? []);
      expect(new Set(recorded).size).toBe(recorded.length);
    });

    it("ends the conversation as the narrator, back in explore mode, with the turns as they were", async () => {
      const gameId = await startMockGame(auth);
      await play(gameId, "talk to Alice");

      const bye = await play(gameId, "goodbye");

      expect(bye.state).toMatchObject({ mode: "explore", current_talk_character: null, time_remaining: 9 });
      expect(bye.events[0].narration_parts[0]).toMatchObject({ speaker: NARRATOR_SPEAKER });
      expect(bye.events[0].narration_parts[0].text).toContain("[Mock]");
    });

    it("does not play a line that says nothing", async () => {
      const gameId = await startMockGame(auth);
      await play(gameId, "talk to Alice");

      for (const blank of ["", "   "]) {
        const res = await sendLine(auth, gameId, blank);
        expect(res.status).toBe(200);
        expect(GameTurnResponseSchema.parse(await res.json()).kind).toBe("refused");
      }

      expect(readStoredEvents(gameId).map((event) => event.event_type)).toEqual(["start", "talk"]);
    });
  });

  describe("accusing", () => {
    it("judges a reasoned accusation at once and resolves to a win", async () => {
      const gameId = await startMockGame(auth);
      await gatherCase(gameId);

      const won = await play(gameId, "accuse Alice because the cookie jar was empty and Bob was playing his board game.");
      expect(won.state.mode).toBe("ended");
      expect(won.result).toBe("win");
      expect(won.events[0].narration_parts[0].speaker.kind).toBe("narrator");

      expect(readStoredSession(gameId)).toMatchObject({ mode: "ended", outcome: "win" });
    });

    it("judges nothing again once the case is won: a line is a question about it", async () => {
      const gameId = await startMockGame(auth);
      await gatherCase(gameId);
      await play(gameId, "accuse Alice because the cookie jar was empty and Bob was playing his board game.");
      const events = readStoredEvents(gameId).length;

      const res = await sendLine(auth, gameId, "accuse Bob because I changed my mind");

      expect(res.status).toBe(200);
      const answer = GameTurnResponseSchema.parse(await res.json());
      expect(answer.kind === "turn" && answer.result).toBeNull();
      const stored = readStoredEvents(gameId);
      expect(stored).toHaveLength(events + 1);
      expect(stored.at(-1)).toMatchObject({ event_type: "case_question", payload: { player_input: "accuse Bob because I changed my mind" } });
      expect(readStoredSession(gameId)).toMatchObject({ mode: "ended", outcome: "win" });
    });

    it("opens accusation mode without reasoning, then judges the line typed there", async () => {
      const gameId = await startMockGame(auth);
      await gatherCase(gameId);

      const open = await play(gameId, "accuse");
      expect(open.events[0].event_type).toBe("accuse_start");
      expect(open.state.mode).toBe("accuse");
      expect(open.result).toBeNull();
      expect(open.events[0].narration_parts[0].speaker.kind).toBe("narrator");

      const won = await play(gameId, "I accuse Alice. Her floury fingerprints are on the empty cookie jar.");
      expect(won.state.mode).toBe("ended");
      expect(won.result).toBe("win");
      expect(won.events[0].narration_parts[0].speaker.kind).toBe("narrator");
    });

    it("stays in the accusation once the turns run out, the judge setting each aside after its rounds", async () => {
      const gameId = await startMockGame(auth);

      let mode = (await play(gameId, "search the pantry shelf")).state.mode;
      for (let turn = 0; turn < 10 && mode !== "accuse"; turn += 1) {
        mode = (await play(gameId, "search")).state.mode;
      }
      expect(mode).toBe("accuse");
      expect(readStoredSession(gameId)).toMatchObject({ mode: "accuse", time_remaining: 0 });

      for (let round = 1; round < ROUNDS_PER_ACCUSATION; round += 1) {
        const argued = await play(gameId, "I accuse Bob because of the empty cookie jar.");
        expect(argued.state).toMatchObject({ mode: "accuse", accusations_left: 3 });
        expect(argued.events[0].narration_parts[0].speaker.kind).toBe("narrator");
      }
      const closed = await play(gameId, "I accuse Bob because of the empty cookie jar.");
      expect(closed.state).toMatchObject({ mode: "accuse", accusations_left: 2 });
    });

    it("argues with a wrong suspect, then loses when the last accusation closes unproven", async () => {
      const gameId = await startMockGame(auth);
      await play(gameId, "search the pantry shelf");

      // Each accusation stays open while the judge argues; going back spends it.
      for (const left of [2, 1]) {
        const answer = await play(gameId, "accuse Bob because of the empty cookie jar.");
        expect(answer.state).toMatchObject({ mode: "accuse", accusations_left: left + 1 });
        expect(answer.result).toBeNull();
        expect((await play(gameId, "back")).state).toMatchObject({ mode: "explore", accusations_left: left });
      }

      await play(gameId, "accuse Bob because of the empty cookie jar.");
      const verdict = await play(gameId, "back");
      expect(verdict.state).toMatchObject({ mode: "ended", accusations_left: 0 });
      expect(verdict.result).toBe("lose");
      expect(verdict.events[0].narration_parts[0].speaker.kind).toBe("narrator");

      expect(readStoredSession(gameId)).toMatchObject({ mode: "ended", outcome: "lose" });
    });
  });
});
