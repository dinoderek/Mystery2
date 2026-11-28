/**
 * `cases <trace>`: turns a played game into cases.
 *
 * A trace (from `judge game` or the trace extractor) bundles the full
 * blueprint, the final session and the ordered event stream. Every event's
 * payload self-describes the exact state it was generated from
 * (diagnostics.mode, diagnostics.action_count, location_id, character_id,
 * player_input, revealed_clue_ids), so each target event becomes one case:
 *
 *   given  = that pre-event state and ALL prior events as fixed history
 *   action = the event itself (ask, talk, move, search)
 *
 * which is exactly the deterministic single-event shape `judge turn` replays,
 * at the age the event records it was narrated at (an event without one is
 * refused).
 * The cases and the trace's blueprint are written under `--out`, else under
 * `<output root>/cases/<trace>/`.
 */

import fs from "node:fs/promises";
import path from "node:path";

import { formatHelp, parseCommandArgs } from "../core/args.ts";
import type { OptionValue } from "../core/args.ts";
import type { EvalCommand } from "../core/dispatch.ts";
import { UsageError } from "../core/errors.ts";
import { resolveOutputRoot } from "../core/run-folder.ts";
import { playedEvents, readingAgeOf } from "../lib/game-events.ts";
import type { TurnAction, TurnCase } from "./lib/case.ts";

/** A persisted event, as a trace holds it. */
export interface TraceEvent {
  sequence: number;
  event_type: string;
  actor?: string;
  narration?: string;
  payload?: Record<string, unknown> | null;
}

// Keep the engine's history intact: state reads use, commitments and graph
// events as well as reveals. A whitelist silently erased earned context.
export function historyPayload(payload: Record<string, unknown> | null | undefined): Record<string, unknown> {
  return payload ?? {};
}

function toFragment(event: TraceEvent) {
  return {
    sequence: event.sequence,
    event_type: event.event_type, // keep verbatim ("ask"/"talk"/"end_talk"/...)
    actor: event.actor ?? "system",
    narration: event.narration ?? "",
    payload: historyPayload(event.payload ?? {}),
  };
}

// Build the `action` for a target event, or null if the type isn't supported.
export function actionForEvent(event: Pick<TraceEvent, "event_type" | "payload">): TurnAction | null {
  const p = (event.payload ?? {}) as Record<string, string>;
  switch (event.event_type) {
    case "ask": return { type: "ask", player_input: p.player_input ?? "" };
    case "talk": return { type: "talk", character_id: p.character_id };
    case "move": return { type: "move", destination: p.destination ?? p.destination_id ?? p.location_id };
    case "search": return { type: "search", ...(p.search_query ? { search_query: p.search_query } : {}) };
    case "start": return { type: "start" };
    case "end_talk": return { type: "end_talk" };
    case "accuse_start": return { type: "accuse" };
    case "accuse_failed": return { type: "accuse", player_reasoning: p.player_reasoning };
    // A loss by `back` on the last accusation is no round of it: nothing replays it.
    case "accuse_resolved": return p.closed_by === "back" ? null : { type: "accuse", player_reasoning: p.player_reasoning };
    default: return null;
  }
}

// Pick up to `max` items, evenly spaced across the array (first..last).
export function sampleEvenly<T>(items: T[], max: number): T[] {
  if (items.length <= max) return items;
  const out: T[] = [];
  for (let i = 0; i < max; i += 1) {
    out.push(items[Math.round((i * (items.length - 1)) / (max - 1))]);
  }
  return [...new Set(out)];
}

export function buildCase(event: TraceEvent, priorEvents: TraceEvent[], blueprintPath: string, judges: string[]): TurnCase {
  const p = (event.payload ?? {}) as Record<string, unknown> & { diagnostics?: Record<string, unknown> };
  const diag = p.diagnostics ?? {};
  const place = [...priorEvents].reverse().find((row) => row.payload?.location_id || row.payload?.destination_id || row.payload?.destination)?.payload;
  const given = {
    mode: (diag.mode as string | undefined) ?? "explore",
    location_id: (p.location_id ?? place?.location_id ?? place?.destination_id ?? place?.destination) as string | undefined,
    ...(p.character_id ? { talk_character_id: p.character_id as string } : {}),
    // The count before this event: the one after it, less the action it counted.
    action_count: Math.max(0, ((diag.action_count ?? 0) as number) - (diag.counted === true ? 1 : 0)),
    history: priorEvents.map(toFragment),
  };
  return {
    id: `s${event.sequence}-${event.event_type}`,
    blueprint: { path: blueprintPath },
    reading_age: readingAgeOf(event),
    given,
    action: actionForEvent(event) as TurnAction,
    judges,
    judgeConfig: { flesch: { tolerance: 2 } },
  };
}

