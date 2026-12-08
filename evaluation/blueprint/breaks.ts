/**
 * The break library: known faults the clue-graph judges must keep catching
 * (`evaluation/blueprint/breaks/README.md`). An entry is one file in `./breaks/`,
 * `<id>.json`: a case in `blueprints/clue-graph/`, the judge that must catch
 * the fault, the values that break the case, and the ids a catching finding
 * must name. Each entry makes its own broken copy, so a judge's fail is traced
 * to one entry, and each copy stays a valid case, so only a judge can catch it.
 *
 * `was` holds what the case says at each break today: when the case changes
 * there, the entry no longer applies, and the gate says so by name.
 *
 *   node evaluation/blueprint/breaks.ts <entry id> <out file>
 *
 * writes an entry's broken copy.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

import { z } from "zod";

export const BREAKS_DIR = path.join("evaluation", "blueprint", "breaks");

/** What a fault is, one id per fault type; the gate requires one on every blueprint entry. The README holds the list. */
export const FAULT_IDS = [
  "undated-evidence",
  "innocent-explanation-open",
  "gate-off-the-lie",
  "narrow-trigger",
  "unled-question",
  "account-leaks-held-back",
  "thin-character",
  "persona-contradicts-facts",
  "said-not-shown-conclusion",
  "true-statement-off-timeline",
  "account-off-timeline",
  "free-surface-gives-away",
  "evidence-states-meaning",
  "views-about-hold-a-clue",
  "implausible-truth",
  "wrong-deed-marker",
  "wrong-event-reference",
  "fact-out-of-place",
  "reading-unsupplied",
  "silent-without-reason",
  "skippable-clue",
  "decisive-misplaced",
] as const;
export const CASES_DIR = path.join("blueprints", "clue-graph");

const Key = z.union([z.string().min(1), z.number().int().min(0)]);

export const BreakEntrySchema = z
  .object({
    /** Names the entry and its file; never a case's id. */
    id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
    /** The `metadata.id` of a case in `blueprints/clue-graph/`, which is also its file name. */
    case: z.string().min(1),
    /** The judge that must fail the broken copy. */
    judge: z.string().min(1),
    /** Each value set, at a path of keys and indexes: what the case holds there today, and what the copy holds. */
    changes: z
      .array(
        z
          .object({
            at: z.array(Key).min(1),
            was: z.unknown(),
            value: z.unknown(),
          })
          .strict(),
      )
      .min(1),
    /** A catching finding is major and names at least one of these ids. */
    cites: z.array(z.string().min(1)).min(1),
    /** What is now wrong, for a reader of the judge's verdict. */
    what: z.string().min(1),
    /** The kind of fault it sets; optional here because the narration schema derives from this one, and required on every blueprint entry by the gate. */
    fault: z.enum(FAULT_IDS).optional(),
    /** Why the judges miss it today. A known miss is neither caught nor failed (`evaluation/blueprint/breaks/README.md`). */
    known_miss: z.string().min(1).optional(),
  })
  .strict();
export type BreakEntry = z.infer<typeof BreakEntrySchema>;

/** A library of entries: the folder its `<id>.json` files sit in (relative to the repo root) and the schema of one. */
export interface LibrarySpec<E extends { id: string }> {
  dir: string;
  schema: z.ZodType<E>;
}

/** The blueprint library. */
export const BLUEPRINT_LIBRARY: LibrarySpec<BreakEntry> = {
  dir: BREAKS_DIR,
  schema: BreakEntrySchema,
};

/** Every entry in a library, in id order. A file that does not parse, or whose name is not its id, throws, naming the file. */
export function loadLibrary<E extends { id: string }>(
  root: string,
  library: LibrarySpec<E>,
): E[] {
  return fs
    .readdirSync(path.join(root, library.dir))
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => {
      const file = path.join(library.dir, name);
      const parsed = library.schema.safeParse(
        JSON.parse(fs.readFileSync(path.join(root, file), "utf8")),
      );
      if (!parsed.success) {
        throw new Error(
          `${file} is not a break entry: ${parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}`,
        );
      }
      if (`${parsed.data.id}.json` !== name)
        throw new Error(
          `${file} holds entry "${parsed.data.id}"; an entry's file is named by its id`,
        );
      return parsed.data;
    });
}

/** Every entry in the blueprint library, in id order. */
export function loadBreaks(root: string): BreakEntry[] {
  return loadLibrary(root, BLUEPRINT_LIBRARY);
}

/** The case an entry breaks, as read from its file. */
export function readCase(root: string, caseId: string): unknown {
  return JSON.parse(
    fs.readFileSync(path.join(root, CASES_DIR, `${caseId}.json`), "utf8"),
  );
}

/** The patch fields shared by case and game entries. */
type PatchEntry = Pick<BreakEntry, "id" | "changes"> &
  ({ case: string } | { game: string });

function valueAt(root: unknown, at: readonly (string | number)[]): unknown {
  let node = root;
  for (const key of at) {
    if (node === null || typeof node !== "object" || !Object.hasOwn(node, key))
      return undefined;
    node = (node as Record<string | number, unknown>)[key];
  }
  return node;
}

/** Why an entry no longer applies to its case: a path that is gone, or a value that is not its `was`. Empty when it applies. */
export function staleChanges(entry: PatchEntry, story: unknown): string[] {
  return entry.changes.flatMap((change) => {
    const where = change.at.join(".");
    const now = valueAt(story, change.at);
    if (now === undefined)
      return [
        `${entry.id}: ${"case" in entry ? entry.case : entry.game} has nothing at ${where}`,
      ];
    if (!isDeepStrictEqual(now, change.was))
      return [
        `${entry.id}: ${"case" in entry ? entry.case : entry.game} no longer holds the entry's \`was\` at ${where}`,
      ];
    return [];
  });
}

/** The entry's broken copy of `story`; throws, naming the entry, when it no longer applies. */
export function brokenCopy(entry: PatchEntry, story: unknown): unknown {
  const stale = staleChanges(entry, story);
  if (stale.length > 0) throw new Error(stale.join("; "));
  // The id and title stay as they are: a judge must not be told it reads a broken copy.
  const copy = structuredClone(story);
  for (const change of entry.changes) {
    const parent = valueAt(copy, change.at.slice(0, -1)) as Record<
      string | number,
      unknown
    >;
    parent[change.at[change.at.length - 1]] = structuredClone(change.value);
  }
  return copy;
}

interface Finding {
  severity?: unknown;
  ids?: unknown;
}

/** Whether a judge's findings catch the entry: a major one names one of its `cites`. */
export function catches(
  entry: BreakEntry,
  findings: readonly unknown[],
): boolean {
  return findings.some((raw) => {
    const finding = raw as Finding | null;
    return (
      finding?.severity === "major" &&
      Array.isArray(finding.ids) &&
      finding.ids.some((id) => entry.cites.includes(id as string))
    );
  });
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [id, output] = process.argv.slice(2);
  if (!id || !output) {
    process.stderr.write(
      "usage: node evaluation/blueprint/breaks.ts <entry id> <out file>\n",
    );
    process.exit(3);
  }
  const root = process.cwd();
  const entry = loadBreaks(root).find((candidate) => candidate.id === id);
  if (!entry) {
    process.stderr.write(`no break entry "${id}" in ${BREAKS_DIR}\n`);
    process.exit(3);
  }
  fs.writeFileSync(
    output,
    `${JSON.stringify(brokenCopy(entry, readCase(root, entry.case)), null, 2)}\n`,
  );
  process.stdout.write(`wrote ${output}\n`);
}
