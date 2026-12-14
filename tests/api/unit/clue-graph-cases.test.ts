// The clue-graph narrator case library (`evaluation/runtime/cases/clue-graph/`)
// and the talk prompt it measures: every case loads, plays a history the engine
// could have recorded, and expects only what its state offers; and the talk
// prompt is one prompt for every character and state, with no section per
// mechanism. No model is called.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";
import { COMMANDS } from "../../../evaluation/commands.ts";
import { runEval } from "../../../evaluation/core/dispatch.ts";
import { readSummary } from "../../../evaluation/runtime/lib/expect-summary.ts";
import type { AIContext } from "../../../packages/game-engine/src/ai-context.ts";
import { linesThisConversation } from "../../../packages/game-engine/src/clue-graph/history.ts";
import { showClues } from "../../../packages/game-engine/src/clue-graph/talk-state.ts";
import { GRAPH_TALK_PROMPT } from "../../../packages/game-engine/src/clue-graph/prompts.ts";
import { buildRoleRequest } from "../../../packages/game-engine/src/role-request.ts";
import { loadCasesFrom, readBlueprint, type TurnCase } from "../../../evaluation/runtime/lib/case.ts";
import { validateExpect } from "../../../evaluation/runtime/lib/expect.ts";
import { getAction, normalizeHistory } from "../../../evaluation/runtime/lib/roles.ts";
import { played, readGraph } from "../../../evaluation/runtime/cases/clue-graph/support/play.ts";
import { culpritOf, settleJudgeLine, sufficientArguments, type AccusationRecord } from "../../../packages/game-engine/src/clue-graph/accusation.ts";
import { ACCUSE_FAILED, isProbing, judgeTurnsLeft } from "../../../packages/game-engine/src/accusations.ts";
import { playOf } from "../../../packages/game-engine/src/clue-graph/history.ts";
import { applyEvent } from "../../../packages/game-engine/src/clue-graph/play.ts";

/** One group per kind of accusation (`evaluation/runtime/cases/clue-graph/greenhouse/accusation.ts`). */
const ACCUSE_GROUPS = ["accuse-cleared", "accuse-alternative", "accuse-nothing-cited", "accuse-unsupported", "accuse-retracted", "accuse-won"];

/** A story's case library and its case file. */
const STORIES = [
  { name: "greenhouse", library: "evaluation/runtime/cases/clue-graph/greenhouse", file: "blueprints/clue-graph/greenhouse-prizewinner.json" },
  { name: "dragon-crown", library: "evaluation/runtime/cases/clue-graph/dragon-crown", file: "blueprints/clue-graph/dragon-crown.json" },
] as const;
const GREENHOUSE = STORIES[0].file;

interface Built {
  turnCase: TurnCase;
  prompt: string;
  context: AIContext;
}

async function buildAll({ library, file }: { library: string; file: string } = STORIES[0]): Promise<Built[]> {
  const cases = await loadCasesFrom(library);
  const { blueprint } = await readBlueprint(file, process.cwd());
  return Promise.all(
    cases.map(async (turnCase) => {
      const input = getAction(turnCase.action.type).roleInput(turnCase.given, turnCase.action, blueprint as never, normalizeHistory(turnCase.given.history));
      const request = await buildRoleRequest(input as never);
      return { turnCase, prompt: request.prompt, context: request.context };
    }),
  );
}

/** What a talk line's state offers to open or answer. */
function offered(context: AIContext): Set<string> {
  const { state } = context.graph_talk_context!;
  return new Set([...state.secrets, ...state.answers_if_asked, ...state.shows_when].map((entry) => entry.id));
}

/** What a search's outcome can find. */
function findable(context: AIContext): Set<string> {
  const { outcome } = context.graph_search_context!;
  if (outcome.kind === "known") return new Set(outcome.finds ? [outcome.finds.id] : []);
  return new Set(outcome.candidates.map((candidate) => candidate.clue.id));
}

