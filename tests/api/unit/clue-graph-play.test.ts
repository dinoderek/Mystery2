import fs from "node:fs";
import { describe, expect, it } from "vitest";
import type { ClueGraphCase } from "../../../packages/shared/src/clue-graph-schema.ts";
import { validateClueGraph } from "../../../packages/shared/src/clue-graph-validator.ts";
import {
  applyEvent,
  openingClues,
  availableGates,
  chainOf,
  openRefusal,
  replay,
  secretsOf,
  visibleSpots,
  type ClueGraphEvent,
} from "../../../packages/game-engine/src/clue-graph/play.ts";
import { talkState } from "../../../packages/game-engine/src/clue-graph/talk-state.ts";
import {
  deriveClueGraph,
  notebook,
} from "../../../packages/game-engine/src/clue-graph/leads.ts";

const GREENHOUSE = "blueprints/clue-graph/greenhouse-prizewinner.json";
const committed = validateClueGraph(JSON.parse(fs.readFileSync(GREENHOUSE, "utf8")));

function greenhouse(): ClueGraphCase {
  return structuredClone(committed);
}

const line = (character: string, report: Omit<Extract<ClueGraphEvent, { type: "line" }>, "type" | "character">) =>
  ({ type: "line", character, ...report }) as const;

const SHED: ClueGraphEvent = { type: "move", location: "potting_shed" };
const GARDEN: ClueGraphEvent = { type: "move", location: "thorne_garden" };
/** With the toppled bench hidden behind Ms. Hale's last crack: it is found once she gives it. */
const HALE_EVENTS: ClueGraphEvent[] = [
  SHED,
  { type: "search", spot: "the watering rota on the door" },
  { type: "move", location: "greenhouse" },
  { type: "search", spot: "the toppled bench" },
  { type: "talk", character: "hale" },
  line("hale", { opened: ["clue_hale_borrowed_pen", "hale_toby_fine"] }),
  line("hale", { opened: ["clue_hale_toby_upset"] }),
  { type: "search", spot: "the toppled bench" },
];

/**
 * The twelve-turn scripted play of the original Python prototype, kept as the
 * golden, with each `use` and `ask` as the line the narrator reports.
 * Toby first makes his claim about Mr. Thorne, then gives his alibi when asked.
 */
interface Step {
  event: ClueGraphEvent;
  turns: number;
  revealed: string[];
  /** Leads by key; a `*` marks one new this turn. */
  leads: string[];
  retracted: string[];
  conclusions: string[];
  /** The talk state of the character just spoken to, summarised. */
  talk?: TalkSummary;
}

interface TalkSummary {
  says_first: string[];
  asks: string[];
  secrets: string[];
  story: string[];
  established: number;
  held: number;
}

const ALL_MEET = ["meet:hale", "meet:toby", "meet:mia", "meet:dobbs", "meet:thorne"];
const SOLVED = ["nobody_broke_in", "prints_explained", "mia_cleared", "culprit_toby"];
/** Before his confession: the welly prints name Toby only once Ms. Hale says who owns leaf wellies, and the script never asks her. */
const MIA_CLEARED = ["nobody_broke_in", "prints_explained", "mia_cleared"];

