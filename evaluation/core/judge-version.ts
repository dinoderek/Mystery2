/**
 * Judge versions: which version of each judge a verdict was reached by, so a
 * stored verdict is compared only with verdicts of the same judge.
 *
 * `judge-versions.json` lists, for every judge in the registry, the hash of
 * each of its versions in order: version 1 is the first hash, version N the
 * Nth. A judge's hash covers what its registry entry names: the brief, schema
 * and preamble, brief and preamble assembled with their shared fragments (or the file
 * its prompt is built in), the context, the id checks and the verdict rule, for a clue-graph judge its
 * format and, when it is sent the player's view, the code that derives it,
 * when it is sent the routes, the code that derives them and the code and
 * prompt of the accusation judge that confirms its skippable clues,
 * and for a game-master judge where `judge turn` puts the case (`turnCase`)
 * and where `judge game` puts the case and the game (`gameSubject`), with the
 * code that lays that prompt out.
 *
 * A change to any of those is a new version: append the judge's new hash. The
 * gate fails while a judge's files hash to anything but its latest version.
 * A change elsewhere that alters what a judge reads or decides (the subject
 * projection, the prompt composer) is not hashed, and a hash cannot repeat:
 * name the change in the judge's registry entry, folded into its hash only
 * when present, the way `format`, `routes`, `turnCase` and `gameSubject` are, then
 * append the hash.
 *
 * A judge whose files match no recorded version (an edit not yet recorded)
 * has version null: a run records it, and nothing stores its verdicts.
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { assemblePrompt } from "../../packages/shared/src/prompt-assembly.ts";
import { REGISTRY } from "./registry.ts";
import type { JudgeEntry } from "./registry.ts";

const REPO_ROOT = path.resolve(fileURLToPath(import.meta.url), "..", "..", "..");

/** The versions file, relative to the repository root. */
export const JUDGE_VERSIONS_FILE = "evaluation/core/judge-versions.json";

/** The code that derives the player's view a clue-graph judge may be sent, which its hash covers: the view, and the reach rules its waves follow. */
const PLAYER_VIEW_SOURCES = ["evaluation/blueprint/player-view.ts", "packages/shared/src/clue-graph-reach.ts"];

/**
 * The code a clue-graph judge sent the routes reads and decides by, which its
 * hash covers with `routes`: the routes and the route search they come from,
 * then the confirmation by the game's accusation judge, with the code that
 * builds, guides and settles that judge.
 */
const ROUTES_SOURCES = [
  "evaluation/blueprint/routes.ts",
  "packages/shared/src/clue-graph-story.ts",
  "packages/shared/src/clue-graph-route.ts",
  "evaluation/blueprint/skippable.ts",
  "packages/game-engine/src/role-request.ts",
  "packages/game-engine/src/clue-graph/judge-guidance.ts",
  "packages/game-engine/src/clue-graph/prompts.ts",
  "packages/game-engine/src/clue-graph/accusation.ts",
];

/** The code that lays out what `judge game` sends, which a game-master judge's hash covers with `gameSubject`. */
const GAME_LAYOUT_SOURCE = "evaluation/core/judge-prompt-shared.ts";

const OPENING_PRIOR_SOURCES = [
  "evaluation/judges/subject.ts",
  "evaluation/lib/game-events.ts",
  "evaluation/runtime/lib/judges.ts",
];

/** How many hex digits of SHA-256 a version's hash keeps. */
const HASH_LENGTH = 16;

function judges(): JudgeEntry[] {
  return REGISTRY.filter((entry): entry is JudgeEntry => entry.type === "judge");
}

function read(file: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, file), "utf8");
}