const HELP = formatHelp({
  usage: "cases <trace>",
  summary:
    "Turns a played game into cases: each chosen event becomes one case with every earlier event as fixed history. " +
    "Writes the cases and the trace's blueprint, which `judge turn` replays.",
  options: [
    ["--out <dir>", "where to write (default: <output root>/cases/<trace>)"],
    ["--types <list>", "event types to turn into cases (default: ask,talk)"],
    ["--max <n>", "cap cases per type, sampled evenly across the session (default: 3)"],
    ["--judges <list>", "judges for the generated cases (default: flesch)"],
  ],
});

const SPEC = {
  options: {
    out: { type: "string" },
    types: { type: "string" },
    max: { type: "string" },
    judges: { type: "string" },
  },
  positionals: { min: 1, max: 1 },
} as const;

function csv(value: OptionValue, fallback: string): string[] {
  return (typeof value === "string" ? value : fallback).split(",").map((s) => s.trim()).filter(Boolean);
}

function positiveInteger(value: OptionValue, fallback: number, flag: string): number {
  if (value === undefined) return fallback;
  const n = Number.parseInt(String(value), 10);
  if (!Number.isInteger(n) || n < 1) throw new UsageError(`${flag} needs a positive integer, got "${String(value)}"`);
  return n;
}

interface Trace {
  blueprint: { id: string; clue_graph?: unknown; metadata?: { title?: string } };
  events: TraceEvent[];
}

async function readTrace(file: string): Promise<Trace> {
  let trace: Trace;
  try {
    trace = JSON.parse(await fs.readFile(file, "utf8")) as Trace;
  } catch (error) {
    throw new UsageError(`cannot read trace ${file}: ${(error as Error).message}`);
  }
  if (!trace.blueprint?.id || !Array.isArray(trace.events)) {
    throw new UsageError("Not a trace file: expected { blueprint: { id }, events: [...] }");
  }
  if (!trace.blueprint.clue_graph) {
    throw new UsageError(`trace ${file} is of blueprint ${trace.blueprint.id}, which is not a clue-graph case: cases reads clue graphs only`);
  }
  return trace;
}

/** The cases a trace yields: up to `max` events of each type, in sequence order. */
export function casesFromTrace(trace: Trace, types: string[], max: number, blueprintPath: string, judges: string[]): TurnCase[] {
  const events = (playedEvents(trace.events) as TraceEvent[]).sort((a, b) => a.sequence - b.sequence);
  const cases: TurnCase[] = [];
  for (const type of types) {
    for (const event of sampleEvenly(events.filter((e) => e.event_type === type), max)) {
      if (!actionForEvent(event)) continue;
      cases.push(buildCase(event, events.filter((e) => e.sequence < event.sequence), blueprintPath, judges));
    }
  }
  return cases.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
}

function describeCase(c: TurnCase): string {
  const a = c.action;
  const detail = a.type === "ask" ? JSON.stringify(a.player_input)
    : a.type === "talk" ? String(a.character_id)
    : a.type === "move" ? `-> ${a.destination}` : "";
  return `  ${c.id.padEnd(14)} age=${c.reading_age} history=${String(c.given.history?.length ?? 0).padStart(2)}  ${detail}`;
}

export const casesCommand: EvalCommand = {
  name: "cases",
  summary: "turn a played game into cases",
  help: HELP,
  async run(argv, context) {
    const { common, values, positionals } = parseCommandArgs(argv, SPEC);
    if (common.help) {
      context.out(HELP);
      return 0;
    }
    const tracePath = path.resolve(positionals[0]);
    const types = csv(values.types, "ask,talk");
    const max = positiveInteger(values.max, 3, "--max");
    const judges = csv(values.judges, "flesch");
    const trace = await readTrace(tracePath);

    const traceId = path.basename(tracePath).replace(/\.json$/, "");
    const outDir = typeof values.out === "string"
      ? path.resolve(values.out)
      : path.join(resolveOutputRoot(common.outputRoot, context.env), "cases", traceId);

    // The case file is written beside the cases so they can name it by path.
    const blueprintsDir = path.join(outDir, "blueprints");
    await fs.mkdir(blueprintsDir, { recursive: true });
    const blueprintFile = path.join(blueprintsDir, `${trace.blueprint.id}.json`);
    // The case as the game played it; each case carries its own turn's age.
    await fs.writeFile(blueprintFile, `${JSON.stringify(trace.blueprint.clue_graph, null, 2)}\n`);

    const cases = casesFromTrace(trace, types, max, blueprintFile, judges);
    const outFile = path.join(outDir, `${traceId}.cases.json`);
    await fs.writeFile(outFile, `${JSON.stringify(cases, null, 2)}\n`);

    context.out(`[cases] ${cases.length} case(s) -> ${outFile}`);
    context.out(`[cases] blueprint -> ${blueprintFile}`);
    for (const c of cases) context.out(describeCase(c));
    return 0;
  },
};
