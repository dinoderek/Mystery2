import { z } from "zod";

import { timelineFact } from "../../shared/src/clue-graph-schema.ts";
import { sizeBounds } from "../../shared/src/clue-graph-sizes.ts";
import type { ClueGraphBrief } from "./clue-graph-brief.ts";
import { coreTruthIssues, HiddenTruthSeedSchema } from "./hidden-truth.ts";

const text = z.string().trim().min(1);
const notes = z.array(text);

export const STORY_AGENT_ROLES = [
  "truth-architect",
  "character-dramaturg",
  "route-designer",
  "case-assembler",
  "story-editor",
  "case-revision",
] as const;
export type StoryAgentRole = (typeof STORY_AGENT_ROLES)[number];

export const CharacterDesignSchema = z
  .object({
    characters: z
      .array(
        z
          .object({
            id: text,
            personality: text,
            want: text,
            fear: text,
            truthful_account: z.array(text).min(1),
            secret_or_misunderstanding: text,
            lie_and_retraction: notes,
          })
          .strict(),
      )
      .min(1),
    notes,
  })
  .strict();

/** Derived observations, not new events. */
export const SequentialCharacterDesignSchema = CharacterDesignSchema.extend({
  trace_ledger: z.array(z.object({
    event_ref: text,
    observation: text,
    source: text,
    proves: text,
    does_not_prove: text,
    alternative_explanations: notes,
  }).strict()).min(1),
});

export const RouteDesignSchema = z
  .object({
    routes: z
      .array(
        z
          .object({
            id: text,
            approach: text,
            steps: z
              .array(
                z
                  .object({ action: text, discovery: text, inference: text })
                  .strict(),
              )
              .min(1),
            independent_of_confession: z.boolean(),
          })
          .strict(),
      )
      .min(2),
    innocent_clearings: notes,
    red_herrings: notes,
    risks: notes,
  })
  .strict()
  .superRefine((plan, ctx) => {
    if (!plan.routes.some((route) => route.independent_of_confession)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["routes"],
        message:
          "At least one route must work without the culprit's confession",
      });
    }
    if (
      new Set(plan.routes.map((route) => route.id)).size !== plan.routes.length
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["routes"],
        message: "Each route needs a distinct ID",
      });
    }
  });

export const StoryReviewSchema = z
  .object({
    issues: z.array(
      z
        .object({
          severity: z.enum(["major", "minor"]),
          area: z.enum(["truth", "routes", "characters", "fairness", "schema"]),
          problem: text,
          change: text,
        })
        .strict(),
    ),
    strengths: notes,
  })
  .strict();
export type StoryReview = z.infer<typeof StoryReviewSchema>;

/** Reject an undersized cast before its identities become immutable. */
function truthContract(brief: ClueGraphBrief) {
  const bounds = sizeBounds(brief.size, brief.sizeOverrides);
  return HiddenTruthSeedSchema.superRefine((seed, ctx) => {
    if (brief.coreTruth) {
      for (const issue of coreTruthIssues(seed, brief.coreTruth)) ctx.addIssue({ code: z.ZodIssueCode.custom, ...issue });
    }
    const cast = Object.values(seed.characters);
    const counts = {
      locations: Object.keys(seed.locations).length,
      suspects: cast.filter((person) => person.role === "suspect").length,
      witnesses: cast.filter((person) => person.role === "witness").length,
    };
    for (const name of ["locations", "suspects", "witnesses"] as const) {
      const { min, max } = bounds[name];
      if (counts[name] < min || (max !== undefined && counts[name] > max)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [name === "locations" ? "locations" : "characters"],
          message: `${name} count ${counts[name]} must match size bounds ${JSON.stringify(bounds[name])}`,
        });
      }
    }
  });
}

/** Case objects are checked by the existing validator, so invalid drafts remain repairable. */
export function storyAgentSchema(
  role: StoryAgentRole,
  brief?: ClueGraphBrief,
  sequential = false,
): z.ZodTypeAny {
  if (role === "truth-architect")
    return brief ? truthContract(brief) : HiddenTruthSeedSchema;
  if (role === "character-dramaturg") {
    if (!sequential) return CharacterDesignSchema;
    return SequentialCharacterDesignSchema.superRefine((plan, ctx) => {
      const timeline = brief?.hiddenTruth?.truth.timeline;
      if (!timeline) return;
      plan.trace_ledger.forEach((trace, index) => {
        if (!timeline.some((entry) => timelineFact(entry) === trace.event_ref)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["trace_ledger", index, "event_ref"], message: "Must reference an exact locked timeline event" });
        }
      });
    });
  }
  if (role === "route-designer") {
    const required = brief
      ? sizeBounds(brief.size, brief.sizeOverrides).culprit_routes.min
      : 2;
    return RouteDesignSchema.refine(
      (plan) => plan.routes.length >= required,
      `Need at least ${required} distinct routes`,
    );
  }
  if (role === "story-editor") return StoryReviewSchema;
  return z.object({}).passthrough();
}
