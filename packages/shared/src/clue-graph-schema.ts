import { z } from "zod";
import { CLUE_GRAPH_DIFFICULTIES, CLUE_GRAPH_SIZES, SizeOverridesSchema } from "./clue-graph-sizes.ts";

/**
 * The clue graph case format: an opening, clues and conclusions, with the
 * people and places they belong to. A case holds facts, never the words a
 * child reads: the narrator writes those. The model is `docs/clue-graph.md`;
 * this file holds only its shape. References and the graph checks are in
 * `clue-graph-validator.ts`.
 */

/** The format a case file declares. Earlier formats are rejected, never read. */
export const CLUE_GRAPH_FORMAT = "clue-graph/5";

/** The format before this one, with a turn budget: rejected by name, pointing to its migration. */
const PREVIOUS_FORMAT = "clue-graph/4";

/** The script that rewrites a case, or a recorded game, of the previous format as this one. */
export const MIGRATION_SCRIPT = "scripts/migrate-clue-graph-5.mjs";

/**
 * Whether a parsed file claims to be a clue-graph case, of any format: the
 * readers send it to the validator, which rejects a format it does not read.
 */
export function isClueGraphFile(candidate: unknown): boolean {
  const format = (candidate as { format?: unknown } | null)?.format;
  return typeof format === "string" && format.startsWith("clue-graph/");
}

const text = z.string().trim().min(1);
const facts = (min = 1) => z.array(text).min(min);
// IDs are not normalized: changing a map key would break its references.
const id = z
  .string()
  .min(1)
  .regex(/\S/, "ID must not be blank")
  .refine((value) => value !== "__proto__", "ID __proto__ is reserved");

function ids(min = 0) {
  return z
    .array(id)
    .min(min)
    .superRefine((values, ctx) => {
      const seen = new Set<string>();
      values.forEach((value, index) => {
        if (seen.has(value))
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [index],
            message: `Duplicate reference "${value}"`,
          });
        seen.add(value);
      });
    });
}

function idMap<T extends z.ZodTypeAny>(value: T) {
  return z
    .record(id, value)
    .refine((map) => Object.keys(map).length > 0, "Must not be empty");
}

/**
 * A condition on clues (`docs/clue-graph.md`): an id, of a clue or a
 * conclusion; a list, meaning any of them; `{any: [...]}`; or `{all: [...]}`,
 * nested. Every gate, rule, hidden spot and seen tell is one.
 */
export type ClueGraphCondition =
  | string
  | ClueGraphCondition[]
  | { any: ClueGraphCondition[] }
  | { all: ClueGraphCondition[] };

function conditionList() {
  return z
    .array(z.lazy(() => ClueGraphConditionSchema))
    .min(1)
    .superRefine((parts, ctx) => {
      const seen = new Set<string>();
      parts.forEach((part, index) => {
        if (typeof part !== "string") return;
        if (seen.has(part))
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: [index], message: `Duplicate reference "${part}"` });
        seen.add(part);
      });
    });
}

export const ClueGraphConditionSchema: z.ZodType<ClueGraphCondition> = z.lazy(() =>
  z.union(
    [
      id,
      conditionList(),
      z.object({ any: conditionList() }).strict(),
      z.object({ all: conditionList() }).strict(),
    ],
    {
      errorMap: (issue, ctx) =>
        issue.code === z.ZodIssueCode.invalid_union
          ? { message: 'A condition is an ID, a list of conditions (any of them), {"any": [...]} or {"all": [...]}' }
          : { message: ctx.defaultError },
    },
  ),
);

/**
 * How many first words a greeting, and each later line, hands out: a play
 * rule the route check and the engine share.
 */
export const FIRST_WORDS_PER_LINE = 3;

const SpotSchema = z
  .object({
    name: text,
    /** A hidden spot: unmentioned and unsearchable until this condition holds. */
    revealed_by: ClueGraphConditionSchema.optional(),
  })
  .strict();

const LocationSchema = z
  .object({
    name: text,
    /** What is true of the place, for the narrator to describe. */
    facts: facts(),
    spots: z.array(SpotSchema),
    location_image_id: text.optional(),
  })
  .strict();

