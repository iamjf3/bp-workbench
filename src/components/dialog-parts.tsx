"use client";

import { useState } from "react";
import type { AgreementOption, Quote, Workspace } from "@/shared/contracts";
import type { Act } from "./workbench";
import { formatDate, kindLabel, money } from "./ui";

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

/** Everything recorded with a price: terms, prices per quantity, charges and quality requirements. */
export function QuoteFacts({ quote, agreement }: { quote: Quote; agreement?: AgreementOption }) {
  return (
    <>
      <dl className="quote-facts">
        <div>
          <dt>Revision</dt>
          <dd>{quote.revision || "N/A"}</dd>
        </div>
        <div>
          <dt>Minimum order</dt>
          <dd>{quote.moq || "N/A"} units</dd>
        </div>
        <div>
          <dt>Lead time</dt>
          <dd>{quote.leadTimeDays} days</dd>
        </div>
        <div>
          <dt>Currency</dt>
          <dd>{quote.currency}</dd>
        </div>
        <div>
          <dt>Valid through</dt>
          <dd>
            {quote.kind === "HISTORICAL"
              ? "N/A — historical basis"
              : formatDate(quote.validThrough)}
          </dd>
        </div>
        <div>
          <dt>Recorded</dt>
          <dd>{formatDate(quote.receivedAt)}</dd>
        </div>
      </dl>
      <div className="quote-subsection">
        <strong>Price per quantity</strong>
        {quote.packQuantity ? (
          <div className="fact-row">
            <span>Pack of {quote.packQuantity}</span>
            <strong>
              {quote.packCost ? money(quote.packCost, quote.currency, 6) : "Range price"}
            </strong>
          </div>
        ) : null}
        {quote.tiers.length ? (
          quote.tiers.map((tier, index) => (
            <div className="fact-row" key={index}>
              <span>
                {tier.min}–{tier.max || "∞"} units
              </span>
              <strong>{money(tier.unitPrice, quote.currency, 6)}</strong>
            </div>
          ))
        ) : (
          <p>N/A</p>
        )}
      </div>
      {quote.kind === "LTA" ? (
        <div className="quote-subsection">
          <strong>Charges and quality requirements</strong>
          <p>
            They&apos;re in the agreement:{" "}
            <SavedAt
              value={agreement?.fileRef || quote.evidenceReference}
              text="Open the agreement"
            />
          </p>
        </div>
      ) : (
        <>
          <div className="quote-subsection">
            <strong>Additional charges</strong>
            {Number(quote.tariffEach ?? 0) ? (
              <div className="fact-row">
                <span>Tariff per unit</span>
                <strong>{money(quote.tariffEach ?? "0", quote.currency, 6)}</strong>
              </div>
            ) : null}
            {CHARGE_FIELDS.filter(
              ([name]) =>
                ["nre", "tooling", "packaging", "freight", "otherCharges"].includes(name) ||
                Number(quote[name] ?? 0),
            ).map(([name, title]) => (
              <div key={name} className="fact-row">
                <span>{title}</span>
                <strong>{quote[name] ? money(quote[name] ?? "0", quote.currency) : "N/A"}</strong>
              </div>
            ))}
          </div>
          <div className="quote-subsection">
            <strong>Quality requirements</strong>
            <div className="chips">
              {quote.qualityClauses.length ? (
                quote.qualityClauses.map((clause) => (
                  <span className="requirement-chip" key={clause}>
                    {clause}
                  </span>
                ))
              ) : (
                <span className="muted">N/A — none captured</span>
              )}
            </div>
          </div>
          <div className="quote-subsection">
            <strong>Saved at</strong>
            <p>
              <SavedAt value={quote.evidenceReference} text="Open the quote" />
            </p>
          </div>
        </>
      )}
    </>
  );
}
