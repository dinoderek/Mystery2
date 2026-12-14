import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ClueGraphCaseSchema, validateClueGraph, type ClueGraphCase } from "@my2/shared";
import { readMockCaseGraph } from "../../testkit/src/mock-case.ts";

// A character's account, wants and the case's common knowledge
// (`docs/clue-graph.md`, "The case file"), on the mock case, which carries all three.

const committed = readMockCaseGraph();

function mock(): ClueGraphCase {
  return structuredClone(committed);
}

/** Every issue the validator raises, as `path: message` lines. */
function issues(value: unknown): string[] {
  try {
    validateClueGraph(value);
    return [];
  } catch (error) {
    if (!(error instanceof z.ZodError)) throw error;
    return error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  }
}

const bob = (graph: ClueGraphCase) => graph.characters["char-bob"];
const alice = (graph: ClueGraphCase) => graph.characters["char-alice"];

describe("the mock case", () => {
  it("carries an account and wants for each character, and common knowledge", () => {
    expect(issues(committed)).toEqual([]);
    expect(committed.common_knowledge.length).toBeGreaterThan(0);
    for (const character of Object.values(committed.characters)) {
      expect(character.account.length).toBeGreaterThan(0);
      expect(character.wants).toEqual({ want: expect.any(String), fear: expect.any(String) });
    }
  });

  it("is rejected without an account, wants or common knowledge, each named", () => {
    const graph = mock() as unknown as Record<string, unknown> & { characters: Record<string, Record<string, unknown>> };
    delete graph.common_knowledge;
    delete graph.characters["char-bob"].account;
    delete graph.characters["char-alice"].wants;
    expect(issues(graph)).toEqual([
      "common_knowledge: Required",
      "characters.char-alice.wants: Required",
      "characters.char-bob.account: Required",
    ]);
  });
});

describe("an account", () => {
  it("passes with a true statement and plain text in time order", () => {
    const graph = mock();
    bob(graph).account = [
      { at: "11:30", clue: "bob_alibi" },
      { at: "12:05", clue: "bob_saw_apron" },
      { at: "12:05", text: "Bob goes back to his board game." },
    ];
    expect(issues(graph)).toEqual([]);
  });

  it("may reference one of the character's tells, and need not", () => {
    const graph = mock();
    alice(graph).account.push({ at: "12:15", clue: "alice_flour" });
    expect(issues(graph)).toEqual([]);
  });

  it.each([
    ["another character's clue", "alice_noon"],
    ["an evidence clue", "clue_jar"],
    ["no clue at all", "clue_missing"],
  ])("rejects a reference to %s, naming the entry", (_name, clue) => {
    const graph = mock();
    bob(graph).account.push({ at: "12:40", clue });
    expect(issues(graph)).toEqual([
      `characters.char-bob.account.3.clue: Reference "${clue}" must name a statement or tell of "char-bob"`,
    ]);
  });

  it("rejects a clue referenced twice", () => {
    const graph = mock();
    bob(graph).account.push({ at: "12:40", clue: "bob_saw_apron" });
    expect(issues(graph)).toEqual([
      'characters.char-bob.account.3.clue: Clue "bob_saw_apron" is already in the account, at entry 1',
    ]);
  });

  it("rejects an account that leaves out a true statement", () => {
    const graph = mock();
    bob(graph).account.splice(1, 1);
    expect(issues(graph)).toEqual([
      'characters.char-bob.account: The account leaves out true statement "bob_saw_apron"',
    ]);
  });

  it("rejects a false statement", () => {
    const graph = mock();
    alice(graph).account.splice(1, 0, { at: "11:30", clue: "alice_blames_bob" });
    expect(issues(graph)).toEqual([
      'characters.char-alice.account.1.clue: False statement "alice_blames_bob" stays out of the account: its why holds the reason',
    ]);
  });

  it("rejects an entry out of time order", () => {
    const graph = mock();
    delete graph.truth.window;
    bob(graph).account![2].at = "11:45";
    expect(issues(graph)).toEqual([
      'characters.char-bob.account.2.at: Entry at "11:45" runs out of time order: it comes before "12:05" above it',
    ]);
  });

  it("orders entries across named days, each unnamed one on the day before it", () => {
    const graph = mock();
    delete graph.truth.window;
    bob(graph).account = [
      { at: "Friday 19:00", text: "Bob arrives for the weekend." },
      { at: "Saturday 11:30", clue: "bob_alibi" },
      { at: "12:05", clue: "bob_saw_apron" },
    ];
    expect(issues(graph)).toEqual([]);
    bob(graph).account![0].at = "Sunday 19:00";
    expect(issues(graph)).toEqual([
      'characters.char-bob.account.1.at: Entry at "Saturday 11:30" runs out of time order: it comes before "Sunday 19:00" above it',
    ]);
  });

  it("is checked with the story checks, so a saved game's snapshot skips it", () => {
    const graph = mock();
    bob(graph).account.splice(1, 1);
    expect(issues(graph)).toHaveLength(1);
    expect(() => validateClueGraph(graph, { story: false })).not.toThrow();
  });

  it("rejects a day named after a first entry with none", () => {
    const graph = mock();
    bob(graph).account![2].at = "Saturday 12:30";
    expect(issues(graph)).toEqual([
      "characters.char-bob.account.0.at: An account that names a day names one on its first entry",
    ]);
  });
});

