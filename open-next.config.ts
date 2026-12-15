import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// Every Workbench page is per-person and uncached, so no incremental cache is configured.
export default defineCloudflareConfig({});
