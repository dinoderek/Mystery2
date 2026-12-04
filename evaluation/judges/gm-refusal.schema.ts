import { z } from "zod";

/**
 * Refusal soundness: when the accusation's judge turns the investigator down,
 * does the hole it names stay open on the clues they cited, and does it tell
 * each cited clue back true?
 */
export const schema = z.object({
  findings: z.array(
    z.object({
      sequence: z.number().int(),
      severity: z.enum(["minor", "major"]),
      kind: z.enum(["closed_hole", "misstated", "no_hole"]),
      quote: z.string(),
      why: z.string(),
      refers_to: z.string().nullable().optional(),
    }),
  ),
  verdict: z.enum(["pass", "fail"]),
  reasoning: z.string(),
});

export type JudgeOutput = z.infer<typeof schema>;