/**
 * When an account entry happened: 24-hour `HH:MM`, after a weekday when the
 * account spans days ("Friday 19:30"). An entry with no weekday is on the day
 * of the entry before it; an account runs within one week, Monday to Sunday.
 */
export const ACCOUNT_TIME =
  /^(?:(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday) )?([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * One step of a character's own day: one of their own clues by ID, whose
 * `fact` is its only wording, or plain text for what no clue covers.
 */
const accountTime = z
  .string()
  .regex(ACCOUNT_TIME, 'A time is 24-hour "HH:MM", after a weekday when the account spans days: "Friday 19:30"');

const AccountEntrySchema = z
  .object({
    at: accountTime,
    /** When it ended, for an entry that lasts: on the day of `at`, or the next when earlier, unless it names a day. */
    until: accountTime.optional(),
    clue: id.optional(),
    text: text.optional(),
  })
  .strict()
  .refine(
    (entry) => (entry.clue === undefined) !== (entry.text === undefined),
    "An account entry is a clue or text, exactly one",
  );

/** What the character wants today, and what they fear. */
const WantsSchema = z.object({ want: text, fear: text }).strict();

/**
 * Fields earlier formats held that this one has dropped, each with the format
 * that dropped it and what took its place: a file that still carries one is
 * rejected by name.
 */
function removed(format: string, replacement: string) {
  return z.never({ errorMap: () => ({ message: `Removed in ${format}: ${replacement}` }) }).optional();
}

const CharacterSchema = z
  .object({
    name: text,
    location: id,
    role: z.enum(["culprit", "suspect", "witness"]),
    /** Picks the narrator's pronouns, which are never guessed from a name. */
    sex: z.enum(["male", "female"]),
    /** This character responds through actions and unquoted concept labels. */
    nonverbal: z.literal(true).optional(),
    /** Direction for the narrator, a range of manner: not text for the child. */
    personality: text,
    /** Their day around the mystery, in time order; checked in `clue-graph-account.ts`. */
    account: z.array(AccountEntrySchema).min(1),
    wants: WantsSchema,
    knows: removed("clue-graph/3", "their day is the account, and what everyone knows is common_knowledge"),
    does_not_know: removed("clue-graph/3", "their day is the account"),
    demeanor: removed("clue-graph/3", "personality and wants direct the narrator"),
    /**
     * Their opinion of each other character they know, by ID: one short line,
     * an opinion, never an observation. Told freely.
     */
    views: z.record(id, text).optional(),
    /** Timeless facts about themselves and their own world, told freely. */
    about: facts().optional(),
    /** What the character looks like, for the narrator and the artwork. */
    appearance: facts(2),
    portrait_image_id: text.optional(),
  })
  .strict();

const GateSchema = z
  .object({
    /** The same character's earlier clues that must be out first. */
    after: ClueGraphConditionSchema.optional(),
    /** Clues the player shows this character, or the points they make. */
    use: ClueGraphConditionSchema.optional(),
    /** A line of questioning in words, with the tell that hints at it. */
    line: z
      .object({ text, hinted_by: id.optional() })
      .strict()
      .optional(),
    /** True when the gate cannot be bluffed. */
    physical: z.literal(true).optional(),
    /** The physical gate requires the evidence named by use. */
    require_use: z.literal(true).optional(),
  })
  .strict()
  .refine(
    (gate) => gate.after ?? gate.use ?? gate.line,
    "A gate needs after, use or line",
  )
  .refine(
    (gate) => !gate.require_use || (gate.physical && gate.use !== undefined && gate.line === undefined),
    { path: ["require_use"], message: "Requires a physical gate opened by use evidence alone" },
  );

const FirstMeeting = z.object({ by: z.literal("first_meeting") }).strict();
/** Given in the opening: held from the first turn, never searched for or asked. */
const Opening = z.object({ by: z.literal("opening") }).strict();
/** Told when the talk reaches it by meaning, with nothing held first. */
const Asked = z
  .object({
    by: z.literal("asked"),
    about: removed("clue-graph/3", "an asked clue is told when the talk reaches its fact"),
    prompted_by: removed("clue-graph/3", "an asked clue needs nothing held"),
  })
  .strict();
const Gated = z.object({ by: z.literal("gated"), gate: GateSchema }).strict();
/** A tell seen with the character's own statements, or on a subject. */
const Seen = z
  .object({ by: z.literal("seen"), with: ClueGraphConditionSchema.optional(), subject: text.optional() })
  .strict();

/** Marks a clue nothing depends on by design: atmosphere, not a step. */
const colour = z.literal(true).optional();
/** Marks the fact that singles out the culprit, on a clue or a conclusion. */
const decisive = z.literal(true).optional();
/** The timeline entry, by its ID, that this clue is a trace of; a standing fact names none. */
const event = id.optional();

export const AUTHORED_LINK_FIELDS = ["confirms", "contradicts"] as const;

/** Optional clue IDs for relationships authored once and read both ways. */
const authoredLinks = { confirms: ids(1).optional(), contradicts: ids(1).optional() };

const EvidenceSchema = z
  .object({
    kind: z.literal("evidence"),
    /** What the finding establishes, stated plainly and completely. */
    fact: text,
    source: z.object({ location: id, spot: text.optional() }).strict(),
    /** Absent, found by searching its source; `opening`, given at the start. */
    reached: Opening.optional(),
    event,
    decisive,
    colour,
    ...authoredLinks,
  })
  .strict();

const characterSource = z.object({ character: id }).strict();

const StatementSchema = z
  .object({
    kind: z.literal("statement"),
    /** What the character claims, true or not. */
    fact: text,
    source: characterSource,
    truth: z.boolean(),
    why: text.optional(),
    reached: z.discriminatedUnion("by", [FirstMeeting, Opening, Asked, Gated]),
    takes_back: ids(1).optional(),
    event,
    decisive,
    colour,
    ...authoredLinks,
  })
  .strict();

const TellSchema = z
  .object({
    kind: z.literal("tell"),
    /** What is observed. */
    fact: text,
    source: characterSource,
    reached: z.discriminatedUnion("by", [FirstMeeting, Seen]),
    event,
    decisive,
    colour,
    ...authoredLinks,
  })
  .strict();

type Issue = { path: (string | number)[]; message: string };

function clueIssues(clue: z.infer<typeof StatementSchema> | z.infer<typeof TellSchema>): Issue[] {
  if (clue.kind === "tell") {
    const { reached } = clue;
    if (reached.by === "seen" && (reached.with === undefined) === (reached.subject === undefined))
      return [{ path: ["reached"], message: "A seen tell names its statements (with) or one subject" }];
    return [];
  }
  const issues: Issue[] = [];
  if (!clue.truth && !clue.why)
    issues.push({ path: ["why"], message: "A false statement says why it is false" });
  if (clue.truth && clue.why)
    issues.push({ path: ["why"], message: "Only a false statement carries why" });
  if (clue.takes_back && clue.reached.by !== "gated")
    issues.push({ path: ["takes_back"], message: "Only a gated statement takes back earlier statements" });
  return issues;
}

export const ClueGraphClueSchema = z
  .discriminatedUnion("kind", [EvidenceSchema, StatementSchema, TellSchema])
  .superRefine((clue, ctx) => {
    if (clue.kind === "evidence") {
      if (clue.reached && clue.source.spot !== undefined)
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["source", "spot"], message: "Evidence given in the opening sits in no spot" });
      return;
    }
    for (const issue of clueIssues(clue))
      ctx.addIssue({ code: z.ZodIssueCode.custom, ...issue });
  });

