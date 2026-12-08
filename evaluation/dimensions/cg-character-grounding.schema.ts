import { z } from "zod";

const ids = z.array(z.string()).min(1);
const explanation = z.string().min(1);

/** A finding; `indistinct` (question 10) is advisory, so it is never major. */
const finding = z.union([
  z
    .object({
      severity: z.enum(["major", "minor"]),
      kind: z.enum(["could_not_know", "out_of_character", "appearance_conflict", "role_mismatch", "thin"]),
      ids,
      explanation,
    })
    .strict(),
  z.object({ severity: z.literal("minor"), kind: z.literal("indistinct"), ids, explanation }).strict(),
]);

export const schema = z
  .object({
    characters: z.array(
      z
        .object({
          character_id: z.string(),
          fits: z.boolean(),
          note: z.string(),
        })
        .strict(),
    ),
    findings: z.array(finding),
    verdict: z.enum(["pass", "fail"]),
    reasoning: z.string(),
  })
  .strict();

export type JudgeOutput = z.infer<typeof schema>;