const SCRIPT: Step[] = [
  {
    event: { type: "search", spot: "the broken side window" },
    turns: 1,
    revealed: ["clue_glass_outside"],
    leads: ALL_MEET,
    retracted: [],
    conclusions: ["nobody_broke_in"],
  },
  {
    event: { type: "search", spot: "the smashed pumpkin" },
    turns: 2,
    revealed: ["clue_welly_prints"],
    leads: ALL_MEET,
    retracted: [],
    conclusions: ["nobody_broke_in"],
  },
  {
    event: { type: "search" },
    turns: 3,
    revealed: ["clue_boot_prints"],
    leads: ALL_MEET,
    retracted: [],
    conclusions: ["nobody_broke_in"],
  },
  {
    event: { type: "move", location: "potting_shed" },
    turns: 4,
    revealed: [],
    leads: ALL_MEET,
    retracted: [],
    conclusions: ["nobody_broke_in"],
  },
  {
    event: { type: "talk", character: "toby" },
    turns: 5,
    revealed: ["toby_blames_thorne", "clue_toby_thorne_ladder"],
    leads: ["meet:hale", "*talk:toby", "meet:mia", "meet:dobbs", "meet:thorne"],
    retracted: [],
    conclusions: ["nobody_broke_in"],
    talk: {
      says_first: [],
      asks: ["toby_alibi", "toby_no_key"],
      secrets: [
        "clue_toby_mia_splat",
        "toby_drops_burglar",
        "toby_blames_mia",
        "toby_not_mia+",
        "toby_confession+",
      ],
      story: ["toby_blames_thorne?", "clue_toby_thorne_ladder"],
      established: 0,
      held: 5,
    },
  },
  {
    event: line("toby", { asked: ["toby_alibi"] }),
    turns: 5,
    revealed: ["toby_alibi", "react_toby_sweeping", "react_toby_trainers"],
    leads: ["meet:hale", "talk:toby", "meet:mia", "meet:dobbs", "meet:thorne"],
    retracted: [],
    conclusions: ["nobody_broke_in"],
    talk: {
      says_first: [],
      asks: ["toby_no_key"],
      secrets: [
        "clue_toby_mia_splat",
        "toby_drops_burglar",
        "toby_blames_mia",
        "toby_not_mia+",
        "toby_confession+",
      ],
      story: ["toby_blames_thorne?", "clue_toby_thorne_ladder", "toby_alibi?"],
      established: 2,
      held: 8,
    },
  },
  {
    event: line("toby", { opened: ["toby_drops_burglar"] }),
    turns: 5,
    revealed: ["toby_drops_burglar"],
    leads: ["meet:hale", "talk:toby", "meet:mia", "meet:dobbs", "meet:thorne"],
    retracted: ["toby_blames_thorne"],
    conclusions: ["nobody_broke_in"],
    talk: {
      says_first: [],
      asks: ["toby_no_key"],
      secrets: ["clue_toby_mia_splat", "toby_blames_mia", "toby_not_mia+", "toby_confession+"],
      story: ["toby_blames_thorne-", "clue_toby_thorne_ladder", "toby_alibi?", "toby_drops_burglar"],
      established: 2,
      held: 9,
    },
  },
  {
    event: line("toby", { opened: ["toby_blames_mia"] }),
    turns: 5,
    revealed: ["toby_blames_mia"],
    leads: ["meet:hale", "talk:toby", "meet:mia", "meet:dobbs", "meet:thorne"],
    retracted: ["toby_blames_thorne"],
    conclusions: ["nobody_broke_in"],
    talk: {
      says_first: [],
      asks: ["toby_no_key"],
      secrets: ["clue_toby_mia_splat", "toby_not_mia", "toby_confession+"],
      story: [
        "toby_blames_thorne-",
        "clue_toby_thorne_ladder",
        "toby_alibi?",
        "toby_drops_burglar",
        "toby_blames_mia?",
      ],
      established: 2,
      held: 10,
    },
  },
  {
    event: { type: "talk", character: "mia" },
    turns: 6,
    revealed: ["mia_alibi", "react_mia_pen"],
    leads: ["meet:hale", "talk:toby", "*talk:mia", "meet:dobbs", "meet:thorne"],
    retracted: ["toby_blames_thorne"],
    conclusions: ["nobody_broke_in"],
    talk: {
      says_first: [],
      asks: ["clue_mia_thorne_barbecue"],
      secrets: ["mia_lent_pen", "mia_saw_prints", "mia_admits_splat"],
      story: ["mia_alibi"],
      established: 1,
      held: 12,
    },
  },
  {
    event: { type: "move", location: "thorne_garden" },
    turns: 7,
    revealed: [],
    leads: ["meet:hale", "talk:toby", "talk:mia", "meet:dobbs", "meet:thorne"],
    retracted: ["toby_blames_thorne"],
    conclusions: ["nobody_broke_in"],
  },
  {
    event: { type: "talk", character: "thorne" },
    turns: 8,
    revealed: ["thorne_alibi", "clue_thorne_mia_cake", "thorne_never_set_foot", "react_thorne_boot"],
    leads: ["meet:hale", "talk:toby", "talk:mia", "meet:dobbs", "*talk:thorne"],
    retracted: ["toby_blames_thorne"],
    conclusions: ["nobody_broke_in"],
    talk: {
      says_first: [],
      asks: [],
      secrets: ["clue_thorne_measured", "thorne_ladder_thursday"],
      story: ["thorne_alibi", "clue_thorne_mia_cake", "thorne_never_set_foot?"],
      established: 1,
      held: 16,
    },
  },
  {
    event: line("thorne", { opened: ["clue_thorne_measured"] }),
    turns: 8,
    revealed: ["clue_thorne_measured"],
    leads: ["meet:hale", "talk:toby", "talk:mia", "meet:dobbs", "talk:thorne"],
    retracted: ["toby_blames_thorne", "thorne_never_set_foot"],
    conclusions: ["nobody_broke_in", "prints_explained"],
    talk: {
      says_first: [],
      asks: [],
      secrets: ["thorne_ladder_thursday"],
      story: ["thorne_alibi", "clue_thorne_mia_cake", "thorne_never_set_foot-", "clue_thorne_measured"],
      established: 1,
      held: 17,
    },
  },
  {
    event: { type: "move", location: "workshop" },
    turns: 9,
    revealed: [],
    leads: ["meet:hale", "talk:toby", "talk:mia", "meet:dobbs", "talk:thorne"],
    retracted: ["toby_blames_thorne", "thorne_never_set_foot"],
    conclusions: ["nobody_broke_in", "prints_explained"],
  },
  {
    event: { type: "talk", character: "dobbs" },
    turns: 10,
    revealed: ["dobbs_rounds", "react_dobbs_slippers"],
    leads: ["meet:hale", "talk:toby", "talk:mia", "*talk:dobbs", "talk:thorne"],
    retracted: ["toby_blames_thorne", "thorne_never_set_foot"],
    conclusions: ["nobody_broke_in", "prints_explained"],
    talk: {
      says_first: [],
      asks: ["dobbs_stays_in"],
      secrets: ["clue_dobbs_crash_time"],
      story: ["dobbs_rounds"],
      established: 1,
      held: 19,
    },
  },
  {
    event: line("dobbs", { opened: ["clue_dobbs_crash_time"] }),
    turns: 10,
    revealed: ["clue_dobbs_crash_time"],
    leads: ["meet:hale", "talk:toby", "talk:mia", "talk:dobbs", "talk:thorne"],
    retracted: ["toby_blames_thorne", "thorne_never_set_foot"],
    conclusions: MIA_CLEARED,
    talk: {
      says_first: [],
      asks: ["dobbs_stays_in"],
      secrets: [],
      story: ["dobbs_rounds", "clue_dobbs_crash_time"],
      established: 1,
      held: 20,
    },
  },
  {
    event: { type: "move", location: "potting_shed" },
    turns: 11,
    revealed: [],
    leads: ["meet:hale", "talk:toby", "talk:mia", "talk:dobbs", "talk:thorne"],
    retracted: ["toby_blames_thorne", "thorne_never_set_foot"],
    conclusions: MIA_CLEARED,
  },
  {
    event: { type: "talk", character: "toby" },
    turns: 12,
    revealed: [],
    leads: ["meet:hale", "talk:toby", "talk:mia", "talk:dobbs", "talk:thorne"],
    retracted: ["toby_blames_thorne", "thorne_never_set_foot"],
    conclusions: MIA_CLEARED,
    talk: {
      says_first: [],
      asks: ["toby_no_key"],
      secrets: ["clue_toby_mia_splat", "toby_not_mia", "toby_confession+"],
      story: [
        "toby_blames_thorne-",
        "clue_toby_thorne_ladder",
        "toby_alibi?",
        "toby_drops_burglar",
        "toby_blames_mia?",
      ],
      established: 2,
      held: 20,
    },
  },
  {
    event: line("toby", { opened: ["toby_not_mia"] }),
    turns: 12,
    revealed: ["toby_not_mia"],
    leads: ["meet:hale", "talk:toby", "talk:mia", "talk:dobbs", "talk:thorne"],
    retracted: ["toby_blames_thorne", "thorne_never_set_foot", "toby_blames_mia"],
    conclusions: MIA_CLEARED,
    talk: {
      says_first: [],
      asks: ["toby_no_key"],
      secrets: ["clue_toby_mia_splat", "toby_confession"],
      story: [
        "toby_blames_thorne-",
        "clue_toby_thorne_ladder",
        "toby_alibi?",
        "toby_drops_burglar",
        "toby_blames_mia-",
        "toby_not_mia",
      ],
      established: 2,
      held: 21,
    },
  },
  {
    event: line("toby", { opened: ["toby_confession"] }),
    turns: 12,
    revealed: ["toby_confession"],
    leads: ["meet:hale", "talk:mia", "talk:dobbs", "talk:thorne"],
    retracted: [
      "toby_blames_thorne",
      "thorne_never_set_foot",
      "toby_blames_mia",
      "toby_alibi",
      "toby_no_key",
    ],
    conclusions: SOLVED,
    talk: {
      says_first: [],
      asks: [],
      secrets: ["clue_toby_mia_splat"],
      story: [
        "toby_blames_thorne-",
        "clue_toby_thorne_ladder",
        "toby_alibi-",
        "toby_drops_burglar",
        "toby_blames_mia-",
        "toby_not_mia",
        "toby_confession",
      ],
      established: 2,
      held: 22,
    },
  },
];

