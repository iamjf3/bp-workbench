"use client";

import { SlideGroup, Switch } from "./motion";
import { useState } from "react";
import { SOCIOECONOMIC, SOURCING_BASES, type SourcingBasis } from "@/shared/contracts";
import { SOCIOECONOMIC_LABELS } from "@/domain/smallBusiness";
import type { PriceTier, Quote, Workspace } from "@/shared/contracts";
import { compatibleQuote, quoteCost, undatedPrice } from "@/domain/commercial";
import { recommendSuppliers } from "@/domain/sourcing";
import type { Act } from "./workbench";
import { go } from "./navigation";
import { PartPicker, PoHistoryPanel, fetchBom, useDataSources } from "./data-sources";
import type { PartMatch, SourceBom } from "@/shared/dataSources";
import {
  Badge,
  Dialog,
  EmptyState,
  Field,
  FormShell,
  Icon,
  formatDate,
  kindLabel,
  label,
  money,
  values,
} from "./ui";

export type DialogState = {
  type:
    | "contract"
    | "proposal"
    | "bom"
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
type Props = { data: Workspace; dialog: DialogState; act: Act; onClose: () => void };

function useSave(act: Act, onClose: () => void) {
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

function qualityLines(value: FormDataEntryValue | undefined) {
  return String(value || "")
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean);
}
function strings(value: FormDataEntryValue | undefined) {
  return String(value || "")
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter(Boolean);
}
function isoDay(offset = 0) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}
function inputText(value: FormDataEntryValue | undefined) {
  return String(value || "").trim();
}

/** One-time charges on the pricing form, in the standard BOM template's order where it has them. */
const CHARGE_FIELDS = [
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

export function WorkspaceDialogs(props: Props) {
  switch (props.dialog.type) {
    case "contract":
      return <ContractDialog {...props} />;
    case "proposal":
      return <ProposalDialog {...props} />;
    case "bom":
      return <BomDialog {...props} />;
    case "item":
      return <ItemDialog {...props} />;
    case "assign":
      return <AssignDialog {...props} />;
    case "quote":
      return <QuoteDialog {...props} />;
    case "quoteDetails":
      return <QuoteDetailsDialog {...props} />;
    case "compare":
      return <CompareDialog {...props} />;
    case "rfq":
      return <RfqDialog {...props} />;
    case "review":
      return <ReviewDialog {...props} />;
    case "supplier":
      return <SupplierDialog {...props} />;
  }
}

function ContractDialog({ act, onClose }: Props) {
  const { busy, error, save } = useSave(act, onClose);
  return (
    <Dialog
      title="Create a contract"
      description="A contract groups related proposals. Enter only information approved for this workspace."
      onClose={onClose}
      busy={busy}
    >
      <FormShell
        busy={busy}
        error={error}
        label="Create contract"
        onClose={onClose}
        onSubmit={(event) => {
          event.preventDefault();
          const input = values(event.currentTarget);
          void save("createContract", {
            number: inputText(input.number),
            name: inputText(input.name),
            customer: inputText(input.customer),
          });
        }}
      >
        <div className="form-grid">
          <Field label="Contract number">
            <input
              name="number"
              required
              maxLength={80}
              autoFocus
              placeholder="Contract reference"
            />
          </Field>
          <Field label="Customer">
            <input name="customer" required maxLength={200} placeholder="Customer name" />
          </Field>
          <div className="full-span">
            <Field label="Contract name">
              <input name="name" required maxLength={200} placeholder="Descriptive contract name" />
            </Field>
          </div>
        </div>
      </FormShell>
    </Dialog>
  );
}

const NEW = "new";

function ProposalDialog({ data, dialog, act, onClose }: Props) {
  const proposal = data.proposals.find((row) => row.id === dialog.proposalId);
  const [contractId, setContractId] = useState(
    proposal?.contractId || (proposal ? "" : data.contracts[0]?.id) || NEW,
  );
  const { busy, error, save } = useSave(act, onClose);
  // Packaging is quoted on most proposals, so a new one starts with it on.
  const [packagingRequired, setPackagingRequired] = useState(proposal?.packagingRequired ?? true);
  const contract = data.contracts.find((row) => row.id === contractId);
  const categories = data.categories.filter(
    (row) => !row.archived || row.id === proposal?.category,
  );
  return (
    <Dialog
      title={proposal ? "Edit proposal information" : "Create a proposal"}
      description="Entered once. The proposal, its tracker card and its BOMs all use these details."
      onClose={onClose}
      busy={busy}
      wide
    >
      <FormShell
        busy={busy}
        error={error}
        label={proposal ? "Save proposal" : "Create proposal"}
        onClose={onClose}
        onSubmit={(event) => {
          event.preventDefault();
          const input = values(event.currentTarget);
          const partNumber = inputText(input.partNumber);
          void save(proposal ? "updateProposal" : "createProposal", {
            ...(proposal ? { proposalId: proposal.id, expectedVersion: proposal.version } : {}),
            number: inputText(input.number),
            name: inputText(input.name),
            ...(contract
              ? { contractId }
              : {
                  contract: {
                    number: inputText(input.contractNumber),
                    name: inputText(input.contractName),
                  },
                }),
            customer: contract?.customer ?? inputText(input.customer),
            materialDueDate: inputText(input.materialDueDate) || null,
            kickoffDate: inputText(input.kickoffDate),
            category: input.category,
            // Left alone, the part number keeps following the BOMs.
            ...(partNumber === (proposal?.partNumber ?? "") ? {} : { partNumber }),
            notes: inputText(input.notes),
            packagingRequired,
          });
        }}
      >
        <div className="form-section">
          <span className="section-kicker">PROPOSAL REQUIREMENT</span>
          <div className="form-grid">
            <Field label="Proposal number">
              <input
                name="number"
                defaultValue={proposal?.number}
                maxLength={80}
                required
                autoFocus
                placeholder="Your proposal reference"
              />
            </Field>
            <Field label="Proposal name">
              <input
                name="name"
                defaultValue={proposal?.name}
                maxLength={200}
                required
                placeholder="A clear, recognizable name"
              />
            </Field>
            <Field label="Contract">
              <select
                required
                value={contractId}
                onChange={(event) => setContractId(event.target.value)}
              >
                {data.contracts.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.number} · {row.name}
                  </option>
                ))}
                <option value={NEW}>New contract…</option>
              </select>
            </Field>
            {contract ? (
              <Field label="Customer" key="from-contract">
                <input value={contract.customer} readOnly />
              </Field>
            ) : (
              <>
                <Field label="Customer" key="new-contract">
                  <input
                    name="customer"
                    defaultValue={proposal?.customer}
                    maxLength={200}
                    required
                    placeholder="Customer name"
                  />
                </Field>
                <Field label="New contract number">
                  <input
                    name="contractNumber"
                    maxLength={80}
                    required
                    placeholder="Contract reference"
                  />
                </Field>
                <Field label="New contract name">
                  <input
                    name="contractName"
                    maxLength={200}
                    required
                    placeholder="Descriptive contract name"
                  />
                </Field>
              </>
            )}
            <Field label="Proposal type">
              <select
                name="category"
                required
                defaultValue={proposal?.category ?? categories[0]?.id}
              >
                {categories.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Part number" optional hint="Leave blank to use the BOM's top-level part.">
              <PartPicker name="partNumber" defaultValue={proposal?.partNumber} maxLength={400} />
            </Field>
            <div className="full-span switch-field">
              <Switch
                checked={packagingRequired}
                onChange={setPackagingRequired}
                label="Packaging needed"
                hint="Request packaging quotes for this proposal."
              />
            </div>
            <Field label="Kickoff">
              <input
                type="date"
                name="kickoffDate"
                defaultValue={proposal ? (proposal.kickoffDate ?? "") : isoDay()}
                required
              />
            </Field>
            <Field
              label="Material quote due"
              optional
              hint="Leave blank if the request doesn't give one."
            >
              <input
                type="date"
                name="materialDueDate"
                defaultValue={proposal?.materialDueDate ?? ""}
              />
            </Field>
          </div>
        </div>
        <div className="form-section optional-section">
          <Field label="Proposal notes" optional>
            <textarea
              name="notes"
              defaultValue={proposal?.notes}
              rows={3}
              maxLength={4000}
              placeholder="Customer context, constraints or internal references"
            />
          </Field>
        </div>
      </FormShell>
    </Dialog>
  );
}

