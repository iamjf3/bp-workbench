"use client";

import { useState } from "react";
import { rfqText } from "@/domain/rfqEmail";
import type { LongLeadRule, SourcingRules } from "@/shared/sourcingRules";
import type { PageProps } from "./workbench";
import { isoDay } from "./dialog-parts";
import { Switch } from "./motion";
import { Field, Icon } from "./ui";
import { PageHeading } from "./workspace-pages";

const list = (value: string) =>
  value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

/** A comma-separated box that keeps what's typed until it's left. */
function ListInput({
  value,
  onChange,
  ...rest
}: {
  value: string[];
  onChange: (value: string[]) => void;
  id?: string;
  "aria-describedby"?: string;
}) {
  const [text, setText] = useState(value.join(", "));
  return (
    <input
      {...rest}
      value={text}
      maxLength={1000}
      onChange={(event) => {
        setText(event.target.value);
        onChange(list(event.target.value));
      }}
    />
  );
}

/** Configuration › RFQs & Sourcing: everything the team can change without a developer. */
export function SourcingRulesPage({ data, act }: PageProps) {
  const [rules, setRules] = useState<SourcingRules>(data.sourcingRules);
  const [saved, setSaved] = useState(JSON.stringify(data.sourcingRules));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const manager = data.user.role === "MANAGER";
  const dirty = JSON.stringify(rules) !== saved;
  const set = (change: Partial<SourcingRules>) => setRules((now) => ({ ...now, ...change }));
  const setRule = (index: number, change: Partial<LongLeadRule>) =>
    set({
      longLead: rules.longLead.map((rule, at) => (at === index ? { ...rule, ...change } : rule)),
    });
  const number = (value: string, least: number) => Math.max(least, Math.round(Number(value) || 0));
  const preview = rfqText(
    {
      rfqNumber: "",
      proposals: ["B&P-1234"],
      supplier: "Supplier name",
      to: [],
      cc: [],
      returnDate: isoDay(rules.returnDays),
      askReturnDate: false,
      validUntil: isoDay(rules.validDays),
      lines: [],
    },
    rules,
  );
  return (
    <form
      className="page-stack"
      onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        setError("");
        act("saveSourcingRules", rules)
          .then(() => setSaved(JSON.stringify(rules)))
          .catch((cause: Error) => setError(cause.message))
          .finally(() => setBusy(false));
      }}
    >
      <PageHeading
        title="RFQs & Sourcing"
        actions={
          manager ? (
            <button className="button primary" type="submit" disabled={!dirty || busy}>
              {busy ? "Saving…" : dirty ? "Save for the team" : "Saved"}
            </button>
          ) : (
            <span className="muted">A manager can change these.</span>
          )
        }
      />
      {error ? (
        <div className="notice error" role="alert">
          {error}
        </div>
      ) : null}
      <fieldset className="rules-fields page-stack" disabled={!manager}>
        <section className="panel">
          <header className="panel-header">
            <h2>RFQ email</h2>
          </header>
          <div className="panel-body rules-email">
            <div className="page-stack">
              <div className="form-grid">
                <Field label="Company name" hint="Used where the email says {company}.">
                  <input
                    value={rules.company}
                    maxLength={120}
                    onChange={(event) => set({ company: event.target.value })}
                  />
                </Field>
                <Field label="Subject">
                  <input
                    required
                    value={rules.subject}
                    maxLength={300}
                    onChange={(event) => set({ subject: event.target.value })}
                  />
                </Field>
              </div>
              <Field
                label="Message"
                hint="{company}, {proposal}, {supplier}, {validUntil} and {returnBy} are filled in."
              >
                <textarea
                  required
                  rows={11}
                  value={rules.body}
                  maxLength={5000}
                  onChange={(event) => set({ body: event.target.value })}
                />
              </Field>
              <div className="form-grid">
                <Field label="{returnBy} with a date">
                  <input
                    required
                    value={rules.returnBySentence}
                    maxLength={300}
                    onChange={(event) => set({ returnBySentence: event.target.value })}
                  />
                </Field>
                <Field label="{returnBy} when asking">
                  <input
                    required
                    value={rules.askReturnSentence}
                    maxLength={300}
                    onChange={(event) => set({ askReturnSentence: event.target.value })}
                  />
                </Field>
                <Field label="Return quotes in (days)">
                  <input
                    type="number"
                    min={1}
                    max={365}
                    required
                    value={rules.returnDays}
                    onChange={(event) => set({ returnDays: number(event.target.value, 1) })}
                  />
                </Field>
                <Field label="Quotes valid for (days)">
                  <input
                    type="number"
                    min={1}
                    max={730}
                    required
                    value={rules.validDays}
                    onChange={(event) => set({ validDays: number(event.target.value, 1) })}
                  />
                </Field>
              </div>
              <Switch
                checked={rules.includeLastPo}
                onChange={(includeLastPo) => set({ includeLastPo })}
                label="Include the last PO number"
                hint="Can still be turned off on each RFQ"
              />
            </div>
            <div className="email-sample" aria-label="Preview">
              <small>Preview</small>
              <strong>{preview.subject}</strong>
              <p className="preserve-lines">{preview.body}</p>
            </div>
          </div>
        </section>
        <section className="panel">
          <header className="panel-header">
            <h2>Parts that take longer to quote</h2>
            <button
              type="button"
              className="button secondary compact"
              onClick={() =>
                set({
                  longLead: [
                    ...rules.longLead,
                    {
                      id: `rule-${Date.now().toString(36)}`,
                      name: "",
                      commodityCodes: [],
                      clauseWords: [],
                      returnBy: "weeks",
                      weeks: 6,
                      notice: "",
                    },
                  ],
                })
              }
            >
              <Icon name="plus" size={15} />
              Add a rule
            </button>
          </header>
          <div className="panel-body page-stack">
            {rules.longLead.map((rule, index) => (
              <fieldset className="long-lead-rule" key={rule.id}>
                <legend className="sr-only">{rule.name || "New rule"}</legend>
                <div className="form-grid three-col">
                  <Field label="Name">
                    <input
                      required
                      value={rule.name}
                      maxLength={60}
                      onChange={(event) => setRule(index, { name: event.target.value })}
                    />
                  </Field>
                  <Field label="Commodity codes" hint="Separate with commas.">
                    <ListInput
                      value={rule.commodityCodes}
                      onChange={(commodityCodes) => setRule(index, { commodityCodes })}
                    />
                  </Field>
                  <Field label="Or a quality clause with the word">
                    <ListInput
                      value={rule.clauseWords}
                      onChange={(clauseWords) => setRule(index, { clauseWords })}
                    />
                  </Field>
                  <Field label="Return date">
                    <select
                      value={rule.returnBy}
                      onChange={(event) =>
                        setRule(index, { returnBy: event.target.value as LongLeadRule["returnBy"] })
                      }
                    >
                      <option value="weeks">Set a date</option>
                      <option value="ask">Ask the supplier when</option>
                    </select>
                  </Field>
                  <Field label="Weeks to quote">
                    <input
                      type="number"
                      min={1}
                      max={52}
                      required
                      value={rule.weeks}
                      onChange={(event) => setRule(index, { weeks: number(event.target.value, 1) })}
                    />
                  </Field>
                  <div className="full-span">
                    <Field label="Heads-up shown to the team">
                      <input
                        required
                        value={rule.notice}
                        maxLength={500}
                        onChange={(event) => setRule(index, { notice: event.target.value })}
                      />
                    </Field>
                  </div>
                </div>
                <button
                  type="button"
                  className="button ghost compact"
                  onClick={() => set({ longLead: rules.longLead.filter((_, at) => at !== index) })}
                >
                  Remove rule
                </button>
              </fieldset>
            ))}
            {!rules.longLead.length ? <p className="muted">No rules.</p> : null}
          </div>
        </section>
        <section className="panel">
          <header className="panel-header">
            <h2>Suppliers and quotes</h2>
          </header>
          <div className="panel-body form-grid">
            <Field label="Recommend suppliers by">
              <select
                value={rules.recommendBy.join()}
                onChange={(event) =>
                  set({
                    recommendBy: event.target.value.split(",") as SourcingRules["recommendBy"],
                  })
                }
              >
                <option value="PO_HISTORY,COMMODITY">PO history, then commodity code</option>
                <option value="COMMODITY,PO_HISTORY">Commodity code, then PO history</option>
                <option value="PO_HISTORY">PO history only</option>
                <option value="COMMODITY">Commodity code only</option>
              </select>
            </Field>
            <Field
              label="Remove expired quotes after (months)"
              hint="0 keeps them. Prices used on a BOM, and agreements, always stay."
            >
              <input
                type="number"
                min={0}
                max={120}
                required
                value={rules.quoteMonths}
                onChange={(event) => set({ quoteMonths: number(event.target.value, 0) })}
              />
            </Field>
            <div className="full-span">
              <Field
                label="Stock search sites"
                hint="One per line: name, then the address with {part} where the manufacturer part number goes."
              >
                <StockSites
                  value={rules.stockSites}
                  onChange={(stockSites) => set({ stockSites })}
                />
              </Field>
            </div>
          </div>
        </section>
      </fieldset>
    </form>
  );
}

function StockSites({
  value,
  onChange,
  ...rest
}: {
  value: SourcingRules["stockSites"];
  onChange: (value: SourcingRules["stockSites"]) => void;
  id?: string;
  "aria-describedby"?: string;
}) {
  const [text, setText] = useState(value.map((site) => `${site.name}, ${site.url}`).join("\n"));
  return (
    <textarea
      {...rest}
      rows={3}
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        onChange(
          event.target.value
            .split("\n")
            .filter((line) => line.trim())
            .map((line) => {
              const at = line.indexOf(",");
              return at < 0
                ? { name: line.trim(), url: "" }
                : { name: line.slice(0, at).trim(), url: line.slice(at + 1).trim() };
            }),
        );
      }}
    />
  );
}