/** The hash of what a judge's registry entry names, as of the files on disk now. */
export function judgeHash(entry: JudgeEntry): string {
  const prompt =
    entry.prompt.kind === "files"
      ? { brief: assemblePrompt(read(entry.prompt.brief)), schema: read(entry.prompt.schema), preamble: assemblePrompt(read(entry.prompt.preamble)) }
      : { built: read(entry.prompt.source) };
  const identity = {
    prompt,
    // No judge has an analyzer any more; the key stays so recorded versions keep their hashes.
    analyzer: null,
    context: entry.context ?? null,
    id_checks: entry.idChecks ?? null,
    verdict: entry.verdict,
    // Only a clue-graph judge carries these, so no other judge's hash moves.
    ...(entry.format ? { format: entry.format } : {}),
    ...(entry.playerView ? { player_view: PLAYER_VIEW_SOURCES.map(read) } : {}),
    ...(entry.routes ? { routes: ROUTES_SOURCES.map(read) } : {}),
    // Only a game-master judge carries this, so no other judge's hash moves.
    ...(entry.turnCase ? { turn_case: entry.turnCase } : {}),
    ...(entry.gameSubject ? { game_subject: entry.gameSubject, game_layout: read(GAME_LAYOUT_SOURCE) } : {}),
    ...(entry.openingPriors ? { opening_priors: OPENING_PRIOR_SOURCES.map(read) } : {}),
  };
  return createHash("sha256").update(JSON.stringify(identity)).digest("hex").slice(0, HASH_LENGTH);
}

/** The versions file: by judge id, the hash of each version in order. */
export function readJudgeVersionsFile(): Record<string, string[]> {
  return JSON.parse(read(JUDGE_VERSIONS_FILE)) as Record<string, string[]>;
}

let cached: Record<string, number | null> | null = null;

/**
 * Every judge's version as its files stand: the latest recorded version its
 * hash matches, or null when it matches none. Read once per process.
 */
export function judgeVersions(): Readonly<Record<string, number | null>> {
  if (cached) return cached;
  const recorded = readJudgeVersionsFile();
  cached = Object.fromEntries(
    judges().map((entry) => {
      const index = (recorded[entry.id] ?? []).lastIndexOf(judgeHash(entry));
      return [entry.id, index === -1 ? null : index + 1];
    }),
  );
  return cached;
}

/** One judge's version as its files stand, or null when its files match no recorded version. */
export function judgeVersion(id: string): number | null {
  const versions = judgeVersions();
  if (!(id in versions)) throw new Error(`"${id}" is not a judge in the registry`);
  return versions[id];
}

/**
 * What the gate holds the versions file to: an entry for every judge and for
 * nothing else, no hash repeated in a row, and every judge's files at its
 * latest version. Each problem names the judge and, for a changed one, the
 * line to append. `recorded` and `entries` default to the file and the
 * registry.
 */
export function checkJudgeVersions(
  recorded: Readonly<Record<string, readonly string[]>> = readJudgeVersionsFile(),
  entries: readonly JudgeEntry[] = judges(),
): string[] {
  const ids = new Set(entries.map((entry) => entry.id));
  const problems: string[] = [];
  for (const id of Object.keys(recorded)) {
    if (!ids.has(id)) problems.push(`${JUDGE_VERSIONS_FILE} lists "${id}", which is not a judge in the registry`);
  }
  for (const entry of entries) {
    const hashes = recorded[entry.id];
    const hash = judgeHash(entry);
    if (!hashes || hashes.length === 0) {
      problems.push(`${entry.id} has no version: add "${entry.id}": ["${hash}"] to ${JUDGE_VERSIONS_FILE}`);
      continue;
    }
    hashes.forEach((value, index) => {
      if (index > 0 && value === hashes[index - 1]) problems.push(`${entry.id}: versions ${index} and ${index + 1} have the same hash`);
    });
    const latest = hashes.length;
    if (hashes[latest - 1] !== hash) {
      problems.push(
        `${entry.id} changed since version ${latest}: append "${hash}" to its list in ${JUDGE_VERSIONS_FILE}, making version ${latest + 1}`,
      );
    }
  }
  return problems;
}