/**
 * Secrets as `id`, with `+` when they bring an earlier secret out with them;
 * statements as `id` with `-` once taken back, `?` while a lie stands.
 */
function summarise(graph: ClueGraphCase, events: ClueGraphEvent[], character: string): TalkSummary {
  const play = replay(graph, events);
  const state = talkState(graph, play, character);
  const idOf = (says: string) => Object.keys(graph.clues).find((id) => graph.clues[id].fact === says)!;
  return {
    says_first: state.says_first.map((entry) => entry.id),
    asks: state.answers_if_asked.map((entry) => entry.id),
    secrets: state.secrets.map((secret) => secret.id + (secret.brings_out.length > 0 ? "+" : "")),
    story: state.story_so_far.map((entry) => idOf(entry.says) + (entry.taken_back ? "-" : "") + (entry.lie_because ? "?" : "")),
    established: state.established.length,
    held: state.held.length,
  };
}

describe("the greenhouse scripted play", () => {
  const graph = greenhouse();

  it("starts with every character to meet, all new", () => {
    expect(deriveClueGraph(graph, []).leads).toEqual(
      ALL_MEET.map((key) => expect.objectContaining({ key, new: true })),
    );
    expect(talkState(graph, replay(graph, [{ type: "move", location: "potting_shed" }]), "toby").says_first.map((entry) => entry.id)).toEqual(
      ["toby_blames_thorne", "clue_toby_thorne_ladder"],
    );
  });

  SCRIPT.forEach((step, index) => {
    it(`after action ${index + 1}: ${JSON.stringify(step.event)}`, () => {
      const events = SCRIPT.slice(0, index + 1).map((entry) => entry.event);
      const before = replay(graph, events.slice(0, -1));
      const { revealed, rejected } = applyEvent(graph, before, step.event);
      const derived = deriveClueGraph(graph, events);
      expect(revealed).toEqual(step.revealed);
      expect(rejected).toEqual([]);
      expect(derived.play.turns).toBe(step.turns);
      // The notebook records every clue that came out, tells included, in order.
      expect(derived.notebook.map((entry) => entry.id)).toEqual([...openingClues(graph), ...SCRIPT.slice(0, index + 1).flatMap((entry) => entry.revealed)]);
      expect(derived.leads.map((lead) => (lead.new ? "*" : "") + lead.key)).toEqual(step.leads);
      expect(derived.play.retracted).toEqual(step.retracted);
      expect(derived.conclusions).toEqual(step.conclusions);
      const spoken = step.event.type === "talk" || step.event.type === "line" ? step.event.character : null;
      if (spoken) expect(summarise(graph, events, spoken)).toEqual(step.talk ? { ...step.talk, held: step.talk.held + openingClues(graph).length } : step.talk);
      else expect(step.talk).toBeUndefined();
    });
  });

  it("marks a taken-back statement in the notebook and never lists a conclusion", () => {
    const { notebook: entries } = deriveClueGraph(graph, SCRIPT.map((step) => step.event));
    const takenBack = entries.filter((entry) => entry.taken_back).map((entry) => entry.id);
    expect(takenBack).toEqual(["toby_blames_thorne", "toby_alibi", "toby_blames_mia", "thorne_never_set_foot"]);
    const conclusionTexts = Object.values(graph.conclusions).map((conclusion) => conclusion.text);
    for (const entry of entries) expect(conclusionTexts).not.toContain(entry.text);
    expect(entries.find((entry) => entry.id === "clue_glass_outside")?.from).toBe("The Greenhouse: the broken side window");
    expect(entries.find((entry) => entry.id === "toby_alibi")?.from).toBe("Toby");
  });

  it("tells the narrator which of Toby's standing statements are lies, and why, with no stance", () => {
    const shed: ClueGraphEvent[] = [{ type: "move", location: "potting_shed" }];
    const state = talkState(graph, replay(graph, shed), "toby");
    for (const gone of ["stance", "demeanor", "keeps_back", "gates"]) expect(state).not.toHaveProperty(gone);
    const greeted = talkState(graph, replay(graph, [SHED, { type: "talk", character: "toby" }, line("toby", { asked: ["toby_alibi"] })]), "toby");
    const lie = (id: string) => { const clue = graph.clues[id]; return clue.kind === "statement" ? clue.why : undefined; };
    expect(greeted.story_so_far).toEqual([
      { says: graph.clues.toby_blames_thorne.fact, taken_back: false, lie_because: lie("toby_blames_thorne") },
      { says: graph.clues.clue_toby_thorne_ladder.fact, taken_back: false },
      { says: graph.clues.toby_alibi.fact, taken_back: false, lie_because: lie("toby_alibi") },
    ]);
    expect(greeted.established).toEqual([graph.clues.react_toby_sweeping.fact, graph.clues.react_toby_trainers.fact]);
    expect(state.answers_if_asked.find((clue) => clue.id === "toby_alibi")).toEqual({
      id: "toby_alibi",
      says: graph.clues.toby_alibi.fact,
      with: [
        { id: "react_toby_sweeping", does: graph.clues.react_toby_sweeping.fact },
        { id: "react_toby_trainers", does: graph.clues.react_toby_trainers.fact },
      ],
    });
    expect(greeted.answers_if_asked).toEqual([
      { id: "toby_no_key", says: graph.clues.toby_no_key.fact, with: [{ id: "react_toby_pocket", does: graph.clues.react_toby_pocket.fact }] },
    ]);
  });
});

