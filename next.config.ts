import type { NextConfig } from "next";
import path from "node:path";

// For Cloudflare, scripts/cloudflare.mjs exports the pages as plain files from a copy of the app
// without its API routes and middleware; src/worker.ts and a generated _headers file take their
// place.
const staticExport = process.env.WORKBENCH_STATIC_EXPORT === "1";

/** Browser policy for every page. scripts/cloudflare.mjs sends the same list from Cloudflare. */
export const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
];

const nextConfig: NextConfig = staticExport
  ? {
      output: "export",
      images: { unoptimized: true },
      poweredByHeader: false,
      reactStrictMode: true,
      outputFileTracingRoot: path.resolve(process.cwd()),
    }
  : {
      poweredByHeader: false,
      reactStrictMode: true,
      // This directory is an independent application even while staged in a larger
      // checkout. Never trace parent files into a distributed server bundle.
      outputFileTracingRoot: path.resolve(process.cwd()),
      serverExternalPackages: ["@prisma/client", ".prisma/client"],
      async headers() {
        return [{ source: "/:path*", headers: securityHeaders }];
      },
    };

export default nextConfig;
