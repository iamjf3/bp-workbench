import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleApi } from "@/server/api";
import { dataSources, getBom, poHistory, searchParts } from "@/server/dataSources";
import { AppError } from "@/server/errors";
import type { PartMatch, PoPrice, SourceBom } from "@/shared/dataSources";

const requireUser = vi.hoisted(() => vi.fn());
vi.mock("@/server/auth", () => ({ requireUser }));

const fetchSource = vi.fn<typeof fetch>();
const keys = ["PARTS_SOURCE", "BOM_SOURCE", "PO_HISTORY_SOURCE", "SUPPLIERS_SOURCE"];
const endpoint = "https://example.test/lookup";
const token = "synthetic-test-token";
const params = (query: string) => new URLSearchParams(query);
const request = (path: string) => handleApi(new Request("https://workbench.test/api/data/" + path));
const part: PartMatch = {
  partNumber: "DEMO-A4100",
  revision: "A",
  description: "Sensor housing assembly",
};
const bom: SourceBom = {
  ...part,
  lines: [{ ...part, parentPartNumber: null, makeBuy: "MAKE", quantityPer: "1" }],
};
const po: PoPrice = {
  poNumber: "DEMO-PO-123",
  poLine: "1",
  poDate: "2026-01-01",
  supplier: "Demo Parts",
  quantity: "12",
  unitPrice: "4.25",
  currency: "USD",
  quoteFileUrl: "https://example.test/quotes/123",
  quoteReference: "DQ-123",
};

