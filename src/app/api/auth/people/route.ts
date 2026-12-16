import { choosablePeople, identityMode } from "@/server/auth";
import { errorResponse, response } from "@/server/http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** The team list to choose from ("choose" mode). With single sign-on it reports that instead. */
export async function GET() {
  try {
    if (identityMode() === "header") return response({ mode: "header", people: [] });
    return response({ mode: "choose", people: await choosablePeople() });
  } catch (error) {
    return errorResponse(error);
  }
}
