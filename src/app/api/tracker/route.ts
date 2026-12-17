import { api } from "@/server/api";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const GET = api.trackerState;
export const POST = api.trackerSave;