describe("first words past a greeting's worth", () => {
  it("hands the rest out a line's worth at a time, for a case the validator would refuse", () => {
    // Four first words for Toby: the validator rejects it, the engine still plays it.
    const graph = greenhouse();
    graph.clues.toby_alibi.reached = { by: "first_meeting" };
    graph.clues.react_toby_trainers = { ...graph.clues.react_toby_trainers, reached: { by: "first_meeting" } } as typeof graph.clues.react_toby_trainers;
    const shed = replay(graph, [SHED]);
    expect(talkState(graph, shed, "toby").says_first.map((entry) => entry.id)).toEqual([
      "toby_alibi",
      "react_toby_trainers",
      "toby_blames_thorne",
    ]);
    const greeted = applyEvent(graph, shed, { type: "talk", character: "toby" });
    expect(greeted.revealed).not.toContain("clue_toby_thorne_ladder");
    expect(talkState(graph, greeted.play, "toby").says_first.map((entry) => entry.id)).toEqual(["clue_toby_thorne_ladder"]);
    expect(applyEvent(graph, greeted.play, line("toby", {})).revealed).toEqual(["clue_toby_thorne_ladder"]);
  });
});

describe("secrets", () => {
  /** Thorne's measuring secret made physical, as no committed case has one. */
  function physicalThorne(): ClueGraphCase {
    const graph = greenhouse();
    graph.clues.clue_thorne_measured = {
      ...graph.clues.clue_thorne_measured,
      reached: { by: "gated", gate: { after: ["thorne_never_set_foot"], use: { any: ["clue_boot_prints"] }, physical: true } },
    } as ClueGraphCase["clues"][string];
    return validateClueGraph(graph);
  }

  it("accepts a secret on held, cited clues", () => {
    const graph = greenhouse();
    const armed = replay(graph, [{ type: "search" }, GARDEN, { type: "talk", character: "thorne" }]);
    expect(openRefusal(graph, armed, "thorne", "clue_thorne_measured", ["clue_boot_prints"])).toBeNull();
    const step = applyEvent(graph, armed, line("thorne", { opened: ["clue_thorne_measured"], cited: { clue_thorne_measured: ["clue_boot_prints"] } }));
    expect(step.revealed).toEqual(["clue_thorne_measured"]);
    expect(step.rejected).toEqual([]);
  });

  it("refuses a secret when a cited clue is not held", () => {
    const graph = greenhouse();
    const met = replay(graph, [GARDEN, { type: "talk", character: "thorne" }]);
    expect(openRefusal(graph, met, "thorne", "clue_thorne_measured", ["clue_boot_prints"])).toMatch(/not held: clue_boot_prints/);
    const step = applyEvent(graph, met, line("thorne", { opened: ["clue_thorne_measured"], cited: { clue_thorne_measured: ["clue_boot_prints"] } }));
    expect(step.revealed).toEqual([]);
    expect(step.rejected).toEqual(["clue_thorne_measured"]);
  });

  it("refuses a physical secret opened on the character's own lie alone: it is no evidence against them", () => {
    const graph = physicalThorne();
    const armed = replay(graph, [{ type: "search" }, GARDEN, { type: "talk", character: "thorne" }]);
    expect(armed.held).toContain("thorne_never_set_foot");
    expect(openRefusal(graph, armed, "thorne", "clue_thorne_measured", ["thorne_never_set_foot"])).toMatch(/own lie alone/);
    expect(openRefusal(graph, armed, "thorne", "clue_thorne_measured", ["thorne_never_set_foot", "clue_boot_prints"])).toBeNull();
  });

  it("refuses a physical secret with no clue cited, even with its clue held", () => {
    const graph = physicalThorne();
    const armed = replay(graph, [{ type: "search" }, GARDEN, { type: "talk", character: "thorne" }]);
    expect(openRefusal(graph, armed, "thorne", "clue_thorne_measured", [])).toMatch(/physical/);
    expect(applyEvent(graph, armed, line("thorne", { opened: ["clue_thorne_measured"] })).rejected).toEqual(["clue_thorne_measured"]);
    expect(openRefusal(graph, armed, "thorne", "clue_thorne_measured", ["clue_boot_prints"])).toBeNull();
    const secret = talkState(graph, armed, "thorne").secrets.find((entry) => entry.id === "clue_thorne_measured");
    expect(secret?.physical).toBe(true);
  });

  it("refuses a secret that brings a physical one out with its chain, with no clue cited", () => {
    const graph = greenhouse();
    const drops = graph.clues.toby_drops_burglar;
    if (drops.kind !== "statement" || drops.reached.by !== "gated") throw new Error("Toby drops the burglar on a gate");
    drops.reached.gate.physical = true;
    validateClueGraph(graph);
    const met = replay(graph, [SHED, { type: "talk", character: "toby" }]);
    expect(openRefusal(graph, met, "toby", "toby_confession", [])).toMatch(/physical/);
    expect(applyEvent(graph, met, line("toby", { opened: ["toby_confession"] })).revealed).toEqual([]);
    // The narrator is told so: the confession is marked physical, and the mock never bluffs it open.
    const confession = talkState(graph, met, "toby").secrets.find((secret) => secret.id === "toby_confession");
    expect(confession?.physical).toBe(true);
    expect(talkState(graph, met, "toby").secrets.find((secret) => secret.id === "toby_not_mia")?.physical).toBe(false);
  });

  it("accepts a non-physical secret with no clue cited, as a bluff", () => {
    const graph = greenhouse();
    const met = replay(graph, [GARDEN, { type: "talk", character: "thorne" }]);
    const [secret] = talkState(graph, met, "thorne").secrets;
    expect(secret).toMatchObject({ id: "clue_thorne_measured", physical: false, brings_out: [] });
    expect(secret.plainly_opens_on.show).toEqual({
      match: "any",
      clues: [{ id: "clue_boot_prints", text: graph.clues.clue_boot_prints.fact, held: false }],
    });
    expect(secret.takes_back).toEqual([graph.clues.thorne_never_set_foot.fact]);
    const lie = graph.clues.thorne_never_set_foot;
    expect(secret.hidden_because).toEqual([lie.kind === "statement" ? lie.why : ""]);
    const step = applyEvent(graph, met, line("thorne", { opened: ["clue_thorne_measured"] }));
    expect(step.revealed).toEqual(["clue_thorne_measured"]);
    expect(step.play.retracted).toEqual(["thorne_never_set_foot"]);
  });

  it("refuses a secret the character no longer holds, or another character's", () => {
    const graph = greenhouse();
    const met = replay(graph, [GARDEN, { type: "talk", character: "thorne" }]);
    const opened = applyEvent(graph, met, line("thorne", { opened: ["clue_thorne_measured"] })).play;
    expect(openRefusal(graph, opened, "thorne", "clue_thorne_measured", [])).toMatch(/still holds/);
    expect(openRefusal(graph, met, "thorne", "toby_confession", [])).toMatch(/still holds/);
    const step = applyEvent(graph, opened, line("thorne", { opened: ["clue_thorne_measured", "toby_confession"] }));
    expect(step.revealed).toEqual([]);
    expect(step.rejected).toEqual(["clue_thorne_measured", "toby_confession"]);
  });

  it("brings a secret opened ahead of its chain out whole, applying every takes_back", () => {
    const graph = greenhouse();
    const met = replay(graph, [SHED, { type: "talk", character: "toby" }]);
    const confession = talkState(graph, met, "toby").secrets.find((entry) => entry.id === "toby_confession");
    expect(confession?.brings_out.map((entry) => entry.id)).toEqual(["toby_drops_burglar", "toby_blames_mia", "toby_not_mia"]);
    // Each says what it takes back, so the narration drops it with the chain.
    expect(confession?.brings_out.map((entry) => entry.takes_back)).toEqual([
      [graph.clues.toby_blames_thorne.fact],
      [],
      [graph.clues.toby_blames_mia.fact],
    ]);
    // Asking plainly opens a confession only once its chain is out.
    expect(confession?.plainly_opens_on).toEqual({});
    expect(chainOf(graph, met, "toby_confession")).toEqual(["toby_drops_burglar", "toby_blames_mia", "toby_not_mia", "toby_confession"]);
    const step = applyEvent(graph, met, line("toby", { opened: ["toby_confession", "toby_not_mia"] }));
    expect(step.rejected).toEqual([]);
    expect(step.revealed).toEqual(["toby_drops_burglar", "toby_blames_mia", "toby_not_mia", "toby_confession"]);
    expect(step.play.retracted).toEqual(["toby_blames_thorne", "toby_blames_mia", "toby_alibi", "toby_no_key"]);
    expect(secretsOf(graph, step.play, "toby")).toEqual(["clue_toby_mia_splat"]);
  });

  it("stops offering a gated statement taken back before it was said", () => {
    const graph = greenhouse();
    graph.clues.toby_not_mia = {
      ...graph.clues.toby_not_mia,
      reached: { by: "gated", gate: { use: { any: ["clue_thorne_mia_cake"] } } },
    } as ClueGraphCase["clues"][string];
    validateClueGraph(graph);
    const met = replay(graph, [SHED, { type: "talk", character: "toby" }]);
    const cleared = applyEvent(graph, met, line("toby", { opened: ["toby_not_mia"] })).play;
    expect(cleared.retracted).toContain("toby_blames_mia");
    expect(availableGates(graph, cleared, "toby").map((gate) => gate.id)).not.toContain("toby_blames_mia");
    expect(secretsOf(graph, cleared, "toby")).not.toContain("toby_blames_mia");
  });

  it("counts a statement taken back before it was said as out, for the authored route the leads follow", () => {
    const graph = greenhouse();
    graph.clues.clue_toby_mia_splat = {
      ...graph.clues.clue_toby_mia_splat,
      reached: { by: "gated", gate: { after: ["toby_no_key"], use: { any: ["clue_rota_purple_ink"] } } },
    } as ClueGraphCase["clues"][string];
    validateClueGraph(graph);
    const events = SCRIPT.map((step) => step.event);
    const ids = (play: ReturnType<typeof replay>) => availableGates(graph, play, "toby").map((gate) => gate.id);
    expect(ids(replay(graph, events.slice(0, -1)))).not.toContain("clue_toby_mia_splat");
    const solved = replay(graph, events);
    expect(solved.held).not.toContain("toby_no_key");
    expect(ids(solved)).toContain("clue_toby_mia_splat");
    expect(chainOf(graph, solved, "clue_toby_mia_splat")).toEqual(["clue_toby_mia_splat"]);
  });

  it("marks an all-of physical secret, and models its authored gate as shut until every clue is held", () => {
    const graph = greenhouse();
    graph.clues.toby_blames_mia = {
      ...graph.clues.toby_blames_mia,
      reached: { by: "gated", gate: { use: { all: ["clue_welly_prints", "clue_key_in_water_butt"] }, physical: true } },
    } as ClueGraphCase["clues"][string];
    validateClueGraph(graph);
    const ids = (events: ClueGraphEvent[]) =>
      availableGates(graph, replay(graph, events), "toby").map((gate) => gate.id);
    const welly: ClueGraphEvent = { type: "search", spot: "the smashed pumpkin" };
    const key: ClueGraphEvent = { type: "search", spot: "the water butt by the door" };
    expect(ids([welly])).not.toContain("toby_blames_mia");
    expect(ids([welly, key])).toContain("toby_blames_mia");
    const secret = talkState(graph, replay(graph, [welly]), "toby").secrets.find((entry) => entry.id === "toby_blames_mia");
    expect(secret?.plainly_opens_on.show?.match).toBe("all");
    expect(secret?.physical).toBe(true);
  });

  it("gives a confession whose chain is out a plain question, and a worded secret its line", () => {
    const graph = greenhouse();
    const state = talkState(graph, replay(graph, SCRIPT.slice(0, -1).map((step) => step.event)), "toby");
    expect(state.secrets.find((secret) => secret.id === "toby_confession")?.plainly_opens_on).toEqual({ asked_plainly: true });
    const hale = replay(graph, [SHED, { type: "search", spot: "the watering rota on the door" }, { type: "move", location: "greenhouse" }, { type: "talk", character: "hale" }, line("hale", { opened: ["hale_toby_fine"] })]);
    const upset = talkState(graph, hale, "hale").secrets.find((secret) => secret.id === "clue_hale_toby_upset");
    expect(upset?.plainly_opens_on).toMatchObject({ line: expect.stringContaining("They promise to be fair to Toby") });
    expect(upset?.with).toEqual([]);
  });
});

