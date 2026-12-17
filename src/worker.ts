import { handleApi } from "./server/api";
import { withRequestDatabase } from "./server/db";

/**
 * The Cloudflare Worker. Pages are plain files served by Cloudflare without running any code
 * (see scripts/cloudflare.mjs), so this runs only for /api/ requests. It calls the same endpoint
 * functions as the Next.js server, with a database client of its own per request.
 */
type Env = {
  HYPERDRIVE: { connectionString: string };
  ASSETS: { fetch: (request: Request) => Promise<Response> };
};
type Context = { waitUntil: (work: Promise<unknown>) => void };

const worker = {
  async fetch(request: Request, env: Env, ctx: Context): Promise<Response> {
    if (!new URL(request.url).pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    return withRequestDatabase(
      env.HYPERDRIVE.connectionString,
      () => handleApi(request),
      (work) => ctx.waitUntil(work),
    );
  },
};

export default worker;