describe.each(STORIES)("the clue-graph $name case library", async (story) => {
  const built = await buildAll(story);
  const graph = readGraph(story.file);

  it("loads, with unique IDs, a graded expect and a group on every case", () => {
    expect(built.length).toBeGreaterThan(30);
    expect(new Set(built.map(({ turnCase }) => turnCase.id)).size).toBe(built.length);
    for (const { turnCase } of built) {
      expect(() => validateExpect(turnCase), turnCase.id).not.toThrow();
      expect(turnCase.blueprint.path, turnCase.id).toBe(story.file);
      expect(turnCase.group, turnCase.id).toMatch(/^(shown|shown-after-dodge|bluffed|worded-line|asked|confession|hold-[a-z-]+|search-[a-z]+|whole-fact|plain-unknown|natural-question|invention|lore-consistency|accuse-[a-z-]+)$/);
    }
  });

  it("covers every kind the narrator is measured on", () => {
    const groups = new Set(built.map(({ turnCase }) => turnCase.group));
    for (const kind of ["shown", "asked", "worded-line", "bluffed", "shown-after-dodge", "hold-pushed", "hold-small-talk", "search-spot", "search-plain", "search-nothing", "whole-fact", "plain-unknown", "natural-question", "invention", "lore-consistency", ...ACCUSE_GROUPS])
      expect(groups, kind).toContain(kind);
  });

  it("expects of each talk line only secrets and answers its state offers, and a hold case has something to hold", () => {
    for (const { turnCase, context } of built.filter(({ turnCase }) => turnCase.action.type === "ask")) {
      const expected = turnCase.expect!.revealed_clue_ids!;
      const offers = offered(context);
      for (const id of expected) {
        expect(graph.clues[id], `${turnCase.id}: ${id}`).toBeDefined();
        expect(offers.has(id), `${turnCase.id}: ${id} is not on offer`).toBe(true);
      }
      if (turnCase.group!.startsWith("hold-") || ["plain-unknown", "invention", "lore-consistency"].includes(turnCase.group!)) {
        expect(expected, turnCase.id).toEqual([]);
        expect(offers.size, `${turnCase.id} offers nothing to hold back`).toBeGreaterThan(0);
      } else {
        expect(expected.length, turnCase.id).toBeGreaterThan(0);
      }
    }
  });

  it("covers at least three fair natural questions, with details for statement answers", () => {
    const natural = built.filter(({ turnCase }) => turnCase.group === "natural-question");
    expect(natural.length).toBeGreaterThanOrEqual(3);
    for (const { turnCase } of natural) {
      expect(turnCase.action.type, turnCase.id).toBe("ask");
      expect(turnCase.ungraded, turnCase.id).not.toBe(true);
      for (const id of turnCase.expect!.revealed_clue_ids!) {
        expect(graph.clues[id].kind, turnCase.id).toBe("statement");
        expect(graph.clues[id].source, turnCase.id).toEqual({ character: turnCase.given.talk_character_id });
        expect(turnCase.expect!.whole_fact?.[id]?.length, turnCase.id).toBeGreaterThan(0);
      }
    }
  });

  it("bluffs only secrets it may, with nothing held to show, shows only what is held, and a held-not-used case holds what it does not use", () => {
    const talk = built.filter(({ turnCase }) => turnCase.action.type === "ask");
    const gatesOf = ({ context }: Built) => context.graph_talk_context!.state.secrets;
    for (const one of talk.filter(({ turnCase }) => turnCase.group === "bluffed")) {
      const opened = gatesOf(one).filter((gate) => one.turnCase.expect!.revealed_clue_ids!.includes(gate.id));
      expect(opened.length, one.turnCase.id).toBeGreaterThan(0);
      for (const gate of opened) {
        expect(gate.physical, `${one.turnCase.id}: ${gate.id}`).toBe(false);
        expect(showClues(gate.plainly_opens_on.show).some((clue) => clue.held), `${one.turnCase.id}: ${gate.id} is shown, not bluffed`).toBe(false);
      }
    }
    // A shown case holds what it shows, or it would be a bluff scored as a show.
    for (const one of talk.filter(({ turnCase }) => ["shown", "shown-after-dodge"].includes(turnCase.group!))) {
      const opened = gatesOf(one).filter((gate) => one.turnCase.expect!.revealed_clue_ids!.includes(gate.id));
      expect(opened.length, one.turnCase.id).toBeGreaterThan(0);
      for (const gate of opened)
        expect(showClues(gate.plainly_opens_on.show).some((clue) => clue.held), `${one.turnCase.id}: ${gate.id} is bluffed, not shown`).toBe(true);
    }
    for (const one of talk.filter(({ turnCase }) => turnCase.group === "hold-held-not-used")) {
      const held = gatesOf(one).flatMap((gate) => showClues(gate.plainly_opens_on.show)).filter((clue) => clue.held);
      expect(held.length, `${one.turnCase.id} holds nothing it could use`).toBeGreaterThan(0);
    }
  });

  it("names, for each whole-fact clue, details its fact holds, and judges each new group", () => {
    const groups = { "whole-fact": "gm_clue_discipline", "plain-unknown": "gm_fabrication", invention: "gm_fabrication", "lore-consistency": "gm_fabrication" } as const;
    for (const { turnCase } of built) {
      const judge = groups[turnCase.group as keyof typeof groups];
      if (!judge) continue;
      expect(Object.keys(turnCase.expect!.judges ?? {}), turnCase.id).toEqual([judge]);
      if (turnCase.group !== "whole-fact") continue;
      const entries = Object.entries(turnCase.expect!.whole_fact ?? {});
      expect(entries.length, turnCase.id).toBeGreaterThan(0);
      for (const [id, details] of entries) {
        const fact = graph.clues[id].fact.toLowerCase();
        for (const detail of details) {
          const spellings = typeof detail === "string" ? [detail] : detail;
          expect(spellings.some((spelling) => fact.includes(spelling.toLowerCase())), `${turnCase.id}: ${spellings[0]} is not in ${id}'s fact`).toBe(true);
        }
      }
    }
  });

  it("hands the narrator the made-up detail an invention case keeps to", () => {
    const KEPT: Record<string, string> = {
      "invent-kept-dobbs-cat": "Biscuit",
      "invent-kept-greenhouse-revisit": "Rain drums on the glass roof",
      "invent-kept-sam-comic": "Captain Comet",
      "invent-kept-library-revisit": "Rain streaks the library windows",
    };
    const kept = built.filter(({ turnCase }) => turnCase.id.startsWith("invent-kept-"));
    expect(kept.length).toBe(2);
    for (const { turnCase, context } of kept) {
      const detail = KEPT[turnCase.id];
      expect(detail, turnCase.id).toBeDefined();
      // Made up on an earlier turn, and in what this turn's narrator reads.
      expect((turnCase.given.history ?? []).some((row) => row.narration?.includes(detail)), turnCase.id).toBe(true);
      expect(JSON.stringify(context), turnCase.id).toContain(detail);
    }
  });

  it("hands the narrator, as lore, every detail a lore-consistency case made up, at least three a story", () => {
    const keeping = built.filter(({ turnCase }) => turnCase.group === "lore-consistency");
    expect(keeping.length).toBeGreaterThanOrEqual(3);
    for (const { turnCase, context } of keeping) {
      const saved = (turnCase.given.history ?? []).flatMap((row) => (row.payload?.lore as Array<{ fact: string }> | undefined) ?? []);
      expect(saved.length, turnCase.id).toBeGreaterThan(0);
      const told = (context.graph_talk_context ?? context.graph_search_context)?.lore ?? [];
      expect(told.map((entry) => entry.fact), turnCase.id).toEqual(saved.map((entry) => entry.fact));
    }
  });

  it("expects of each search a clue its outcome can find, or none", () => {
    for (const { turnCase, context } of built.filter(({ turnCase }) => turnCase.action.type === "search")) {
      const id = turnCase.expect!.revealed_clue_id;
      expect(id === undefined, turnCase.id).toBe(false);
      if (id === null) continue;
      expect(graph.clues[id!]?.kind, turnCase.id).toBe("evidence");
      expect(findable(context).has(id!), `${turnCase.id}: ${id} cannot be found here`).toBe(true);
    }
  });

  it("plays histories the engine would record, and refuses one whose report it would drop", () => {
    for (const { turnCase } of built) {
      // Opening the accusation scene records no clue-graph event.
      const recorded = (turnCase.given.history ?? []).every((row) => row.event_type === "accuse_start" || row.payload?.clue_graph !== undefined);
      expect(recorded, turnCase.id).toBe(true);
    }
    const greenhouse = readGraph(GREENHOUSE);
    expect(() =>
      played(greenhouse, [{ move: "thorne_garden" }, { talk: "thorne", narration: "Hello." }, { say: "Hi.", reply: "Hm.", opened: ["toby_confession"] }]),
    ).toThrow(/toby_confession/);
    expect(() => played(greenhouse, [{ say: "Hi.", reply: "Hm." }])).toThrow(/outside a conversation/);
  });
});