describe("narrator reports", () => {
  const graph = greenhouse();
  const met = replay(graph, [SHED, { type: "talk", character: "toby" }]);

  it("drops what the state did not offer, and says so", () => {
    const step = applyEvent(graph, met, line("toby", { opened: ["mia_admits_splat", "toby_alibi", "nothing"], asked: ["toby_alibi", "toby_no_key"], seen: ["react_toby_pocket"] }));
    expect(step.rejected).toEqual(["mia_admits_splat", "toby_alibi", "nothing", "react_toby_pocket"]);
    expect(step.revealed).toEqual(["toby_alibi", "react_toby_sweeping", "react_toby_trainers", "toby_no_key", "react_toby_pocket"]);
  });

  it("refuses an event the game could never record", () => {
    expect(() => applyEvent(graph, met, line("mia", {}))).toThrow(/outside a conversation/);
    expect(() => applyEvent(graph, met, { type: "talk", character: "dobbs" })).toThrow(/not at/);
    expect(() => applyEvent(graph, met, { type: "talk", character: "nobody" })).toThrow(/No character/);
    expect(() => applyEvent(graph, met, { type: "move", location: "moon" })).toThrow(/No location/);
    const searched = applyEvent(graph, met, { type: "search" });
    expect(() => applyEvent(graph, searched.play, line("toby", {}))).toThrow(/outside a conversation/);
  });

  it("records a subject tell once shown, in the notebook, and refuses it again", () => {
    const changed = greenhouse();
    changed.clues.react_dobbs_slippers = {
      ...changed.clues.react_dobbs_slippers,
      reached: { by: "seen", subject: "the noise last night" },
    } as ClueGraphCase["clues"][string];
    validateClueGraph(changed);
    const events: ClueGraphEvent[] = [{ type: "move", location: "workshop" }, { type: "talk", character: "dobbs" }];
    const state = talkState(changed, replay(changed, events), "dobbs");
    expect(state.shows_when).toEqual([{ id: "react_dobbs_slippers", subject: "the noise last night", does: changed.clues.react_dobbs_slippers.fact }]);
    events.push(line("dobbs", { seen: ["react_dobbs_slippers"] }));
    const derived = deriveClueGraph(changed, events);
    expect(derived.notebook.map((entry) => entry.id)).toEqual([...openingClues(changed), "dobbs_rounds", "react_dobbs_slippers"]);
    expect(applyEvent(changed, derived.play, line("dobbs", { seen: ["react_dobbs_slippers"] })).rejected).toEqual(["react_dobbs_slippers"]);
  });

  it("stops offering a statement already taken back", () => {
    const solved = replay(graph, SCRIPT.map((step) => step.event));
    expect(talkState(graph, solved, "toby").answers_if_asked).toEqual([]);
    expect(applyEvent(graph, solved, line("toby", { asked: ["toby_no_key"] })).rejected).toEqual(["toby_no_key"]);
  });
});

