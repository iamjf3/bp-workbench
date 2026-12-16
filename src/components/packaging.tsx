"use client";

import { useState, type FormEvent } from "react";
import type { FollowUp, PackagingRequest, Proposal, Workspace } from "@/shared/contracts";
import { csvDocument } from "@/domain/export";
import {
  bomTotals,
  centsText,
  distinctQuantities,
  packagingLines,
  packagingTotal,
  partKey,
  sizeText,
  unitPriceFor,
  type PackagingLine,
} from "@/domain/packaging";
import type { Act } from "./workbench";
import { SlideGroup, Switch } from "./motion";
import {
  Badge,
  Dialog,
  EmptyState,
  Field,
  FormShell,
  downloadContent,
  formatDate,
  money,
} from "./ui";

/** Common ways teams ask for packaging. Clicking one fills the field; it can still be edited. */
export const STANDARD_SUGGESTIONS = [
  "Please quote to the highest packaging standard you offer.",
  "Quote to MIL-STD-2073-1 military packaging, level and method as specified.",
  "Quote to ASTM D3951 commercial packaging.",
  "Best commercial practice for safe delivery.",
];
const SOURCES = [
  "Drawing or model",
  "Engineering",
  "Measured part",
  "Earlier packaging quote",
  "Customer",
];
const METHODS: Record<FollowUp["method"], string> = {
  SUPPLIER_PUSHBACK: "Packaging company needs dimensions",
  CONTACTED_ENGINEERING: "Contacted engineering",
  CHECKED_DRAWING: "Checked the drawing or model",
  MEASURED_PART: "Measured a part",
  ASKED_CUSTOMER: "Asked the customer",
  OTHER: "Other step",
};
const STATUS: Record<PackagingRequest["status"], { text: string; tone: string }> = {
  REQUESTED: { text: "Ready to send", tone: "neutral" },
  EXPORTED: { text: "Sent for quote", tone: "blue" },
  NEEDS_DIMENSIONS: { text: "Needs dimensions", tone: "amber" },
  QUOTED: { text: "Quoted", tone: "teal" },
};
const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const quantityText = (line: PackagingLine) =>
  line.quantities.map(
    (entry) => `${entry.bomNumber}: ${Number(entry.quantity).toLocaleString("en-US")}`,
  );

type Props = { data: Workspace; act: Act; proposal: Proposal };

/**
 * Packaging for the whole proposal: one line per delivered part, with every BOM's quantity, so
 * the packaging company gets one request for all the quantity scenarios.
 */
