import { z } from "zod";

export const schema = z
  .object({
    characters: z.array(
      z
        .object({
          character_id: z.string(),
          enough: z.boolean(),
          note: z.string(),
        })
        .strict(),
    ),
    findings: z.array(
      z
        .object({
          severity: z.enum(["major", "minor"]),
          kind: z.enum(["window", "snug_schedule", "exact_time", "unasked_alibi", "thin", "out_of_place", "reading_missing", "silent", "untrue", "ignorance_conflict", "gap", "weak_ignorance"]),
          ids: z.array(z.string()).min(1),
          explanation: z.string().min(1),
        })
        .strict(),
    ),
    verdict: z.enum(["pass", "fail"]),
    reasoning: z.string(),
  })
  .strict();

export type JudgeOutput = z.infer<typeof schema>;