beforeEach(() => {
  for (const key of keys) {
    vi.stubEnv(key, undefined);
    vi.stubEnv(key + "_LABEL", undefined);
    vi.stubEnv(key + "_TOKEN", undefined);
  }
  vi.stubGlobal("fetch", fetchSource.mockReset());
  requireUser.mockReset().mockResolvedValue({ id: "sample" });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("data source settings and routes", () => {
  it("reads settings on each request and returns only public status in display order", async () => {
    expect(dataSources().sources).toEqual([
      { id: "parts", label: "Parts list", mode: "demo" },
      { id: "bom", label: "ERP BOMs", mode: "demo" },
      { id: "poHistory", label: "PO history", mode: "demo" },
      { id: "suppliers", label: "ERP suppliers", mode: "demo" },
    ]);
    vi.stubEnv("PARTS_SOURCE_LABEL", "  Catalog  ");
    vi.stubEnv("BOM_SOURCE_LABEL", "    ");
    vi.stubEnv("PO_HISTORY_SOURCE_LABEL", "x".repeat(61));
    vi.stubEnv("BOM_SOURCE", "off");
    vi.stubEnv("PARTS_SOURCE", endpoint);
    for (const key of keys) vi.stubEnv(key + "_TOKEN", token);
    expect(await (await request("sources")).json()).toEqual({
      sources: [
        { id: "parts", label: "Catalog", mode: "connected" },
        { id: "bom", label: "ERP BOMs", mode: "off" },
        { id: "poHistory", label: "x".repeat(60), mode: "demo" },
        { id: "suppliers", label: "ERP suppliers", mode: "demo" },
      ],
    });
    expect(fetchSource).not.toHaveBeenCalled();
  });

  it.each([
    "unknown",
    "https://",
    "file:///tmp",
    "http://example.test",
    "https://user:pw@example.test",
  ])("rejects invalid configuration %s without disclosing its value", (value) => {
    vi.stubEnv("PARTS_SOURCE", value);
    expect(dataSources).toThrow(/^PARTS_SOURCE must be "demo", "off", or an HTTPS endpoint URL\.$/);
  });

  it.each(["localhost", "127.0.0.1"])("allows HTTP on %s outside production only", (host) => {
    vi.stubEnv("BOM_SOURCE", "http://" + host + ":3001/bom");
    vi.stubEnv("NODE_ENV", "development");
    expect(dataSources().sources[1].mode).toBe("connected");
    vi.stubEnv("NODE_ENV", "production");
    expect(dataSources).toThrow(/BOM_SOURCE/);
  });

  it.each(["sources", "parts?limit=bad", "bom", "po-history"])(
    "authenticates before handling %s",
    async (path) => {
      requireUser.mockRejectedValueOnce(new AppError("Sign in.", 401));
      vi.stubEnv("PARTS_SOURCE", "invalid");
      expect((await request(path)).status).toBe(401);
      expect(fetchSource).not.toHaveBeenCalled();
    },
  );

  it.each([
    "parts?q=" + "a".repeat(121),
    "parts?q=ab&limit=1.5",
    "bom?part=%20",
    "bom?part=PN&revision=01234567890",
    "po-history?part=" + "x".repeat(121),
  ])("rejects invalid query parameters for %s", async (path) => {
    for (const key of keys) vi.stubEnv(key, endpoint);
    expect((await request(path)).status).toBe(400);
    expect(fetchSource).not.toHaveBeenCalled();
  });

  it("returns empty results for disabled sources", async () => {
    for (const key of keys) vi.stubEnv(key, "off");
    const [parts, bom, history] = dataSources().sources;
    expect(await searchParts(params("q=DEMO"))).toEqual({ source: parts, parts: [] });
    expect(await getBom(params("part=DEMO-A4100"))).toEqual({ source: bom, bom: null });
    expect(await poHistory(params("part=DEMO-B8101"))).toEqual({ source: history, prices: [] });
    expect(fetchSource).not.toHaveBeenCalled();
  });
});

describe("demo lookups", () => {
  it("ranks part numbers ahead of descriptions, deduplicates and caps results", async () => {
    const { parts } = await searchParts(params("q=+10+&limit=25"));
    const firstDescription = parts.findIndex((item) => !item.partNumber.includes("10"));
    expect(firstDescription).toBeGreaterThan(0);
    expect(parts.slice(firstDescription).every((item) => item.description.includes("10"))).toBe(
      true,
    );
    expect(new Set(parts.map((item) => item.partNumber)).size).toBe(parts.length);
    expect((await searchParts(params("q=demo-h&limit=1"))).parts).toEqual([
      {
        partNumber: "DEMO-H2210-04",
        description: "Wire harness, brake control, 14-way",
        revision: "C",
      },
    ]);
    expect((await searchParts(params("q=DeMo-"))).parts).toHaveLength(12);
    expect((await searchParts(params("q=demo&limit=99"))).parts).toHaveLength(25);
    expect((await searchParts(params("q=HOUSING"))).parts).toContainEqual({
      ...part,
      makeBuy: "MAKE",
    });
  });

  it.each(["A4100", "A4200", "A4300", "B8100", "R5000"])(
    "returns a rooted BOM for DEMO-%s",
    async (number) => {
      const { bom } = await getBom(params("part=demo-" + number + "&revision=A"));
      expect(bom?.lines[0]).toMatchObject({
        partNumber: "DEMO-" + number,
        parentPartNumber: null,
        makeBuy: "MAKE",
      });
      expect(bom?.lines.some((line) => line.makeBuy === "BUY")).toBe(true);
      for (const line of bom!.lines.slice(1)) {
        expect(bom?.lines.some((parent) => parent.partNumber === line.parentPartNumber)).toBe(true);
      }
    },
  );

  it("returns null for an unknown part or revision", async () => {
    expect((await getBom(params("part=DEMO-UNKNOWN"))).bom).toBeNull();
    expect((await getBom(params("part=DEMO-A4100&revision=Z"))).bom).toBeNull();
  });

  it.each(["DEMO-C3150-12P", "DEMO-B8101"])(
    "returns newest purchases first for %s",
    async (number) => {
      const { prices } = await poHistory(params("part=" + number));
      expect(prices.length).toBeGreaterThanOrEqual(2);
      expect(prices[0].poDate > prices[1].poDate).toBe(true);
      expect(prices.every((row) => row.quoteFileUrl === null)).toBe(true);
    },
  );
});

describe("connected sources", () => {
  beforeEach(() => {
    for (const key of keys) vi.stubEnv(key, endpoint);
  });

  it("sends only trimmed search fields and a private bearer header", async () => {
    vi.stubEnv("PARTS_SOURCE_TOKEN", token);
    const timeout = vi.spyOn(AbortSignal, "timeout");
    fetchSource.mockResolvedValueOnce(
      Response.json([{ ...part, description: " Sensor housing assembly " }, part]),
    );
    const result = await request("parts?q=+A4+&limit=1&extra=ignore");
    expect(await result.json()).toEqual({ source: dataSources().sources[0], parts: [part] });
    const [url, options] = fetchSource.mock.calls[0];
    expect(String(url)).toBe(endpoint + "?q=A4&limit=1");
    expect(options).toMatchObject({
      method: "GET",
      headers: { Accept: "application/json", Authorization: "Bearer " + token },
      redirect: "error",
    });
    expect(timeout).toHaveBeenCalledWith(5000);
    expect(options?.signal).toBe(timeout.mock.results[0].value);
  });

  it("passes an optional revision and preserves null for a missing BOM", async () => {
    fetchSource
      .mockResolvedValueOnce(Response.json(bom))
      .mockResolvedValueOnce(Response.json(null));
    expect(await (await request("bom?part=DEMO-A4100&revision=A")).json()).toEqual({
      source: dataSources().sources[1],
      bom,
    });
    expect((await getBom(params("part=A%26B"))).bom).toBeNull();
    expect(fetchSource.mock.calls.map(([url]) => String(url))).toEqual([
      endpoint + "?part=DEMO-A4100&revision=A",
      endpoint + "?part=A%26B",
    ]);
    expect(fetchSource.mock.calls[0][1]?.headers).toEqual({ Accept: "application/json" });
  });

  it("sorts PO history and preserves quote links, currency and decimal strings", async () => {
    const older = { ...po, poDate: "2025-12-31", quoteFileUrl: null };
    fetchSource.mockResolvedValueOnce(Response.json([older, po]));
    const result = await request("po-history?part=+DEMO-B8101+");
    expect(String(fetchSource.mock.calls[0][0])).toBe(endpoint + "?part=DEMO-B8101");
    expect(await result.json()).toEqual({ source: dataSources().sources[2], prices: [po, older] });
  });

  it.each([
    ["parts?q=ab", { parts: [part] }],
    ["parts?q=ab", [{ ...part, extra: true }]],
    ["parts?q=ab", [{ ...part, description: token }]],
    ["parts?q=ab", Array(26).fill(part)],
    ["bom?part=DEMO-A4200", bom],
    ["bom?part=DEMO-A4100&revision=B", bom],
    ["bom?part=DEMO-A4100", { ...bom, lines: Array(2001).fill(bom.lines[0]) }],
    ["bom?part=DEMO-A4100", { ...bom, lines: [{ ...bom.lines[0], quantityPer: "1e6" }] }],
    ["po-history?part=ab", Array(51).fill(po)],
    ["po-history?part=ab", [{ ...po, poDate: "2025-02-29" }]],
    ["po-history?part=ab", [{ ...po, quoteFileUrl: "http://example.test/q" }]],
    ["po-history?part=ab", [{ ...po, unitPrice: 2.5 }]],
    ["po-history?part=ab", [{ ...po, quantity: "1,000" }]],
  ] as const)("rejects invalid upstream data for %s", async (path, body) => {
    vi.stubEnv("PARTS_SOURCE_TOKEN", token);
    fetchSource.mockResolvedValueOnce(Response.json(body));
    const result = await request(path);
    expect(result.status).toBe(502);
    expect(await result.text()).not.toContain(token);
  });

  it.each(["timeout", "network", "http", "json"])(
    "hides %s diagnostics behind a friendly 502",
    async (failure) => {
      vi.stubEnv("PO_HISTORY_SOURCE_LABEL", "Purchasing archive");
      vi.stubEnv("PO_HISTORY_SOURCE_TOKEN", token);
      if (failure === "http")
        fetchSource.mockResolvedValueOnce(new Response(token, { status: 503 }));
      else if (failure === "json") fetchSource.mockResolvedValueOnce(new Response(token));
      else
        fetchSource.mockRejectedValueOnce(
          failure === "timeout" ? new DOMException(token, "TimeoutError") : new Error(token),
        );
      const result = await request("po-history?part=AB");
      expect(result.status).toBe(502);
      expect(await result.json()).toEqual({
        ok: false,
        message: "The Purchasing archive didn't answer. Try again or enter the part by hand.",
      });
    },
  );
});