export function PackagingPanel({ data, act, proposal }: Props) {
  const manager = data.user.role === "MANAGER";
  const boms = data.boms.filter((row) => row.proposalId === proposal.id);
  const canToggle = manager || proposal.ownerId === data.user.id;
  const canEdit = canToggle || boms.some((bom) => bom.assigneeId === data.user.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<{
    line: PackagingLine;
    request?: PackagingRequest;
  } | null>(null);
  const [pricing, setPricing] = useState<{
    line: PackagingLine;
    request: PackagingRequest;
  } | null>(null);
  const [following, setFollowing] = useState<{
    line: PackagingLine;
    request: PackagingRequest;
    pushback: boolean;
  } | null>(null);
  const [choosing, setChoosing] = useState(false);
  // Parts left out of the next export. Everything is included unless unticked.
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const today = new Date().toISOString().slice(0, 10);
  const company = data.suppliers.find((row) => row.packagingCompany);
  const lines = packagingLines(boms, proposal.id);
  const mine = data.packaging.filter((row) => row.proposalId === proposal.id);
  const byKey = new Map(
    mine.map((request) => [partKey(request.partNumber, request.revision), request]),
  );
  const offBom = mine.filter(
    (request) => !lines.some((line) => line.key === partKey(request.partNumber, request.revision)),
  );
  const supplierName = (id: string) =>
    data.suppliers.find((row) => row.id === id)?.name ?? "Unknown supplier";
  const totals = bomTotals(lines, byKey, today);
  const sendable = company
    ? lines.filter((line) => byKey.get(line.key)?.supplierId === company.id)
    : [];
  const selected = sendable.filter((line) => !skipped.has(line.key));

  async function run(action: string, payload: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      await act(action, payload);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The change could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function exportSelected() {
    if (!company) return;
    const rows = selected.map((line) => ({ line, request: byKey.get(line.key)! }));
    const csv = csvDocument([
      ["Packaging request for quote", proposal.number, proposal.name],
      ["Packaging company", company.name],
      ["Prepared", today, "Nothing in this file is a purchase order."],
      [
        "Quantities",
        "Each row is one quantity scenario (BOM). Please quote a unit price for each quantity.",
      ],
      [],
      [
        "Part",
        "Revision",
        "Description",
        "Configuration",
        "Quantity",
        "What we can give",
        "Length",
        "Width",
        "Height",
        "Dimension unit",
        "Weight",
        "Weight unit",
        "Packaging standard to quote to",
        "Response due",
        "Quote valid through",
        "Notes",
      ],
      ...rows.flatMap(({ line, request }) =>
        line.quantities.map((entry) => [
          line.partNumber,
          line.revision,
          line.description,
          `${entry.bomNumber} ${entry.bomName}`.trim(),
          entry.quantity,
          request.basis === "PART_NUMBER_ONLY"
            ? "Part number only: please quote from your history for this part"
            : "Dimensions and weight below",
          request.length ?? "",
          request.width ?? "",
          request.height ?? "",
          request.length ? request.dimensionUnit : "",
          request.weight ?? "",
          request.weight ? request.weightUnit : "",
          request.standard,
          request.responseDueDate,
          request.requestedValidThrough,
          request.notes,
        ]),
      ),
    ]);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(csv));
    const sha256 = [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    setBusy(true);
    setError("");
    try {
      await act("exportPackagingRequests", {
        proposalId: proposal.id,
        requestIds: rows.map((row) => row.request.id),
        sha256,
      });
      const name = `${proposal.number}-packaging-${company.name}`.replace(/[^A-Za-z0-9._-]+/g, "-");
      downloadContent(`${name}.csv`, csv, "text/csv;charset=utf-8");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The export could not be recorded.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sbp-page" id="page-packaging" role="tabpanel" aria-labelledby="tab-packaging">
      <section className="panel">
        <header className="panel-header">
          <div>
            <span className="section-kicker">PACKAGING</span>
            <h2>Packaging for the whole proposal</h2>
          </div>
          <Switch
            checked={proposal.packagingRequired}
            label="Packaging needed"
            hint={
              canToggle
                ? "Turn off at any time; entries are kept."
                : "The proposal owner or a manager can change this."
            }
            disabled={!canToggle}
            busy={busy}
            onChange={(value) =>
              void run("updateProposal", {
                proposalId: proposal.id,
                expectedVersion: proposal.version,
                packagingRequired: value,
              })
            }
          />
        </header>
        {error ? (
          <div className="panel-body">
            <div className="notice error" role="alert">
              {error}
            </div>
          </div>
        ) : null}
        {!proposal.packagingRequired ? (
          <EmptyState
            title="Packaging isn’t needed for this proposal"
            detail={
              mine.length
                ? `${mine.length} packaging request${mine.length === 1 ? " is" : "s are"} kept and will come back if you turn Packaging needed on again.`
                : "Turn on Packaging needed to request packaging quotes for the delivered parts."
            }
          />
        ) : !lines.length ? (
          <EmptyState
            title="No delivered parts yet"
            detail="Packaging is requested for the top-level parts of this proposal’s BOMs."
          />
        ) : (
          <>
            <div className="panel-body packaging-company">
              <div>
                <small>Packaging company</small>
                <strong>{company?.name ?? "Not chosen yet"}</strong>
                {company && company.eligibility !== "ELIGIBLE" ? (
                  <Badge tone="amber">Not eligible right now</Badge>
                ) : null}
              </div>
              {manager ? (
                <button
                  type="button"
                  className="button secondary compact"
                  disabled={busy}
                  onClick={() => setChoosing(true)}
                >
                  {company ? "Change" : "Choose company"}
                </button>
              ) : !company ? (
                <small className="muted">Ask a manager to choose the packaging company.</small>
              ) : null}
            </div>
            <div className="panel-body packaging-table">
              <table className="data-table">
                <thead>
                  <tr>
                    <th className="check-cell">
                      <input
                        type="checkbox"
                        aria-label="Include every part in the export"
                        checked={sendable.length > 0 && selected.length === sendable.length}
                        disabled={!sendable.length}
                        onChange={(event) =>
                          setSkipped(
                            event.target.checked
                              ? new Set()
                              : new Set(sendable.map((line) => line.key)),
                          )
                        }
                      />
                    </th>
                    <th>Delivered part</th>
                    <th>Quantities</th>
                    <th>Size and weight</th>
                    <th>Packaging standard</th>
                    <th>Status</th>
                    <th className="is-number">Unit price</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line) => {
                    const request = byKey.get(line.key);
                    const expired =
                      request?.status === "QUOTED" && (request.quoteValidThrough ?? "") < today;
                    const canSend = sendable.includes(line);
                    const last = request?.followUps.at(-1);
                    return (
                      <tr key={line.key}>
                        <td className="check-cell">
                          <input
                            type="checkbox"
                            aria-label={`Include ${line.partNumber} in the export`}
                            disabled={!canSend}
                            checked={canSend && !skipped.has(line.key)}
                            onChange={(event) => {
                              const next = new Set(skipped);
                              if (event.target.checked) next.delete(line.key);
                              else next.add(line.key);
                              setSkipped(next);
                            }}
                          />
                        </td>
                        <td>
                          <strong className="mono">{line.partNumber}</strong>{" "}
                          <small className="muted">rev {line.revision}</small>
                          <br />
                          <small>{line.description}</small>
                        </td>
                        <td>
                          <span className="quantity-chips">
                            {quantityText(line).map((text) => (
                              <span key={text} className="quantity-chip">
                                {text}
                              </span>
                            ))}
                          </span>
                        </td>
                        <td>
                          {request ? (
                            <>
                              {sizeText(request)}
                              {request.dimensionsSource ? (
                                <>
                                  <br />
                                  <small className="muted">
                                    From {request.dimensionsSource.toLowerCase()}
                                  </small>
                                </>
                              ) : null}
                            </>
                          ) : (
                            <span className="muted">Not entered</span>
                          )}
                        </td>
                        <td className="packaging-standard">
                          {request?.standard ?? <span className="muted">Not entered</span>}
                        </td>
                        <td>
                          {request ? (
                            <Badge tone={expired ? "amber" : STATUS[request.status].tone}>
                              {expired ? "Price expired" : STATUS[request.status].text}
                            </Badge>
                          ) : (
                            <Badge tone="amber">Needs details</Badge>
                          )}
                          {request?.status === "NEEDS_DIMENSIONS" && request.pushbackNote ? (
                            <small className="followup-note">“{request.pushbackNote}”</small>
                          ) : null}
                          {last && last.method !== "SUPPLIER_PUSHBACK" ? (
                            <small className="followup-note">
                              {formatDate(last.at.slice(0, 10))} · {METHODS[last.method]}:{" "}
                              {last.note}
                            </small>
                          ) : null}
                        </td>
                        <td className="is-number">
                          {request?.status === "QUOTED" ? (
                            <>
                              {distinctQuantities(line).map((quantity) => {
                                const price = unitPriceFor(request.tierPrices, quantity);
                                return (
                                  <small key={quantity} className="tier-line">
                                    {Number(quantity).toLocaleString("en-US")}:{" "}
                                    {price
                                      ? money(price, request.currency ?? "USD", 6)
                                      : "not priced"}
                                  </small>
                                );
                              })}
                              <small className="muted">
                                until {formatDate(request.quoteValidThrough)}
                                {request.supplierId !== company?.id
                                  ? ` · from ${supplierName(request.supplierId)}`
                                  : ""}
                              </small>
                            </>
                          ) : null}
                        </td>
                        <td>
                          <div className="button-row packaging-actions">
                            <button
                              type="button"
                              className="button secondary compact"
                              disabled={!canEdit || busy || !company}
                              title={!company ? "Choose the packaging company first." : undefined}
                              onClick={() => setEditing({ line, request })}
                            >
                              {request ? "Edit" : "Add details"}
                            </button>
                            {request &&
                            request.status !== "QUOTED" &&
                            request.status !== "NEEDS_DIMENSIONS" ? (
                              <button
                                type="button"
                                className="button ghost compact"
                                disabled={!canEdit || busy}
                                onClick={() => setFollowing({ line, request, pushback: true })}
                              >
                                They need dimensions
                              </button>
                            ) : null}
                            {request?.status === "NEEDS_DIMENSIONS" ? (
                              <button
                                type="button"
                                className="button ghost compact"
                                disabled={!canEdit || busy}
                                onClick={() => setFollowing({ line, request, pushback: false })}
                              >
                                Log follow-up
                              </button>
                            ) : null}
                            {request ? (
                              <button
                                type="button"
                                className="button ghost compact"
                                disabled={!canEdit || busy}
                                onClick={() => setPricing({ line, request })}
                              >
                                {request.status === "QUOTED" ? "Update price" : "Record price"}
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {offBom.length ? (
                <p className="muted">
                  {offBom.length} earlier request{offBom.length === 1 ? " is" : "s are"} for parts
                  no longer on a BOM ({offBom.map((row) => row.partNumber).join(", ")}) and won’t be
                  exported.
                </p>
              ) : null}
            </div>
            <footer className="panel-body packaging-footer">
              <div className="packaging-totals">
                <strong>Packaging total by configuration</strong>
                {totals.map((row) => (
                  <span key={row.bomId}>
                    {row.bomNumber}
                    {row.bomName ? ` · ${row.bomName}` : ""}:{" "}
                    <strong>
                      {row.cents.size
                        ? [...row.cents]
                            .map(([currency, cents]) => money(centsText(cents), currency))
                            .join(" + ")
                        : "No current prices"}
                    </strong>{" "}
                    <small className="muted">
                      ({row.priced} of {row.lines} {row.lines === 1 ? "part" : "parts"} priced)
                    </small>
                  </span>
                ))}
                <small className="muted">
                  Priced separately from the parts. Setup charges are counted in each configuration.
                </small>
              </div>
              {company ? (
                <button
                  type="button"
                  className="button primary"
                  disabled={!canEdit || busy || !selected.length}
                  onClick={() => void exportSelected()}
                >
                  Export {selected.length === sendable.length ? "all" : selected.length} for{" "}
                  {company.name}
                </button>
              ) : null}
            </footer>
            <div className="panel-note">
              One export covers every part and every BOM quantity on this proposal; untick parts to
              resend only some. Exports are CSV files to send yourself; nothing is emailed. If the
              packaging company can’t quote from the part number, mark it, log each step you take to
              get dimensions, then enter them and send again. Changing the size, weight, what you
              can give or the standard clears a price recorded for the old request.
            </div>
          </>
        )}
      </section>
      {editing ? (
        <PackagingDialog
          data={data}
          act={act}
          proposal={proposal}
          line={editing.line}
          request={editing.request}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {following ? (
        <FollowUpDialog
          act={act}
          line={following.line}
          request={following.request}
          pushback={following.pushback}
          onClose={() => setFollowing(null)}
        />
      ) : null}
      {choosing ? (
        <PackagingCompanyDialog data={data} act={act} onClose={() => setChoosing(false)} />
      ) : null}
      {pricing ? (
        <PackagingPriceDialog
          act={act}
          line={pricing.line}
          request={pricing.request}
          onClose={() => setPricing(null)}
        />
      ) : null}
    </div>
  );
}

function useSubmit(act: Act, onClose: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(action: string, payload: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      await act(action, payload);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The change could not be saved.");
      setBusy(false);
    }
  }
  return { busy, error, submit };
}

function PackagingDialog({
  data,
  act,
  proposal,
  line,
  request,
  onClose,
}: {
  data: Workspace;
  act: Act;
  proposal: Proposal;
  line: PackagingLine;
  request?: PackagingRequest;
  onClose: () => void;
}) {
  const [standard, setStandard] = useState(request?.standard ?? "");
  const [basis, setBasis] = useState<PackagingRequest["basis"]>(request?.basis ?? "DIMENSIONS");
  const { busy, error, submit } = useSubmit(act, onClose);
  // The version the form opened with: a save after someone else's edit is refused, not overwritten.
  const [opened] = useState(request?.version);
  const company = data.suppliers.find((row) => row.packagingCompany);
  const value = (form: Record<string, string>, name: string) => (form[name] ?? "").trim() || null;
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    void submit("savePackagingRequest", {
      ...(request ? { requestId: request.id, expectedVersion: opened } : {}),
      proposalId: proposal.id,
      partNumber: line.partNumber,
      revision: line.revision,
      basis,
      length: value(form, "length"),
      width: value(form, "width"),
      height: value(form, "height"),
      dimensionUnit: form.dimensionUnit ?? request?.dimensionUnit ?? "IN",
      weight: value(form, "weight"),
      weightUnit: form.weightUnit ?? request?.weightUnit ?? "LB",
      dimensionsSource: (form.dimensionsSource ?? "").trim(),
      standard: standard.trim(),
      responseDueDate: form.responseDueDate,
      requestedValidThrough: form.requestedValidThrough,
      notes: form.notes.trim(),
    });
  }
  const measure = (name: "length" | "width" | "height", label: string) => (
    <input
      aria-label={label}
      placeholder={label}
      name={name}
      inputMode="decimal"
      defaultValue={request?.[name] ?? ""}
      pattern="\d{1,9}(\.\d{1,3})?"
    />
  );
  return (
    <Dialog
      title={`Packaging for ${line.partNumber}`}
      description={`Quantities: ${quantityText(line).join(" · ")}. Sent to ${company?.name ?? "the packaging company"} in one request with the standard to quote to.`}
      onClose={onClose}
      busy={busy}
      wide
    >
      <FormShell error={error} busy={busy} label="Save request" onSubmit={save} onClose={onClose}>
        <div className="form-grid">
          <div className="full-span">
            <span className="field-label">What can we give the packaging company?</span>
            <SlideGroup
              active={basis}
              className="segmented"
              role="group"
              aria-label="What we can give"
            >
              <button
                type="button"
                aria-pressed={basis === "DIMENSIONS"}
                className={basis === "DIMENSIONS" ? "selected" : ""}
                onClick={() => setBasis("DIMENSIONS")}
              >
                Dimensions and weight
              </button>
              <button
                type="button"
                aria-pressed={basis === "PART_NUMBER_ONLY"}
                className={basis === "PART_NUMBER_ONLY" ? "selected" : ""}
                onClick={() => setBasis("PART_NUMBER_ONLY")}
              >
                Part number only
              </button>
            </SlideGroup>
          </div>
          {basis === "DIMENSIONS" ? (
            <>
              <div className="full-span">
                <Field
                  label="Length × width × height"
                  hint="All three together, or leave them blank if only the weight is known."
                  optional
                >
                  <span className="dimension-inputs">
                    {measure("length", "Length")}
                    <span aria-hidden="true">×</span>
                    {measure("width", "Width")}
                    <span aria-hidden="true">×</span>
                    {measure("height", "Height")}
                    <select
                      name="dimensionUnit"
                      defaultValue={request?.dimensionUnit ?? "IN"}
                      aria-label="Dimension unit"
                    >
                      <option value="IN">in</option>
                      <option value="CM">cm</option>
                    </select>
                  </span>
                </Field>
              </div>
              <Field label="Weight" optional>
                <span className="input-with-unit">
                  <input
                    aria-label="Weight"
                    name="weight"
                    inputMode="decimal"
                    defaultValue={request?.weight ?? ""}
                    pattern="\d{1,9}(\.\d{1,3})?"
                  />
                  <select
                    name="weightUnit"
                    defaultValue={request?.weightUnit ?? "LB"}
                    aria-label="Weight unit"
                  >
                    <option value="LB">lb</option>
                    <option value="KG">kg</option>
                  </select>
                </span>
              </Field>
              <Field label="Where they came from" optional>
                <input
                  name="dimensionsSource"
                  list="dimension-sources"
                  maxLength={200}
                  defaultValue={request?.dimensionsSource ?? ""}
                  placeholder="For example: Engineering"
                />
              </Field>
              <datalist id="dimension-sources">
                {SOURCES.map((text) => (
                  <option key={text} value={text} />
                ))}
              </datalist>
            </>
          ) : (
            <div className="full-span notice info">
              The packaging company quotes from its own history for {line.partNumber}. If it can’t,
              mark the request with They need dimensions, log how you get them (engineering, the
              drawing, measuring a part), then enter them here and send again.
            </div>
          )}
          <div className="full-span">
            <Field
              label="Packaging standard to quote to"
              hint="Required. Name a specification, or say how to quote, such as the highest standard."
            >
              <textarea
                name="standard"
                rows={2}
                maxLength={1000}
                minLength={3}
                required
                value={standard}
                onChange={(event) => setStandard(event.target.value)}
                placeholder="For example: Quote to MIL-STD-2073-1, or please quote to the highest standard"
              />
            </Field>
            <div className="chips standard-chips" aria-label="Common standards">
              {STANDARD_SUGGESTIONS.map((text) => (
                <button
                  key={text}
                  type="button"
                  className="chip-button"
                  onClick={() => setStandard(text)}
                >
                  {text}
                </button>
              ))}
            </div>
          </div>
          <Field label="Response due">
            <input
              type="date"
              name="responseDueDate"
              defaultValue={request?.responseDueDate ?? day(7)}
              required
            />
          </Field>
          <Field label="Quote valid through">
            <input
              type="date"
              name="requestedValidThrough"
              defaultValue={request?.requestedValidThrough ?? day(90)}
              required
            />
          </Field>
          <div className="full-span">
            <Field label="Notes for the packaging company" optional>
              <textarea name="notes" rows={2} maxLength={2000} defaultValue={request?.notes} />
            </Field>
          </div>
        </div>
        {request && request.status !== "REQUESTED" ? (
          <div className="notice warning">
            Changing the size, weight, what you can give or the standard makes this a new request
            {request.status === "QUOTED" ? ": the recorded price is cleared and" : ", and"} it will
            need sending again.
          </div>
        ) : null}
      </FormShell>
    </Dialog>
  );
}

function FollowUpDialog({
  act,
  line,
  request,
  pushback,
  onClose,
}: {
  act: Act;
  line: PackagingLine;
  request: PackagingRequest;
  pushback: boolean;
  onClose: () => void;
}) {
  const { busy, error, submit } = useSubmit(act, onClose);
  const [opened] = useState(request.version);
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    void submit("logPackagingFollowUp", {
      requestId: request.id,
      expectedVersion: opened,
      method: pushback ? "SUPPLIER_PUSHBACK" : form.method,
      note: form.note.trim(),
    });
  }
  return (
    <Dialog
      title={
        pushback ? `${line.partNumber}: they need dimensions` : `Follow-up for ${line.partNumber}`
      }
      description={
        pushback
          ? "Record what the packaging company asked for. The part is marked Needs dimensions until you enter them."
          : "Log each step taken to get the dimensions, so anyone can see where it stands."
      }
      onClose={onClose}
      busy={busy}
    >
      <FormShell
        error={error}
        busy={busy}
        label={pushback ? "Mark as needing dimensions" : "Log follow-up"}
        onSubmit={save}
        onClose={onClose}
      >
        <div className="form-grid">
          {!pushback ? (
            <div className="full-span">
              <Field label="What you did">
                <select name="method" defaultValue="CONTACTED_ENGINEERING">
                  {(Object.keys(METHODS) as FollowUp["method"][])
                    .filter((method) => method !== "SUPPLIER_PUSHBACK")
                    .map((method) => (
                      <option key={method} value={method}>
                        {METHODS[method]}
                      </option>
                    ))}
                </select>
              </Field>
            </div>
          ) : null}
          <div className="full-span">
            <Field label={pushback ? "What they need" : "Note"}>
              <textarea
                name="note"
                rows={3}
                maxLength={1000}
                required
                placeholder={
                  pushback
                    ? "For example: No history for this part; need L × W × H and weight."
                    : "For example: Emailed the design engineer for the envelope drawing."
                }
              />
            </Field>
          </div>
        </div>
        {request.followUps.length ? (
          <ol className="followup-trail">
            {request.followUps.map((entry, index) => (
              <li key={index}>
                <strong>{METHODS[entry.method]}</strong> · {formatDate(entry.at.slice(0, 10))} ·{" "}
                {entry.by}
                <br />
                {entry.note}
              </li>
            ))}
          </ol>
        ) : null}
      </FormShell>
    </Dialog>
  );
}

function PackagingPriceDialog({
  act,
  line,
  request,
  onClose,
}: {
  act: Act;
  line: PackagingLine;
  request: PackagingRequest;
  onClose: () => void;
}) {
  const { busy, error, submit } = useSubmit(act, onClose);
  const [opened] = useState(request.version);
  const quantities = distinctQuantities(line);
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    void submit("recordPackagingQuote", {
      requestId: request.id,
      expectedVersion: opened,
      tierPrices: quantities
        .map((quantity) => ({ quantity, unitPrice: (form[`price-${quantity}`] ?? "").trim() }))
        .filter((row) => row.unitPrice),
      setupCharge: form.setupCharge.trim() || "0",
      currency: form.currency,
      leadTimeDays: Number(form.leadTimeDays),
      validThrough: form.validThrough,
      quoteReference: form.quoteReference.trim(),
    });
  }
  const first = request.tierPrices[0];
  return (
    <Dialog
      title={`Packaging price for ${line.partNumber}`}
      description={`Quoted to: ${request.standard}`}
      onClose={onClose}
      busy={busy}
    >
      <FormShell error={error} busy={busy} label="Record price" onSubmit={save} onClose={onClose}>
        <div className="form-grid">
          {quantities.map((quantity) => (
            <Field
              key={quantity}
              label={`Unit price at ${Number(quantity).toLocaleString("en-US")}`}
              hint={line.quantities
                .filter((entry) => entry.quantity === quantity)
                .map((entry) => entry.bomNumber)
                .join(", ")}
            >
              <input
                name={`price-${quantity}`}
                inputMode="decimal"
                defaultValue={
                  request.tierPrices.find((row) => row.quantity === quantity)?.unitPrice ?? ""
                }
                pattern="\d{1,13}(\.\d{1,6})?"
              />
            </Field>
          ))}
          <Field label="Setup charge" optional>
            <input
              name="setupCharge"
              inputMode="decimal"
              defaultValue={request.setupCharge ?? "0"}
              pattern="\d{1,15}(\.\d{1,2})?"
            />
          </Field>
          <Field label="Currency">
            <select name="currency" defaultValue={request.currency ?? "USD"}>
              {["USD", "EUR", "GBP", "CAD"].map((code) => (
                <option key={code}>{code}</option>
              ))}
            </select>
          </Field>
          <Field label="Lead time (days)">
            <input
              name="leadTimeDays"
              type="number"
              min={0}
              max={3650}
              defaultValue={request.leadTimeDays ?? 14}
              required
            />
          </Field>
          <Field label="Price valid through">
            <input
              type="date"
              name="validThrough"
              defaultValue={request.quoteValidThrough ?? request.requestedValidThrough}
              required
            />
          </Field>
          <div className="full-span">
            <Field
              label="Quote reference"
              hint="The packaging company’s quote number or where the quote is filed."
            >
              <input
                name="quoteReference"
                defaultValue={request.quoteReference}
                maxLength={2000}
                required
              />
            </Field>
          </div>
        </div>
        <p className="muted">
          A quantity left blank uses the price for the next smaller quantity entered.
          {first
            ? ` Recorded: ${money(packagingTotal(first.quantity, first.unitPrice, request.setupCharge ?? "0"), request.currency ?? "USD")} at ${Number(first.quantity).toLocaleString("en-US")} including setup.`
            : ""}
        </p>
      </FormShell>
    </Dialog>
  );
}

/** A manager picks the one company packaging is quoted with. */
function PackagingCompanyDialog({
  data,
  act,
  onClose,
}: {
  data: Workspace;
  act: Act;
  onClose: () => void;
}) {
  const current = data.suppliers.find((row) => row.packagingCompany);
  // The company the dialog opened with, so a change someone else made meanwhile is a conflict.
  const [opened] = useState(current?.id ?? null);
  const { busy, error, submit } = useSubmit(act, onClose);
  const eligible = data.suppliers.filter((row) => row.eligibility === "ELIGIBLE");
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const supplierId = String(new FormData(event.currentTarget).get("supplierId") || "");
    void submit("setPackagingCompany", { supplierId, expectedCurrentId: opened });
  }
  return (
    <Dialog
      title="Packaging company"
      description="Every packaging request is quoted with this one company."
      onClose={onClose}
      busy={busy}
    >
      <FormShell error={error} busy={busy} label="Save company" onSubmit={save} onClose={onClose}>
        <Field label="Company" hint="Only eligible suppliers can be chosen.">
          <select name="supplierId" defaultValue={current?.id ?? ""} required>
            <option value="" disabled>
              Choose a supplier
            </option>
            {eligible.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </select>
        </Field>
        {current ? (
          <div className="notice info">
            Requests not yet priced move to the new company and need exporting again. Recorded
            prices stay with {current.name}.
          </div>
        ) : null}
      </FormShell>
    </Dialog>
  );
}

/** The proposal's own Packaging needed switch, for the proposal header. */
export function PackagingSwitch({
  data,
  act,
  proposal,
}: {
  data: Workspace;
  act: Act;
  proposal: Proposal;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const allowed = data.user.role === "MANAGER" || proposal.ownerId === data.user.id;
  return (
    <span className="packaging-switch">
      <small>Packaging</small>
      <Switch
        checked={proposal.packagingRequired}
        label={proposal.packagingRequired ? "Needed" : "Not needed"}
        disabled={!allowed}
        busy={busy}
        onChange={async (value) => {
          setBusy(true);
          setError("");
          try {
            await act("updateProposal", {
              proposalId: proposal.id,
              expectedVersion: proposal.version,
              packagingRequired: value,
            });
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Couldn’t save.");
          } finally {
            setBusy(false);
          }
        }}
      />
      {error ? (
        <small className="field-error" role="alert">
          {error}
        </small>
      ) : null}
    </span>
  );
}
