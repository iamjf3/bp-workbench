import { z } from "zod";
import { choosePerson } from "@/server/auth";
import { errorResponse, jsonBody, response, sameOrigin } from "@/server/http";
export const runtime = "nodejs";
/** "choose" mode: start working as the person picked from the team list. */
export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const input = z
      .object({ userId: z.string().trim().min(1).max(64) })
      .strict()
      .parse(await jsonBody(request));
    const user = await choosePerson(input.userId);
    return response({ ok: true, user, message: `Working as ${user.name}.` });
  } catch (error) {
    return errorResponse(error);
  }
}
