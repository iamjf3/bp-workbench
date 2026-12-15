import { requireUser } from "@/server/auth";
import { db } from "@/server/db";
import { errorResponse, response } from "@/server/http";
import { changeToken } from "@/server/tracker/state";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * A small marker that changes whenever anyone saves anything. Open pages ask for it every few
 * seconds and reload the workspace only when it moved, so everyone sees the same data.
 */
export async function GET() {
  try {
    await requireUser();
    return response({ changes: await changeToken(db) });
  } catch (error) {
    return errorResponse(error);
  }
}
