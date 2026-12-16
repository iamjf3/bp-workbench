"use client";

import { useState, type FormEvent } from "react";
import type { Bom, BomItem, PackagingRequest, Proposal, Workspace } from "@/shared/contracts";
import { csvDocument } from "@/domain/export";
import { centsText, packagingTotal } from "@/domain/packaging";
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

const STATUS: Record<PackagingRequest["status"], { text: string; tone: string }> = {
  REQUESTED: { text: "Ready to send", tone: "neutral" },
  EXPORTED: { text: "Sent for quote", tone: "blue" },
  QUOTED: { text: "Quoted", tone: "teal" },
};

type Props = {
  data: Workspace;
  act: Act;
  proposal: Proposal;
  bom: Bom | undefined;
  boms: Bom[];
  onSelectBom: (id: string) => void;
};

export function PackagingPanel({ data, act, proposal, bom, boms, onSelectBom }: Props) {
  const manager = data.user.role === "MANAGER";
  const canToggle = manager || proposal.ownerId === data.user.id;
  const canEdit = Boolean(bom && (manager || bom.assigneeId === data.user.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<{ item: BomItem; request?: PackagingRequest } | null>(
    null,
  );
  const [pricing, setPricing] = useState<{ item: BomItem; request: PackagingRequest } | null>(null);
  const today = new Date().toISOString().slice(0, 10);
  // Delivered items: the top level of the BOM.
  const delivered = (bom?.items ?? []).filter((item) => !item.parentId);
  const byItem = new Map(data.packaging.map((request) => [request.bomItemId, request]));
  const requests = delivered
    .map((item) => byItem.get(item.id))
    .filter((row): row is PackagingRequest => !!row);
  const supplierName = (id: string) =>
    data.suppliers.find((row) => row.id === id)?.name ?? "Unknown supplier";
  const totals = new Map<string, bigint>();
  for (const item of delivered) {
    const request = byItem.get(item.id);
    if (
      request?.status === "QUOTED" &&
      request.unitPrice &&
      request.currency &&
      (request.quoteValidThrough ?? "") >= today
    ) {
      const total = packagingTotal(item.quantity, request.unitPrice, request.setupCharge ?? "0");
      totals.set(
        request.currency,
        (totals.get(request.currency) ?? 0n) + BigInt(total.replace(".", "")),
      );
    }
  }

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

  async function exportFor(supplierId: string) {
    const rows = delivered
      .map((item) => ({ item, request: byItem.get(item.id) }))
      .filter(
        (entry): entry is { item: BomItem; request: PackagingRequest } =>
          entry.request?.supplierId === supplierId,
      );
    const csv = csvDocument([
      ["Packaging request for quote", proposal.number, bom?.number ?? ""],
      [
        "Prepared",
        new Date().toISOString().slice(0, 10),
        "Nothing in this file is a purchase order.",
      ],
      [],
      [
        "Part",
        "Revision",
        "Description",
        "Quantity",
        "Height",
        "Height unit",
        "Weight",
        "Weight unit",
        "Packaging standard to quote to",
        "Response due",
        "Quote valid through",
        "Notes",
      ],
      ...rows.map(({ item, request }) => [
        item.partNumber,
        item.revision,
        item.description,
        item.quantity,
        request.height,
        request.heightUnit,
        request.weight,
        request.weightUnit,
        request.standard,
        request.responseDueDate,
        request.requestedValidThrough,
        request.notes,
      ]),
    ]);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(csv));
    const sha256 = [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    setBusy(true);
    setError("");
    try {
      await act("exportPackagingRequests", {
        requestIds: rows.map((row) => row.request.id),
        sha256,
      });
      const name =
        `${proposal.number}-${bom?.number}-packaging-${supplierName(supplierId)}`.replace(
          /[^A-Za-z0-9._-]+/g,
          "-",
        );
      downloadContent(`${name}.csv`, csv, "text/csv;charset=utf-8");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The export could not be recorded.");
    } finally {
      setBusy(false);
    }
  }

  const supplierIds = [...new Set(requests.map((request) => request.supplierId))];
  return (
    <div className="sbp-page" id="page-packaging" role="tabpanel" aria-labelledby="tab-packaging">
      <section className="panel">
        <header className="panel-header">
          <div>
            <span className="section-kicker">PACKAGING</span>
            <h2>Packaging for delivered items</h2>
          </div>
          <Switch
            checked={proposal.packagingRequired}
            label="Packaging needed"
            hint={canToggle ? undefined : "The proposal owner or a manager can change this."}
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
            detail="Turn on Packaging needed to enter each delivered item’s size, weight and packaging standard and request packaging quotes."
          />
        ) : !bom ? (
          <EmptyState
            title="Add a BOM first"
            detail="Packaging is requested for the top-level items of a BOM."
          />
        ) : (
          <>
            {boms.length > 1 ? (
              <div className="panel-body">
                <SlideGroup active={bom.id} className="segmented" role="group" aria-label="BOM">
                  {boms.map((row) => (
                    <button
                      key={row.id}
                      type="button"
                      aria-pressed={row.id === bom.id}
                      className={row.id === bom.id ? "selected" : ""}
                      onClick={() => onSelectBom(row.id)}
                    >
                      {row.number}
                    </button>
                  ))}
                </SlideGroup>
              </div>
            ) : null}
            <div className="panel-body packaging-table">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Delivered item</th>
                    <th className="is-number">Quantity</th>
                    <th>Size and weight</th>
                    <th>Packaging standard</th>
                    <th>Supplier</th>
                    <th>Status</th>
                    <th className="is-number">Packaging price</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {delivered.map((item) => {
                    const request = byItem.get(item.id);
                    const expired =
                      request?.status === "QUOTED" && (request.quoteValidThrough ?? "") < today;
                    return (
                      <tr key={item.id}>
                        <td>
                          <strong className="mono">{item.partNumber}</strong>{" "}
                          <small className="muted">rev {item.revision}</small>
                          <br />
                          <small>{item.description}</small>
                        </td>
                        <td className="is-number">
                          {Number(item.quantity).toLocaleString("en-US")}
                        </td>
                        <td>
                          {request ? (
                            <>
                              {request.height} {request.heightUnit.toLowerCase()} high ·{" "}
                              {request.weight} {request.weightUnit.toLowerCase()}
                            </>
                          ) : (
                            <span className="muted">Not entered</span>
                          )}
                        </td>
                        <td className="packaging-standard">
                          {request?.standard ?? <span className="muted">Not entered</span>}
                        </td>
                        <td>{request ? supplierName(request.supplierId) : ""}</td>
                        <td>
                          {request ? (
                            <Badge tone={expired ? "amber" : STATUS[request.status].tone}>
                              {expired ? "Price expired" : STATUS[request.status].text}
                            </Badge>
                          ) : (
                            <Badge tone="amber">Needs dimensions</Badge>
                          )}
                        </td>
                        <td className="is-number">
                          {request?.status === "QUOTED" && request.unitPrice ? (
                            <>
                              {money(
                                packagingTotal(
                                  item.quantity,
                                  request.unitPrice,
                                  request.setupCharge ?? "0",
                                ),
                                request.currency ?? "USD",
                              )}
                              <br />
                              <small className="muted">
                                until {formatDate(request.quoteValidThrough)}
                              </small>
                            </>
                          ) : (
                            ""
                          )}
                        </td>
                        <td>
                          <div className="button-row nowrap">
                            <button
                              type="button"
                              className="button secondary compact"
                              disabled={!canEdit || busy}
                              onClick={() => setEditing({ item, request })}
                            >
                              {request ? "Edit" : "Add dimensions"}
                            </button>
                            {request ? (
                              <button
                                type="button"
                                className="button ghost compact"
                                disabled={!canEdit || busy}
                                onClick={() => setPricing({ item, request })}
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
              {!delivered.length ? <p className="muted">This BOM has no lines yet.</p> : null}
            </div>
            <footer className="panel-body packaging-footer">
              <div>
                <strong>Packaging total</strong>{" "}
                {totals.size
                  ? [...totals]
                      .map(([currency, cents]) => money(centsText(cents), currency))
                      .join(" + ")
                  : "No current prices yet"}
                <br />
                <small className="muted">
                  Priced separately from the parts.{" "}
                  {requests.filter((row) => row.status === "QUOTED").length} of {delivered.length}{" "}
                  items quoted.
                </small>
              </div>
              <div className="button-row">
                {supplierIds.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="button primary compact"
                    disabled={!canEdit || busy}
                    onClick={() => void exportFor(id)}
                  >
                    Export request for {supplierName(id)}
                  </button>
                ))}
              </div>
            </footer>
            <div className="panel-note">
              Exports are CSV files to send yourself; nothing is emailed. Each request says the
              packaging standard to quote to. Changing an item’s size, weight, standard or supplier
              clears a price recorded for the old request.
            </div>
          </>
        )}
      </section>
      {editing && bom ? (
        <PackagingDialog
          data={data}
          act={act}
          bom={bom}
          item={editing.item}
          request={editing.request}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {pricing ? (
        <PackagingPriceDialog
          act={act}
          item={pricing.item}
          request={pricing.request}
          onClose={() => setPricing(null)}
        />
      ) : null}
    </div>
  );
}

function PackagingDialog({
  data,
  act,
  bom,
  item,
  request,
  onClose,
}: {
  data: Workspace;
  act: Act;
  bom: Bom;
  item: BomItem;
  request?: PackagingRequest;
  onClose: () => void;
}) {
  const [standard, setStandard] = useState(request?.standard ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // The version the form opened with: a save after someone else's edit is refused, not overwritten.
  const [opened] = useState(request?.version);
  const eligible = data.suppliers.filter((row) => row.eligibility === "ELIGIBLE");
  const inWeek = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  const inQuarter = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    setBusy(true);
    setError("");
    try {
      await act("savePackagingRequest", {
        ...(request ? { requestId: request.id, expectedVersion: opened } : {}),
        bomItemId: item.id,
        supplierId: form.supplierId,
        height: form.height.trim(),
        heightUnit: form.heightUnit,
        weight: form.weight.trim(),
        weightUnit: form.weightUnit,
        standard: standard.trim(),
        responseDueDate: form.responseDueDate,
        requestedValidThrough: form.requestedValidThrough,
        notes: form.notes.trim(),
      });
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The request could not be saved.");
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={`Packaging for ${item.partNumber}`}
      description={`${bom.number} · quantity ${Number(item.quantity).toLocaleString("en-US")}. These go to the packaging supplier with the standard to quote to.`}
      onClose={onClose}
      busy={busy}
    >
      <FormShell
        error={error}
        busy={busy}
        label="Save request"
        onSubmit={(event) => void submit(event)}
        onClose={onClose}
      >
        <div className="form-grid">
          <div className="full-span">
            <Field label="Packaging supplier">
              <select name="supplierId" defaultValue={request?.supplierId ?? ""} required>
                <option value="" disabled>
                  Choose an eligible supplier
                </option>
                {eligible.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Height">
            <span className="input-with-unit">
              <input
                aria-label="Height"
                name="height"
                inputMode="decimal"
                defaultValue={request?.height}
                required
                pattern="\d{1,9}(\.\d{1,3})?"
              />
              <select
                name="heightUnit"
                defaultValue={request?.heightUnit ?? "IN"}
                aria-label="Height unit"
              >
                <option value="IN">in</option>
                <option value="CM">cm</option>
              </select>
            </span>
          </Field>
          <Field label="Weight">
            <span className="input-with-unit">
              <input
                aria-label="Weight"
                name="weight"
                inputMode="decimal"
                defaultValue={request?.weight}
                required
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
              defaultValue={request?.responseDueDate ?? inWeek}
              required
            />
          </Field>
          <Field label="Quote valid through">
            <input
              type="date"
              name="requestedValidThrough"
              defaultValue={request?.requestedValidThrough ?? inQuarter}
              required
            />
          </Field>
          <div className="full-span">
            <Field label="Notes for the supplier" optional>
              <textarea name="notes" rows={2} maxLength={2000} defaultValue={request?.notes} />
            </Field>
          </div>
        </div>
        {request?.status === "QUOTED" ? (
          <div className="notice warning">
            Changing the supplier, size, weight or standard clears the price recorded for this
            request.
          </div>
        ) : null}
      </FormShell>
    </Dialog>
  );
}

function PackagingPriceDialog({
  act,
  item,
  request,
  onClose,
}: {
  act: Act;
  item: BomItem;
  request: PackagingRequest;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [opened] = useState(request.version);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget)) as Record<string, string>;
    setBusy(true);
    setError("");
    try {
      await act("recordPackagingQuote", {
        requestId: request.id,
        expectedVersion: opened,
        unitPrice: form.unitPrice.trim(),
        setupCharge: form.setupCharge.trim() || "0",
        currency: form.currency,
        leadTimeDays: Number(form.leadTimeDays),
        validThrough: form.validThrough,
        quoteReference: form.quoteReference.trim(),
      });
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The price could not be saved.");
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={`Packaging price for ${item.partNumber}`}
      description={`Quoted to: ${request.standard}`}
      onClose={onClose}
      busy={busy}
    >
      <FormShell
        error={error}
        busy={busy}
        label="Record price"
        onSubmit={(event) => void submit(event)}
        onClose={onClose}
      >
        <div className="form-grid">
          <Field label="Unit price">
            <input
              name="unitPrice"
              inputMode="decimal"
              defaultValue={request.unitPrice ?? ""}
              required
              pattern="\d{1,13}(\.\d{1,6})?"
            />
          </Field>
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
          <Field
            label="Quote reference"
            hint="The supplier’s quote number or where the quote is filed."
          >
            <input
              name="quoteReference"
              defaultValue={request.quoteReference}
              maxLength={2000}
              required
            />
          </Field>
        </div>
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
