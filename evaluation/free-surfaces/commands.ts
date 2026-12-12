/** Bounded blind guesses and scripted off-case self-play, using the production talk prompt. */
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import { validateClueGraph } from "../../packages/shared/src/clue-graph-validator.ts";
import type { ClueGraphCase } from "../../packages/shared/src/clue-graph-schema.ts";
import {
  parseGraphTalkOutput,
  roleOutputJsonSchema,
} from "../../packages/game-engine/src/ai-contracts.ts";
import { formatHelp, parseCommandArgs } from "../core/args.ts";
import { loadConfig, resolveBinding } from "../core/config.ts";
import type { EvalCommand, EvalContext } from "../core/dispatch.ts";
import { InputError, UsageError } from "../core/errors.ts";
import { createRunFolder, resolveOutputRoot } from "../core/run-folder.ts";
import {
  RESULT_SCHEMA_VERSION,
  summarize,
  writeResult,
  type ModelCall,
  type Verdict,
} from "../core/result.ts";
import { runModel } from "../core/runner.ts";
import {
  BLIND_SYSTEM,
  PROBE_SYSTEM,
  freeSurfaces,
  probeRequest,
} from "./subjects.ts";

const ProbeAnswer = z
  .object({
    findings: z.array(
      z
        .object({
          criterion: z.enum(["voice", "distinctness", "leak", "contradiction"]),
          character: z.string(),
          quote: z.string(),
          why: z.string(),
        })
        .strict(),
    ),
  })
  .strict();
type Mode = "blind-guess" | "off-case-probes";
type Runner = typeof runModel;

function integer(value: unknown, fallback: number): number {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0)
    throw new UsageError("counts must be non-negative integers");
  return number;
}

function cases(root: string, files: string[]): ClueGraphCase[] {
  const dir = path.join(root, "blueprints/clue-graph");
  const selected = files.length
    ? files.map((file) => path.resolve(file))
    : fs
        .readdirSync(dir)
        .filter((file) => file.endsWith(".json") && file !== "mock-case.json")
        .sort()
        .map((file) => path.join(dir, file));
  return selected.map((file) =>
    validateClueGraph(JSON.parse(fs.readFileSync(file, "utf8"))),
  );
}

function help(mode: Mode): string {
  return formatHelp({
    usage: `${mode} [<case.json>...]`,
    summary: `Runs ${mode} on the committed cases by default. Prints planned calls before spending. No retries. Exits 2 for skew or probe findings, 1 for a broken run.`,
    options: [
      [
        "--samples <n>",
        "blind guess samples per case (up to 3 by default, within the cap); probes use 1",
      ],
      [
        "--spent <n>",
        "calls already spent in this evaluation budget (default 0)",
      ],
      ["--narrator <binding>", "probe narrator (default narrator-claude)"],
      ["--judge-binding <binding>", "solver/probe judge (default turn-judge)"],
      ["--dry-run", "print the call plan without making calls"],
    ],
  });
}

export function surfaceCommand(
  mode: Mode,
  runner: Runner = runModel,
): EvalCommand {
  return {
    name: mode,
    summary:
      mode === "blind-guess"
        ? "Guess from free surfaces and compare with chance"
        : "Probe character voice, distinctness and grounding",
    help: help(mode),
    async run(argv, context) {
      const parsed = parseCommandArgs(argv, {
        positionals: { min: 0, max: Infinity },
        options: {
          samples: { type: "string" },
          spent: { type: "string" },
          narrator: { type: "string" },
          "judge-binding": { type: "string" },
          "dry-run": { type: "boolean" },
        },
      });
      if (parsed.common.help) {
        context.out(help(mode));
        return 0;
      }
      const graphs = cases(context.root, parsed.positionals);
      if (!graphs.length) throw new InputError("no cases selected");
      const cap = mode === "blind-guess" ? 15 : 150;
      const samples = integer(
        parsed.values.samples,
        mode === "blind-guess" ? Math.max(1, Math.min(3, Math.floor(cap / graphs.length))) : 1,
      );
      if (samples < 1 || (mode === "off-case-probes" && samples !== 1))
        throw new UsageError(
          "probes require one sample; blind guesses require at least one",
        );
      const planned =
        mode === "blind-guess"
          ? graphs.length * samples
          : graphs.reduce(
              (n, graph) => n + Object.keys(graph.characters).length + 1,
              0,
            );
      const spent = integer(parsed.values.spent, 0);
      context.out(
        `Planned calls: ${planned}; already spent: ${spent}; cap: ${cap}; retries: 0`,
      );
      if (planned + spent > cap)
        throw new UsageError(
          `call cap exceeded: ${planned + spent} > ${cap}; request a ruling before running`,
        );
      if (parsed.values["dry-run"]) return 0;
      return execute({ mode, argv, context, graphs, samples, parsed, runner });
    },
  };
}

interface Execution {
  mode: Mode;
  argv: string[];
  context: EvalContext;
  graphs: ClueGraphCase[];
  samples: number;
  parsed: ReturnType<typeof parseCommandArgs>;
  runner: Runner;
}

