import { isDeepStrictEqual } from "node:util";

import { z } from "zod";

import { TimelineEntrySchema } from "../../shared/src/clue-graph-schema.ts";

const text = z.string().trim().min(1);
const id = z
  .string()
  .min(1)
  .regex(/\S/)
  .refine((value) => value !== "__proto__", "Reserved ID");
const character = z
  .object({ name: text, role: z.enum(["culprit", "suspect", "witness"]) })
  .strict();
const location = z.object({ name: text }).strict();

/** Immutable story facts shared by generation strategies; no authored routes or clues. */
export const HiddenTruthSeedSchema = z
  .object({
    truth: z.object({ timeline: z.array(TimelineEntrySchema).min(1), motive: text }).strict(),
    characters: z
      .record(id, character)
      .refine((value) => Object.keys(value).length > 0, "Must not be empty"),
    locations: z
      .record(id, location)
      .refine((value) => Object.keys(value).length > 0, "Must not be empty"),
  })
  .strict()
  .superRefine((seed, ctx) => {
    if (
      Object.values(seed.characters).filter(
        (person) => person.role === "culprit",
      ).length !== 1
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["characters"],
        message: "Hidden truth needs exactly one culprit",
      });
    }
  });

export type HiddenTruthSeed = z.infer<typeof HiddenTruthSeedSchema>;
export interface HiddenTruthIssue {
  path: (string | number)[];
  message: string;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function namedEntries(value: unknown, keys: readonly string[]): unknown {
  const entries = record(value);
  if (!entries) return value;
  return Object.fromEntries(
    Object.entries(entries).map(([key, entry]) => [
      key,
      Object.fromEntries(keys.map((field) => [field, record(entry)?.[field]])),
    ]),
  );
}

/** Projects only truth, cast identities/roles and place identities, rejecting an invalid seed. */
export function projectHiddenTruth(candidate: unknown): HiddenTruthSeed {
  const source = record(candidate);
  const truth = record(source?.truth);
  return HiddenTruthSeedSchema.parse({
    truth: { timeline: truth?.timeline, motive: truth?.motive },
    characters: namedEntries(source?.characters, ["name", "role"]),
    locations: namedEntries(source?.locations, ["name"]),
  });
}

function mapIssues(
  section: "characters" | "locations",
  actual: Record<string, unknown>,
  expected: Record<string, unknown>,
  fields: readonly string[],
  allowAdditions = false,
): HiddenTruthIssue[] {
  const issues: HiddenTruthIssue[] = [];
  for (const key of new Set([
    ...Object.keys(expected),
    ...(allowAdditions ? [] : Object.keys(actual)),
  ])) {
    if (!Object.hasOwn(actual, key) || !Object.hasOwn(expected, key)) {
      issues.push({
        path: [section, key],
        message: "Must preserve the hidden truth's exact IDs",
      });
      continue;
    }
    for (const field of fields) {
      if (
        !isDeepStrictEqual(
          record(actual[key])?.[field],
          record(expected[key])?.[field],
        )
      ) {
        issues.push({
          path: [section, key, field],
          message: `Must preserve the hidden truth's ${field}`,
        });
      }
    }
  }
  return issues;
}

/** Exact lock checks also run on incomplete cases, so a repair can name each changed field. */
export function hiddenTruthIssues(
  candidate: unknown,
  seed: HiddenTruthSeed,
): HiddenTruthIssue[] {
  const source = record(candidate);
  const actualTruth = record(source?.truth);
  const issues: HiddenTruthIssue[] = [];
  for (const field of ["timeline", "motive"] as const) {
    if (!isDeepStrictEqual(actualTruth?.[field], seed.truth[field])) {
      issues.push({
        path: ["truth", field],
        message: `Must preserve the hidden truth's exact ${field}`,
      });
    }
  }
  issues.push(
    ...mapIssues(
      "characters",
      record(source?.characters) ?? {},
      seed.characters,
      ["name", "role"],
    ),
  );
  issues.push(
    ...mapIssues("locations", record(source?.locations) ?? {}, seed.locations, [
      "name",
    ]),
  );
  return issues;
}

/** Core events must survive verbatim in order, with room for additional facts. */
export function coreTruthIssues(candidate: unknown, seed: HiddenTruthSeed): HiddenTruthIssue[] {
  const source = record(candidate);
  const truth = record(source?.truth);
  const timeline = Array.isArray(truth?.timeline) ? truth.timeline : [];
  const issues: HiddenTruthIssue[] = [];
  let cursor = 0;
  seed.truth.timeline.forEach((event, index) => {
    const found = timeline.findIndex((entry, at) => at >= cursor && isDeepStrictEqual(entry, event));
    if (found < 0) issues.push({ path: ["truth", "timeline", index], message: "Must preserve the exact core event in order" });
    else cursor = found + 1;
  });
  if (truth?.motive !== seed.truth.motive)
    issues.push({ path: ["truth", "motive"], message: "Must preserve the core motive" });
  issues.push(...mapIssues("characters", record(source?.characters) ?? {}, seed.characters, ["name", "role"], true));
  issues.push(...mapIssues("locations", record(source?.locations) ?? {}, seed.locations, ["name"], true));
  return issues;
}

export const CORE_TRUTH_INSTRUCTIONS =
  "Expand story_brief.coreTruth creatively before designing evidence: preserve every core timeline sentence verbatim and in order, the exact motive, and all core character IDs/names/roles and location IDs/names. Add useful supporting characters, places, observations, physical traces and secondary events within the brief's size bounds. Do not contradict the core or its limits on witnesses. The expanded truth must be coherent; it will be frozen for later stages and repairs.";

export const HIDDEN_TRUTH_INSTRUCTIONS =
  "story_brief.hiddenTruth is fixed. Copy its truth.timeline and truth.motive exactly into the case; preserve every character ID, name and role and every location ID and name exactly, without additions or removals. Design clues, gates, accounts and alternative human-playable routes around these facts. Do not change the culprit, events or motive to make a route work. The human player is the detective; do not create an AI detective or prewritten player decisions.";
