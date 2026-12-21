import { z } from "zod";
import type {
  BomResponse,
  LastPosResponse,
  SourceSupplier,
  DataSourceId,
  DataSourcesResponse,
  DataSourceStatus,
  PartsResponse,
  PoHistoryResponse,
} from "@/shared/dataSources";
import { demoBom, demoParts, demoPoHistory, demoSuppliers } from "./demoCatalog";
import { AppError } from "./errors";

const settings = {
  parts: { key: "PARTS_SOURCE", label: "Parts list" },
  bom: { key: "BOM_SOURCE", label: "ERP BOMs" },
  poHistory: { key: "PO_HISTORY_SOURCE", label: "PO history" },
  suppliers: { key: "SUPPLIERS_SOURCE", label: "ERP suppliers" },
} satisfies Record<DataSourceId, { key: string; label: string }>;

function sourceUrl(value: string, key: string) {
  const invalid = new AppError(key + ' must be "demo", "off", or an HTTPS endpoint URL.', 500);
  if (!/^https?:\/\/[^/\\\s]/i.test(value) || !URL.canParse(value)) throw invalid;
  const url = new URL(value);
  const local =
    process.env.NODE_ENV !== "production" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  if ((url.protocol !== "https:" && !local) || url.username || url.password || url.hash)
    throw invalid;
  return url;
}

// Keep the public status separate from the endpoint. Read credentials only at fetch time.
function configure(id: DataSourceId): { source: DataSourceStatus; url?: URL } {
  const { key, label: fallback } = settings[id];
  const label = process.env[key + "_LABEL"]?.trim().slice(0, 60).trimEnd() || fallback;
  const value = (process.env[key] ?? "demo").trim();
  if (value === "demo" || value === "off") return { source: { id, label, mode: value } };
  return { source: { id, label, mode: "connected" }, url: sourceUrl(value, key) };
}

export function dataSources(): DataSourcesResponse {
  return {
    sources: (Object.keys(settings) as DataSourceId[]).map((id) => configure(id).source),
  };
}

const text = (max: number) => z.string().trim().max(max);
const partNumber = text(120).min(1);
const revision = text(10);
const decimal = text(40).regex(/^\d+(?:\.\d+)?$/);
const partFields = {
  partNumber,
  revision,
  description: text(1000),
};
const clauses = z.array(text(100).min(1)).max(100);
const partDetails = {
  makeBuy: z.enum(["MAKE", "BUY"]).optional(),
  commodityCode: text(100).optional(),
  manufacturer: text(200).optional(),
  manufacturerPartNumber: text(200).optional(),
  qualityClauses: clauses.optional(),
};
const matches = z.array(z.strictObject({ ...partFields, ...partDetails })).max(25);
const bomLine = z.strictObject({
  ...partFields,
  ...partDetails,
  parentPartNumber: partNumber.nullable(),
  quantityPer: decimal,
  makeBuy: z.enum(["MAKE", "BUY"]),
});
const structure = z
  .strictObject({
    ...partFields,
    lines: z.array(bomLine).min(1).max(2000),
  })
  .refine((bom) => {
    const roots = bom.lines.filter((line) => line.parentPartNumber === null);
    return (
      roots.length === 1 &&
      roots[0].partNumber === bom.partNumber &&
      roots[0].revision === bom.revision
    );
  })
  .nullable();
const poFields = z.strictObject({
  poNumber: text(120).min(1),
  poLine: text(40).min(1),
  poDate: text(10).pipe(z.iso.date()),
  supplier: text(200).min(1),
  quantity: decimal,
  unitPrice: decimal,
  currency: text(3).regex(/^[A-Za-z]{3}$/),
  quoteFileUrl: text(2048)
    .regex(/^https:\/\/[^/\\\s]/i)
    .pipe(z.url({ protocol: /^https$/ }))
    .nullable(),
  quoteReference: text(500),
});
const prices = z.array(poFields).max(50);
const partPos = z.array(poFields.extend({ partNumber })).max(1000);
const suppliers = z
  .array(
    z.strictObject({
      supplierId: text(100).min(1),
      name: text(200).min(1),
      businessSize: z.enum(["SMALL", "OTHER_THAN_SMALL", "UNKNOWN"]),
      socioeconomic: z.array(text(40)).max(20),
      status: z.enum(["OK", "HOLD"]),
      holdReason: text(500).default(""),
      commodityCodes: z.array(text(100).min(1)).max(100).optional(),
      email: z.email().max(254).optional(),
    }),
  )
  .max(5000);