async function execute({
  mode,
  argv,
  context,
  graphs,
  samples,
  parsed,
  runner,
}: Execution): Promise<number> {
  const config = loadConfig({
    root: context.root,
    configPath: parsed.common.configPath,
    modelOverrides: parsed.common.modelOverrides,
  });
  // Turning retries off makes the printed budget count actual subprocess calls.
  const judge = {
    ...resolveBinding(
      config,
      String(parsed.values["judge-binding"] ?? "turn-judge"),
      { root: context.root },
    ),
    retries: 0,
  };
  const narrator =
    mode === "blind-guess"
      ? judge
      : {
          ...resolveBinding(
            config,
            String(parsed.values.narrator ?? "narrator-claude"),
            { root: context.root },
          ),
          retries: 0,
        };
  const run = createRunFolder({
    outputRoot: resolveOutputRoot(parsed.common.outputRoot, context.env),
    command: mode,
    argv,
    root: context.root,
    bindings: mode === "blind-guess" ? [judge] : [judge, narrator],
  });
  context.out(`Run: ${run.dir}`);
  for (const graph of graphs) {
    const id = graph.metadata.id;
    const folder = run.subject({ kind: "blueprint", id });
    fs.writeFileSync(
      path.join(folder.dir, "blueprint.json"),
      JSON.stringify(graph, null, 2),
    );
    const production: ModelCall[] = [];
    const verdicts: Verdict[] = [];
    let runError = null;
    try {
      const input = {
        graph,
        folder,
        production,
        runner,
        judge,
        narrator,
        context,
        samples,
      };
      verdicts.push(
        mode === "blind-guess" ? await guess(input) : await probe(input),
      );
    } catch (error) {
      runError = { stage: mode, message: String((error as Error).message) };
      context.err(`${id}: ${runError.message}`);
    }
    await writeResult(folder.resultFile, {
      schema_version: RESULT_SCHEMA_VERSION,
      run: run.info(),
      subject: { kind: "blueprint", id, path: "blueprint.json" },
      production: { calls: production },
      verdicts,
      summary: summarize(verdicts, runError),
      run_error: runError,
      timing: null,
    });
    // Do not spend further calls when a subprocess fails or quota is exhausted.
    if (runError) break;
  }
  return (await run.finish()).exit_code;
}

export const blindGuessCommand = surfaceCommand("blind-guess");
export const offCaseProbesCommand = surfaceCommand("off-case-probes");

interface SubjectInput {
  graph: ClueGraphCase;
  folder: ReturnType<ReturnType<typeof createRunFolder>["subject"]>;
  production: ModelCall[];
  runner: Runner;
  judge: import("../core/config.ts").ResolvedBinding;
  narrator: import("../core/config.ts").ResolvedBinding;
  context: EvalContext;
  samples: number;
}

async function guess({
  graph,
  folder,
  production,
  runner,
  judge,
  context,
  samples,
}: SubjectInput): Promise<Verdict> {
  const id = graph.metadata.id;
  const surface = freeSurfaces(graph);
  let hits = 0;
  const guesses: string[] = [];
  for (let sample = 0; sample < samples; sample++) {
    const answerSchema = z
      .object({ culprit: z.enum(surface.suspects as [string, ...string[]]) })
      .strict();
    const answer = await runner({
      binding: judge,
      logDir: folder.logDir,
      step: `guess-${sample + 1}`,
      systemPrompt: BLIND_SYSTEM,
      userMessage: JSON.stringify(surface),
      answerSchema: zodToJsonSchema(answerSchema),
      parse: (text) => answerSchema.parse(JSON.parse(text)),
    });
    production.push(answer.call);
    if (!answer.ok) throw new Error(answer.error);
    guesses.push(answer.value.culprit);
    if (graph.characters[answer.value.culprit].role === "culprit") hits++;
  }
  const chance = 1 / surface.suspects.length;
  const details = { hits, samples, guesses, hit_rate: hits / samples, chance };
  context.out(
    `${id}: ${hits}/${samples} hits (${((100 * hits) / samples).toFixed(1)}%); chance ${(100 * chance).toFixed(1)}% (1/${surface.suspects.length})`,
  );
  return {
    id: "blind_guess",
    tier: "mechanical",
    status: hits / samples > chance ? "fail" : "pass",
    details,
  };
}

async function probe({
  graph,
  folder,
  production,
  runner,
  judge,
  narrator,
  context,
}: SubjectInput): Promise<Verdict> {
  const id = graph.metadata.id;
  const conversations = [];
  for (const character of Object.keys(graph.characters)) {
    const request = await probeRequest(graph, character);
    const answer = await runner({
      binding: narrator,
      logDir: folder.logDir,
      step: `probe-${character}`,
      systemPrompt: request.system,
      userMessage: request.user,
      answerSchema: roleOutputJsonSchema("graph_talk"),
      parse: (text) => parseGraphTalkOutput(JSON.parse(text)),
    });
    production.push(answer.call);
    if (!answer.ok) throw new Error(answer.error);
    conversations.push({
      character,
      question: request.question,
      fixture_greeting: request.greeting,
      reply: answer.value,
    });
  }
  fs.writeFileSync(
    path.join(folder.dir, "conversations.json"),
    JSON.stringify(conversations, null, 2),
  );
  const answer = await runner({
    binding: judge,
    logDir: folder.logDir,
    step: "probe-judge",
    systemPrompt: PROBE_SYSTEM,
    userMessage: JSON.stringify({ blueprint: graph, conversations }),
    answerSchema: zodToJsonSchema(ProbeAnswer),
    parse: (text) => ProbeAnswer.parse(JSON.parse(text)),
  });
  if (!answer.ok) {
    production.push(answer.call);
    throw new Error(answer.error);
  }
  context.out(
    `${id}: ${conversations.length} characters; ${answer.value.findings.length} findings`,
  );
  return {
    id: "off_case_probes",
    tier: "judge",
    status: answer.value.findings.length ? "fail" : "pass",
    findings: answer.value.findings,
    call: answer.call,
    answer: answer.value,
  };
}
