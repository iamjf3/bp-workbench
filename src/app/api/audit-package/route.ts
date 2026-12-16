import { z } from "zod";
import { requireUser } from "@/server/auth";
import { auditSnapshot } from "@/server/auditSnapshot";
import { errorResponse, jsonBody, response, sameOrigin } from "@/server/http";
export const runtime = "nodejs";
/** One proposal's records for its audit package. The package itself is built in the browser. */
export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const user = await requireUser();
    const body = z
      .object({ proposalId: z.string().min(1).max(100), purpose: z.enum(["check", "package"]) })
      .strict()
      .parse(await jsonBody(request, 4));
    return response(await auditSnapshot(user, body.proposalId, body.purpose));
  } catch (error) {
    return errorResponse(error);
  }
}