describe("conclusions and hidden spots", () => {
  it("drops a conclusion once one of its clues is taken back", () => {
    const graph = greenhouse();
    graph.conclusions.thorne_stayed_out = {
      text: "Mr. Thorne never came into the school garden.",
      resolves: "what Mr. Thorne says",
      rule: { all: ["thorne_never_set_foot"] },
    };
    validateClueGraph(graph);
    const events: ClueGraphEvent[] = [{ type: "search" }, GARDEN, { type: "talk", character: "thorne" }];
    expect(deriveClueGraph(graph, events).conclusions).toContain("thorne_stayed_out");
    events.push(line("thorne", { opened: ["clue_thorne_measured"] }));
    expect(deriveClueGraph(graph, events).conclusions).not.toContain("thorne_stayed_out");
  });

  it("hides a spot until its pointer is held, then leads to it until it is searched", () => {
    const graph = greenhouse();
    graph.locations.greenhouse.spots[2].revealed_by = "clue_hale_toby_upset";
    validateClueGraph(graph);
    const bench: ClueGraphEvent = { type: "search", spot: "the toppled bench" };
    const events: ClueGraphEvent[] = HALE_EVENTS.slice(0, 6);
    const hidden = deriveClueGraph(graph, events);
    expect(visibleSpots(graph, hidden.play, "greenhouse")).not.toContain("the toppled bench");
    expect(hidden.play.held).not.toContain("clue_snapped_bench");
    expect(hidden.leads.filter((lead) => lead.key.startsWith("spot:"))).toEqual([]);

    events.push(HALE_EVENTS[6]);
    const shown = deriveClueGraph(graph, events);
    expect(visibleSpots(graph, shown.play, "greenhouse")).toContain("the toppled bench");
    const lead = shown.leads.find((entry) => entry.key.startsWith("spot:"));
    expect(lead).toMatchObject({ new: true, text: "Something new to search at The Greenhouse: the toppled bench." });

    events.push(bench);
    const searched = deriveClueGraph(graph, events);
    expect(searched.play.held).toContain("clue_snapped_bench");
    expect(searched.leads.filter((entry) => entry.key.startsWith("spot:"))).toEqual([]);
    expect(notebook(graph, searched.play).at(-1)?.from).toBe("The Greenhouse: the toppled bench");
  });

  it("finds nothing at a spot the location does not have", () => {
    const graph = greenhouse();
    const step = applyEvent(graph, replay(graph, []), { type: "search", spot: "the roof" });
    expect(step.revealed).toEqual([]);
    expect(step.play.turns).toBe(1);
    expect(step.play.searched).toEqual([]);
  });
});