const ConclusionSchema = z
  .object({
    text,
    rule: ClueGraphConditionSchema,
    clears: id.optional(),
    culprit: id.optional(),
    resolves: text.optional(),
    decisive,
  })
  .strict()
  .refine(
    (conclusion) =>
      [conclusion.clears, conclusion.culprit, conclusion.resolves].filter(
        Boolean,
      ).length <= 1,
    "A conclusion clears, names the culprit or resolves, at most one",
  );

/**
 * One event of the truth: plain text, or with an `id` that clues name as
 * their `event`. `deed` marks an event that is the deed; `concealed`, a deed
 * event the culprit left no trace of.
 */
const TimelineEventSchema = z
  .object({ id, fact: text, deed: z.literal(true).optional(), concealed: z.literal(true).optional() })
  .strict()
  .refine((entry) => !entry.concealed || entry.deed, { path: ["concealed"], message: "Only a deed event is concealed" });

/** A timeline entry, as a case or a generation strategy's hidden truth holds it. */
export const TimelineEntrySchema = z.union([text, TimelineEventSchema], {
  errorMap: (issue, ctx) =>
    issue.code === z.ZodIssueCode.invalid_union
      ? { message: 'A timeline entry is text, or {"id", "fact"} with optional "deed" and "concealed"' }
      : { message: ctx.defaultError },
});