/**
 * Turns a BOM structure from the ERP data mart into BOM lines with total required units, each
 * line after its parent. Parents are Make assemblies, since only those can hold parts.
 */
export function pulledLines(source: SourceBom, topQuantity: number) {
  const top = source.lines.find((line) => line.parentPartNumber === null);
  const rows = top
    ? source.lines
    : [
        {
          partNumber: source.partNumber,
          revision: source.revision,
          description: source.description,
          parentPartNumber: null,
          quantityPer: "1",
          makeBuy: "MAKE" as const,
        },
        ...source.lines.map((line) => ({
          ...line,
          parentPartNumber: line.parentPartNumber ?? source.partNumber,
        })),
      ];
  const out: {
    partNumber: string;
    revision: string;
    description: string;
    sourceType: "MAKE" | "BUY";
    quantity: string;
    commodityCode: string;
    manufacturer: string;
    manufacturerPartNumber: string;
    qualityClauses: string[];
    parentIndex: number | null;
  }[] = [];
  const latest = new Map<string, number>();
  let pending = rows.slice();
  while (pending.length) {
    const next: typeof pending = [];
    for (const line of pending) {
      const parentIndex =
        line.parentPartNumber === null ? null : latest.get(line.parentPartNumber.toUpperCase());
      if (parentIndex === undefined) {
        next.push(line);
        continue;
      }
      const parentTotal = parentIndex === null ? topQuantity : Number(out[parentIndex]!.quantity);
      const per = Number(line.quantityPer);
      const total = Math.max(
        1,
        Math.ceil((Number.isFinite(per) && per > 0 ? per : 1) * parentTotal),
      );
      if (parentIndex !== null) out[parentIndex]!.sourceType = "MAKE";
      latest.set(line.partNumber.toUpperCase(), out.length);
      out.push({
        partNumber: line.partNumber,
        revision: line.revision || "A",
        description: line.description || line.partNumber,
        sourceType: line.makeBuy,
        quantity: String(total),
        commodityCode: line.commodityCode ?? "",
        manufacturer: line.manufacturer ?? "",
        manufacturerPartNumber: line.manufacturerPartNumber ?? "",
        qualityClauses: [],
        parentIndex,
      });
    }
    if (next.length === pending.length) break; // Lines whose parent never appears are left out.
    pending = next;
  }
  return out;
}

function BomDialog({ data, dialog, act, onClose }: Props) {
  const proposal = data.proposals.find((row) => row.id === dialog.proposalId);
  const others = data.boms.filter((row) => row.proposalId === dialog.proposalId).length;
  const { busy, error, save } = useSave(act, onClose);
  const source = useDataSources()?.bom;
  const pulling = Boolean(source && source.mode !== "off");
  const firstPart = /[,;\n]/.test(proposal?.partNumber ?? "") ? "" : (proposal?.partNumber ?? "");
  const [part, setPart] = useState<PartMatch | null>(null);
  const [name, setName] = useState("");
  const [found, setFound] = useState<{ key: string; bom: SourceBom | null; error?: string } | null>(
    null,
  );
  const [usePulled, setUsePulled] = useState(true);
  const key = part ? `${part.partNumber}|${part.revision}` : "";
  const result = found?.key === key ? found : null;
  function lookUp(next: PartMatch) {
    setPart(next);
    setName((current) => current || next.description);
    if (!pulling) return;
    const lookup = `${next.partNumber}|${next.revision}`;
    fetchBom(next.partNumber, next.revision).then(
      (body) => setFound({ key: lookup, bom: body.bom }),
      (failure: Error) => setFound({ key: lookup, bom: null, error: failure.message }),
    );
  }
  const pulled = usePulled && result?.bom ? result.bom : null;
  return (
    <Dialog
      title="Add a BOM"
      description={
        pulling
          ? `Pick the top-level part to pull its BOM from the ${source!.label}, or add lines by hand.`
          : "One BOM per top-level configuration or quantity option."
      }
      onClose={onClose}
      busy={busy}
    >
      <FormShell
        busy={busy}
        error={error}
        label="Add BOM"
        onClose={onClose}
        onSubmit={(event) => {
          event.preventDefault();
          const input = values(event.currentTarget);
          const quantity = inputText(input.quantity);
          void save("createBom", {
            proposalId: dialog.proposalId,
            number: inputText(input.number),
            name: inputText(input.name),
            quantity,
            ...(pulled
              ? { lines: pulledLines(pulled, Number(quantity) || 1), pulledFrom: source!.label }
              : {}),
          }).then((result) => {
            // Open the new BOM, so its lines are on screen.
            const bomId = result?.data?.bomId;
            if (dialog.proposalId && typeof bomId === "string")
              go("proposals", dialog.proposalId, bomId);
          });
        }}
      >
        <div className="form-grid">
          <div className="full-span">
            <Field label="Top-level part" optional={!pulling}>
              <PartPicker
                name="topPart"
                defaultValue={firstPart}
                autoFocus
                onPick={lookUp}
                onType={(value) => {
                  if (part && value.trim().toUpperCase() !== part.partNumber.toUpperCase())
                    setPart(null);
                }}
              />
            </Field>
            {pulling && part ? (
              result ? (
                result.bom ? (
                  <label className="checkbox-field pulled-bom">
                    <input
                      type="checkbox"
                      checked={usePulled}
                      onChange={(event) => setUsePulled(event.target.checked)}
                    />
                    <span>
                      Pull {result.bom.lines.length} lines from the {source!.label}
                    </span>
                  </label>
                ) : (
                  <small className="part-note warning">
                    {result.error ??
                      `No BOM for ${part.partNumber} in the ${source!.label}. Add its lines by hand.`}
                  </small>
                )
              ) : (
                <small className="part-note">Looking up the BOM…</small>
              )
            ) : null}
          </div>
          <Field label="BOM number">
            <input
              name="number"
              required
              maxLength={80}
              defaultValue={proposal ? `${proposal.number}-BOM${others + 1}` : undefined}
              placeholder="Unique BOM reference"
            />
          </Field>
          <Field label="Top-level quantity">
            <input
              name="quantity"
              type="number"
              min="1"
              max="1000000000"
              step="1"
              required
              defaultValue="1"
            />
          </Field>
          <div className="full-span">
            <Field label="Configuration name">
              <input
                name="name"
                required
                maxLength={200}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Base configuration / option 1 / quantity 10"
              />
            </Field>
          </div>
        </div>
      </FormShell>
    </Dialog>
  );
}