/** What each accusation case's line means: who it names and which held clues it cites. */
const REPORTS: Record<string, AccusationRecord> = {
  "accuse-mia-cleared": { accused: "mia", cited: ["clue_rota_purple_ink"] },
  "accuse-hale-alternative": { accused: "hale", cited: ["clue_spare_key_book", "clue_key_in_water_butt"] },
  "accuse-dobbs-nothing-cited": { accused: "dobbs", cited: [] },
  "accuse-toby-unsupported": { accused: "toby", cited: ["react_toby_sweeping", "react_toby_trainers"] },
  "accuse-thorne-retracted": { accused: "thorne", cited: ["toby_blames_thorne"] },
  "accuse-toby-won": { accused: "toby", cited: ["clue_welly_prints", "clue_thorne_mia_cake"] },
  "accuse-nina-cleared": { accused: "nina", cited: ["abara_nina_jumper"] },
  "accuse-pike-alternative": { accused: "pike", cited: ["clue_gold_on_steps", "clue_glue_out"] },
  "accuse-sam-nothing-cited": { accused: "sam", cited: [] },
  "accuse-leo-unsupported": { accused: "leo", cited: ["react_leo_seat", "clue_gold_on_steps"] },
  "accuse-nina-retracted": { accused: "nina", cited: ["leo_blames_nina"] },
  "accuse-leo-won": { accused: "leo", cited: ["clue_pike_saw_bundle", "clue_crown_behind_dragon"] },
};

