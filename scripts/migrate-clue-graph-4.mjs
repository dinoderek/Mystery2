#!/usr/bin/env node
// Rewrites clue-graph/3 cases as clue-graph/4 (`docs/clue-graph.md`), meaning
// the same: a gate's `after` list, which meant all of its clues, becomes
// `{all: [...]}`, since a list now means any; a one-clue list stays as it is.
// Nothing else changes. Never runs a model.
//
//   node scripts/migrate-clue-graph-4.mjs            the repo's cases, blueprint
//                                                    break entries and narration
//                                                    break games
//   node scripts/migrate-clue-graph-4.mjs <file>...  each case, or game holding one
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

export const FROM = "clue-graph/3";
export const TO = "clue-graph/4";

/** A clue-graph/3 case as clue-graph/4, meaning the same; a copy, never the case itself. */
export function migrateCase(story) {
  if (story?.format !== FROM) throw new Error(`Not a ${FROM} case: format ${JSON.stringify(story?.format)}`);
  const out = structuredClone(story);
  out.format = TO;
  for (const clue of Object.values(out.clues ?? {})) {
    const gate = clue?.reached?.by === "gated" ? clue.reached.gate : undefined;
    if (Array.isArray(gate?.after) && gate.after.length > 1) gate.after = { all: gate.after };
  }
  return out;
}

/**
 * A recorded game, as the narration break library holds one: its case
 * migrated, and every format it records the game was played on.
 */
export function migrateGame(game) {
  const out = structuredClone(game);
  if (out.blueprint?.clue_graph) out.blueprint.clue_graph = migrateCase(out.blueprint.clue_graph);
  const relabel = (node) => {
    if (node === null || typeof node !== "object") return;
    for (const [key, value] of Object.entries(node)) {
      if (["format", "schema_version", "case_format"].includes(key) && value === FROM) node[key] = TO;
      else relabel(value);
    }
  };
  relabel(out);
  return out;
}

function valueAt(root, at) {
  let node = root;
  for (const key of at) {
    if (node === null || typeof node !== "object" || !Object.hasOwn(node, key)) return undefined;
    node = node[key];
  }
  return node;
}

function patched(story, changes) {
  const copy = structuredClone(story);
  for (const { at, value } of changes) valueAt(copy, at.slice(0, -1))[at[at.length - 1]] = structuredClone(value);
  return copy;
}

/**
 * A blueprint break entry against its case's clue-graph/4 form: each change's
 * `was` and `value` read from the migrated case and the migrated broken copy,
 * at the same path. Throws when a path no longer exists.
 */
export function migrateBreakEntry(entry, story) {
  const before = migrateCase(story);
  const broken = migrateCase(patched(story, entry.changes));
  const changes = entry.changes.map((change) => {
    const was = valueAt(before, change.at);
    const value = valueAt(broken, change.at);
    if (was === undefined || value === undefined)
      throw new Error(`${entry.id}: ${change.at.join(".")} has no clue-graph/4 form at the same path`);
    return { ...change, was, value };
  });
  return { ...entry, changes };
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const writeJson = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
const jsonIn = (dir) =>
  fs.readdirSync(dir).filter((name) => name.endsWith(".json")).sort().map((name) => path.join(dir, name));

function migrateFile(file) {
  const value = readJson(file);
  writeJson(file, value?.format === FROM ? migrateCase(value) : migrateGame(value));
  return file;
}

/** The repo's cases, blueprint break entries and narration break games, each written in place. */
function migrateRepo(root) {
  const cases = path.join(root, "blueprints", "clue-graph");
  const before = new Map(jsonIn(cases).map((file) => [readJson(file).metadata.id, readJson(file)]));
  const written = [];
  for (const file of jsonIn(path.join(root, "evaluation", "blueprint", "breaks"))) {
    const entry = readJson(file);
    writeJson(file, migrateBreakEntry(entry, before.get(entry.case)));
    written.push(file);
  }
  for (const file of jsonIn(cases)) written.push(migrateFile(file));
  for (const file of jsonIn(path.join(root, "evaluation", "judges", "breaks", "games"))) written.push(migrateFile(file));
  return written;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = process.argv.slice(2);
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const written = files.length > 0 ? files.map(migrateFile) : migrateRepo(root);
  process.stdout.write(`Migrated ${written.length} files to ${TO}\n`);
}
