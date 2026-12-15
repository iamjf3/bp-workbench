import { requireUser } from "@/server/auth";
import { db } from "@/server/db";
import { errorResponse, jsonBody, response, sameOrigin } from "@/server/http";
import { saveTracker } from "@/server/tracker/ops";
import { saveSchema } from "@/server/tracker/schema";
import { changeToken, trackerState } from "@/server/tracker/state";
import type { TrackerOp } from "@/tracker/bridge/protocol";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The whole tracker, or only the token when nothing changed since `since`. */
export async function GET(request: Request) {
  try {
    const user = await requireUser();
    const since = new URL(request.url).searchParams.get("since");
    if (since) {
      const token = await changeToken(db);
      if (token === since) return response({ token });
    }
    return response(await trackerState(user));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const user = await requireUser();
    // A card carries its notes and history, so this allows more than a form does.
    const { ops } = saveSchema.parse(await jsonBody(request, 2048));
    return response({ results: await saveTracker(user, ops as TrackerOp[]) });
  } catch (error) {
    return errorResponse(error);
  }
}
