import { z } from "zod";

/** An editor's critical read of a clue-graph case's logic, a candidate. Each finding's `kind` is the judge's own short label, not a fixed list. */
export const schema = z
  .object({
    findings: z.array(
      z
        .object({
          ids: z.array(z.string()).min(1),
          severity: z.enum(["major", "minor"]),
          kind: z.string().min(1),
          quote: z.string(),
          why: z.string().min(1),
        })
        .strict(),
    ),
    verdict: z.enum(["pass", "fail"]),
    reasoning: z.string(),
  })
  .strict();

export type JudgeOutput = z.infer<typeof schema>;