async function readSource<T>(
  source: DataSourceStatus,
  url: URL,
  query: Record<string, string>,
  schema: z.ZodType<T>,
): Promise<T> {
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  const token = process.env[settings[source.id].key + "_TOKEN"]?.trim();
  try {
    const result = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!result.ok) throw new Error();
    const data = schema.parse(await result.json());
    // Fail closed if a source echoed its authorization credential in a result field.
    if (token && JSON.stringify(data).includes(token)) throw new Error();
    return data;
  } catch {
    // Upstream bodies, validation errors and fetch diagnostics can contain private details.
    throw new AppError(
      "The " + source.label + " didn't answer. Try again or enter the part by hand.",
      502,
    );
  }
}

const partsQuery = z.object({
  q: text(120).default(""),
  limit: z.coerce
    .number()
    .int()
    .positive()
    .default(12)
    .transform((n) => Math.min(n, 25)),
});
const bomQuery = z.object({ part: partNumber, revision: revision.optional() });

export async function searchParts(params: URLSearchParams): Promise<PartsResponse> {
  const { q, limit } = partsQuery.parse(Object.fromEntries(params));
  const { source, url } = configure("parts");
  if (source.mode === "off") return { source, parts: [] };
  const parts = url
    ? (await readSource(source, url, { q, limit: String(limit) }, matches)).slice(0, limit)
    : demoParts(q, limit);
  return { source, parts };
}

export async function getBom(params: URLSearchParams): Promise<BomResponse> {
  const { part, revision } = bomQuery.parse(Object.fromEntries(params));
  const { source, url } = configure("bom");
  if (source.mode === "off") return { source, bom: null };
  if (!url) return { source, bom: demoBom(part, revision) };
  // Never substitute a different assembly or a newer revision for the one requested.
  const requested = structure.refine(
    (bom) =>
      !bom ||
      (bom.partNumber.toUpperCase() === part.toUpperCase() &&
        (!revision || bom.revision.toUpperCase() === revision.toUpperCase())),
  );
  const bom = await readSource(source, url, revision ? { part, revision } : { part }, requested);
  return { source, bom };
}

export async function poHistory(params: URLSearchParams): Promise<PoHistoryResponse> {
  const part = partNumber.parse(params.get("part"));
  const { source, url } = configure("poHistory");
  if (source.mode === "off") return { source, prices: [] };
  const rows = url ? await readSource(source, url, { part }, prices) : demoPoHistory(part);
  return { source, prices: rows.sort((a, b) => b.poDate.localeCompare(a.poDate)) };
}

/** The latest POs for up to 100 parts at once: who to ask, the last PO and make/buy advice. */
export async function lastPos(params: URLSearchParams): Promise<LastPosResponse> {
  const parts = [
    ...new Set(
      (params.get("parts") ?? "")
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean),
    ),
  ].map((part) => partNumber.parse(part));
  if (parts.length > 100) throw new AppError("Ask for at most 100 parts at a time.");
  const { source, url } = configure("poHistory");
  if (source.mode === "off" || !parts.length) return { source, pos: [] };
  const rows = url
    ? await readSource(source, url, { parts: parts.join(",") }, partPos)
    : parts.flatMap((part) => demoPoHistory(part).map((po) => ({ ...po, partNumber: part })));
  return { source, pos: rows.sort((a, b) => b.poDate.localeCompare(a.poDate)) };
}

/** Every supplier's size, status and hold, as the ERP has them. */
export async function erpSuppliers(): Promise<{
  source: DataSourceStatus;
  suppliers: SourceSupplier[];
}> {
  const { source, url } = configure("suppliers");
  if (source.mode === "off") return { source, suppliers: [] };
  return {
    source,
    suppliers: url ? await readSource(source, url, {}, suppliers) : demoSuppliers(),
  };
}