function ItemDialog({ data, dialog, act, onClose }: Props) {
  const bom = data.boms.find((row) => row.id === dialog.bomId)!;
  const item = bom?.items.find((row) => row.id === dialog.itemId);
  const [sourceType, setSourceType] = useState(item?.sourceType || "BUY");
  const [revision, setRevision] = useState(item?.revision || "AA");
  const [description, setDescription] = useState(item?.description ?? "");
  const { busy, error, save } = useSave(act, onClose);
  if (!bom) return null;
  // The first line of a BOM is usually the part the proposal is for.
  const proposal = data.proposals.find((row) => row.id === bom.proposalId);
  const mainPart =
    item || bom.items.length || /[,;\n]/.test(proposal?.partNumber ?? "")
      ? undefined
      : proposal?.partNumber.slice(0, 120);
  return (
    <Dialog
      title={item ? `Edit ${item.partNumber}` : "Add a BOM line item"}
      description="Enter total required units for this BOM option, not quantity per parent assembly."
      onClose={onClose}
      busy={busy}
      wide
    >
      <FormShell
        busy={busy}
        error={error}
        label={item ? "Save line item" : "Add line item"}
        onClose={onClose}
        onSubmit={(event) => {
          event.preventDefault();
          const input = values(event.currentTarget);
          void save(item ? "updateBomItem" : "addBomItem", {
            bomId: bom.id,
            expectedVersion: bom.version,
            ...(item ? { itemId: item.id } : {}),
            partNumber: inputText(input.partNumber),
            description: inputText(input.description),
            revision: inputText(input.revision).toUpperCase(),
            sourceType,
            parentId: input.parentId || null,
            quantity: inputText(input.quantity),
            commodityCode: inputText(input.commodityCode),
            manufacturer: inputText(input.manufacturer),
            manufacturerPartNumber: inputText(input.manufacturerPartNumber),
            qualityClauses: qualityLines(input.qualityClauses),
          });
        }}
      >
        <div className="form-section">
          <span className="section-kicker">PART &amp; DEMAND</span>
          <div className="form-grid three-col">
            <Field label="Part number">
              <PartPicker
                name="partNumber"
                defaultValue={item?.partNumber ?? mainPart}
                required
                autoFocus
                onPick={(part) => {
                  setRevision(part.revision);
                  setDescription(part.description);
                }}
              />
            </Field>
            <Field label="Revision">
              <input
                name="revision"
                value={revision}
                onChange={(event) => setRevision(event.target.value)}
                maxLength={20}
                required
              />
            </Field>
            <Field label="Total required units">
              <input
                name="quantity"
                defaultValue={item?.quantity || bom.quantity}
                type="number"
                min="1"
                max="1000000000"
                step="1"
                required
              />
            </Field>
            <div className="span-two">
              <Field label="Description">
                <input
                  name="description"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  maxLength={500}
                  required
                />
              </Field>
            </div>
            <Field label="Sourcing type">
              <select
                value={sourceType}
                onChange={(event) => setSourceType(event.target.value as "MAKE" | "BUY")}
              >
                <option value="BUY">Buy — source this component</option>
                <option value="MAKE">Make — assembly built internally</option>
              </select>
            </Field>
            <div className="span-two">
              <Field label="Parent assembly" hint="Only Make assemblies can have subcomponents.">
                <select name="parentId" defaultValue={item?.parentId || dialog.parentId || ""}>
                  <option value="">Top level — no parent</option>
                  {bom.items
                    .filter((row) => row.sourceType === "MAKE" && row.id !== item?.id)
                    .map((row) => (
                      <option value={row.id} key={row.id}>
                        {row.partNumber} · {row.description}
                      </option>
                    ))}
                </select>
              </Field>
            </div>
            <Field label="Commodity code" optional>
              <input
                name="commodityCode"
                defaultValue={item?.commodityCode}
                maxLength={80}
                placeholder="Used for supplier matches"
              />
            </Field>
          </div>
        </div>
        <div className="form-section optional-section">
          <span className="section-kicker">MANUFACTURER &amp; REQUIREMENTS</span>
          <div className="form-grid">
            <Field label="Original manufacturer" optional>
              <input name="manufacturer" defaultValue={item?.manufacturer} maxLength={200} />
            </Field>
            <Field label="Manufacturer part number" optional>
              <input
                name="manufacturerPartNumber"
                defaultValue={item?.manufacturerPartNumber}
                maxLength={120}
              />
            </Field>
            <div className="full-span">
              <Field label="Applicable quality clauses" optional hint="One per line.">
                <textarea
                  name="qualityClauses"
                  defaultValue={item?.qualityClauses.join("\n")}
                  rows={3}
                  maxLength={6000}
                  placeholder="QC-001 — inspection requirement"
                />
              </Field>
            </div>
          </div>
        </div>
        {item ? (
          <div className="notice warning">
            Changing requirements, quantities or structure invalidates prior reviews. Recheck any
            selected pricing basis.
          </div>
        ) : null}
      </FormShell>
    </Dialog>
  );
}

function AssignDialog({ data, dialog, act, onClose }: Props) {
  const bom = data.boms.find((row) => row.id === dialog.bomId);
  const proposal = data.proposals.find((row) => row.id === (bom?.proposalId || dialog.proposalId));
  const current = bom ? bom.assigneeId : proposal?.ownerId;
  const { busy, error, save } = useSave(act, onClose);
  if (!proposal) return null;
  return (
    <Dialog
      title="Transfer work ownership"
      description={bom?.number || proposal.number}
      onClose={onClose}
      busy={busy}
    >
      <FormShell
        busy={busy}
        error={error}
        label="Transfer ownership"
        onClose={onClose}
        onSubmit={(event) => {
          event.preventDefault();
          const input = values(event.currentTarget);
          void save("assignWork", {
            ...(bom
              ? { bomId: bom.id, expectedVersion: bom.version }
              : { proposalId: proposal.id, expectedVersion: proposal.version }),
            assigneeId: input.assigneeId,
            reason: inputText(input.reason),
          });
        }}
      >
        <div className="transfer-flow">
          <div>
            <small>Currently assigned to</small>
            <strong>{data.users.find((user) => user.id === current)?.name || "Unassigned"}</strong>
          </div>
          <Icon name="arrow" size={24} />
          <Field label="Transfer to">
            <select name="assigneeId" required defaultValue="">
              <option value="" disabled>
                Select a team member
              </option>
              {data.users
                .filter((user) => user.id !== current)
                .map((user) => (
                  <option key={user.id} value={user.id}>
                    {user.name} · {label(user.role)}
                  </option>
                ))}
            </select>
          </Field>
        </div>
        <Field label="Reason for transfer">
          <textarea
            name="reason"
            minLength={5}
            maxLength={2000}
            required
            rows={3}
            placeholder="Coverage, workload balancing or a planned handover"
          />
        </Field>
      </FormShell>
    </Dialog>
  );
}