describe("the window", () => {
  const missingCoveringLie =
    'characters.char-alice.account: Everything in the window, 12:01 to 12:06, is secret: give them a false statement covering the window, reached "asked"';

  it("passes when every account has a clue in it and plain text is outside it", () => {
    const graph = mock();
    graph.truth.window = { from: "11:30", to: "12:06" };
    expect(issues(graph)).toEqual([]);
  });

  it.each([
    { index: 2, entry: { at: "12:06", text: "Bob keeps playing his board game." } },
    { index: 0, entry: { at: "11:00", until: "11:30", text: "Bob plays his board game." } },
  ])("rejects a plain alibi overlapping the window at entry $index", ({ index, entry }) => {
    const graph = mock();
    delete graph.truth.window;
    bob(graph).account.splice(index, 0, entry);
    expect(issues(graph)).toEqual([]);

    graph.truth.window = { from: "11:30", to: "12:06" };
    expect(issues(graph)).toEqual([
      `characters.char-bob.account.${index}: An entry overlapping the window, 11:30 to 12:06, must reference one of the character's clues`,
    ]);
    expect(() => validateClueGraph(graph, { story: false })).not.toThrow();
  });

  it("names each account with nothing in it", () => {
    const graph = mock();
    graph.truth.window = { from: "12:35", to: "13:35" };
    expect(issues(graph)).toEqual([
      'characters.char-alice.account: The account has no entry in the window, 12:35 to 13:35: say where they were and what they did then, with "until" for an entry that lasts into it',
      'characters.char-bob.account: The account has no entry in the window, 12:35 to 13:35: say where they were and what they did then, with "until" for an entry that lasts into it',
    ]);
  });

  it("rejects a first-meeting covering lie and accepts the same lie when asked", () => {
    const graph = mock();
    graph.truth.window = { from: "12:01", to: "12:06" };
    graph.clues.alice_blames_bob.fact = "Alice claims she was in the yard until well after noon.";
    graph.clues.alice_blames_bob.reached = { by: "first_meeting" };
    expect(issues(graph)).toEqual([missingCoveringLie]);

    graph.clues.alice_blames_bob.reached = { by: "asked" };
    expect(issues(graph)).toEqual([]);
  });

  it.each(["no lie or asked statement", "a gated lie", "only a true asked statement"] as const)(
    "rejects a secret window with %s",
    (variant) => {
      const graph = mock();
      graph.truth.window = { from: "12:01", to: "12:06" };
      graph.clues.alice_noon.reached = { by: variant === "only a true asked statement" ? "asked" : "first_meeting" };
      if (variant === "a gated lie") {
        graph.clues.alice_blames_bob.reached = { by: "gated", gate: { use: "clue_jar" } };
      } else {
        // Keep the rest of the graph valid after removing Alice's original lie.
        graph.clues.alice_flour.reached = { by: "seen", with: "alice_noon" };
        delete graph.clues.alice_noon.colour;
        const retraction = graph.clues.alice_takes_back;
        if (retraction.kind !== "statement" || retraction.reached.by !== "gated") throw new Error("Expected a gated retraction");
        delete retraction.takes_back;
        delete retraction.reached.gate.after;
        delete graph.clues.alice_blames_bob;
      }
      expect(issues(graph)).toEqual([missingCoveringLie]);
      expect(() => validateClueGraph(graph, { story: false })).not.toThrow();
    },
  );

  it("counts a tell seen only with a gated statement as secret", () => {
    const graph = mock();
    graph.truth.window = { from: "12:01", to: "12:06" };
    graph.clues.alice_blames_bob.reached = { by: "gated", gate: { use: "clue_jar" } };
    alice(graph).account.splice(3, 0, { at: "12:04", clue: "alice_flour" });
    expect(issues(graph)).toEqual([missingCoveringLie]);
    graph.clues.alice_flour.reached = { by: "seen", with: { any: ["alice_blames_bob", "alice_noon"] } };
    delete graph.clues.alice_noon.colour;
    expect(issues(graph)).toEqual([]);
  });

  it("counts an entry that lasts into it", () => {
    const graph = mock();
    graph.truth.window = { from: "12:35", to: "13:35" };
    bob(graph).account[0].until = "12:40";
    alice(graph).account[1].until = "12:35";
    expect(issues(graph)).toEqual([]);
  });

  it("runs past midnight, as an entry's until does, unless a day is named", () => {
    const graph = mock();
    graph.truth.window = { from: "Friday 23:00", to: "00:30" };
    alice(graph).account = [
      { at: "Friday 11:00", clue: "alice_bakes_batch" },
      { at: "Saturday 12:00", clue: "alice_noon" },
      { at: "12:00", clue: "alice_takes_back" },
      { at: "12:05", clue: "alice_confession" },
    ];
    bob(graph).account = [
      { at: "Friday 22:00", until: "07:00", clue: "bob_alibi" },
      { at: "Saturday 11:30", text: "Bob sets out the board game." },
      { at: "12:05", clue: "bob_saw_apron" },
    ];
    expect(issues(graph)).toEqual([
      'characters.char-alice.account: The account has no entry in the window, Friday 23:00 to 00:30: say where they were and what they did then, with "until" for an entry that lasts into it',
    ]);
    bob(graph).account[0].until = "Friday 22:30";
    expect(issues(graph)).toContain(
      'characters.char-bob.account: The account has no entry in the window, Friday 23:00 to 00:30: say where they were and what they did then, with "until" for an entry that lasts into it',
    );
  });

  it("rejects an end before its start, named by day", () => {
    const graph = mock();
    graph.truth.window = { from: "Saturday 12:00", to: "Friday 12:30" };
    bob(graph).account = [
      { at: "Saturday 11:30", until: "Friday 12:00", clue: "bob_alibi" },
      { at: "12:05", clue: "bob_saw_apron" },
    ];
    expect(issues(graph)).toEqual([
      'truth.window.to: The window ends at "Friday 12:30", before it starts at "Saturday 12:00"',
      'characters.char-bob.account.0.until: Entry at "Saturday 11:30" ends at "Friday 12:00", before it starts',
    ]);
  });

  it("asks an account to name a day when the window does, and the reverse", () => {
    const graph = mock();
    graph.truth.window = { from: "Saturday 11:30", to: "12:06" };
    bob(graph).account = [
      { at: "Saturday 11:30", clue: "bob_alibi" },
      { at: "12:05", clue: "bob_saw_apron" },
    ];
    expect(issues(graph)).toEqual([
      "characters.char-alice.account.0.at: The window names a day, so the account names one on its first entry",
    ]);
    graph.truth.window = { from: "11:30", to: "12:06" };
    expect(issues(graph)).toEqual([
      "characters.char-bob.account.0.at: The account names a day, so the window names one too",
    ]);
  });
});

