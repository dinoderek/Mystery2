// The local `EngineContext` stores, over a real SQLite file.
//
// Ownership, cascade, and sequence uniqueness are the repositories' job, so
// they are asserted here. Every test opens a fresh database under a temporary
// directory; none of them can reach the development database.

import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_PROFILE_DISPLAY } from "@my2/shared";

import {
  DatabaseTooOldError,
  MIGRATIONS,
  openDatabase,
  planMigrations,
  SCHEMA_VERSION,
  type Db,
  type Migration,
} from "../../../packages/game-engine/src/db/client.ts";
import { createEventStore } from "../../../packages/game-engine/src/db/events.ts";
import { createPlayerStore } from "../../../packages/game-engine/src/db/players.ts";
import { createProfileStore } from "../../../packages/game-engine/src/db/profile.ts";
import { createSessionStore } from "../../../packages/game-engine/src/db/sessions.ts";
import type {
  NewGameEvent,
  NewGameSession,
} from "../../../packages/game-engine/src/context.ts";

let tempDir: string;
let db: Db;

function databasePath(): string {
  return path.join(tempDir, "nested", "game.db");
}

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mystery-engine-db-"));
  db = openDatabase({ path: databasePath() });
});

afterEach(() => {
  db.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

function newSession(playerId: string): NewGameSession {
  return {
    player_id: playerId,
    blueprint_id: "blueprint-1",
    ai_profile_id: "default",
    mode: "explore",
    current_location_id: "loc_hall",
    action_count: 20,
  };
}

function newEvent(sessionId: string, sequence: number): NewGameEvent {
  return {
    session_id: sessionId,
    sequence,
    event_type: "move",
    actor: "narrator",
    payload: { location_id: "loc_garden" },
    narration: "You step into the garden.",
    narration_parts: [
      {
        text: "You step into the garden.",
        speaker: { kind: "narrator", key: "narrator", label: "Narrator" },
      },
    ],
    model: "mock/runtime-default",
  };
}

describe("local database client", () => {
  it("creates the schema in a directory that does not exist yet", () => {
    expect(fs.existsSync(databasePath())).toBe(true);
    expect(
      db.prepare("select name from sqlite_master where type = 'table' order by name").all(),
    ).toEqual([
      { name: "app_settings" },
      { name: "game_events" },
      { name: "game_sessions" },
      { name: "players" },
    ]);
  });

  it("creates a fresh database at the current version, holding the AI choice as one value", () => {
    expect(SCHEMA_VERSION).toBe(10);
    expect(db.prepare("pragma user_version").get()).toEqual({ user_version: SCHEMA_VERSION });
    expect(
      db.prepare("pragma table_info(app_settings)").all().map((column) => column.name),
    ).toEqual(["id", "ai_name"]);
    // One row at most.
    db.prepare("insert into app_settings (id, ai_name) values (1, 'mock')").run();
    expect(() => db.prepare("insert into app_settings (id, ai_name) values (2, 'mock')").run()).toThrow();
  });

  it("stamps the schema version so a reopen is a no-op", () => {
    expect(db.prepare("pragma user_version").get()).toEqual({
      user_version: SCHEMA_VERSION,
    });

    createPlayerStore(db).create("Ada", 8);
    db.close();

    db = openDatabase({ path: databasePath() });
    expect(createPlayerStore(db).list().map((p) => p.name)).toEqual(["Ada"]);
  });

  it("keeps the action count on a session and the migration chain from version 7", () => {
    const columns = db.prepare("pragma table_info(game_sessions)").all().map((column) => column.name);
    expect(columns).not.toContain("msf_snapshot");
    expect(columns).not.toContain("time_remaining");
    expect(columns).toContain("action_count");
    expect(MIGRATIONS.map((migration) => migration.to)).toEqual([8, 9, 10]);
  });

  it("applies the connection pragmas the schema depends on", () => {
    // foreign_keys is OFF by default in SQLite; the cascade below needs it.
    expect(db.prepare("pragma foreign_keys").get()).toEqual({ foreign_keys: 1 });
    expect(db.prepare("pragma journal_mode").get()).toEqual({ journal_mode: "wal" });
    expect(db.prepare("pragma busy_timeout").get()).toEqual({ timeout: 5000 });
  });

  it("rolls a transaction back when the work throws", () => {
    const players = createPlayerStore(db);

    expect(() =>
      db.transaction(() => {
        players.create("Ada", 8);
        throw new Error("boom");
      }),
    ).toThrow("boom");

    expect(players.list()).toEqual([]);
  });

  it("refuses a database written by a newer schema version", () => {
    db.exec(`pragma user_version = ${SCHEMA_VERSION + 1}`);
    db.close();

    expect(() => openDatabase({ path: databasePath() })).toThrow(/newer/i);

    // Reopen something valid so the afterEach close does not double-fail.
    db = openDatabase({ path: path.join(tempDir, "other.db") });
  });
});

// A database at schema version 6, the last before saves were started over,
// built from its own DDL: an MSF snapshot beside the clue-graph one.
const SCHEMA_V6_SQL = `
create table players (
    id          text primary key,
    name        text not null unique,
    created_at  text not null,
    updated_at  text not null,
    reading_age integer
);

create table game_sessions (
    id                        text primary key,
    player_id                 text not null references players(id) on delete cascade,
    blueprint_id              text not null,
    ai_profile_id             text not null default 'default',
    mode                      text not null,
    current_location_id       text not null,
    current_talk_character_id text,
    action_count            integer not null,
    discovered_clues          text not null default '[]',
    outcome                   text,
    created_at                text not null,
    updated_at                text not null,
    msf_snapshot              text,
    clue_graph_snapshot       text,
    reading_age               integer
);

create index game_sessions_player_id_idx on game_sessions(player_id);

create table game_events (
    id              text primary key,
    session_id      text not null references game_sessions(id) on delete cascade,
    sequence        integer not null,
    event_type      text not null,
    actor           text not null,
    payload         text,
    narration       text not null,
    narration_parts text not null default '[]',
    model           text,
    created_at      text not null
);

create table app_settings (
    id       integer primary key check (id = 1),
    ai_name  text not null
);

insert into players (id, name, created_at, updated_at) values ('p1', 'Ada', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
pragma user_version = 6;
`;

// Saves start from a clean slate: nothing reads or converts a database from
// before it, so opening one is refused, telling the operator to delete it.
describe("a database from before the clean slate", () => {
  /** Built by the driver directly, as an older build left it: nothing of this build touches it. */
  function oldDatabase(name: string, sql: string): string {
    const file = path.join(tempDir, name, "game.db");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const raw = new (createRequire(import.meta.url)("better-sqlite3"))(file);
    raw.exec(sql);
    raw.close();
    return file;
  }

  it("is refused at open, naming its path and saying to delete it", () => {
    const file = oldDatabase("v6", SCHEMA_V6_SQL);

    let refusal: unknown;
    try {
      openDatabase({ path: file }).close();
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(DatabaseTooOldError);
    expect((refusal as Error).message).toContain("schema version 6");
    expect((refusal as Error).message).toContain(`Delete ${file} with its -wal and -shm files (\`npm run db:reset\` does)`);
  });

  it("is left exactly as it was", () => {
    const file = oldDatabase("v6-untouched", SCHEMA_V6_SQL);
    const before = fs.readFileSync(file);

    expect(() => openDatabase({ path: file })).toThrow(DatabaseTooOldError);

    expect(fs.readFileSync(file).equals(before)).toBe(true);
    expect(fs.existsSync(`${file}-wal`)).toBe(false);
  });

  it("refuses any older version the same way", () => {
    const file = oldDatabase("v2", "create table players (id text primary key); pragma user_version = 2;");

    expect(() => openDatabase({ path: file })).toThrow(DatabaseTooOldError);
  });
});

// The upgrade path, which no other test can reach: every suite builds its
// database from scratch, so `migrate()` only ever takes the version-0 branch.
// These cover the branch that runs against a database someone has been playing
// on — the only databases that ever take it.
describe("planMigrations", () => {
  const step = (to: number): Migration => ({ to, sql: `-- to ${to}` });

  it("plans nothing when the database is already at the target", () => {
    expect(planMigrations(3, 3, [step(2), step(3)])).toEqual([]);
  });

  it("plans every version in the gap, in ascending order", () => {
    // Declared out of order, and with a step that is already applied.
    const migrations = [step(4), step(2), step(3)];

    expect(planMigrations(1, 4, migrations)).toEqual([step(2), step(3), step(4)]);
  });

  it("ignores steps at or below the current version", () => {
    expect(planMigrations(2, 3, [step(1), step(2), step(3)])).toEqual([step(3)]);
  });

  it("refuses to cross a gap rather than stamping a version nothing produced", () => {
    // The mistake this guards: `schema.ts` and `SCHEMA_VERSION` moved to 3,
    // but only the step to 2 was written.
    expect(() => planMigrations(1, 3, [step(2)])).toThrow(/No migration to schema version 3/);
  });

  it("names the first missing version, not the last", () => {
    expect(() => planMigrations(1, 4, [step(4)])).toThrow(/version 2/);
  });

  it("refuses an empty chain when there is any gap at all", () => {
    expect(() => planMigrations(1, 2, [])).toThrow(/No migration to schema version 2/);
  });
});

/** The columns and indexes of every table, which is the shape a database has however it got there. */
function shapeOf(database: Db): unknown {
  const tables = database
    .prepare("select name from sqlite_master where type = 'table' order by name")
    .all()
    .map((row) => String(row.name));
  return tables.map((table) => ({
    table,
    columns: database.prepare(`pragma table_info(${table})`).all(),
    indexes: database.prepare(`pragma index_list(${table})`).all().map((index) => ({ name: index.name, unique: index.unique })),
  }));
}

/** A session table's column for the time left, where versions before 9 kept it, in place of the action count. */
const TIME_LEFT_COLUMN = `
  alter table game_sessions drop column action_count;
  alter table game_sessions add column time_remaining integer not null default 0;`;
const BEFORE_DISPLAY = "alter table players drop column display_preferences;";

/** A database as version 8 left it: the current one with the time left in place of the action count. */
function versionEight(dir: string): string {
  const file = path.join(tempDir, dir, "game.db");
  const earlier = openDatabase({ path: file });
  earlier.exec(`${BEFORE_DISPLAY} ${TIME_LEFT_COLUMN} pragma user_version = 8;`);
  earlier.close();
  return file;
}

describe("the step to schema version 8", () => {
  /** A database as version 7 left it: version 8 without the event's request id. */
  function versionSeven(): string {
    const file = path.join(tempDir, "v7", "game.db");
    const earlier = openDatabase({ path: file });
    earlier.exec(`${BEFORE_DISPLAY} alter table game_events drop column request_id; ${TIME_LEFT_COLUMN} pragma user_version = 7;`);
    earlier.close();
    return file;
  }

  it("adds the request id column to events already saved, leaving theirs null", () => {
    const file = versionSeven();
    const raw = new (createRequire(import.meta.url)("better-sqlite3"))(file);
    raw.exec(`
      insert into players (id, name, created_at, updated_at) values ('p1', 'Ada', 'now', 'now');
      insert into game_sessions (id, player_id, blueprint_id, mode, current_location_id, time_remaining, created_at, updated_at)
        values ('s1', 'p1', 'b', 'explore', 'loc', 5, 'now', 'now');
      insert into game_events (id, session_id, sequence, event_type, actor, narration, narration_parts, created_at)
        values ('e1', 's1', 1, 'start', 'system', 'Hello', '[{"text":"Hello"}]', 'now');`);
    raw.close();

    const upgraded = openDatabase({ path: file });
    try {
      expect(upgraded.prepare("pragma user_version").get()).toEqual({ user_version: SCHEMA_VERSION });
      expect(upgraded.prepare("select request_id from game_events where id = 'e1'").get()).toEqual({ request_id: null });
    } finally {
      upgraded.close();
    }
  });

  it("leaves an upgraded database the shape of a fresh one", () => {
    const upgraded = openDatabase({ path: versionSeven() });
    try {
      expect(shapeOf(upgraded)).toEqual(shapeOf(db));
    } finally {
      upgraded.close();
    }
  });
});

it("gives an existing profile the default display while preserving its age and saves", async () => {
  const file = path.join(tempDir, "v9.db");
  const earlier = openDatabase({ path: file });
  const player = createPlayerStore(earlier).create("Ada", 9);
  const sessions = createSessionStore(earlier, player.id);
  const gameId = await sessions.create(newSession(player.id));
  const session = await sessions.getById(gameId);
  earlier.exec(`${BEFORE_DISPLAY} pragma user_version = 9;`);
  earlier.close();

  const upgraded = openDatabase({ path: file });
  try {
    const profile = createProfileStore(upgraded, player.id);
    expect(shapeOf(upgraded)).toEqual(shapeOf(db));
    await expect(profile.getReadingAge()).resolves.toBe(9);
    await expect(profile.getDisplay()).resolves.toEqual(DEFAULT_PROFILE_DISPLAY);
    await expect(createSessionStore(upgraded, player.id).getById(gameId)).resolves.toEqual(session);
  } finally {
    upgraded.close();
  }
});

describe("the step to schema version 9", () => {
  it("gives each saved game the actions it has taken: its case's turns less those it had left", () => {
    const file = versionEight("v8");
    const raw = new (createRequire(import.meta.url)("better-sqlite3"))(file);
    raw.exec(`
      insert into players (id, name, created_at, updated_at) values ('p1', 'Ada', 'now', 'now');
      insert into game_sessions (id, player_id, blueprint_id, mode, current_location_id, time_remaining, created_at, updated_at, clue_graph_snapshot)
        values ('played', 'p1', 'b', 'explore', 'loc', 3, 'now', 'now', '{"metadata":{"time_budget":12}}'),
               ('no-snapshot', 'p1', 'b', 'accuse', 'loc', 4, 'now', 'now', null);`);
    raw.close();

    const upgraded = openDatabase({ path: file });
    try {
      expect(upgraded.prepare("pragma user_version").get()).toEqual({ user_version: SCHEMA_VERSION });
      expect(upgraded.prepare("select id, mode, action_count from game_sessions order by id").all()).toEqual([
        { id: "no-snapshot", mode: "accuse", action_count: 0 },
        { id: "played", mode: "explore", action_count: 9 },
      ]);
    } finally {
      upgraded.close();
    }
  });

  it("leaves an upgraded database the shape of a fresh one", () => {
    const upgraded = openDatabase({ path: versionEight("v8-shape") });
    try {
      expect(shapeOf(upgraded)).toEqual(shapeOf(db));
    } finally {
      upgraded.close();
    }
  });
});

describe("event request ids", () => {
  it("are stored from the turn's save, and read as null for an event with none", async () => {
    const player = createPlayerStore(db).create("Ada", 8);
    const sessions = createSessionStore(db, player.id);
    const gameId = await sessions.create(newSession(player.id));
    const { session_id, sequence, ...event } = newEvent(gameId, 1);
    expect([session_id, sequence]).toEqual([gameId, 1]);

    await sessions.saveTurn({ game_id: gameId, expected_sequence: 1, request_id: "req-1", events: [event, event] });
    await sessions.saveTurn({ game_id: gameId, expected_sequence: 3, events: [event] });

    expect(
      db.prepare("select sequence, request_id from game_events where session_id = ? order by sequence").all(gameId),
    ).toEqual([
      { sequence: 1, request_id: "req-1" },
      { sequence: 2, request_id: "req-1" },
      { sequence: 3, request_id: null },
    ]);
  });
});

describe("player store", () => {
  it("creates, finds and lists profiles", () => {
    const players = createPlayerStore(db);
    const ada = players.create("Ada", 8);

    expect(players.getById(ada.id)).toEqual(ada);
    expect(players.getByName("Ada")).toEqual(ada);
    expect(players.getById("nobody")).toBeNull();
    expect(players.getByName("Nobody")).toBeNull();

    players.create("Grace", 8);
    expect(players.list().map((p) => p.name)).toEqual(["Ada", "Grace"]);
  });

  it("lists in insertion order when profiles share a timestamp", () => {
    // `created_at` has millisecond resolution, so profiles created in quick
    // succession really do collide — and the id is a random UUID, so without a
    // stable tiebreak the order of that collision is arbitrary. Forced here
    // rather than raced, so the assertion means the same thing every run.
    const players = createPlayerStore(db);
    const names = ["Ada", "Grace", "Barbara", "Katherine"];
    for (const name of names) players.create(name, 8);

    db.prepare("update players set created_at = ?").run("2026-06-01T10:00:00.000Z");

    expect(players.list().map((p) => p.name)).toEqual(names);
  });

  it("rejects a duplicate name but ensures idempotently", () => {
    const players = createPlayerStore(db);
    const ada = players.create("Ada", 8);

    expect(() => players.create("Ada", 8)).toThrow();
    expect(players.ensure("Ada", 8)).toEqual(ada);
    expect(players.ensure("  Ada  ", 8)).toEqual(ada);
    expect(players.list()).toHaveLength(1);
  });

  it("rejects an empty name", () => {
    expect(() => createPlayerStore(db).create("   ", 8)).toThrow(/must not be empty/);
  });

  it("creates a profile only with a reading age the narrator can write for", () => {
    const players = createPlayerStore(db);

    expect(() => players.create("Ada", 5)).toThrow();
    expect(() => players.create("Ada", 12)).toThrow();
    expect(() => players.create("Ada", 7.5)).toThrow();
    expect(() => players.ensure("Ada", 12)).toThrow();
    expect(players.list()).toEqual([]);
    expect(createProfileStore(db, players.create("Ada", 11).id).getReadingAge()).resolves.toBe(11);
  });
});

describe("profile store", () => {
  it("sets and reads the profile's reading age, touching no other profile", async () => {
    const players = createPlayerStore(db);
    const ada = createProfileStore(db, players.create("Ada", 8).id);
    const grace = createProfileStore(db, players.create("Grace", 8).id);

    expect(await ada.getReadingAge()).toBe(8);
    await ada.setReadingAge(9);
    expect(await ada.getReadingAge()).toBe(9);
    expect(await grace.getReadingAge()).toBe(8);
  });

  it("reads null for a profile from before the age was required, and refuses to clear one", async () => {
    const player = createPlayerStore(db).create("Ada", 8);
    const ada = createProfileStore(db, player.id);
    db.prepare("update players set reading_age = null where id = ?").run(player.id);

    expect(await ada.getReadingAge()).toBeNull();
    await ada.setReadingAge(7);
    expect(await ada.getReadingAge()).toBe(7);
    await expect(ada.setReadingAge(null as unknown as number)).rejects.toThrow();
    expect(await ada.getReadingAge()).toBe(7);
  });

  it("refuses an age the narrator cannot write for, and a profile that does not exist", async () => {
    const ada = createProfileStore(db, createPlayerStore(db).create("Ada", 8).id);

    await expect(ada.setReadingAge(12)).rejects.toThrow();
    await expect(ada.setReadingAge(5)).rejects.toThrow();
    await expect(ada.setReadingAge(7.5)).rejects.toThrow();
    expect(await ada.getReadingAge()).toBe(8);
    await expect(createProfileStore(db, "nobody").setReadingAge(8)).rejects.toThrow(/does not exist/);
  });
});

describe("session store", () => {
  it("writes no age for a game: the age is the profile's", async () => {
    const player = createPlayerStore(db).create("Ada", 8);
    const sessions = createSessionStore(db, player.id);
    const gameId = await sessions.create(newSession(player.id));

    expect(db.prepare("select reading_age from game_sessions where id = ?").get(gameId)).toEqual({ reading_age: null });
    expect(await sessions.getById(gameId)).not.toHaveProperty("reading_age");
  });

  it("round-trips a session, including the JSON-encoded clue array", async () => {
    const player = createPlayerStore(db).create("Ada", 8);
    const sessions = createSessionStore(db, player.id);

    const gameId = await sessions.create(newSession(player.id));
    const created = await sessions.getById(gameId);

    expect(created).toMatchObject({
      id: gameId,
      player_id: player.id,
      blueprint_id: "blueprint-1",
      ai_profile_id: "default",
      mode: "explore",
      current_location_id: "loc_hall",
      current_talk_character_id: null,
      action_count: 20,
      discovered_clues: [],
      outcome: null,
    });
    expect(Date.parse(created!.created_at)).not.toBeNaN();

    await sessions.update(gameId, {
      mode: "talk",
      current_talk_character_id: "char_mara",
      discovered_clues: ["clue_a", "clue_b"],
      action_count: 18,
      updated_at: "2026-06-01T10:00:00.000Z",
    });

    expect(await sessions.getById(gameId)).toMatchObject({
      mode: "talk",
      current_talk_character_id: "char_mara",
      discovered_clues: ["clue_a", "clue_b"],
      action_count: 18,
      updated_at: "2026-06-01T10:00:00.000Z",
      // untouched by the patch
      current_location_id: "loc_hall",
    });

    await sessions.update(gameId, { current_talk_character_id: null, outcome: "win" });
    expect(await sessions.getById(gameId)).toMatchObject({
      current_talk_character_id: null,
      outcome: "win",
    });
  });

  it("ignores an empty patch", async () => {
    const player = createPlayerStore(db).create("Ada", 8);
    const sessions = createSessionStore(db, player.id);
    const gameId = await sessions.create(newSession(player.id));

    await expect(sessions.update(gameId, {})).resolves.toBeUndefined();
    expect(await sessions.getById(gameId)).toMatchObject({ mode: "explore" });
  });

  it("lists only the player's own sessions", async () => {
    const players = createPlayerStore(db);
    const ada = players.create("Ada", 8);
    const grace = players.create("Grace", 8);

    const adaSessions = createSessionStore(db, ada.id);
    const graceSessions = createSessionStore(db, grace.id);

    const adaGame = await adaSessions.create(newSession(ada.id));
    await graceSessions.create(newSession(grace.id));

    expect((await adaSessions.listForPlayer()).map((s) => s.id)).toEqual([adaGame]);
    expect(await graceSessions.listForPlayer()).toHaveLength(1);
    expect((await graceSessions.listForPlayer())[0].id).not.toBe(adaGame);
  });

  it("hides another player's session and refuses to write to it", async () => {
    const players = createPlayerStore(db);
    const ada = players.create("Ada", 8);
    const grace = players.create("Grace", 8);

    const adaSessions = createSessionStore(db, ada.id);
    const graceSessions = createSessionStore(db, grace.id);
    const adaGame = await adaSessions.create(newSession(ada.id));

    expect(await graceSessions.getById(adaGame)).toBeNull();

    // A no-op: no error, no change.
    await graceSessions.update(adaGame, { mode: "ended", outcome: "lose" });
    expect(await adaSessions.getById(adaGame)).toMatchObject({
      mode: "explore",
      outcome: null,
    });

    await expect(graceSessions.create(newSession(ada.id))).rejects.toThrow(
      /another player/,
    );
  });
});

describe("event store", () => {
  it("allocates sequences and rebuilds history in order", async () => {
    const player = createPlayerStore(db).create("Ada", 8);
    const sessions = createSessionStore(db, player.id);
    const events = createEventStore(db, player.id);
    const gameId = await sessions.create(newSession(player.id));

    expect(await events.nextSequence(gameId)).toBe(1);

    await events.insert(newEvent(gameId, 1));
    expect(await events.nextSequence(gameId)).toBe(2);

    await events.insert({ ...newEvent(gameId, 2), payload: null, model: null });

    const history = await events.listBySession(gameId);
    expect(history.map((e) => e.sequence)).toEqual([1, 2]);
    expect(history[0]).toMatchObject({
      event_type: "move",
      actor: "narrator",
      narration: "You step into the garden.",
      payload: { location_id: "loc_garden" },
      model: "mock/runtime-default",
    });
    expect(history[0].narration_parts).toEqual([
      {
        text: "You step into the garden.",
        speaker: { kind: "narrator", key: "narrator", label: "Narrator" },
      },
    ]);
    expect(history[1]).toMatchObject({ payload: null, model: null });
  });

  it("rejects a duplicate sequence for the same session", async () => {
    const player = createPlayerStore(db).create("Ada", 8);
    const sessions = createSessionStore(db, player.id);
    const events = createEventStore(db, player.id);
    const gameId = await sessions.create(newSession(player.id));

    await events.insert(newEvent(gameId, 1));
    await expect(events.insert(newEvent(gameId, 1))).rejects.toThrow();
  });

  it("rejects an event with no narration parts", async () => {
    const player = createPlayerStore(db).create("Ada", 8);
    const sessions = createSessionStore(db, player.id);
    const events = createEventStore(db, player.id);
    const gameId = await sessions.create(newSession(player.id));

    await expect(
      events.insert({ ...newEvent(gameId, 1), narration_parts: [] }),
    ).rejects.toThrow();
  });

  it("scopes every operation to the owning player", async () => {
    const players = createPlayerStore(db);
    const ada = players.create("Ada", 8);
    const grace = players.create("Grace", 8);

    const adaSessions = createSessionStore(db, ada.id);
    const adaEvents = createEventStore(db, ada.id);
    const graceEvents = createEventStore(db, grace.id);

    const gameId = await adaSessions.create(newSession(ada.id));
    await adaEvents.insert(newEvent(gameId, 1));

    expect(await graceEvents.listBySession(gameId)).toEqual([]);
    expect(await graceEvents.nextSequence(gameId)).toBe(1);
    await expect(graceEvents.insert(newEvent(gameId, 2))).rejects.toThrow(
      /not available to this player/,
    );
  });

  it("deletes a session's events with the session", async () => {
    const player = createPlayerStore(db).create("Ada", 8);
    const sessions = createSessionStore(db, player.id);
    const events = createEventStore(db, player.id);
    const gameId = await sessions.create(newSession(player.id));
    await events.insert(newEvent(gameId, 1));

    db.prepare("delete from game_sessions where id = ?").run(gameId);

    expect(
      db.prepare("select count(*) as total from game_events").get(),
    ).toEqual({ total: 0 });
  });
});