function QuoteDialog({ data, dialog, act, onClose }: Props) {
  const item = data.boms.flatMap((bom) => bom.items).find((row) => row.id === dialog.itemId);
  const presetAgreement = data.agreements.find((row) => row.id === dialog.agreementId);
  const sources = useDataSources();
  const [kind, setKind] = useState<Quote["kind"]>(dialog.kind ?? "QUOTE");
  const [supplierId, setSupplierId] = useState(
    presetAgreement
      ? (data.suppliers.find(
          (row) => row.name.trim().toLowerCase() === presetAgreement.supplier.trim().toLowerCase(),
        )?.id ?? "")
      : "",
  );
  const [agreementId, setAgreementId] = useState(presetAgreement?.id ?? "");
  const undated = undatedPrice(kind);
  // PO history comes from the data mart; it's typed in by hand only while that's switched off.
  const handHistory = sources?.poHistory.mode === "off";
  const supplier = data.suppliers
    .find((row) => row.id === supplierId)
    ?.name.trim()
    .toLowerCase();
  const agreements = data.agreements.filter(
    (row) => row.supplier.trim().toLowerCase() === supplier,
  );
  const agreement = kind === "LTA" ? agreements.find((row) => row.id === agreementId) : undefined;
  const [tiers, setTiers] = useState<PriceTier[]>([{ min: "1", max: null, unitPrice: "" }]);
  // A pack price sets the unit price, so the quantity ranges become optional.
  const [packCost, setPackCost] = useState("");
  const { busy, error, save } = useSave(act, onClose);
  function updateTier(index: number, key: keyof PriceTier, value: string) {
    setTiers((current) =>
      current.map((tier, position) =>
        position === index ? { ...tier, [key]: key === "max" && !value ? null : value } : tier,
      ),
    );
  }
  return (
    <Dialog
      title={
        kind === "ESTIMATE"
          ? "Record an estimate"
          : kind === "LTA"
            ? "Record an agreement price"
            : "Record a quote"
      }
      description={
        kind === "ESTIMATE"
          ? "A price estimated from a similar part, for a line with no quote or PO history."
          : "Copy the terms from the supplier’s quote or agreement."
      }
      onClose={onClose}
      busy={busy}
      wide
    >
      <FormShell
        busy={busy}
        error={error}
        label={kind === "ESTIMATE" ? "Record estimate" : "Record quote"}
        onClose={onClose}
        onSubmit={(event) => {
          event.preventDefault();
          const input = values(event.currentTarget);
          void save("recordQuote", {
            supplierId,
            partNumber: inputText(input.partNumber),
            revision: inputText(input.revision).toUpperCase(),
            qualityClauses: qualityLines(input.qualityClauses),
            quoteNumber: inputText(input.quoteNumber),
            validThrough: inputText(input.validThrough) || isoDay(),
            currency: inputText(input.currency).toUpperCase(),
            leadTimeDays: Number(input.leadTimeDays),
            kind,
            ...(agreement
              ? { agreementId: agreement.id }
              : kind === "LTA"
                ? {
                    agreementSignedDate: inputText(input.agreementSignedDate),
                    agreementCountsTowardGoal: input.agreementCountsTowardGoal === "on",
                  }
                : {}),
            moq: inputText(input.moq),
            tiers: packCost.trim() ? tiers.filter((tier) => tier.unitPrice.trim()) : tiers,
            packQuantity: inputText(input.packQuantity) ? Number(input.packQuantity) : null,
            packCost: packCost.trim() || null,
            tariffEach: inputText(input.tariffEach) || "0",
            ...Object.fromEntries(
              CHARGE_FIELDS.map(([name]) => [name, inputText(input[name]) || "0"]),
            ),
            evidenceReference: inputText(input.evidenceReference),
            issuedDate: undated ? null : inputText(input.issuedDate) || null,
            supplierReceivedOn: undated ? null : inputText(input.supplierReceivedOn) || null,
          });
        }}
      >
        <div className="form-section">
          <span className="section-kicker">IDENTITY &amp; COMMERCIAL TERMS</span>
          <div className="form-grid three-col">
            <Field label="Supplier">
              <select
                required
                autoFocus
                value={supplierId}
                onChange={(event) => {
                  setSupplierId(event.target.value);
                  setAgreementId("");
                }}
              >
                <option value="" disabled>
                  Select supplier
                </option>
                {data.suppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Type">
              <select
                value={kind}
                onChange={(event) => setKind(event.target.value as Quote["kind"])}
              >
                <option value="QUOTE">Supplier quote</option>
                <option value="LTA">Agreement price</option>
                <option value="ESTIMATE">Estimate</option>
                {handHistory || kind === "HISTORICAL" ? (
                  <option value="HISTORICAL">PO history</option>
                ) : null}
              </select>
            </Field>
            <Field
              label={
                kind === "ESTIMATE"
                  ? "Estimate reference"
                  : kind === "LTA"
                    ? "Agreement reference"
                    : kind === "HISTORICAL"
                      ? "PO number"
                      : "Quote number"
              }
            >
              <input
                name="quoteNumber"
                key={kind}
                defaultValue={kind === "ESTIMATE" ? "Estimate" : undefined}
                maxLength={120}
                required
              />
            </Field>
            <Field label="Part number">
              <PartPicker
                name="partNumber"
                defaultValue={
                  item?.partNumber ?? dialog.partNumber ?? presetAgreement?.partNumbers[0]
                }
                required
              />
            </Field>
            <Field label="Part revision">
              <input
                name="revision"
                defaultValue={item?.revision || "AA"}
                maxLength={20}
                required
              />
            </Field>
            <Field label="Currency">
              <input
                name="currency"
                defaultValue="USD"
                pattern="[A-Za-z]{3}"
                maxLength={3}
                required
              />
            </Field>
            <Field label="Minimum order quantity">
              <input
                type="number"
                name="moq"
                min="1"
                max="1000000000"
                step="1"
                defaultValue="1"
                required
              />
            </Field>
            <Field label="Lead time (days)">
              <input type="number" name="leadTimeDays" min="0" max="3650" step="1" required />
            </Field>
            {kind === "HISTORICAL" ? (
              <Field label="PO date">
                <input type="date" name="validThrough" max={isoDay()} required />
              </Field>
            ) : kind === "ESTIMATE" ? null : (
              <Field label="Valid through">
                <input
                  type="date"
                  name="validThrough"
                  // An existing agreement already says when it ends.
                  key={`${kind}-${agreement?.id}`}
                  defaultValue={agreement?.expiresDate ?? undefined}
                  required
                />
              </Field>
            )}
            {!undated ? (
              <>
                <Field
                  label="Date on the quote"
                  optional
                  hint="As printed on the supplier’s document."
                >
                  <input type="date" name="issuedDate" max={isoDay()} />
                </Field>
                <Field label="Received from supplier" optional hint="When the response arrived.">
                  <input
                    type="date"
                    name="supplierReceivedOn"
                    max={isoDay()}
                    defaultValue={isoDay()}
                  />
                </Field>
              </>
            ) : null}
            <div className="full-span">
              <Field
                label={
                  kind === "ESTIMATE"
                    ? "What it's based on"
                    : kind === "LTA"
                      ? "Where the agreement is saved"
                      : kind === "HISTORICAL"
                        ? "Where the PO and its quote are saved"
                        : "Where the quote is saved"
                }
              >
                <input
                  name="evidenceReference"
                  key={`${kind}-${agreement?.id}`}
                  defaultValue={agreement?.fileRef.slice(0, 1000)}
                  maxLength={1000}
                  required
                  placeholder={
                    kind === "ESTIMATE"
                      ? "Similar part and its price, and how you adjusted it"
                      : "Email, folder or document link"
                  }
                />
              </Field>
            </div>
          </div>
          {kind === "LTA" ? (
            <div className="form-grid three-col">
              <Field
                label="Price agreement"
                hint={
                  agreement
                    ? "This part is added to the agreement if it isn’t on it yet."
                    : "The agreement is added to Price Agreements, so you don’t enter it again there."
                }
              >
                <select
                  value={agreement?.id ?? ""}
                  onChange={(event) => setAgreementId(event.target.value)}
                >
                  <option value="">New agreement from this price</option>
                  {agreements.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.partNumbers[0] ?? "No parts yet"}
                      {row.partNumbers.length > 1 ? ` + ${row.partNumbers.length - 1} more` : ""}
                      {` · signed ${formatDate(row.signedDate)}`}
                    </option>
                  ))}
                </select>
              </Field>
              {agreement ? null : (
                <>
                  <Field label="Agreement signed">
                    <input
                      type="date"
                      name="agreementSignedDate"
                      defaultValue={isoDay()}
                      required
                    />
                  </Field>
                  <label className="checkbox-field">
                    <input type="checkbox" name="agreementCountsTowardGoal" defaultChecked />
                    <span>Counts toward the team’s LTA goal</span>
                  </label>
                </>
              )}
            </div>
          ) : null}
          {!data.suppliers.length ? (
            <div className="notice warning">Add a supplier before recording a quote.</div>
          ) : null}
        </div>
        <div className="form-section">
          <div className="section-heading">
            <span className="section-kicker">QUANTITY PRICE RANGES</span>
            <button
              type="button"
              className="button secondary compact"
              onClick={() =>
                setTiers((current) => [...current, { min: "", max: null, unitPrice: "" }])
              }
              disabled={tiers.length >= 50}
            >
              <Icon name="plus" size={14} />
              Add range
            </button>
          </div>
          <div className="tier-header">
            <span>From quantity</span>
            <span>Through quantity</span>
            <span>Unit price</span>
            <span />
          </div>
          <div className="form-grid three-col">
            <Field label="Sold in packs of" optional hint="Purchases round up to whole packs.">
              <input name="packQuantity" type="number" min="1" max="1000000000" step="1" />
            </Field>
            <Field label="Price per pack" optional hint="Replaces the unit price ranges.">
              <input
                name="packCost"
                type="number"
                min="0"
                step="0.000001"
                value={packCost}
                onChange={(event) => setPackCost(event.target.value)}
              />
            </Field>
          </div>
          {tiers.map((tier, index) => (
            <div className="tier-row" key={index}>
              <input
                aria-label={`Range ${index + 1} minimum quantity`}
                type="number"
                min="1"
                max="1000000000"
                step="1"
                value={tier.min}
                required={!packCost.trim()}
                onChange={(event) => updateTier(index, "min", event.target.value)}
              />
              <input
                aria-label={`Range ${index + 1} maximum quantity`}
                type="number"
                min={tier.min || "1"}
                max="1000000000"
                step="1"
                value={tier.max || ""}
                placeholder="No upper limit"
                onChange={(event) => updateTier(index, "max", event.target.value)}
              />
              <input
                aria-label={`Range ${index + 1} unit price`}
                type="number"
                min="0"
                step="0.000001"
                value={tier.unitPrice}
                required={!packCost.trim()}
                onChange={(event) => updateTier(index, "unitPrice", event.target.value)}
              />
              <button
                className="icon-button"
                type="button"
                aria-label={`Remove range ${index + 1}`}
                disabled={tiers.length === 1}
                onClick={() =>
                  setTiers((current) => current.filter((_, position) => position !== index))
                }
              >
                <Icon name="close" size={16} />
              </button>
            </div>
          ))}
          <p className="field-hint">
            Use non-overlapping whole-unit ranges. Leave the final upper limit blank only if that
            range has no maximum.
          </p>
        </div>
        <div className="form-section optional-section">
          <span className="section-kicker">ADDITIONAL CHARGES &amp; REQUIREMENTS</span>
          <div className="form-grid three-col">
            <Field label="Tariff per unit" optional>
              <input type="number" min="0" step="0.000001" name="tariffEach" defaultValue="0" />
            </Field>
            {CHARGE_FIELDS.map(([name, title]) => (
              <Field label={title} optional key={name}>
                <input type="number" min="0" step="0.01" name={name} defaultValue="0" />
              </Field>
            ))}
          </div>
          <Field
            label="Quality requirements captured on this evidence"
            optional
            hint="One per line, exactly as on the part."
          >
            <textarea
              name="qualityClauses"
              rows={2}
              maxLength={6000}
              defaultValue={item?.qualityClauses.join("\n")}
            />
          </Field>
          <div className="disabled-upload">
            <Icon name="shield" size={19} />
            <span>
              <strong>File ingestion is not enabled</strong>
              <small>
                Private storage and malware scanning must be approved and configured first.
              </small>
            </span>
            <button type="button" className="button secondary compact" disabled>
              Attach file
            </button>
          </div>
        </div>
      </FormShell>
    </Dialog>
  );
}