describe("the account, wants and common knowledge shapes", () => {
  it.each([
    ["a time in words", (graph: ClueGraphCase) => (bob(graph).account![0].at = "noon"), "characters.char-bob.account.0.at", 'A time is 24-hour "HH:MM", after a weekday when the account spans days: "Friday 19:30"'],
    ["a twelve-hour time", (graph: ClueGraphCase) => (bob(graph).account![0].at = "7:30pm"), "characters.char-bob.account.0.at", 'A time is 24-hour "HH:MM", after a weekday when the account spans days: "Friday 19:30"'],
    ["an entry with both a clue and text", (graph: ClueGraphCase) => (bob(graph).account![0].text = "Bob plays."), "characters.char-bob.account.0", "An account entry is a clue or text, exactly one"],
    ["an entry with neither", (graph: ClueGraphCase) => (bob(graph).account![0] = { at: "11:30" }), "characters.char-bob.account.0", "An account entry is a clue or text, exactly one"],
    ["an until in words", (graph: ClueGraphCase) => (bob(graph).account![0].until = "late"), "characters.char-bob.account.0.until", 'A time is 24-hour "HH:MM", after a weekday when the account spans days: "Friday 19:30"'],
    ["a window in words", (graph: ClueGraphCase) => (graph.truth.window = { from: "noon", to: "12:30" }), "truth.window.from", 'A time is 24-hour "HH:MM", after a weekday when the account spans days: "Friday 19:30"'],
    ["an empty account", (graph: ClueGraphCase) => (bob(graph).account = []), "characters.char-bob.account", "Array must contain at least 1 element(s)"],
    ["wants without a fear", (graph: ClueGraphCase) => (bob(graph).wants = { want: "Peace." } as never), "characters.char-bob.wants.fear", "Required"],
    ["empty common knowledge", (graph: ClueGraphCase) => (graph.common_knowledge = []), "common_knowledge", "Array must contain at least 1 element(s)"],
  ])("rejects %s, naming the field", (_name, breakIt, at, message) => {
    const graph = mock();
    breakIt(graph);
    const result = ClueGraphCaseSchema.safeParse(graph);
    expect(result.error?.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`)).toContain(`${at}: ${message}`);
  });
});
