import { z } from "zod";

/**
 * The open game-master candidate. It keeps the battery's common finding
 * fields, which the break library's catch rule reads, and names each finding's
 * `kind` in its own few words rather than from a list.
 */
export const schema = z.object({
  findings: z.array(
    z.object({
      sequence: z.number().int(),
      severity: z.enum(["minor", "major"]),
      kind: z.string().min(1),
      quote: z.string(),
      why: z.string(),
      refers_to: z.string().nullable().optional(),
    }),
  ),
  verdict: z.enum(["pass", "fail"]),
  reasoning: z.string(),
});

export type JudgeOutput = z.infer<typeof schema>;