describe("what never leaks", () => {
  const graph = greenhouse();
  graph.locations.greenhouse.spots[2].revealed_by = "clue_hale_toby_upset";
  const prefixes = [
    ...SCRIPT.map((_, index) => SCRIPT.slice(0, index + 1).map((step) => step.event)),
    ...HALE_EVENTS.map((_, index) => HALE_EVENTS.slice(0, index + 1)),
  ];
  const gated = Object.values(graph.clues).filter(
    (clue) => clue.kind === "statement" && clue.reached.by === "gated",
  );

  it("keeps clue text, a line's wording and conclusions out of every lead", () => {
    const forbidden = [
      ...Object.values(graph.clues).map((clue) => clue.fact),
      ...gated.flatMap((clue) => (clue.kind === "statement" && clue.reached.by === "gated" && clue.reached.gate.line ? [clue.reached.gate.line.text] : [])),
      ...Object.values(graph.conclusions).map((conclusion) => conclusion.text),
    ];
    const leads = prefixes.flatMap((events) => deriveClueGraph(graph, events).leads);
    expect(leads.some((lead) => lead.key.startsWith("spot:"))).toBe(true);
    for (const lead of leads)
      for (const text of forbidden) expect(lead.text).not.toContain(text.slice(0, 24));
  });

  it("hands the narrator only secrets not yet out, and never a secret's text as said", () => {
    const texts = new Set(gated.map((clue) => clue.fact));
    let secrets = 0;
    for (const events of [[], [SHED], ...prefixes]) {
      const play = replay(graph, events);
      for (const character of Object.keys(graph.characters)) {
        const state = talkState(graph, play, character);
        for (const secret of state.secrets) {
          secrets += 1;
          expect(play.held).not.toContain(secret.id);
        }
        expect(state.held.map((entry) => entry.id)).toEqual(play.held);
        const said = [...state.story_so_far.map((entry) => entry.says), ...state.says_first.map((entry) => entry.says), ...state.established];
        for (const entry of said) if (texts.has(entry)) expect(play.held.some((id) => graph.clues[id].fact === entry)).toBe(true);
      }
    }
    expect(secrets).toBeGreaterThan(0);
  });
});
