import { ProfileDisplayUpdateSchema } from "../../../shared/src/mystery-api-contracts.ts";
import type { EngineContext } from "../context.ts";
import { internalError, notFound } from "../errors.ts";
import { createRequestLogger } from "../logging.ts";
import { readJsonRequest } from "../request.ts";

export async function handle(req: Request, ctx: EngineContext): Promise<Response> {
  const logger = createRequestLogger(req, "profile-display");
  try {
    if (req.method === "POST") {
      const read = await readJsonRequest(req, ProfileDisplayUpdateSchema, logger);
      if (!read.ok) return read.response;
      const display = await ctx.profile.updateDisplay(read.data);
      if (!display) return notFound("Profile not found");
      logger.log("profile.display_updated", { fields: Object.keys(read.data) });
      return Response.json(display);
    }

    const display = await ctx.profile.getDisplay();
    return display ? Response.json(display) : notFound("Profile not found");
  } catch (err) {
    logger.logError("request.unhandled_error", {
      error: err instanceof Error ? err.message : String(err),
    });
    return internalError("Internal Server Error");
  }
}