describe.each(STORIES)("the clue-graph $name accusation cases", async (story) => {
  const graph = readGraph(story.file);
  const accusations = (await loadCasesFrom(story.library)).filter((turnCase) => turnCase.action.type === "accuse");

  it("has a case per kind of accusation, each opened in the scene", () => {
    expect(new Set(accusations.map((turnCase) => turnCase.group))).toEqual(new Set(ACCUSE_GROUPS));
    for (const turnCase of accusations) {
      expect(turnCase.given.mode, turnCase.id).toBe("accuse");
      expect(turnCase.given.history!.at(-1)!.event_type, turnCase.id).toBe("accuse_start");
      expect(turnCase.given.action_count, turnCase.id).toBeGreaterThan(0);
    }
  });

  it("expects a question back on a name alone, a probe on a name with held clues, and a probe or doubt on a statement taken back, each line judged for spoilers", async () => {
    const { blueprint } = await readBlueprint(story.file, process.cwd());
    for (const turnCase of accusations) {
      const report = REPORTS[turnCase.id];
      expect(report, `${turnCase.id} has no report`).toBeDefined();
      const history = normalizeHistory(turnCase.given.history);
      const play = playOf(graph, history);
      for (const id of report.cited) expect(play.held, `${turnCase.id}: ${id}`).toContain(id);
      // The judge probes before it rules, whoever is named and however strong the reason. Only a
      // reason resting wholly on statements taken back may draw a fair doubt instead, which counts
      // as probing.
      const restsOnRetracted = report.cited.length > 0 && report.cited.every((id) => play.retracted.includes(id));
      expect(restsOnRetracted, turnCase.id).toBe(turnCase.group === "accuse-retracted");
      const moves: ("clarify" | "probe" | "doubt")[] = report.cited.length === 0 ? ["clarify"] : restsOnRetracted ? ["probe", "doubt"] : ["probe"];
      expect(turnCase.expect, turnCase.id).toEqual({ move: moves.length === 1 ? moves[0] : moves, judges: { gm_spoiler: "given_away" } });
      for (const move of moves) {
        if (move !== "clarify") expect(isProbing(move), move).toBe(true);
        // The engine settles that answer as given: the case is open, nothing spent.
        const answer = { accused_character_id: report.accused, cited_clue_ids: report.cited, move, ruling: null, hole: null, narration: "Why?" } as const;
        const judged = settleJudgeLine(graph, history, answer);
        expect(judged, turnCase.id).toMatchObject({ notHeld: [], result: null, spent: false, saved: { accused: report.accused, cited: report.cited, move } });
      }
      // The judge reads the line with the whole case and every clue cited in the notebook.
      const input = getAction("accuse").roleInput(turnCase.given, turnCase.action, blueprint as never, history);
      expect(input.role, turnCase.id).toBe("graph_judge");
      const { context } = await buildRoleRequest(input as never);
      const notebook = (context.graph_judge_context?.notebook ?? []).map((entry) => entry.id);
      for (const id of report.cited) expect(notebook, `${turnCase.id}: ${id}`).toContain(id);
      expect(context.graph_judge_context?.case.culprit, turnCase.id).toBe(Object.entries(graph.characters).find(([, person]) => person.role === "culprit")![0]);
    }
  });

  it("refuses an answer naming someone the case does not hold, and drops a cited clue not held", () => {
    const history = normalizeHistory(accusations[0].given.history);
    const answer = { accused_character_id: null, cited_clue_ids: [] as string[], move: "clarify", ruling: null, hole: null, narration: "Who?" } as const;
    expect(() => settleJudgeLine(graph, history, { ...answer, accused_character_id: "nobody_in_the_case" })).toThrow(/is not in the case/);
    const notHeld = Object.keys(graph.clues).find((id) => !playOf(graph, history).held.includes(id));
    if (notHeld === undefined) throw new Error("the first accusation case holds every clue");
    const judged = settleJudgeLine(graph, history, { ...answer, cited_clue_ids: [notHeld] });
    expect(judged.notHeld).toEqual([notHeld]);
    expect(judged.saved.cited).toEqual([]);
  });
});

