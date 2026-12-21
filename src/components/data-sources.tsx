"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { Bom, BomItem, Workspace } from "@/shared/contracts";
import type { Act } from "./workbench";
import type {
  BomResponse,
  DataSourceId,
  DataSourceStatus,
  DataSourcesResponse,
  LastPosResponse,
  PartMatch,
  PartPo,
  PartsResponse,
  PoHistoryResponse,
  PoPrice,
} from "@/shared/dataSources";

/** Reads one of the data source endpoints (see docs/DATA_SOURCES.md). */
export async function readSource<T>(path: string): Promise<T> {
  const response = await fetch(path, { credentials: "same-origin", cache: "no-store" });
  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok || !body) throw new Error(body?.error || "The data source didn't answer.");
  return body;
}

let sources: Promise<DataSourceStatus[]> | null = null;
/** Which outside data sources are on, and what they're called. Read once per page load. */
export function useDataSources(): Record<DataSourceId, DataSourceStatus> | null {
  const [state, setState] = useState<DataSourceStatus[] | null>(null);
  useEffect(() => {
    sources ??= readSource<DataSourcesResponse>("/api/data/sources").then(
      (body) => body.sources,
      () => {
        sources = null;
        return [];
      },
    );
    let live = true;
    void sources.then((value) => live && setState(value));
    return () => {
      live = false;
    };
  }, []);
  if (!state) return null;
  const off = (id: DataSourceId): DataSourceStatus => ({ id, label: "", mode: "off" });
  const find = (id: DataSourceId) => state.find((row) => row.id === id) ?? off(id);
  return {
    parts: find("parts"),
    bom: find("bom"),
    poHistory: find("poHistory"),
    suppliers: find("suppliers"),
  };
}

export const fetchBom = (part: string, revision: string) =>
  readSource<BomResponse>(
    `/api/data/bom?${new URLSearchParams({ part, ...(revision ? { revision } : {}) })}`,
  );
export const fetchPoHistory = (part: string) =>
  readSource<PoHistoryResponse>(`/api/data/po-history?${new URLSearchParams({ part })}`);

/** The latest purchase orders for several parts at once, newest first. */
export async function fetchLastPos(parts: string[]): Promise<PartPo[]> {
  const wanted = [...new Set(parts.map((part) => part.trim()).filter(Boolean))].sort();
  const batches: Promise<LastPosResponse>[] = [];
  for (let at = 0; at < wanted.length; at += 100)
    batches.push(
      readSource<LastPosResponse>(
        `/api/data/last-pos?${new URLSearchParams({ parts: wanted.slice(at, at + 100).join(",") })}`,
      ),
    );
  return (await Promise.all(batches)).flatMap((body) => body.pos);
}

/** `fetchLastPos` for a screen: null while it loads, empty when PO history is off or fails. */
export function useLastPos(parts: string[]): PartPo[] | null {
  const key = [...new Set(parts)].sort().join(",");
  const [state, setState] = useState<{ key: string; pos: PartPo[] } | null>(null);
  useEffect(() => {
    let live = true;
    const done = (pos: PartPo[]) => live && setState({ key, pos });
    fetchLastPos(key ? key.split(",") : []).then(done, () => done([]));
    return () => {
      live = false;
    };
  }, [key]);
  return state?.key === key ? state.pos : null;
}

/**
 * A part number box that searches the parts list as you type. Picking a part fills the box and
 * tells the form its revision and description. Typing a part that isn't listed is allowed, with
 * a warning, so new parts can still be entered.
 */
