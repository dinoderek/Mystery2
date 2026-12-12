// `ProfileStore` over SQLite: the playing profile's own settings.
//
// `players.ts` is app-global, because the picker lists every profile. This
// store is not: every statement is scoped to one player, like `sessions.ts`,
// so a handler can change only the profile it runs as.

import type { ProfileStore } from "../context.ts";
import {
  DEFAULT_PROFILE_DISPLAY,
  ProfileDisplaySchema,
  type ProfileDisplay,
} from "../../../shared/src/mystery-api-contracts.ts";
import { ReadingAgeSchema } from "../../../shared/src/reading-age.ts";
import type { Db } from "./client.ts";

function readDisplay(row: Record<string, unknown> | undefined): ProfileDisplay | null {
  if (!row) return null;
  if (typeof row.display_preferences !== "string") throw new Error("Invalid stored display preferences");
  const saved = ProfileDisplaySchema.partial().parse(JSON.parse(row.display_preferences));
  return { ...DEFAULT_PROFILE_DISPLAY, ...saved };
}

export function createProfileStore(db: Db, playerId: string): ProfileStore {
  return {
    async getReadingAge() {
      const row = db.prepare("select reading_age from players where id = ?").get(playerId);
      return typeof row?.reading_age === "number" ? row.reading_age : null;
    },

    async setReadingAge(age) {
      const result = db
        .prepare("update players set reading_age = ?, updated_at = ? where id = ?")
        .run(ReadingAgeSchema.parse(age), new Date().toISOString(), playerId);
      if (result.changes === 0) throw new Error(`Profile ${playerId} does not exist`);
    },

    async getDisplay() {
      return readDisplay(db.prepare("select display_preferences from players where id = ?").get(playerId));
    },

    async updateDisplay(update) {
      // Patch atomically so a divider drag and a typography change can save independently.
      return readDisplay(db.prepare(`
        update players set display_preferences = json_patch(display_preferences, ?), updated_at = ?
        where id = ? returning display_preferences
      `).get(JSON.stringify(update), new Date().toISOString(), playerId));
    },
  };
}
