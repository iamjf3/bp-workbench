"use client";

import { useState } from "react";
import { SOURCING_BASES, type Quote, type SourcingBasis } from "@/shared/contracts";
import { compatibleQuote, quoteCost, undatedPrice } from "@/domain/commercial";
import { isQuoted } from "@/domain/procurement";
import { rfqText } from "@/domain/rfqEmail";
import { recommendSuppliers } from "@/domain/sourcing";
import { longLeadRule } from "@/shared/sourcingRules";
import { isoDay, QuoteFacts, quoteLabel, SavedAt, useSave, type Props } from "./dialog-parts";
import { PoHistoryPanel, useLastPos } from "./data-sources";
import { SlideGroup, Switch } from "./motion";
import { draftRfqEmails, lastPoNumbers, openInOutlook, type Draft } from "./rfq-emails";
import { Badge, Dialog, EmptyState, Field, FormShell, Icon, formatDate, money } from "./ui";

/** The analyst cleared "How it was priced", so it stays blank instead of coming from the price. */
const LEFT_BLANK = "BLANK";

/** One card per price, with the note and how it was priced above them. */
export function CompareDialog({ data, dialog, act, onClose }: Props) {
  const bom = data.boms.find((row) => row.id === dialog.bomId);
  const item = bom?.items.find((row) => row.id === dialog.itemId);
  const [filter, setFilter] = useState("current");
  const [reason, setReason] = useState(item?.selectionReason ?? "");
  const savedBasis = item?.sourcingBasis || (item?.selectedQuoteId ? LEFT_BLANK : "");
  const [basis, setBasis] = useState<SourcingBasis | typeof LEFT_BLANK | "">(savedBasis);
  const [exceptions, setExceptions] = useState(item?.exceptionsNote ?? "");
  const { busy, error, save } = useSave(act, onClose);
  if (!bom || !item) return null;
  const was = {
    reason: item.selectionReason.trim(),
    basis: savedBasis,
    exceptions: (item.exceptionsNote ?? "").trim(),
  };
  const edited =
    reason.trim() !== was.reason || basis !== was.basis || exceptions.trim() !== was.exceptions;
  const all = data.quotes.filter(
    (quote) => quote.partNumber.toUpperCase() === item.partNumber.toUpperCase(),
  );
  const quotes = all.filter(
    (quote) =>
      filter === "all" ||
      (filter === "history" ? quote.kind === "HISTORICAL" : quote.kind !== "HISTORICAL"),
  );
  const supplierQuotes = new Set(
    all
      .filter((quote) => quote.kind === "QUOTE" && compatibleQuote(quote, item))
      .map((quote) => quote.supplierId),
  ).size;
  const today = isoDay();
  const unpricedAgreements = data.agreements.filter(
    (row) =>
      (!row.expiresDate || row.expiresDate >= today) &&
      row.partNumbers.some((part) => part.toUpperCase() === item.partNumber.toUpperCase()) &&
      !all.some((quote) => quote.agreementId === row.id),
  );
  /** "How it was priced", when the analyst hasn't chosen it. */
  const basisFrom = (quote: Quote): SourcingBasis =>
    quote.kind === "LTA"
      ? "LTA"
      : quote.kind === "HISTORICAL"
        ? "HISTORICAL"
        : quote.kind === "ESTIMATE"
          ? "ESTIMATE"
          : supplierQuotes > 1
            ? "COMPETITIVE"
            : "SINGLE_SOURCE";
  const canEdit = data.user.role === "MANAGER" || bom.assigneeId === data.user.id;
  const cards = quotes.map((quote) => {
    const supplier = data.suppliers.find((row) => row.id === quote.supplierId);
    const cost = quoteCost(quote, item.quantity);
    const problem =
      supplier?.eligibility !== "ELIGIBLE"
        ? supplier?.eligibility === "ON_HOLD"
          ? `This supplier is on hold${supplier.holdReason ? `: ${supplier.holdReason}` : ""}.`
          : "This supplier hasn't been cleared to quote."
        : !compatibleQuote(quote, item)
          ? !undatedPrice(quote.kind) && quote.validThrough.slice(0, 10) < today
            ? "This price has expired."
            : quote.revision !== item.revision
              ? `This price is for Rev ${quote.revision}. The line is Rev ${item.revision}.`
              : "Its quality clauses don't match this line."
          : !cost
            ? "Its price doesn't cover this quantity."
            : "";
    return {
      quote,
      supplier,
      cost,
      problem,
      selected: item.selectedQuoteId === quote.id,
      agreement: data.agreements.find((row) => row.id === quote.agreementId),
    };
  });
  const choose = ({ quote, selected }: (typeof cards)[number]) => {
    // Notes written for the current source don't carry over to a different one, unless edited.
    const forThis = (now: string, before: string) =>
      !selected && item.selectedQuoteId && now.trim() === before ? "" : now.trim();
    const priced = basis === LEFT_BLANK ? "" : forThis(basis, was.basis) || basisFrom(quote);
    void save("selectSource", {
      bomItemId: item.id,
      quoteId: quote.id,
      expectedVersion: bom.version,
      reason: forThis(reason, was.reason),
      sourcingBasis: priced as SourcingBasis | "",
      analysisMethod: quote.kind === "LTA" ? "LTA_PRICE" : "",
      exceptionsNote: forThis(exceptions, was.exceptions),
    });
  };
  return (
    <Dialog
      title="Compare sources"
      description={`${item.partNumber} · Rev ${item.revision} · ${item.quantity} units for ${bom.number}, ${bom.name}`}
      onClose={onClose}
      busy={busy}
      wide
    >
      <div className="modal-body">
        <div className="filter-bar">
          <SlideGroup active={filter} className="segmented">
            {[
              ["current", "Quotes & Agreements"],
              ["history", "PO History"],
              ["all", "All"],
            ].map(([id, title]) => (
              <button
                key={id}
                type="button"
                aria-pressed={filter === id}
                className={filter === id ? "selected" : ""}
                onClick={() => setFilter(id)}
              >
                {title}
              </button>
            ))}
          </SlideGroup>
        </div>
        {filter === "history" ? (
          <PoHistoryPanel item={item} bom={bom} data={data} act={act} canEdit={canEdit} />
        ) : null}
        <div className="form-grid analysis-grid">
          <Field
            label="How it was priced"
            optional
            hint="Comes from the price you pick, unless you choose one or leave it blank."
          >
            <select
              value={basis}
              onChange={(event) => setBasis(event.target.value as typeof basis)}
            >
              <option value="">From the price picked</option>
              <option value={LEFT_BLANK}>Leave blank</option>
              {Object.entries(SOURCING_BASES).map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Note" optional hint="For example: lowest of 3 quotes.">
            <input
              maxLength={2000}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>
          <div className="full-span">
            <Field
              label="Supplier exceptions"
              optional
              hint="Anything the supplier excluded or changed. It goes in the BOM download."
            >
              <input
                maxLength={2000}
                value={exceptions}
                onChange={(event) => setExceptions(event.target.value)}
              />
            </Field>
          </div>
        </div>
        <div className="notice info">Currencies are never converted.</div>
        {unpricedAgreements.map((agreement) => (
          <div className="notice info" key={agreement.id}>
            {agreement.supplier} has {agreement.lta ? "an LTA" : "a price agreement"} for this part,
            but its price isn&apos;t recorded.{" "}
            <SavedAt value={agreement.fileRef} text="Open the agreement" />
          </div>
        ))}
        {cards.length ? (
          <div className={`comparison-grid cards-${Math.min(cards.length, 3)}`}>
            {cards.map((card) => {
              const { quote, supplier, cost, problem, selected, agreement } = card;
              return (
                <article
                  className={`comparison-card${selected ? " is-selected" : ""}`}
                  key={quote.id}
                >
                  <header>
                    <div className="comparison-labels">
                      <Badge tone={undatedPrice(quote.kind) ? "amber" : "teal"}>
                        {quoteLabel(quote, data.agreements)}
                      </Badge>
                      {item.recommendedQuoteId === quote.id ? (
                        <Badge tone="blue">Recommended</Badge>
                      ) : null}
                    </div>
                    <h3>{supplier?.name || "Unknown supplier"}</h3>
                    <p>{quote.quoteNumber}</p>
                  </header>
                  <div className="comparison-price">
                    <small>Total for {item.quantity} required units</small>
                    <strong>{cost ? money(cost.total, cost.currency) : "N/A"}</strong>
                    <span>
                      {cost
                        ? `${cost.purchasedQuantity} units after MOQ · ${money(cost.unitPrice, cost.currency, 6)} / unit`
                        : "No applicable price range"}
                    </span>
                  </div>
                  <div className="comparison-action">
                    <button
                      className={`button ${selected ? "secondary" : "teal"} full`}
                      type="button"
                      aria-label={
                        selected ? undefined : `Select ${supplier?.name}, ${quote.quoteNumber}`
                      }
                      disabled={busy || !canEdit || Boolean(problem) || (selected && !edited)}
                      onClick={() => choose(card)}
                    >
                      {selected
                        ? edited
                          ? "Save changes"
                          : "Selected source"
                        : quote.kind === "HISTORICAL"
                          ? "Use this PO price"
                          : quote.kind === "ESTIMATE"
                            ? "Use this estimate"
                            : "Select this source"}
                    </button>
                    {problem ? <small className="source-warning">{problem}</small> : null}
                  </div>
                  <QuoteFacts quote={quote} agreement={agreement} />
                </article>
              );
            })}
          </div>
        ) : filter === "history" ? null : (
          <EmptyState title="No quotes for this part yet" icon="quote" />
        )}
        {!canEdit ? (
          <div className="notice warning">
            Only the BOM&apos;s owner or a manager can select a source.
          </div>
        ) : null}
        {error ? (
          <div className="notice error" role="alert">
            {error}
          </div>
        ) : null}
      </div>
      <footer className="modal-footer">
        <span>Changing the source means the BOM is reviewed again.</span>
        <button type="button" className="button secondary" onClick={onClose} disabled={busy}>
          Close
        </button>
      </footer>
    </Dialog>
  );
}

/** Picks lines and suppliers, then opens one email per supplier in Outlook. */
export function RfqDialog({ data, dialog, act, onClose }: Props) {
  const rules = data.sourcingRules;
  const entries = data.boms
    .filter((bom) => bom.status !== "COMPLETE")
    .flatMap((bom) => bom.items.filter(isQuoted).map((item) => ({ item, bom })));
  const primary = dialog.itemIds?.length
    ? entries.filter((entry) => dialog.itemIds!.includes(entry.item.id))
    : dialog.bomId
      ? entries.filter((entry) => entry.bom.id === dialog.bomId)
      : entries;
  const partNumbers = new Set(primary.map((entry) => entry.item.partNumber));
  const available = entries.filter((entry) => partNumbers.has(entry.item.partNumber));
  const [selected, setSelected] = useState(new Set(primary.map((entry) => entry.item.id)));
  // Suppliers a person changed by hand; other lines use the recommendation.
  const [chosen, setChosen] = useState<Record<string, string[]>>({});
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [search, setSearch] = useState("");
  const [includeLastPo, setIncludeLastPo] = useState(rules.includeLastPo);
  const [validUntil, setValidUntil] = useState(isoDay(rules.validDays));
  const [returns, setReturns] = useState<Record<string, { date: string; ask: boolean }>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const pos = useLastPos([...partNumbers]);
  const latest = lastPoNumbers(pos ?? []);
  const eligible = data.suppliers.filter((supplier) => supplier.eligibility === "ELIGIBLE");
  const picksFor = (item: (typeof entries)[number]["item"]) =>
    recommendSuppliers(data.suppliers, item, pos ?? [], rules.recommendBy);
  const suppliersOf = (item: (typeof entries)[number]["item"]) =>
    chosen[item.id] ?? picksFor(item).map((pick) => pick.supplier.id);
  const lines = available.filter((entry) => selected.has(entry.item.id));
  // Long-lead parts, such as CCAs, go out on their own email with their own return date.
  const groups = [null, ...rules.longLead]
    .map((rule) => ({
      rule,
      key: rule?.id ?? "",
      lines: lines.filter(
        (entry) => (longLeadRule(entry.item, rules)?.id ?? "") === (rule?.id ?? ""),
      ),
    }))
    .filter((group) => group.lines.length)
    .map((group) => ({
      ...group,
      returnBy: returns[group.key] ?? {
        date: isoDay(group.rule ? group.rule.weeks * 7 : rules.returnDays),
        ask: group.rule?.returnBy === "ask",
      },
    }));
  const emailCount = groups.reduce(
    (sum, group) => sum + new Set(group.lines.flatMap(({ item }) => suppliersOf(item))).size,
    0,
  );
  function toggle(item: (typeof entries)[number]["item"], supplierId: string) {
    const now = suppliersOf(item);
    setChosen((current) => ({
      ...current,
      [item.id]: now.includes(supplierId)
        ? now.filter((id) => id !== supplierId)
        : [...now, supplierId],
    }));
  }
  async function submit() {
    setError("");
    const empty = lines.find(({ item }) => !suppliersOf(item).length);
    if (empty) return setError(`Choose a supplier for ${empty.item.partNumber}.`);
    const noEmail = data.suppliers.filter(
      (supplier) =>
        !supplier.email &&
        !supplier.extraEmails.length &&
        lines.some(({ item }) => suppliersOf(item).includes(supplier.id)),
    );
    if (noEmail.length)
      return setError(
        `Add an email for ${noEmail.map((supplier) => supplier.name).join(", ")} on Suppliers first.`,
      );
    setBusy(true);
    try {
      const wanted = new Map<string, Set<string>>();
      const all: Draft[] = [];
      for (const group of groups) {
        for (const { item } of group.lines)
          for (const id of suppliersOf(item))
            wanted.set(id, (wanted.get(id) ?? new Set()).add(item.partNumber.toUpperCase()));
        const saved = await act("prepareRfq", {
          bomItemIds: group.lines.map(({ item }) => item.id),
          supplierIdsByItem: Object.fromEntries(
            group.lines.map(({ item }) => [item.id, suppliersOf(item)]),
          ),
          quantitiesByItem: Object.fromEntries(
            group.lines.map(({ item }) => [
              item.id,
              (quantities[item.id] ?? item.quantity).split(/[\s,]+/).filter(Boolean),
            ]),
          ),
          responseDueDate: group.returnBy.date,
          requestedValidThrough: validUntil,
          askReturnDate: group.returnBy.ask,
        });
        all.push(...(await draftRfqEmails(act, saved.data?.rfqIds as string[])));
      }
      // An RFQ saved earlier can hold other parts too; only what was picked here goes out.
      const ready = all
        .map((draft) => ({
          ...draft,
          lines: draft.lines.filter((line) =>
            wanted.get(draft.supplierId)?.has(line.partNumber.toUpperCase()),
          ),
        }))
        .filter((draft) => draft.lines.length);
      setDrafts(ready);
      await openInOutlook(ready, rules, includeLastPo ? pos : null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The RFQ couldn't be saved.");
    } finally {
      setBusy(false);
    }
  }
  if (drafts)
    return (
      <Dialog
        title={`${drafts.length} ${drafts.length === 1 ? "email" : "emails"} ready`}
        description="Check each one in Outlook, then press Send."
        onClose={onClose}
      >
        <div className="modal-body">
          <ul className="draft-list">
            {drafts.map((draft, index) => (
              <li key={index}>
                <span>
                  <strong>{draft.supplier}</strong>
                  <small>
                    {[...draft.to, ...draft.cc.map((cc) => `cc ${cc}`)].join(", ")} ·{" "}
                    {draft.lines.length} {draft.lines.length === 1 ? "part" : "parts"}
                  </small>
                </span>
                <button
                  type="button"
                  className="button secondary compact"
                  onClick={() => void openInOutlook([draft], rules, includeLastPo ? pos : null)}
                >
                  Open again
                </button>
              </li>
            ))}
          </ul>
          <div className="notice info">
            If the emails didn&apos;t open on their own, open the browser&apos;s downloads and set
            .eml files to always open. That&apos;s needed once.
          </div>
          {error ? (
            <div className="notice error" role="alert">
              {error}
            </div>
          ) : null}
        </div>
        <footer className="modal-footer">
          <span>Nothing is sent until you press Send.</span>
          <button type="button" className="button primary" onClick={onClose}>
            Done
          </button>
        </footer>
      </Dialog>
    );
  const sample = groups[0];
  const preview = sample
    ? rfqText(
        {
          rfqNumber: "",
          proposals: [
            ...new Set(
              sample.lines.map(
                ({ bom }) => data.proposals.find((row) => row.id === bom.proposalId)?.number ?? "",
              ),
            ),
          ],
          supplier: "",
          to: [],
          cc: [],
          returnDate: sample.returnBy.date || isoDay(),
          askReturnDate: sample.returnBy.ask,
          validUntil: validUntil || isoDay(),
          lines: [],
        },
        rules,
      )
    : null;
  return (
    <Dialog title="Request quotes" onClose={onClose} busy={busy} wide>
      <FormShell
        busy={busy}
        error={error}
        label={`Open ${emailCount} ${emailCount === 1 ? "email" : "emails"} in Outlook`}
        onClose={onClose}
        note="Each supplier gets a separate email with the RFQ attached."
        disabled={!emailCount}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {groups
          .filter((group) => group.rule)
          .map(({ rule }) => (
            <div className="notice warning" key={rule!.id}>
              {rule!.notice}
            </div>
          ))}
        <div className="rfq-dates">
          {groups.map((group) => (
            <div className="rfq-return" key={group.key}>
              <Field
                label={
                  group.rule
                    ? `${group.rule.name} parts: return by`
                    : groups.length > 1
                      ? "Other parts: return by"
                      : "Return quotes by"
                }
              >
                <input
                  type="date"
                  min={isoDay()}
                  required
                  disabled={group.returnBy.ask}
                  value={group.returnBy.date}
                  onChange={(event) =>
                    setReturns((current) => ({
                      ...current,
                      [group.key]: { ...group.returnBy, date: event.target.value },
                    }))
                  }
                />
              </Field>
              <Switch
                checked={group.returnBy.ask}
                label="Ask when they can return it"
                onChange={(ask) =>
                  setReturns((current) => ({
                    ...current,
                    [group.key]: { ...group.returnBy, ask },
                  }))
                }
              />
            </div>
          ))}
          <Field label="Quotes valid until">
            <input
              type="date"
              min={isoDay()}
              required
              value={validUntil}
              onChange={(event) => setValidUntil(event.target.value)}
            />
          </Field>
          {latest.size ? (
            <Switch
              checked={includeLastPo}
              onChange={setIncludeLastPo}
              label="Include last PO number"
              hint={`${latest.size} of ${partNumbers.size} parts have one`}
            />
          ) : null}
        </div>
        {preview ? (
          <details className="email-preview">
            <summary>Email wording</summary>
            <p className="preserve-lines">{preview.body}</p>
            <small className="muted">
              The parts and quality clauses tables follow. Change the wording in Configuration, RFQs
              &amp; Sourcing.
              {rules.company ? "" : " Your company name isn't set there yet."}
            </small>
          </details>
        ) : null}
        <div className="search-field supplier-search">
          <Icon name="search" size={17} />
          <input
            placeholder="Add another supplier: search by name or commodity"
            aria-label="Search RFQ suppliers"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        {available.length ? (
          available.map((entry) => {
            const { item, bom } = entry;
            const checked = selected.has(item.id);
            const picks = picksFor(item);
            const audience = suppliersOf(item);
            const po = latest.get(item.partNumber.toUpperCase());
            const visible = search.trim()
              ? eligible.filter((supplier) =>
                  [supplier.name, supplier.email, ...supplier.commodityCodes]
                    .join(" ")
                    .toLowerCase()
                    .includes(search.trim().toLowerCase()),
                )
              : [
                  ...picks.map((pick) => pick.supplier),
                  ...eligible.filter(
                    (supplier) =>
                      audience.includes(supplier.id) &&
                      !picks.some((pick) => pick.supplier.id === supplier.id),
                  ),
                ];
            const rule = longLeadRule(item, rules);
            return (
              <section className={`rfq-demand-option${checked ? " checked" : ""}`} key={item.id}>
                <button
                  type="button"
                  className="demand-select"
                  aria-pressed={checked}
                  onClick={() =>
                    setSelected((current) => {
                      const next = new Set(current);
                      if (next.has(item.id)) next.delete(item.id);
                      else next.add(item.id);
                      return next;
                    })
                  }
                >
                  <span className="selection-box">
                    {checked ? <Icon name="check" size={16} /> : null}
                  </span>
                  <span>
                    <strong className="mono">
                      {item.partNumber} · Rev {item.revision}
                    </strong>
                    <small>
                      {item.description} · {bom.number}, {bom.name}
                      {primary.includes(entry) ? "" : " · another proposal needs this part too"}
                    </small>
                  </span>
                  {rule ? <Badge tone="amber">{rule.name}</Badge> : null}
                  <Badge>{item.quantity} units</Badge>
                </button>
                {checked ? (
                  <div className="rfq-demand-details">
                    <div className="rfq-line-facts">
                      <Field label="Quantities" hint="Separate with commas.">
                        <input
                          aria-label={`Quantities for ${bom.number} ${item.partNumber}`}
                          value={quantities[item.id] ?? item.quantity}
                          onChange={(event) =>
                            setQuantities((current) => ({
                              ...current,
                              [item.id]: event.target.value,
                            }))
                          }
                          required
                        />
                      </Field>
                      <span>
                        <small>Manufacturer part number</small>
                        <strong>{item.manufacturerPartNumber || "Not available"}</strong>
                        {item.manufacturerPartNumber && rules.stockSites.length ? (
                          <span className="stock-links">
                            Check stock:{" "}
                            {rules.stockSites.map((site) => (
                              <a
                                key={site.name}
                                href={site.url.replace(
                                  "{part}",
                                  encodeURIComponent(item.manufacturerPartNumber),
                                )}
                                target="_blank"
                                rel="noreferrer noopener"
                              >
                                {site.name}
                              </a>
                            ))}
                          </span>
                        ) : null}
                      </span>
                      <span>
                        <small>Last PO</small>
                        <strong>{po ? po.poNumber : pos ? "None found" : "Looking…"}</strong>
                        {po ? <small>{`${po.supplier}, ${formatDate(po.poDate)}`}</small> : null}
                      </span>
                      <span>
                        <small>Quality clauses</small>
                        <strong>{item.qualityClauses.join(", ") || "None"}</strong>
                      </span>
                    </div>
                    <div
                      className="supplier-choices"
                      role="group"
                      aria-label={`Suppliers for ${item.partNumber}`}
                    >
                      {visible.map((supplier) => {
                        const on = audience.includes(supplier.id);
                        const pick = picks.find((value) => value.supplier.id === supplier.id);
                        return (
                          <button
                            type="button"
                            aria-pressed={on}
                            className={`supplier-choice${on ? " selected" : ""}`}
                            key={supplier.id}
                            onClick={() => toggle(item, supplier.id)}
                          >
                            <span className="selection-box">
                              {on ? <Icon name="check" size={13} /> : null}
                            </span>
                            <span>
                              <strong>{supplier.name}</strong>
                              <small>{pick?.reason ?? "Added by hand"}</small>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {!visible.length ? (
                      <p className="field-hint">
                        No supplier has sold this part or serves its commodity code. Search above to
                        add one.
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </section>
            );
          })
        ) : (
          <EmptyState title="Nothing to quote" icon="send" />
        )}
      </FormShell>
    </Dialog>
  );
}
