import { beforeEach, describe, expect, it } from "vitest";

import { GameTurnResponseSchema, SessionTranscriptResponseSchema } from "@my2/shared";
import { NARRATOR_SPEAKER, characterSpeaker } from "../../testkit/src/fixtures";
import { JUDGE_TURNS } from "../../../packages/game-engine/src/accusations.ts";
import {
  API_URL,
  playLine,
  readStoredEvents,
  readStoredSession,
  sendLine,
  setStoredActionCount,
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
    // The crumbs on the kitchen floor lead to the pantry shelf.
    await play(gameId, "look around");
    await play(gameId, "search the pantry shelf");
    await play(gameId, "go to the Living Room");
    await play(gameId, "look around");
  }

  describe("moving", () => {
    it("moves the player, counts it, and narrates the arrival as the narrator", async () => {
      const gameId = await startMockGame(auth);

      const move = await play(gameId, "go to the Living Room");

      expect(move.state).toMatchObject({ mode: "explore", location: "loc-living-room", action_count: 1 });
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
      expect(kitchen.state).toMatchObject({ location: "loc-kitchen", action_count: 2 });
      expect(kitchen.events[0].narration_parts[0].speaker.kind).toBe("narrator");
      expect(kitchen.events[0].narration_parts[0].text).toContain("Alice is here");

      const back = await play(gameId, "go to the Living Room");
      expect(back.state).toMatchObject({ location: "loc-living-room", action_count: 3 });
    });
  });

  describe("searching", () => {
    it("reveals the place's clue, then a spot's by name, then falls back to narration with none", async () => {
      const gameId = await startMockGame(auth);
      await play(gameId, "go to the Living Room");

      const first = await play(gameId, "look around");
      expect(first.state).toMatchObject({ mode: "explore", action_count: 2 });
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
      expect(second.state.action_count).toBe(3);
      expect(second.events[0].narration_parts[0].text).toContain(TOY_MOUSE);

      const third = await play(gameId, "look around");
      expect(third.state.action_count).toBe(4);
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

      // The sink holds no clue: the search finds nothing.
      const empty = await play(gameId, "search the sink");
      expect(empty.revealed_clues).toEqual([]);

      // So the next search reveals the room's clue, and only that one.
      const next = await play(gameId, "look around");
      expect(next.revealed_clues.map((clue) => clue.id)).toEqual(["clue_crumbs"]);

      // The crumbs lead to the pantry shelf, which holds the jar.
      const pantry = await play(gameId, "search the pantry shelf");
      expect(pantry.revealed_clues.map((clue) => clue.id)).toEqual(["clue_jar"]);

      const searches = readStoredEvents(gameId).filter((event) => event.event_type === "search");
      expect(searches[0].payload).toMatchObject({ revealed_clue_id: null, revealed_clue_ids: [] });
      expect(searches[1].payload).toMatchObject({
        revealed_clue_id: "clue_crumbs",
        revealed_clue_ids: ["clue_crumbs"],
      });

      const read = await fetch(`${API_URL}/game-get?game_id=${gameId}`, { headers: auth.headers });
      const { state } = SessionTranscriptResponseSchema.parse(await read.json());
      expect(state.discovered_clues?.map((clue) => clue.id)).toEqual(["cookies_gone", "clue_crumbs", "clue_jar"]);
    });
  });

  describe("talking", () => {
    it("starts a conversation as the narrator and counts it", async () => {
      const gameId = await startMockGame(auth);

      const talk = await play(gameId, "talk to Alice");

      expect(talk.state).toMatchObject({ mode: "talk", current_talk_character: "char-alice", action_count: 1 });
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

    it("counts the conversation it starts in the event's diagnostics, past the case's budget", async () => {
      const gameId = await startMockGame(auth);
      setStoredActionCount(gameId, 40);

      const talk = await play(gameId, "talk to Alice");

      expect(talk.state).toMatchObject({ mode: "talk", action_count: 41 });
      expect(talk.events).toHaveLength(1);
      const talkEvent = readStoredEvents(gameId).find((event) => event.event_type === "talk");
      expect(talkEvent?.payload?.diagnostics).toMatchObject({
        event_type: "talk",
        action: "talk",
        event_category: "talk",
        mode: "explore",
        resulting_mode: "talk",
        action_count: 41,
        counted: true,
      });
    });

    it("answers a question in the character's voice and counts nothing", async () => {
      const gameId = await startMockGame(auth);
      await play(gameId, "talk to Alice");

      const ask = await play(gameId, "Where were you when the cookies disappeared?");

      expect(ask.state).toMatchObject({ mode: "talk", current_talk_character: "char-alice", action_count: 1 });
      const part = ask.events[0].narration_parts[0];
      expect(part.text).toContain("[Mock]");
      expect(part.image_id ?? undefined).toBeUndefined();
      expect(part).toMatchObject({ speaker: characterSpeaker("Alice") });
      expect(Array.isArray(ask.revealed_clues)).toBe(true);

      const askEvent = readStoredEvents(gameId).find((event) => event.event_type === "ask");
      expect(askEvent?.payload?.diagnostics).toMatchObject({ counted: false });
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

    it("ends the conversation as the narrator, back in explore mode, with the count as it was", async () => {
      const gameId = await startMockGame(auth);
      await play(gameId, "talk to Alice");

      const bye = await play(gameId, "goodbye");

      expect(bye.state).toMatchObject({ mode: "explore", current_talk_character: null, action_count: 1 });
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
    /** A reasoned accusation short of a whole argument, which the judge hears out: it probes, doubts, then rules. */
    async function argue(gameId: string, line: string) {
      const probed = await play(gameId, line);
      const doubted = await play(gameId, "Nobody else could have.");
      const ruled = await play(gameId, "That is my whole case.");
      return { probed, doubted, ruled };
    }

    /** A whole argument: the judge probes, and with nothing to doubt, rules. */
    async function prove(gameId: string, line: string) {
      const probed = await play(gameId, line);
      const ruled = await play(gameId, "Nobody else could have.");
      return { probed, ruled };
    }

    it("probes a reasoned accusation before ruling it proven", async () => {
      const gameId = await startMockGame(auth);
      await gatherCase(gameId);

      const { probed, ruled } = await prove(gameId, "accuse Alice because the cookie jar was empty and Bob was playing his board game.");
      expect(probed.state.mode).toBe("accuse");
      expect(probed.events[0].payload).toMatchObject({ clue_graph_accusation: { accused: "char-alice", move: "probe" } });
      expect(ruled.state.mode).toBe("ended");
      expect(ruled.result).toBe("win");
      expect(ruled.events[0]).toMatchObject({ event_type: "accuse_resolved", payload: { clue_graph_accusation: { move: "rule", ruling: "proven" } } });
      expect(ruled.events[0].narration_parts.map((part) => part.speaker.kind)).toEqual(["narrator", "narrator"]);

      expect(readStoredSession(gameId)).toMatchObject({ mode: "ended", outcome: "win" });
    });

    it("judges nothing again once the case is won: a line is a question about it", async () => {
      const gameId = await startMockGame(auth);
      await gatherCase(gameId);
      await prove(gameId, "accuse Alice because the cookie jar was empty and Bob was playing his board game.");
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

    it("keeps the way back open past the case's budget, the turn cap making the judge rule", async () => {
      const gameId = await startMockGame(auth);
      await play(gameId, "look around");
      await play(gameId, "search the pantry shelf");
      for (let turn = 0; turn < 12; turn += 1) {
        expect((await play(gameId, "look around")).state.mode).toBe("explore");
      }
      expect(readStoredSession(gameId)).toMatchObject({ mode: "explore", action_count: 14 });

      // A name with nothing cited: the judge asks why until it must rule.
      for (let turn = 1; turn < JUDGE_TURNS; turn += 1) {
        const asked = await play(gameId, turn === 1 ? "accuse Bob" : "It was Bob.");
        expect(asked.state).toMatchObject({ mode: "accuse", accusations_left: 3 });
        expect(asked.events[0].narration_parts[0].speaker.kind).toBe("narrator");
      }
      const closed = await play(gameId, "It was Bob.");
      expect(closed.events[0].payload).toMatchObject({ spent: true, clue_graph_accusation: { move: "rule", ruling: "not_proven" } });
      expect(closed.state).toMatchObject({ mode: "explore", accusations_left: 2 });
    });

    it("plays a whole accusation: who and why, a probe, a ruling that spends it, back that spends one, and a loss on the third", async () => {
      const gameId = await startMockGame(auth);
      await play(gameId, "look around");
      await play(gameId, "search the pantry shelf");

      // The first: the judge asks why, probes, doubts, and rules it not proven.
      const open = await play(gameId, "accuse");
      expect(open.events[0].event_type).toBe("accuse_start");
      expect(open.events[0].narration_parts.at(-1)?.text).toBe('You have 3 accusations left. Tell the judge who did it and why. Type "back" to go back: that is free.');
      const why = await play(gameId, "It was Bob.");
      expect(why.events[0].payload).toMatchObject({ clue_graph_accusation: { accused: "char-bob", move: "clarify" } });
      const { probed, ruled } = await argue(gameId, "Because of the empty cookie jar.");
      expect(probed.events[0].payload).toMatchObject({ clue_graph_accusation: { cited: ["clue_jar"], move: "probe" } });
      expect(ruled.events[0]).toMatchObject({ event_type: "accuse_failed", payload: { spent: true, clue_graph_accusation: { ruling: "not_proven", hole: expect.any(String) } } });
      expect(ruled.events[0].narration_parts.at(-1)?.text).toBe("That accusation is used up. You have 2 accusations left. Back to investigating.");
      expect(ruled.state).toMatchObject({ mode: "explore", accusations_left: 2 });

      // The second: back after the judge's first probing question spends it.
      expect((await play(gameId, "accuse Bob because of the empty cookie jar.")).events[0].payload).toMatchObject({ clue_graph_accusation: { move: "probe" } });
      expect((await play(gameId, "back")).state).toMatchObject({ mode: "explore", accusations_left: 1 });

      // The third, ruled not proven, loses: the judge's ruling, then the closing scene.
      const lost = (await argue(gameId, "accuse Bob because of the empty cookie jar.")).ruled;
      expect(lost.result).toBe("lose");
      expect(lost.state).toMatchObject({ mode: "ended", accusations_left: 0 });
      expect(lost.events[0]).toMatchObject({ event_type: "accuse_resolved", payload: { judge_result: "lose", clue_graph_accusation: { ruling: "not_proven" } } });
      expect(lost.events[0].narration_parts.map((part) => part.text)).toEqual([
        expect.stringMatching(/^\[Mock\] Not proven\./),
        expect.stringMatching(/^\[Mock\] The case ends here\./),
      ]);
      expect(readStoredSession(gameId)).toMatchObject({ mode: "ended", outcome: "lose" });
    });
  });
});