export function QuoteFacts({ quote }: { quote: Quote }) {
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
        <strong>Evidence reference</strong>
        <p className="evidence-reference">
          {quote.evidenceReference || "N/A — no reference recorded"}
        </p>
        <small className="muted">
          Entered by an internal team member; not supplier-confirmed through this application.
        </small>
      </div>
    </>
  );
}

function QuoteDetailsDialog({ data, dialog, onClose }: Props) {
  const quote = data.quotes.find((row) => row.id === dialog.quoteId);
  if (!quote) return null;
  return (
    <Dialog
      title={quote.quoteNumber}
      description={`${data.suppliers.find((row) => row.id === quote.supplierId)?.name || "Unknown supplier"} · ${quote.partNumber}`}
      onClose={onClose}
    >
      <div className="modal-body">
        <Badge tone={undatedPrice(quote.kind) ? "amber" : "teal"}>{kindLabel(quote.kind)}</Badge>
        <QuoteFacts quote={quote} />
      </div>
      <footer className="modal-footer">
        <span>Pricing evidence, not a purchase commitment.</span>
        <button className="button secondary" type="button" onClick={onClose}>
          Done
        </button>
      </footer>
    </Dialog>
  );
}

function CompareDialog({ data, dialog, act, onClose }: Props) {
  const bom = data.boms.find((row) => row.id === dialog.bomId);
  const item = bom?.items.find((row) => row.id === dialog.itemId);
  const [filter, setFilter] = useState("current");
  const [reason, setReason] = useState(item?.selectionReason ?? "");
  const [basis, setBasis] = useState<SourcingBasis | "">(item?.sourcingBasis ?? "");
  const [exceptions, setExceptions] = useState(item?.exceptionsNote ?? "");
  const { busy, error, save } = useSave(act, onClose);
  if (!bom || !item) return null;
  // Notes written for the current source mustn't be submitted, unread, for a different one.
  const kept = (now: string, was: string) => Boolean(was.trim()) && now.trim() === was.trim();
  const carried =
    Boolean(item.selectedQuoteId) &&
    (kept(reason, item.selectionReason) || kept(exceptions, item.exceptionsNote ?? ""));
  const edited =
    reason.trim() !== item.selectionReason.trim() ||
    basis !== item.sourcingBasis ||
    exceptions.trim() !== (item.exceptionsNote ?? "").trim();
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
  /** "How it was priced", when the analyst hasn't chosen it. */
  const basisFor = (quote: Quote): SourcingBasis | "" =>
    basis ||
    (quote.kind === "LTA"
      ? "LTA"
      : quote.kind === "HISTORICAL"
        ? "HISTORICAL"
        : quote.kind === "ESTIMATE"
          ? "ESTIMATE"
          : supplierQuotes > 1
            ? "COMPETITIVE"
            : "SINGLE_SOURCE");
  const canEdit = data.user.role === "MANAGER" || bom.assigneeId === data.user.id;
  return (
    <Dialog
      title="Compare sources"
      description={`${item.partNumber} · Revision ${item.revision} · ${item.quantity} required units for ${bom.number}`}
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
            hint="Filled in from the price you pick when left blank."
          >
            <select
              value={basis}
              onChange={(event) => setBasis(event.target.value as SourcingBasis | "")}
            >
              <option value="">From the price picked</option>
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
        {quotes.length ? (
          <>
            <div className="comparison-grid">
              {quotes.map((quote) => {
                const supplier = data.suppliers.find((row) => row.id === quote.supplierId);
                const cost = quoteCost(quote, item.quantity);
                const eligible =
                  compatibleQuote(quote, item) &&
                  supplier?.eligibility === "ELIGIBLE" &&
                  cost !== null;
                const selected = item.selectedQuoteId === quote.id;
                return (
                  <article
                    className={`comparison-card${selected ? " is-selected" : ""}`}
                    key={quote.id}
                  >
                    <header>
                      <div className="comparison-labels">
                        <Badge tone={undatedPrice(quote.kind) ? "amber" : "teal"}>
                          {kindLabel(quote.kind)}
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
                        disabled={busy || !canEdit || !eligible || (selected ? !edited : carried)}
                        onClick={() =>
                          void save("selectSource", {
                            bomItemId: item.id,
                            quoteId: quote.id,
                            expectedVersion: bom.version,
                            reason: reason.trim(),
                            sourcingBasis: basisFor(quote),
                            analysisMethod: quote.kind === "LTA" ? "LTA_PRICE" : "",
                            exceptionsNote: exceptions.trim(),
                          })
                        }
                      >
                        {selected
                          ? edited
                            ? "Save the analysis"
                            : "Selected source"
                          : quote.kind === "HISTORICAL"
                            ? "Use this PO price"
                            : quote.kind === "ESTIMATE"
                              ? "Use this estimate"
                              : "Select this source"}
                      </button>
                      {!selected && eligible && carried ? (
                        <small className="source-warning">
                          The notes above describe the current source. Update them for this one.
                        </small>
                      ) : null}
                      {!eligible ? (
                        <small className="source-warning">
                          {supplier?.eligibility !== "ELIGIBLE"
                            ? "Supplier is not eligible."
                            : !compatibleQuote(quote, item)
                              ? "Expired quote or revision / quality requirements do not match."
                              : "Pricing does not cover this required quantity after MOQ."}
                        </small>
                      ) : null}
                    </div>
                    <QuoteFacts quote={quote} />
                  </article>
                );
              })}
            </div>
          </>
        ) : filter === "history" ? null : (
          <EmptyState title="No quotes for this part yet" icon="quote" />
        )}
        {!canEdit ? (
          <div className="notice warning">
            Only the assigned owner or a manager can select a source. You can still compare the
            evidence.
          </div>
        ) : null}
        {error ? (
          <div className="notice error" role="alert">
            {error}
          </div>
        ) : null}
      </div>
      <footer className="modal-footer">
        <span>Source changes invalidate the BOM’s prior review.</span>
        <button type="button" className="button secondary" onClick={onClose} disabled={busy}>
          Close comparison
        </button>
      </footer>
    </Dialog>
  );
}