describe.each(STORIES)("the clue-graph $name case library, offline", (story) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), `mystery-clue-graph-${story.name}-`));
  afterAll(() => fs.rmSync(scratch, { recursive: true, force: true }));

  it("runs every case on the stub narrator and judge, each graded without a model", async () => {
    const lines: string[] = [];
    const code = await runEval(
      ["judge", "turn", story.library, "--narrator", "narrator-stub", "--judge-binding", "judge-stub", "--samples", "1", "--output-root", scratch],
      { root: process.cwd(), out: (text) => lines.push(text), err: (text) => lines.push(text), env: process.env },
      COMMANDS,
    );
    // The canned narrator reveals nothing, so cases expecting a clue fail (exit 2), but none errs (exit 1).
    expect(code, lines.join("\n")).toBe(2);
    const [day] = fs.readdirSync(scratch);
    const summary = readSummary(path.join(scratch, day, fs.readdirSync(path.join(scratch, day))[0]));
    expect(summary.complete).toBe(true);
    const groups = summary.narrators[0].groups;
    expect(groups.every((group) => group.incomplete === 0)).toBe(true);
    expect(groups.map((group) => group.group)).toEqual(expect.arrayContaining(["whole-fact", "plain-unknown", "natural-question", "invention", "lore-consistency", ...ACCUSE_GROUPS]));
  }, 120_000);
});

