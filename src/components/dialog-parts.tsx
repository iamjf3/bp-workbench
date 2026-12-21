"use client";

import { useState } from "react";
import type { AgreementOption, Quote, Workspace } from "@/shared/contracts";
import type { Act } from "./workbench";
import { kindLabel } from "./ui";

export type DialogState = {
  type:
    | "contract"
    | "proposal"
    | "bom"
    | "copyBom"
    | "removeItem"
    | "item"
    | "assign"
    | "quote"
    | "quoteDetails"
    | "compare"
    | "rfq"
    | "review"
    | "supplier";
  proposalId?: string;
  bomId?: string;
  itemId?: string;
  parentId?: string;
  itemIds?: string[];
  quoteId?: string;
  reviewId?: string;
  supplierId?: string;
  /** For a new quote: the kind of price and what to fill in. */
  kind?: Quote["kind"];
  agreementId?: string;
  partNumber?: string;
};
export type Props = { data: Workspace; dialog: DialogState; act: Act; onClose: () => void };

export function useSave(act: Act, onClose: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(action: string, payload: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const result = await act(action, payload);
      onClose();
      return result;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The change could not be saved.");
      setBusy(false);
      return null;
    }
  }
  return { busy, error, save, setError };
}

export function qualityLines(value: FormDataEntryValue | undefined) {
  return String(value || "")
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean);
}
export function strings(value: FormDataEntryValue | undefined) {
  return String(value || "")
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter(Boolean);
}
export function isoDay(offset = 0) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}
export function inputText(value: FormDataEntryValue | undefined) {
  return String(value || "").trim();
}

/** One-time charges on the pricing form, in the standard BOM template's order where it has them. */
export const CHARGE_FIELDS = [
  ["nre", "NRE"],
  ["base", "Base"],
  ["pcb", "PCB"],
  ["solder", "Solder"],
  ["stencils", "Stencils"],
  ["waveRouter", "Wave/router"],
  ["pallet", "Pallet"],
  ["tooling", "Tooling"],
  ["packaging", "Packaging"],
  ["freight", "Freight"],
  ["otherCharges", "Other charges"],
] as const;

/** What a price is called: an agreement's price says whether the agreement is an LTA. */
export function quoteLabel(quote: Quote, agreements: AgreementOption[]) {
  return quote.kind === "LTA" && agreements.find((row) => row.id === quote.agreementId)?.lta
    ? "LTA"
    : kindLabel(quote.kind);
}

/** Where a document is saved: a link when it's a web address, otherwise the path as text. */
export function SavedAt({ value, text }: { value: string; text: string }) {
  if (!value.trim()) return <span className="muted">Not recorded</span>;
  return /^https:\/\//i.test(value.trim()) ? (
    <a href={value.trim()} target="_blank" rel="noreferrer noopener">
      {text}
    </a>
  ) : (
    <span className="evidence-reference">{value}</span>
  );
}
