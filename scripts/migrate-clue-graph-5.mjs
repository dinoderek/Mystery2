#!/usr/bin/env node
// Rewrites clue-graph/4 cases as clue-graph/5 (`docs/clue-graph.md`), meaning
// the same: the turn budget, `metadata.time_budget`, and its size override go,
// since play never used it and routes are now bounded by the graph. Nothing
// else changes. A file already on clue-graph/5 is left as it is. Never runs a
// model.
//
//   node scripts/migrate-clue-graph-5.mjs            the repo's cases, blueprint
//                                                    break entries and narration
//                                                    break games
//   node scripts/migrate-clue-graph-5.mjs <file>...  each case, or game holding one
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

export const FROM = "clue-graph/4";
export const TO = "clue-graph/5";

/** The turn budget's fields, gone from a case's metadata and the world view's. */
function dropBudget(metadata) {
  if (metadata === null || typeof metadata !== "object") return;
  delete metadata.time_budget;
  if (metadata.size_overrides && typeof metadata.size_overrides === "object") {
    delete metadata.size_overrides.time_budget;
    if (Object.keys(metadata.size_overrides).length === 0) delete metadata.size_overrides;
  }
}

/** A clue-graph/4 case as clue-graph/5, meaning the same; a copy, never the case itself. One already on clue-graph/5 comes back unchanged. */
export function migrateCase(story) {
  if (story?.format === TO) return structuredClone(story);
  if (story?.format !== FROM) throw new Error(`Not a ${FROM} case: format ${JSON.stringify(story?.format)}`);
  const out = structuredClone(story);
  out.format = TO;
  dropBudget(out.metadata);
  return out;
}

/**
 * A recorded game, as the narration break library holds one: its case and
 * its world view migrated, and every format it records the game was played on.
 */
export function migrateGame(game) {
  const out = structuredClone(game);
  if (out.blueprint?.clue_graph) out.blueprint.clue_graph = migrateCase(out.blueprint.clue_graph);
  if (out.blueprint?.metadata) dropBudget(out.blueprint.metadata);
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
 * A blueprint break entry against its case's clue-graph/5 form: each change's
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
      throw new Error(`${entry.id}: ${change.at.join(".")} has no ${TO} form at the same path`);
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
  writeJson(file, typeof value?.format === "string" ? migrateCase(value) : migrateGame(value));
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