function RfqDialog({ data, dialog, act, onClose }: Props) {
  const entries = data.boms
    .filter((bom) => bom.status !== "COMPLETE")
    .flatMap((bom) =>
      bom.items.filter((item) => item.sourceType === "BUY").map((item) => ({ item, bom })),
    );
  const primary = dialog.itemIds?.length
    ? entries.filter((entry) => dialog.itemIds!.includes(entry.item.id))
    : dialog.bomId
      ? entries.filter((entry) => entry.bom.id === dialog.bomId)
      : entries;
  const partNumbers = new Set(primary.map((entry) => entry.item.partNumber));
  const available = entries.filter((entry) => partNumbers.has(entry.item.partNumber));
  const [selected, setSelected] = useState<Set<string>>(
    new Set(primary.map((entry) => entry.item.id)),
  );
  const [audiences, setAudiences] = useState<Record<string, string[]>>(
    Object.fromEntries(
      available.map(({ item }) => [
        item.id,
        recommendSuppliers(data.suppliers, item.commodityCode).map((supplier) => supplier.id),
      ]),
    ),
  );
  const [quantities, setQuantities] = useState<Record<string, string>>(
    Object.fromEntries(available.map(({ item }) => [item.id, item.quantity])),
  );
  const [search, setSearch] = useState("");
  const { busy, error, save } = useSave(act, onClose);
  const eligibleSuppliers = data.suppliers.filter(
    (supplier) => supplier.eligibility === "ELIGIBLE",
  );
  const related = available.filter(
    (entry) => !primary.some((row) => row.item.id === entry.item.id),
  );
  const existing = data.rfqs.filter(
    (rfq) => rfq.status !== "CLOSED" && rfq.items.some((item) => partNumbers.has(item.partNumber)),
  );
  function toggleSupplier(itemId: string, supplierId: string) {
    setAudiences((current) => ({
      ...current,
      [itemId]: (current[itemId] || []).includes(supplierId)
        ? current[itemId].filter((id) => id !== supplierId)
        : [...(current[itemId] || []), supplierId],
    }));
  }
  return (
    <Dialog
      title="Prepare a supplier RFQ"
      description="Choose demand lines, confirm the supplier audience for each line, then export a supplier-specific package."
      onClose={onClose}
      busy={busy}
      wide
    >
      <FormShell
        busy={busy}
        error={error}
        label={`Prepare RFQ · ${selected.size} lines`}
        onClose={onClose}
        onSubmit={(event) => {
          event.preventDefault();
          const input = values(event.currentTarget);
          void save("prepareRfq", {
            bomItemIds: [...selected],
            supplierIdsByItem: Object.fromEntries(
              [...selected].map((id) => [id, audiences[id] || []]),
            ),
            quantitiesByItem: Object.fromEntries(
              [...selected].map((id) => [
                id,
                (quantities[id] || "").split(/[\s,]+/).filter(Boolean),
              ]),
            ),
            responseDueDate: input.responseDueDate,
            requestedValidThrough: input.requestedValidThrough,
          });
        }}
      >
        <div className="notice info">This saves an RFQ package. Nothing is emailed.</div>
        {related.length ? (
          <div className="notice warning">
            <strong>
              {related.length} related BOM line{related.length === 1 ? "" : "s"} need the same part.
            </strong>{" "}
            Review the proposal quantities below and include them if the supplier audience is
            appropriate. Related lines are not selected automatically.
          </div>
        ) : null}
        {existing.length ? (
          <div className="notice info">
            Existing packages:{" "}
            {existing.map((rfq) => `${rfq.number} (${label(rfq.status)})`).join(", ")}.
          </div>
        ) : null}
        <div className="form-section">
          <div className="section-heading">
            <span className="section-kicker">DEMAND &amp; SUPPLIER AUDIENCE</span>
            <div className="button-row">
              <button
                type="button"
                className="button secondary compact"
                onClick={() => setSelected(new Set(available.map((entry) => entry.item.id)))}
              >
                Select all lines
              </button>
              <button
                type="button"
                className="button ghost compact"
                onClick={() => setSelected(new Set())}
              >
                Clear
              </button>
            </div>
          </div>
          <div className="search-field supplier-search">
            <Icon name="search" size={17} />
            <input
              placeholder="Search all eligible suppliers by name or commodity"
              aria-label="Search RFQ suppliers"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          {available.length ? (
            available.map(({ item, bom }) => {
              const checked = selected.has(item.id);
              const proposal = data.proposals.find((row) => row.id === bom.proposalId);
              const recommendations = recommendSuppliers(data.suppliers, item.commodityCode);
              const visibleSuppliers = search.trim()
                ? eligibleSuppliers.filter((supplier) =>
                    [supplier.name, supplier.email, ...supplier.commodityCodes]
                      .join(" ")
                      .toLowerCase()
                      .includes(search.toLowerCase()),
                  )
                : eligibleSuppliers.filter(
                    (supplier) =>
                      recommendations.some((row) => row.id === supplier.id) ||
                      (audiences[item.id] || []).includes(supplier.id),
                  );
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
                        {proposal?.number} · {bom.number} ·{" "}
                        {data.users.find((user) => user.id === bom.assigneeId)?.name ||
                          "Unassigned"}
                      </small>
                    </span>
                    <Badge>{item.quantity} units</Badge>
                  </button>
                  {checked ? (
                    <div className="rfq-demand-details">
                      <div className="form-grid">
                        <Field label="Quantity scenarios" hint="Separate with commas.">
                          <input
                            aria-label={`Quantities for ${bom.number} ${item.partNumber}`}
                            value={quantities[item.id] || ""}
                            onChange={(event) =>
                              setQuantities((current) => ({
                                ...current,
                                [item.id]: event.target.value,
                              }))
                            }
                            required
                          />
                        </Field>
                        <div className="rfq-requirements">
                          <small>Manufacturer / MPN</small>
                          <strong>
                            {item.manufacturer || "N/A"} · {item.manufacturerPartNumber || "N/A"}
                          </strong>
                          <small>
                            Quality requirements: {item.qualityClauses.join("; ") || "N/A"}
                          </small>
                        </div>
                      </div>
                      <div className="section-heading">
                        <strong>
                          Supplier audience{" "}
                          <small>({audiences[item.id]?.length || 0} selected)</small>
                        </strong>
                        <small className="muted">Up to four commodity matches recommended</small>
                      </div>
                      <div className="supplier-choices">
                        {visibleSuppliers.map((supplier) => (
                          <button
                            type="button"
                            aria-pressed={(audiences[item.id] || []).includes(supplier.id)}
                            className={`supplier-choice${(audiences[item.id] || []).includes(supplier.id) ? " selected" : ""}`}
                            key={supplier.id}
                            onClick={() => toggleSupplier(item.id, supplier.id)}
                          >
                            <span className="selection-box">
                              {(audiences[item.id] || []).includes(supplier.id) ? (
                                <Icon name="check" size={13} />
                              ) : null}
                            </span>
                            <span>
                              <strong>{supplier.name}</strong>
                              <small>
                                {recommendations.some((row) => row.id === supplier.id)
                                  ? `Recommended · ${label(supplier.strategy)}`
                                  : "Eligible supplier"}
                              </small>
                            </span>
                          </button>
                        ))}
                      </div>
                      {!visibleSuppliers.length ? (
                        <p className="field-hint">
                          {eligibleSuppliers.length
                            ? "No commodity matches. Search above to choose any eligible supplier."
                            : "No eligible suppliers. A manager must verify supplier eligibility before RFQ preparation."}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </section>
              );
            })
          ) : (
            <EmptyState
              title="No active Buy lines"
              detail="Add Buy components to an active BOM before preparing an RFQ."
              icon="send"
            />
          )}
        </div>
        <div className="form-section">
          <span className="section-kicker">RESPONSE &amp; VALIDITY</span>
          <div className="form-grid">
            <Field label="Supplier response due">
              <input
                type="date"
                name="responseDueDate"
                min={isoDay()}
                defaultValue={isoDay(7)}
                required
              />
            </Field>
            <Field label="Requested quote valid through">
              <input
                type="date"
                name="requestedValidThrough"
                min={isoDay()}
                defaultValue={isoDay(90)}
                required
              />
            </Field>
          </div>
        </div>
      </FormShell>
    </Dialog>
  );
}

function ReviewDialog({ data, dialog, act, onClose }: Props) {
  const bom = data.boms.find((row) => row.id === dialog.bomId);
  const review = data.reviews.find((row) => row.id === dialog.reviewId);
  const [decision, setDecision] = useState("PASS");
  const { busy, error, save } = useSave(act, onClose);
  if (!bom || !review) return null;
  return (
    <Dialog
      title={`Review ${bom.number}`}
      description={`Independent material review · BOM version ${review.bomVersion}`}
      onClose={onClose}
      busy={busy}
    >
      <FormShell
        busy={busy}
        error={error}
        label={decision === "PASS" ? "Pass this review" : "Return with notes"}
        onClose={onClose}
        onSubmit={(event) => {
          event.preventDefault();
          const input = values(event.currentTarget);
          void save("reviewBom", {
            reviewId: review.id,
            bomId: bom.id,
            expectedVersion: bom.version,
            decision,
            notes: inputText(input.notes),
          });
        }}
      >
        <div className="review-checklist">
          <div>
            <Icon name="check" size={17} />
            <span>{bom.completion}% material coverage</span>
          </div>
          <div>
            <Icon name="quote" size={17} />
            <span>
              {bom.quoteCoverage}% quotes / LTAs · {bom.historicalCoverage}% historical
            </span>
          </div>
          <div>
            <Icon name="layers" size={17} />
            <span>{bom.items.length} lines in the current BOM</span>
          </div>
        </div>
        <div className="notice warning">
          Confirm the quantities, requirement matches, validity and source rationale in the BOM
          before passing. You cannot approve your own authored or assigned work.
        </div>
        <Field label="Review decision">
          <select value={decision} onChange={(event) => setDecision(event.target.value)}>
            <option value="PASS">Pass — ready for manager completion</option>
            <option value="RETURN">Return — changes required</option>
          </select>
        </Field>
        <Field label="Review notes" optional={decision === "PASS"}>
          <textarea
            name="notes"
            rows={4}
            required={decision === "RETURN"}
            minLength={decision === "RETURN" ? 5 : undefined}
            maxLength={2000}
            placeholder={
              decision === "RETURN"
                ? "Explain what needs to change"
                : "Optional context for the owner"
            }
          />
        </Field>
      </FormShell>
    </Dialog>
  );
}

function SupplierDialog({ data, dialog, act, onClose }: Props) {
  const supplier = data.suppliers.find((row) => row.id === dialog.supplierId);
  const { busy, error, save } = useSave(act, onClose);
  // What the form opened with, so a save from an outdated form is refused instead of undoing a newer decision.
  const [opened] = useState(
    () =>
      supplier && {
        eligibility: supplier.eligibility,
        exclusionResult: supplier.exclusionResult,
        exclusionCheckedOn: supplier.exclusionCheckedOn,
      },
  );
  return (
    <Dialog
      title={supplier ? `Manage ${supplier.name}` : "Add a supplier"}
      description="Record contact details and local eligibility evidence. This does not modify an enterprise approved supplier list."
      onClose={onClose}
      busy={busy}
    >
      <FormShell
        busy={busy}
        error={error}
        label={supplier ? "Save supplier assessment" : "Add supplier"}
        onClose={onClose}
        onSubmit={(event) => {
          event.preventDefault();
          const input = values(event.currentTarget);
          const form = new FormData(event.currentTarget);
          void save(supplier ? "updateSupplier" : "createSupplier", {
            businessSize: input.businessSize,
            socioeconomic: form.getAll("socioeconomic").map(String),
            uei: inputText(input.uei),
            naics: inputText(input.naics),
            statusSource: inputText(input.statusSource),
            statusVerifiedOn: inputText(input.statusVerifiedOn) || null,
            exclusionResult: input.exclusionResult || "NOT_CHECKED",
            exclusionCheckedOn: inputText(input.exclusionCheckedOn) || null,
            exclusionReference: inputText(input.exclusionReference),
            ...(supplier
              ? {
                  supplierId: supplier.id,
                  eligibility: input.eligibility,
                  strategy: input.strategy,
                  expected: opened,
                }
              : { name: inputText(input.name), email: inputText(input.email) }),
            commodityCodes: strings(input.commodityCodes),
            evidenceNote: inputText(input.evidenceNote),
          });
        }}
      >
        <div className="form-grid">
          {!supplier ? (
            <>
              <Field label="Supplier name">
                <input name="name" required autoFocus maxLength={200} />
              </Field>
              <Field label="Contact email">
                <input name="email" type="email" required maxLength={254} />
              </Field>
            </>
          ) : (
            <>
              <Field label="Local RFQ eligibility">
                <select name="eligibility" defaultValue={supplier.eligibility}>
                  <option value="NOT_VERIFIED">Not verified</option>
                  <option value="ELIGIBLE">Eligible for RFQ preparation</option>
                  <option value="ON_HOLD">On hold — block sourcing</option>
                </select>
              </Field>
              <Field label="Supplier strategy">
                <select name="strategy" defaultValue={supplier.strategy}>
                  <option value="GROW">Grow</option>
                  <option value="MAINTAIN">Maintain</option>
                  <option value="EXIT">Exit</option>
                </select>
              </Field>
            </>
          )}
          <div className="full-span">
            <Field label="Commodity codes" optional hint="Separate with commas.">
              <input
                name="commodityCodes"
                defaultValue={supplier?.commodityCodes.join(", ")}
                maxLength={2000}
                placeholder="Code A, Code B"
              />
            </Field>
          </div>
          <fieldset className="full-span supplier-status">
            <legend>Exclusion check</legend>
            <p className="field-hint">
              Check SAM.gov for active exclusions before relying on this supplier (FAR 9.405), and
              record the result.
            </p>
            <div className="form-grid three-col">
              <Field label="Result">
                <select
                  name="exclusionResult"
                  defaultValue={supplier?.exclusionResult ?? "NOT_CHECKED"}
                >
                  <option value="NOT_CHECKED">Not checked</option>
                  <option value="NO_EXCLUSIONS">No active exclusions</option>
                  <option value="ACTIVE_EXCLUSION">Active exclusion found</option>
                </select>
              </Field>
              <Field label="Checked on" optional>
                <input
                  name="exclusionCheckedOn"
                  type="date"
                  defaultValue={supplier?.exclusionCheckedOn ?? ""}
                  max={isoDay()}
                />
              </Field>
              <Field label="Record of the check" optional>
                <input
                  name="exclusionReference"
                  defaultValue={supplier?.exclusionReference}
                  maxLength={500}
                  placeholder="Where the search result is filed"
                />
              </Field>
            </div>
          </fieldset>
          <fieldset className="full-span supplier-status">
            <legend>Size and socioeconomic status</legend>
            <p className="field-hint">
              Used for the small business subcontracting plan. Record what the supplier represents
              in SAM.gov for the NAICS code that fits the work, or its SBA certification. Without a
              size, the supplier is counted as large.
            </p>
            <div className="form-grid">
              <Field label="Business size">
                <select name="businessSize" defaultValue={supplier?.businessSize ?? "UNKNOWN"}>
                  <option value="UNKNOWN">Not recorded</option>
                  <option value="SMALL">Small business</option>
                  <option value="OTHER_THAN_SMALL">Other than small (large)</option>
                </select>
              </Field>
              <Field label="NAICS code" optional hint="The size standard the status is based on.">
                <input
                  name="naics"
                  defaultValue={supplier?.naics}
                  maxLength={6}
                  inputMode="numeric"
                  pattern="\d{6}"
                  placeholder="6 digits"
                />
              </Field>
            </div>
            <div className="checkbox-grid" role="group" aria-label="Socioeconomic status">
              {SOCIOECONOMIC.map((status) => (
                <label key={status} className="checkbox-line">
                  <input
                    type="checkbox"
                    name="socioeconomic"
                    value={status}
                    defaultChecked={supplier?.socioeconomic.includes(status)}
                  />
                  {SOCIOECONOMIC_LABELS[status]}
                </label>
              ))}
            </div>
            <div className="form-grid">
              <Field label="UEI" optional hint="SAM.gov Unique Entity ID, 12 characters.">
                <input
                  name="uei"
                  defaultValue={supplier?.uei}
                  maxLength={12}
                  pattern="[A-Za-z0-9]{12}"
                  autoComplete="off"
                />
              </Field>
              <Field label="Status checked on" optional>
                <input
                  name="statusVerifiedOn"
                  type="date"
                  defaultValue={supplier?.statusVerifiedOn ?? ""}
                  max={isoDay()}
                />
              </Field>
              <div className="full-span">
                <Field label="Where the status comes from" optional hint="For example: SAM.gov.">
                  <input
                    name="statusSource"
                    defaultValue={supplier?.statusSource}
                    maxLength={500}
                  />
                </Field>
              </div>
            </div>
          </fieldset>
          <div className="full-span">
            <Field label="Verification evidence / reference">
              <textarea
                name="evidenceNote"
                defaultValue={supplier?.evidenceNote}
                rows={3}
                maxLength={2000}
                minLength={5}
                required
                placeholder="Record checks performed and the authoritative approval reference"
              />
            </Field>
          </div>
        </div>
        {!supplier ? (
          <div className="notice info">
            New suppliers need a manager&apos;s eligibility check before RFQs.
          </div>
        ) : (
          <div className="notice warning">
            Changing eligibility can make previously selected pricing inapplicable and invalidate
            completion. Recheck affected BOMs.
          </div>
        )}
      </FormShell>
    </Dialog>
  );
}