/** A timeline entry's wording, with or without an ID. */
export function timelineFact(entry: string | { fact: string }): string {
  return typeof entry === "string" ? entry : entry.fact;
}

/** Direction for generated images: the case's `visual_direction`. */
const VisualDirectionSchema = z
  .object({
    art_style: text,
    color_palette: text,
    mood: text,
    lighting: text,
    texture: text.optional(),
    /** Portraits only: an abstract backdrop that names no place in the case. */
    portrait_background: text.optional(),
  })
  .strict();

/** What the cover shows: facts, and the places and people it features. */
const CoverSchema = z
  .object({
    facts: facts(),
    locations: ids().optional(),
    characters: ids().optional(),
  })
  .strict();

const FormatSchema = z.literal(CLUE_GRAPH_FORMAT, {
  errorMap: (_issue, ctx) => ({
    message:
      ctx.data === PREVIOUS_FORMAT
        ? `Format "${PREVIOUS_FORMAT}" is not read: a case file is "${CLUE_GRAPH_FORMAT}", which has no turn budget; \`node ${MIGRATION_SCRIPT} <file>\` rewrites one`
        : `Format ${JSON.stringify(ctx.data)} is not read: a case file is "${CLUE_GRAPH_FORMAT}"`,
  }),
});

export const ClueGraphCaseSchema = z
  .object({
    format: FormatSchema,
    metadata: z
      .object({
        id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Must be kebab-case"),
        title: text,
        image_id: text.optional(),
        time_budget: removed(CLUE_GRAPH_FORMAT, "there is no turn budget; a route search is bounded by the graph"),
        /** The story size the case is held to; none, no size checks. */
        size: z.enum(CLUE_GRAPH_SIZES).optional(),
        size_overrides: SizeOverridesSchema.optional(),
        /** The difficulty its brief asked for. */
        difficulty: z.enum(CLUE_GRAPH_DIFFICULTIES).optional(),
      })
      .strict()
      .refine(
        (metadata) => metadata.size !== undefined || metadata.size_overrides === undefined,
        { path: ["size_overrides"], message: "Size overrides need a size" },
      ),
    /** The public facts at the start. */
    opening: z.object({ location: id, facts: facts() }).strict(),
    /** What really happened: a won ending tells the motive, and questions after it the timeline too. */
    truth: z
      .object({
        timeline: z.array(TimelineEntrySchema).min(1),
        motive: text,
        /**
         * The time of the mystery, which a detective asks everyone about: from
         * when the thing was last known safe to when it was found gone, as the
         * investigator would set it. `to` is on the day of `from`, or the next
         * when earlier, unless it names a day. Every account has an entry in it
         * (`clue-graph-account.ts`).
         */
        window: z.object({ from: accountTime, to: accountTime }).strict().optional(),
      })
      .strict(),
    /** What everyone in the story knows: who people are and how the day runs. */
    common_knowledge: facts(),
    locations: idMap(LocationSchema),
    characters: idMap(CharacterSchema),
    clues: idMap(ClueGraphClueSchema),
    conclusions: idMap(ConclusionSchema),
    visual_direction: VisualDirectionSchema.optional(),
    cover: CoverSchema.optional(),
  })
  .strict();

export type ClueGraphCase = z.infer<typeof ClueGraphCaseSchema>;
export type ClueGraphClue = z.infer<typeof ClueGraphClueSchema>;
export type ClueGraphStatement = z.infer<typeof StatementSchema>;
export type ClueGraphTell = z.infer<typeof TellSchema>;
export type ClueGraphEvidence = z.infer<typeof EvidenceSchema>;
export type ClueGraphGate = z.infer<typeof GateSchema>;
export type ClueGraphConclusion = z.infer<typeof ConclusionSchema>;
export type ClueGraphAccountEntry = z.infer<typeof AccountEntrySchema>;
export type ClueGraphTimelineEntry = z.infer<typeof TimelineEntrySchema>;