export function PartPicker({
  name,
  defaultValue = "",
  required,
  autoFocus,
  maxLength = 120,
  onPick,
  onType,
  id,
  "aria-describedby": describedBy,
}: {
  id?: string;
  "aria-describedby"?: string;
  name: string;
  defaultValue?: string;
  required?: boolean;
  autoFocus?: boolean;
  maxLength?: number;
  onPick?: (part: PartMatch) => void;
  onType?: (value: string) => void;
}) {
  const source = useDataSources()?.parts;
  const listId = useId();
  const [value, setValue] = useState(defaultValue);
  const [matches, setMatches] = useState<PartMatch[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [checked, setChecked] = useState<{ query: string; found: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const searching = source && source.mode !== "off";

  useEffect(() => () => window.clearTimeout(timer.current), []);

  function search(query: string) {
    window.clearTimeout(timer.current);
    const text = query.trim();
    if (!searching) {
      setMatches([]);
      setChecked(null);
      return;
    }
    timer.current = window.setTimeout(() => {
      readSource<PartsResponse>(`/api/data/parts?${new URLSearchParams({ q: text })}`).then(
        (body) => {
          setFailed(false);
          setMatches(body.parts);
          setActive(-1);
          setChecked({
            query: text,
            found: body.parts.some((part) => part.partNumber.toUpperCase() === text.toUpperCase()),
          });
        },
        () => setFailed(true),
      );
    }, 180);
  }

  function pick(part: PartMatch) {
    setValue(part.partNumber);
    setOpen(false);
    setMatches([]);
    setChecked({ query: part.partNumber, found: true });
    onPick?.(part);
    onType?.(part.partNumber);
  }

  const showList = open && matches.length > 0;
  const notListed =
    searching &&
    value.trim() &&
    checked &&
    !checked.found &&
    checked.query === value.trim() &&
    !showList;
  return (
    <div className="part-picker">
      <input
        id={id}
        aria-describedby={describedBy}
        name={name}
        value={value}
        required={required}
        autoFocus={autoFocus}
        maxLength={maxLength}
        autoComplete="off"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
        placeholder={searching ? `Type to search the ${source.label}` : undefined}
        onChange={(event) => {
          setValue(event.target.value);
          setOpen(true);
          search(event.target.value);
          onType?.(event.target.value);
        }}
        // The list opens right away, so a part can be picked without knowing its number.
        onFocus={() => {
          setOpen(true);
          if (!matches.length) search(value);
        }}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={(event) => {
          if (!showList) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const step = event.key === "ArrowDown" ? 1 : -1;
            setActive((current) => (current + step + matches.length) % matches.length);
          } else if (event.key === "Enter" && active >= 0) {
            event.preventDefault();
            pick(matches[active]!);
          } else if (event.key === "Escape") {
            setOpen(false);
          }
        }}
      />
      {showList ? (
        <ul className="part-options" id={listId} role="listbox">
          {matches.map((part, index) => (
            <li
              ref={
                index === active ? (row) => row?.scrollIntoView({ block: "nearest" }) : undefined
              }
              key={`${part.partNumber}-${part.revision}`}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              className={index === active ? "is-active" : ""}
              onMouseDown={(event) => {
                event.preventDefault();
                pick(part);
              }}
            >
              <strong className="mono">{part.partNumber}</strong>
              <span>
                Rev {part.revision} · {part.description}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {notListed ? (
        <small className="part-note warning">
          Not found in the {source.label}. Check the number, or keep it if the part is new.
        </small>
      ) : failed ? (
        <small className="part-note warning">
          The {source?.label} didn&apos;t answer. You can still type the part number.
        </small>
      ) : null}
    </div>
  );
}

/**
 * Past purchase orders for a BOM line's part, from the PO history source. "Use this price"
 * records the PO line as a PO history price and selects it for the line.
 */
export function PoHistoryPanel({
  item,
  bom,
  act,
  canEdit,
}: {
  item: BomItem;
  bom: Bom;
  data: Workspace;
  act: Act;
  canEdit: boolean;
}) {
  const source = useDataSources()?.poHistory;
  const [state, setState] = useState<{ part: string; prices: PoPrice[] } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [done, setDone] = useState("");
  const on = Boolean(source && source.mode !== "off");
  useEffect(() => {
    if (!on) return;
    let live = true;
    fetchPoHistory(item.partNumber).then(
      (body) => live && setState({ part: item.partNumber, prices: body.prices }),
      (failure: Error) => live && setError(failure.message),
    );
    return () => {
      live = false;
    };
  }, [on, item.partNumber]);
  if (!source) return null;
  if (!on)
    return (
      <div className="notice info">
        PO history isn&apos;t connected. Record a PO price by hand with Record quote.
      </div>
    );
  const prices = state?.part === item.partNumber ? state.prices : null;
  async function use(price: PoPrice) {
    setBusy(`${price.poNumber}-${price.poLine}`);
    setError("");
    try {
      await act("usePoPrice", {
        bomItemId: item.id,
        expectedVersion: bom.version,
        partNumber: item.partNumber,
        poNumber: price.poNumber,
        poLine: price.poLine,
      });
      setDone(`${price.poNumber}-${price.poLine}`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "That PO price couldn't be used.");
    } finally {
      setBusy("");
    }
  }
  return (
    <section className="po-history" aria-label={`${source.label} for ${item.partNumber}`}>
      <header>
        <strong>{source.label}</strong>
        <span className="muted">Past purchase orders for {item.partNumber}</span>
      </header>
      {error ? <div className="notice warning">{error}</div> : null}
      {!prices && !error ? <p className="muted">Looking up purchase orders…</p> : null}
      {prices && !prices.length ? (
        <p className="muted">No purchase orders found for this part.</p>
      ) : null}
      {prices?.length ? (
        <div className="table-scroll">
          <table className="data-table compact">
            <thead>
              <tr>
                <th>PO</th>
                <th>Supplier</th>
                <th>Qty</th>
                <th>Unit price</th>
                <th>Quote on the PO</th>
                <th>
                  <span className="sr-only">Use</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {prices.map((price) => {
                const key = `${price.poNumber}-${price.poLine}`;
                return (
                  <tr key={key}>
                    <td>
                      <strong className="mono">
                        {price.poNumber}
                        {price.poLine ? `-${price.poLine}` : ""}
                      </strong>
                      <span className="cell-sub">{price.poDate}</span>
                    </td>
                    <td>{price.supplier}</td>
                    <td>{price.quantity}</td>
                    <td className="nowrap">
                      {price.unitPrice} {price.currency}
                    </td>
                    <td>
                      {price.quoteFileUrl ? (
                        <a href={price.quoteFileUrl} target="_blank" rel="noreferrer noopener">
                          {price.quoteReference || "Open quote"}
                        </a>
                      ) : (
                        <span className="muted">{price.quoteReference || "None attached"}</span>
                      )}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="button secondary compact"
                        disabled={!canEdit || Boolean(busy) || done === key}
                        onClick={() => void use(price)}
                      >
                        {done === key ? "Used" : busy === key ? "Saving…" : "Use this price"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

const SOURCE_PURPOSE: Record<DataSourceId, string> = {
  parts: "Part numbers offered as you type a part on a proposal, BOM or quote.",
  bom: "BOM structures pulled in when you add a BOM for a top-level part.",
  poHistory:
    "Past purchase order prices, the quote attached to each PO, and who to send an RFQ to.",
  suppliers:
    "Each supplier's size, small business status, and whether it's on hold or okay to quote.",
};
const MODE_TEXT: Record<DataSourceStatus["mode"], string> = {
  demo: "Demo data",
  connected: "Connected",
  off: "Off",
};

/** Configuration › Data Sources: which outside data the workbench reads, and from where. */
export function DataSourcesPage() {
  const sources = useDataSources();
  return (
    <div className="page-stack">
      <div className="page-heading">
        <h1>Data Sources</h1>
      </div>
      <section className="panel">
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Source</th>
                <th>Used for</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {sources
                ? Object.values(sources).map((source) => (
                    <tr key={source.id}>
                      <td>
                        <strong>{source.label || source.id}</strong>
                      </td>
                      <td>{SOURCE_PURPOSE[source.id]}</td>
                      <td>
                        <span className={`source-mode is-${source.mode}`}>
                          {MODE_TEXT[source.mode]}
                        </span>
                      </td>
                    </tr>
                  ))
                : null}
            </tbody>
          </table>
        </div>
        <p className="panel-body muted">
          Each source is set in the server&apos;s settings: demo data, off, or the address of a
          read-only endpoint over your data mart. Names and addresses are set there too, so no
          connection details are stored in the app. See docs/DATA_SOURCES.md.
        </p>
      </section>
    </div>
  );
}
