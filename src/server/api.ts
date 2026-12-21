import { z } from "zod";
import { performAction } from "./actions";
import { auditSnapshot } from "./auditSnapshot";
import {
  choosablePeople,
  choosePerson,
  identityMode,
  logout,
  publicUser,
  requireUser,
  sessionUser,
} from "./auth";
import { dataSources, getBom, lastPos, poHistory, searchParts } from "./dataSources";
import { errorResponse, jsonBody, response, sameOrigin } from "./http";
import { saveTracker } from "./tracker/ops";
import { saveSchema } from "./tracker/schema";
import { changeToken, trackerState } from "./tracker/state";
import { workspace } from "./workspace";
import type { TrackerOp } from "@/tracker/bridge/protocol";

/**
 * Every API endpoint, as plain `Request → Response` functions. The Next.js route files under
 * src/app/api call these, and so does the Cloudflare Worker (src/worker.ts) without Next.js.
 */
type Handler = (request: Request) => Promise<Response>;
const handle =
  (run: Handler): Handler =>
  async (request) => {
    try {
      return await run(request);
    } catch (error) {
      return errorResponse(error);
    }
  };

export const api = {
  /** The team list to choose from ("choose" mode). With single sign-on it reports that instead. */
  people: handle(async () =>
    identityMode() === "header"
      ? response({ mode: "header", people: [] })
      : response({ mode: "choose", people: await choosablePeople() }),
  ),
  session: handle(async (request) => {
    const user = await sessionUser(request);
    return response({ mode: identityMode(), user: user ? publicUser(user) : null });
  }),
  /** "choose" mode: start working as the person picked from the team list. */
  login: handle(async (request) => {
    sameOrigin(request);
    const input = z
      .object({ userId: z.string().trim().min(1).max(64) })
      .strict()
      .parse(await jsonBody(request));
    const { user, cookie } = await choosePerson(input.userId);
    return response({ ok: true, user, message: `Working as ${user.name}.` }, 200, {
      "Set-Cookie": cookie,
    });
  }),
  logout: handle(async (request) => {
    sameOrigin(request);
    const cookie = await logout(request);
    return response({ ok: true, message: "Choose who you are." }, 200, { "Set-Cookie": cookie });
  }),
  workspace: handle(async (request) => response(await workspace(await requireUser(request)))),
  dataSources: handle(async (request) => {
    await requireUser(request);
    return response(dataSources());
  }),
  dataParts: handle(async (request) => {
    await requireUser(request);
    return response(await searchParts(new URL(request.url).searchParams));
  }),
  dataBom: handle(async (request) => {
    await requireUser(request);
    return response(await getBom(new URL(request.url).searchParams));
  }),
  dataPoHistory: handle(async (request) => {
    await requireUser(request);
    return response(await poHistory(new URL(request.url).searchParams));
  }),
  dataLastPos: handle(async (request) => {
    await requireUser(request);
    return response(await lastPos(new URL(request.url).searchParams));
  }),
  /**
   * A small marker that changes whenever anyone saves anything. Open pages ask for it now and
   * then and reload the workspace only when it moved, so everyone sees the same data.
   */
  changes: handle(async (request) => {
    await requireUser(request);
    return response({ changes: await changeToken() });
  }),
  actions: handle(async (request) => {
    sameOrigin(request);
    const user = await requireUser(request);
    const body = z
      .object({ action: z.string().min(1).max(80), payload: z.unknown() })
      .strict()
      .parse(await jsonBody(request));
    return response(await performAction(user, body.action, body.payload));
  }),
  /** One proposal's records for its audit package. The package itself is built in the browser. */
  auditPackage: handle(async (request) => {
    sameOrigin(request);
    const user = await requireUser(request);
    const body = z
      .object({ proposalId: z.string().min(1).max(100), purpose: z.enum(["check", "package"]) })
      .strict()
      .parse(await jsonBody(request, 4));
    return response(await auditSnapshot(user, body.proposalId, body.purpose));
  }),
  /** The whole tracker, or only the token when nothing changed since `since`. */
  trackerState: handle(async (request) => {
    const user = await requireUser(request);
    const since = new URL(request.url).searchParams.get("since");
    if (since) {
      const token = await changeToken();
      if (token === since) return response({ token });
    }
    return response(await trackerState(user));
  }),
  trackerSave: handle(async (request) => {
    sameOrigin(request);
    const user = await requireUser(request);
    // A card carries its notes and history, so this allows more than a form does.
    const { ops } = saveSchema.parse(await jsonBody(request, 2048));
    return response({ results: await saveTracker(user, ops as TrackerOp[]) });
  }),
} satisfies Record<string, Handler>;

const routes: Record<string, Handler> = {
  "GET /api/auth/people": api.people,
  "GET /api/auth/session": api.session,
  "POST /api/auth/login": api.login,
  "POST /api/auth/logout": api.logout,
  "GET /api/workspace": api.workspace,
  "GET /api/data/sources": api.dataSources,
  "GET /api/data/parts": api.dataParts,
  "GET /api/data/bom": api.dataBom,
  "GET /api/data/po-history": api.dataPoHistory,
  "GET /api/data/last-pos": api.dataLastPos,
  "GET /api/changes": api.changes,
  "POST /api/actions": api.actions,
  "POST /api/audit-package": api.auditPackage,
  "GET /api/tracker": api.trackerState,
  "POST /api/tracker": api.trackerSave,
};

/** Routes a request to its endpoint; 404 or 405 when there is none. */
export function handleApi(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname.replace(/\/+$/, "");
  const route = routes[`${request.method} ${path}`];
  if (route) return route(request);
  const known = Object.keys(routes).some((key) => key.endsWith(` ${path}`));
  return Promise.resolve(
    response(
      { ok: false, message: known ? "Method not allowed." : "Not found." },
      known ? 405 : 404,
    ),
  );
}