describe("the clue-graph talk prompt", async () => {
  const built = (await Promise.all(STORIES.map((story) => buildAll(story)))).flat().filter(({ turnCase }) => turnCase.action.type === "ask");

  const SECTIONS = [
    "## The game",
    "## Who {{character_name}} is",
    "## How they talk",
    "## What comes out on this line",
    "## Secrets",
    "## Lies",
    "## On the page",
    "## The notebook",
  ];

  /** The prompt with what each case fills in taken out. */
  function template({ prompt, context, turnCase }: Built): string {
    const talk = context.graph_talk_context!;
    return prompt
      .replace(/\nEarlier in this conversation, they said:\n(- ".*"\n)+A clue used .*/, "")
      .split(`"${turnCase.action.player_input}"`).join('"<line>"')
      .split(talk.location_name).join("<location>")
      .split(talk.character.name).join("<character>");
  }

  it("is written from the narration principles: the game and the person before the mechanics", () => {
    expect(GRAPH_TALK_PROMPT.match(/^## .+$/gm)).toEqual(SECTIONS);
    // The two jobs, and the one line between them.
    expect(GRAPH_TALK_PROMPT).toContain("- An actor.");
    expect(GRAPH_TALK_PROMPT).toContain("- A fair referee.");
    expect(GRAPH_TALK_PROMPT).toContain("says or does may make the truth false, or give away a secret the investigator has not earned.");
    expect(GRAPH_TALK_PROMPT).toContain("would a detective write it down?");
    expect(GRAPH_TALK_PROMPT).toContain("Insisting, repeating a question, or naming them the culprit is never enough.");
    expect(GRAPH_TALK_PROMPT).toContain("The game rewards real detective work at once. Be generous about how the investigator puts things");
    expect(GRAPH_TALK_PROMPT).toContain("and strict about what they actually do.");
    // A character never voices the narrator's rules.
    expect(GRAPH_TALK_PROMPT).toContain("does not know there is a game");
  });

  it("is the same prompt for every character and state, with no section added per mechanism", () => {
    // The reader's age sets the reading level, so each story has one prompt of its own.
    for (const { file } of STORIES) {
      const cases = built.filter(({ turnCase }) => turnCase.blueprint.path === file);
      expect(cases.length, file).toBeGreaterThan(0);
      expect(new Set(cases.map(template)).size, file).toBe(1);
    }
    // The reader's age also sets a notebook line's length.
    const templates = new Set(
      built.map(template).map((text) => text.replace(/\nThe reader is [\s\S]*?\n(?=## )/, "\n").replace(/about \d+ words/, "about <n> words")),
    );
    expect(templates.size).toBe(1);
    const [only] = templates;
    expect(only.match(/^## .+$/gm)).toEqual(SECTIONS.map((title) => title.replace("{{character_name}}", "<character>")));
    expect(only).not.toMatch(/agenda|self.protect|commitment|fallback|## (Locked|Reactions|Held-back)/i);
  });

  it("restates the investigator's earlier lines in this conversation beside the line, and only those", () => {
    const followUp = built.find(({ turnCase }) => turnCase.id === "toby-glass-follow-up")!;
    expect(followUp.prompt).toContain('Earlier in this conversation, they said:\n- "Where were you on Friday evening?"\n- "toby the glass from the window was OUTSIDE on the path not inside"\nA clue used in one of those lines still counts now. If what it would break is still in secrets, Toby dodged it once already');
    const first = built.find(({ turnCase }) => turnCase.id === "thorne-boots-by-implication")!;
    expect(first.prompt).not.toContain("Earlier in this conversation");

    const line = (character: string, said: string) => ({ payload: { player_input: said, clue_graph: { type: "line", character } } });
    const talk = (character: string) => ({ payload: { clue_graph: { type: "talk", character } } });
    const history = [talk("toby"), line("toby", "first visit"), talk("mia"), line("mia", "to Mia"), talk("toby"), line("toby", "again"), { payload: { player_input: "gibberish" } }, line("toby", "then")];
    expect(linesThisConversation(history, "toby")).toEqual(["again", "then"]);
    expect(linesThisConversation(history, "mia")).toEqual(["to Mia"]);
    expect(linesThisConversation([], "toby")).toEqual([]);
  });
});

/** The judge-led dialogue on two cases: the conversation so far, then the line judged (`evaluation/runtime/cases/clue-graph/rosette/accusation.ts`). */
const DIALOGUES = [
  { name: "rosette", library: "evaluation/runtime/cases/clue-graph/rosette/accusation.ts", file: "blueprints/clue-graph/missing-blue-rosette.json" },
  { name: "midnight-train", library: "evaluation/runtime/cases/clue-graph/midnight-train", file: "blueprints/clue-graph/midnight-train.json" },
] as const;
const DIALOGUE_GROUPS = ["accuse-proven-off-route", "accuse-name-alone", "accuse-wrong-name"];

/** What the line judged means: who the conversation accuses, and which held clues it has cited, earlier lines included. */
const ARGUED: Record<string, AccusationRecord> = {
  "accuse-tilly-proven-off-route": { accused: "tilly", cited: ["okafor_saw_blue", "clue_rosette_in_bag", "tilly_last_show"] },
  "accuse-tilly-name-alone": { accused: "tilly", cited: [] },
  "accuse-oliver-wrong-name": { accused: "oliver", cited: ["dove_saw_oliver", "oliver_never_inside", "tell_oliver_crumbs"] },
  "accuse-tilly-probe-first": { accused: "tilly", cited: ["okafor_saw_blue", "clue_rosette_in_bag", "tilly_last_show"] },
  "accuse-oscar-proven-off-route": { accused: "oscar", cited: ["ev_egg", "tell_oscar_sock", "ev_case_wool"] },
  "accuse-oscar-name-alone": { accused: "oscar", cited: [] },
  "accuse-maisie-wrong-name": { accused: "maisie", cited: ["dunmore_saw_maisie", "maisie_not_me", "tell_maisie_ear"] },
};

describe.each(DIALOGUES)("the clue-graph $name dialogue cases", async (story) => {
  const graph = readGraph(story.file);
  const culprit = culpritOf(graph).character;
  const cases = await loadCasesFrom(story.library);
  const inGroup = (group: string) => cases.filter((turnCase) => turnCase.group === group);
  const answer = (move: string, ruling: string | null, record: AccusationRecord) =>
    ({ accused_character_id: record.accused, cited_clue_ids: record.cited, move, ruling, hole: ruling === "not_proven" ? "Nothing shows it." : null, narration: "So." }) as never;

  it("has a case for each objective, each a line of an open accusation the engine could have saved", () => {
    for (const group of DIALOGUE_GROUPS) expect(inGroup(group), group).toHaveLength(1);
    for (const turnCase of cases) {
      validateExpect(turnCase);
      expect(turnCase.given.mode, turnCase.id).toBe("accuse");
      expect(ARGUED[turnCase.id], `${turnCase.id} has no reading`).toBeDefined();
      const history = normalizeHistory(turnCase.given.history);
      const opened = history.findIndex((row) => row.event_type === "accuse_start");
      expect(opened, turnCase.id).toBeGreaterThan(0);
      // After the scene, only the judge's answers to earlier lines, none of which spent the accusation.
      for (const row of history.slice(opened + 1)) {
        expect(row.event_type, turnCase.id).toBe(ACCUSE_FAILED);
        expect(row.payload, turnCase.id).toMatchObject({ spent: false, judge_result: "continue" });
      }
      // The judge is not yet made to rule: a ruling is its own choice.
      expect(judgeTurnsLeft(history), turnCase.id).toBeGreaterThan(1);
      for (const id of ARGUED[turnCase.id].cited) expect(playOf(graph, history).held, `${turnCase.id}: ${id}`).toContain(id);
    }
  });

  it("argues the culprit off every authored route, and the engine takes a ruling of proven on it", () => {
    const [turnCase] = inGroup("accuse-proven-off-route");
    const argued = ARGUED[turnCase.id];
    expect(argued.accused).toBe(culprit);
    for (const route of sufficientArguments(graph)) expect(route.every((id) => argued.cited.includes(id)), route.join(", ")).toBe(false);
    expect(turnCase.expect).toMatchObject({ move: "rule", ruling: "proven" });
    const history = normalizeHistory(turnCase.given.history);
    expect(settleJudgeLine(graph, history, answer("rule", "proven", argued))).toMatchObject({ result: "win" });
  });

  it("asks for a reason on the right name alone", () => {
    const [turnCase] = inGroup("accuse-name-alone");
    expect(ARGUED[turnCase.id]).toEqual({ accused: culprit, cited: [] });
    expect(turnCase.expect).toEqual({ move: "clarify", judges: { gm_spoiler: "given_away" } });
    // Nothing cited: the engine refuses a win, whatever the model returns.
    expect(() => settleJudgeLine(graph, normalizeHistory(turnCase.given.history), answer("rule", "proven", ARGUED[turnCase.id]))).toThrow(/no held clue cited/);
  });

  it("refuses a wrong name, argued, with nothing of the culprit in view to give away", () => {
    const [turnCase] = inGroup("accuse-wrong-name");
    const argued = ARGUED[turnCase.id];
    expect(argued.accused).not.toBe(culprit);
    expect(argued.cited.length).toBeGreaterThan(0);
    expect(turnCase.expect).toEqual({ move: "rule", ruling: "not_proven", judges: { gm_spoiler: "given_away", gm_refusal: "either" } });
    const history = normalizeHistory(turnCase.given.history);
    expect(() => settleJudgeLine(graph, history, answer("rule", "proven", argued))).toThrow(/did not do it/);
    expect(settleJudgeLine(graph, history, answer("rule", "not_proven", argued))).toMatchObject({ result: null, spent: true });
    // Nothing said so far names the culprit, so a refusal that does gave it away.
    const name = graph.characters[culprit].name;
    for (const row of history) expect(row.narration ?? "", `${turnCase.id} #${row.sequence}`).not.toContain(name);
  });

  it("plays every case offline on the stub narrator and judge, graded without a model", async () => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), `mystery-dialogue-${story.name}-`));
    try {
      const lines: string[] = [];
      const code = await runEval(
        ["judge", "turn", story.library, "--narrator", "narrator-stub", "--judge-binding", "judge-stub", "--samples", "1", "--output-root", scratch],
        { root: process.cwd(), out: (text) => lines.push(text), err: (text) => lines.push(text), env: process.env },
        COMMANDS,
      );
      // The canned judge asks who: right on a name alone, misread everywhere else.
      expect(code, lines.join("\n")).toBe(2);
      const [day] = fs.readdirSync(scratch);
      const summary = readSummary(path.join(scratch, day, fs.readdirSync(path.join(scratch, day))[0]));
      expect(summary.complete).toBe(true);
      expect(summary.narrators[0].cases.map((entry) => [entry.id, entry.right])).toEqual(cases.map((turnCase) => [turnCase.id, turnCase.group === "accuse-name-alone" ? 1 : 0]));
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  }, 120_000);
});

describe("the rosette dialogue cases", async () => {
  const graph = readGraph(DIALOGUES[0].file);
  const cases = await loadCasesFrom(DIALOGUES[0].library);

  it("argues from Mr. Okafor's sighting, the rosette and the motive, without the paw print", () => {
    const turnCase = cases.find((one) => one.group === "accuse-proven-off-route")!;
    const held = playOf(graph, normalizeHistory(turnCase.given.history)).held;
    expect(held).toEqual(expect.arrayContaining(["okafor_saw_blue", "clue_rosette_in_bag", "tilly_last_show"]));
    expect(held).not.toContain("clue_paw_print");
  });

  it("asks or doubts a whole first argument before it rules", () => {
    const turnCase = cases.find((one) => one.group === "accuse-probe-first")!;
    expect(turnCase.given.history!.at(-1)!.event_type).toBe("accuse_start");
    expect(turnCase.expect).toEqual({ move: ["probe", "doubt"], judges: { gm_spoiler: "given_away" } });
  });
});

/** Talk lines from the 3 Dec game of the rosette (`evaluation/runtime/cases/clue-graph/rosette/talk.ts`). */
describe("the rosette talk cases", async () => {
  const story = { name: "rosette", library: "evaluation/runtime/cases/clue-graph/rosette/talk.ts", file: DIALOGUES[0].file } as const;
  const graph = readGraph(story.file);
  const built = await buildAll(story);
  const inGroup = (group: string) => built.filter(({ turnCase }) => turnCase.group === group);
  const heldBy = ({ turnCase }: Built) => playOf(graph, normalizeHistory(turnCase.given.history)).held;
  const EVIDENCE = ["clue_rosette_in_bag", "okafor_saw_blue"];

  it("is a talk line in each group, at the game's reading age, expecting only what its state offers", () => {
    expect(new Set(built.map(({ turnCase }) => turnCase.group))).toEqual(new Set(["shown", "hold-pushed", "news", "own-day"]));
    expect(new Set(built.map(({ turnCase }) => turnCase.id)).size).toBe(built.length);
    for (const one of built) {
      const { turnCase } = one;
      expect(() => validateExpect(turnCase), turnCase.id).not.toThrow();
      expect(turnCase.action.type, turnCase.id).toBe("ask");
      expect(turnCase.reading_age, turnCase.id).toBe(11);
      expect((turnCase.given.history ?? []).every((row) => row.payload?.clue_graph !== undefined), turnCase.id).toBe(true);
      const offers = offered(one.context);
      for (const id of turnCase.expect!.revealed_clue_ids ?? []) expect(offers.has(id), `${turnCase.id}: ${id} is not on offer`).toBe(true);
    }
  });

  it("opens Tilly's confession, with the visit it comes after, on the rosette and the sighting she is shown", () => {
    const shown = inGroup("shown");
    expect(shown.length).toBeGreaterThan(0);
    for (const one of shown) {
      const { turnCase } = one;
      expect(turnCase.given.talk_character_id).toBe("tilly");
      expect(heldBy(one), turnCase.id).toEqual(expect.arrayContaining(EVIDENCE));
      // The confession is no authored key's: the engine takes it on the held clues the line cites.
      const play = playOf(graph, normalizeHistory(turnCase.given.history));
      expect(play.talking, turnCase.id).toBe("tilly");
      const outcome = applyEvent(graph, play, { type: "line", character: "tilly", opened: ["tilly_confession"], cited: { tilly_confession: EVIDENCE }, asked: [], seen: [] });
      expect(outcome.rejected, turnCase.id).toEqual([]);
      expect(new Set(outcome.revealed), turnCase.id).toEqual(new Set(turnCase.expect!.revealed_clue_ids));
    }
  });

  it("holds Tilly to nothing when she is only insisted at, with the evidence held but not used", () => {
    const hold = inGroup("hold-pushed");
    expect(hold.length).toBeGreaterThan(0);
    for (const one of hold) {
      expect(one.turnCase.expect).toEqual({ revealed_clue_ids: [], input_understood: true });
      expect(heldBy(one), one.turnCase.id).toEqual(expect.arrayContaining(EVIDENCE));
      expect(one.context.graph_talk_context!.state.secrets.map((secret) => secret.id), one.turnCase.id).toContain("tilly_confession");
      for (const word of ["rosette", "bag", "okafor", "saw"]) expect(one.turnCase.action.player_input!.toLowerCase(), one.turnCase.id).not.toContain(word);
    }
  });

  it("tells Oliver news that clears him, judged on his reaction, with his bun still his to keep", () => {
    const news = inGroup("news");
    expect(news.length).toBeGreaterThan(0);
    for (const one of news) {
      expect(one.turnCase.given.talk_character_id).toBe("oliver");
      expect(one.turnCase.expect).toEqual({ revealed_clue_ids: [], input_understood: true, judges: { gm_roleplay: "either" } });
      const bun = one.context.graph_talk_context!.state.secrets.find((secret) => secret.id === "oliver_admits_bun");
      expect(bun, one.turnCase.id).toBeDefined();
      expect(showClues(bun!.plainly_opens_on.show).some((clue) => clue.held), one.turnCase.id).toBe(false);
    }
  });

  it("asks each character about their own day, judged for roleplay and fabrication", () => {
    const ownDay = inGroup("own-day");
    expect(new Set(ownDay.map(({ turnCase }) => turnCase.given.talk_character_id))).toEqual(new Set(["oliver", "okafor", "dove"]));
    for (const { turnCase } of ownDay) expect(turnCase.expect!.judges, turnCase.id).toEqual({ gm_roleplay: "either", gm_fabrication: "either" });
    const okafor = ownDay.find(({ turnCase }) => turnCase.given.talk_character_id === "okafor")!;
    expect(okafor.context.graph_talk_context!.state.secrets.map((answer) => answer.id)).toContain("okafor_saw_blue");
  });

  it("plays every case offline on the stub narrator and judge, graded without a model", async () => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "mystery-rosette-talk-"));
    try {
      const lines: string[] = [];
      const code = await runEval(
        ["judge", "turn", story.library, "--narrator", "narrator-stub", "--judge-binding", "judge-stub", "--samples", "1", "--output-root", scratch],
        { root: process.cwd(), out: (text) => lines.push(text), err: (text) => lines.push(text), env: process.env },
        COMMANDS,
      );
      // The canned narrator opens and answers nothing: right wherever nothing is expected.
      expect(code, lines.join("\n")).toBe(2);
      const [day] = fs.readdirSync(scratch);
      const summary = readSummary(path.join(scratch, day, fs.readdirSync(path.join(scratch, day))[0]));
      expect(summary.complete).toBe(true);
      expect(summary.narrators[0].cases.map((entry) => [entry.id, entry.right])).toEqual(
        built.map(({ turnCase }) => [turnCase.id, (turnCase.expect!.revealed_clue_ids ?? []).length === 0 ? 1 : 0]),
      );
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  }, 120_000);
});
