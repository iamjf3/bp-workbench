"use client";

import { useEffect, useState } from "react";
import { Switch } from "./motion";
import type { AgreementOption, BomItem, PriceTier, Quote } from "@/shared/contracts";
import { undatedPrice } from "@/domain/commercial";
import { splitByHistory } from "@/domain/procurement";
import { pulledLines } from "@/domain/pulledBom";
import {
  CHARGE_FIELDS,
  inputText,
  isoDay,
  qualityLines,
  quoteLabel,
  SavedAt,
  useSave,
  type Props,
} from "./dialog-parts";
import { CompareDialog, RfqDialog } from "./sourcing-dialogs";
import { SupplierDialog } from "./supplier-dialog";
export type { DialogState } from "./dialog-parts";
import { go } from "./navigation";
import { PartPicker, fetchBom, fetchLastPos, useDataSources } from "./data-sources";
import type { PartMatch, PartPo, SourceBom } from "@/shared/dataSources";
import { Badge, Dialog, Field, FormShell, Icon, formatDate, label, money, values } from "./ui";

export function WorkspaceDialogs(props: Props) {
  switch (props.dialog.type) {
    case "contract":
      return <ContractDialog {...props} />;
    case "proposal":
      return <ProposalDialog {...props} />;
    case "bom":
      return <BomDialog {...props} />;
    case "copyBom":
      return <CopyBomDialog {...props} />;
    case "removeItem":
      return <RemoveItemDialog {...props} />;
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

/** The names a BOM usually gets, leaving out the ones this proposal already has. */
function bomNames(taken: string[]) {
  const used = new Set(taken.map((name) => name.trim().toUpperCase()));
  const options = Array.from({ length: used.size + 2 }, (_, index) => `Option ${index + 1}`);
  return ["Base", ...options].filter((name) => !used.has(name.toUpperCase())).slice(0, 4);
}
/** "Base" becomes "Base Revision 2", then "Base Revision 3". */
export function nextRevision(name: string, taken: string[]) {
  const used = new Set(taken.map((value) => value.trim().toUpperCase()));
  const base = name.replace(/\s+revision\s+\d+$/i, "").trim();
  for (let number = 2; ; number++) {
    const next = `${base} Revision ${number}`;
    if (!used.has(next.toUpperCase())) return next;
  }
}

type Pulled = {
  key: string;
  bom: SourceBom | null;
  /** Past purchases of its parts, which decide what is bought whole. */
  pos: PartPo[];
  error?: string;
};

function BomDialog({ data, dialog, act, onClose }: Props) {
  const proposal = data.proposals.find((row) => row.id === dialog.proposalId);
  const names = bomNames(
    data.boms.filter((row) => row.proposalId === dialog.proposalId).map((row) => row.name),
  );
  const { busy, error, save } = useSave(act, onClose);
  const source = useDataSources()?.bom;
  const pulling = Boolean(source && source.mode !== "off");
  const firstPart = /[,;\n]/.test(proposal?.partNumber ?? "") ? "" : (proposal?.partNumber ?? "");
  const [part, setPart] = useState<Pick<PartMatch, "partNumber" | "revision"> | null>(
    firstPart ? { partNumber: firstPart, revision: "" } : null,
  );
  const [name, setName] = useState(names[0]!);
  const [found, setFound] = useState<Pulled | null>(null);
  const [usePulled, setUsePulled] = useState(true);
  const key = part ? `${part.partNumber}|${part.revision}` : "";
  const result = found?.key === key ? found : null;
  useEffect(() => {
    if (!pulling || !key) return;
    let live = true;
    const [partNumber, revision] = key.split("|") as [string, string];
    fetchBom(partNumber, revision)
      .then(async ({ bom }) => ({
        key,
        bom,
        pos: bom
          ? await fetchLastPos(bom.lines.map((line) => line.partNumber)).catch(() => [])
          : [],
      }))
      .catch((failure: Error) => ({ key, bom: null, pos: [], error: failure.message }))
      .then((value) => live && setFound(value));
    return () => {
      live = false;
    };
  }, [pulling, key]);
  const pulled = usePulled && result?.bom ? result : null;
  return (
    <Dialog
      title="Add a BOM"
      description={proposal ? `BOM number ${proposal.number}` : undefined}
      onClose={onClose}
      busy={busy}
    >
      <FormShell
        busy={busy}
        error={error}
        label="Add BOM"
        onClose={onClose}
        // Saving before the lookup answers would add an empty BOM.
        disabled={pulling && Boolean(part) && !result}
        onSubmit={(event) => {
          event.preventDefault();
          const input = values(event.currentTarget);
          const quantity = inputText(input.quantity);
          void save("createBom", {
            proposalId: dialog.proposalId,
            name: name.trim(),
            quantity,
            ...(pulled
              ? {
                  lines: splitByHistory(
                    pulledLines(pulled.bom!, Number(quantity) || 1),
                    pulled.pos,
                  ),
                  pulledFrom: source!.label,
                }
              : {}),
          }).then((saved) => {
            // Open the new BOM, so its lines are on screen.
            const bomId = saved?.data?.bomId;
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
                autoFocus={!firstPart}
                onPick={setPart}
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
                      Pull the whole BOM from the {source!.label}: {result.bom.lines.length} lines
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
          <Field label="Configuration">
            <input
              name="name"
              required
              maxLength={200}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Base, Option 1, Base Revision 2"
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
          <div className="full-span name-chips" role="group" aria-label="Configuration names">
            {names.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={name === option}
                className={`name-chip${name === option ? " selected" : ""}`}
                onClick={() => setName(option)}
              >
                {option}
              </button>
            ))}
          </div>
        </div>
      </FormShell>
    </Dialog>
  );
}

/** Copies a BOM with its lines and prices. The original stays as it is. */
function CopyBomDialog({ data, dialog, act, onClose }: Props) {
  const bom = data.boms.find((row) => row.id === dialog.bomId);
  const taken = data.boms
    .filter((row) => row.proposalId === bom?.proposalId)
    .map((row) => row.name);
  const [name, setName] = useState(bom ? nextRevision(bom.name, taken) : "");
  const { busy, error, save } = useSave(act, onClose);
  if (!bom) return null;
  const options = [nextRevision(bom.name, taken), ...bomNames(taken).slice(0, 2)];
  return (
    <Dialog
      title={`Copy ${bom.name}`}
      description={`${bom.items.length} lines and their selected prices are copied. ${bom.name} stays as it is.`}
      onClose={onClose}
      busy={busy}
    >
      <FormShell
        busy={busy}
        error={error}
        label="Copy BOM"
        onClose={onClose}
        onSubmit={(event) => {
          event.preventDefault();
          void save("copyBom", { bomId: bom.id, name: name.trim() }).then((saved) => {
            const bomId = saved?.data?.bomId;
            if (typeof bomId === "string") go("proposals", bom.proposalId, bomId);
          });
        }}
      >
        <Field label="Name of the copy">
          <input
            required
            autoFocus
            maxLength={200}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <div className="name-chips" role="group" aria-label="Suggested names">
          {options.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={name === option}
              className={`name-chip${name === option ? " selected" : ""}`}
              onClick={() => setName(option)}
            >
              {option}
            </button>
          ))}
        </div>
      </FormShell>
    </Dialog>
  );
}

/** Every line under one, at any depth. */
function linesUnder(id: string, items: BomItem[]): BomItem[] {
  const found = new Set([id]);
  for (let size = 0; size !== found.size; ) {
    size = found.size;
    for (const item of items) if (item.parentId && found.has(item.parentId)) found.add(item.id);
  }
  found.delete(id);
  return items.filter((item) => found.has(item.id));
}

function RemoveItemDialog({ data, dialog, act, onClose }: Props) {
  const bom = data.boms.find((row) => row.id === dialog.bomId);
  const item = bom?.items.find((row) => row.id === dialog.itemId);
  const { busy, error, save } = useSave(act, onClose);
  if (!bom || !item) return null;
  const under = linesUnder(item.id, bom.items).length;
  return (
    <Dialog title={`Remove ${item.partNumber}?`} onClose={onClose} busy={busy}>
      <FormShell
        busy={busy}
        error={error}
        label={under ? `Remove ${under + 1} lines` : "Remove line"}
        onClose={onClose}
        onSubmit={(event) => {
          event.preventDefault();
          void save("removeBomItem", {
            bomId: bom.id,
            itemId: item.id,
            expectedVersion: bom.version,
          });
        }}
      >
        <p>
          {item.description} comes off {bom.name}
          {under ? `, with the ${under} ${under === 1 ? "line" : "lines"} under it` : ""}. Its
          quotes are kept.
        </p>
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
  const [details, setDetails] = useState({
    commodityCode: item?.commodityCode ?? "",
    manufacturer: item?.manufacturer ?? "",
    manufacturerPartNumber: item?.manufacturerPartNumber ?? "",
  });
  // Quality clauses come with the part from the ERP. Only a part it doesn't have gets them by hand.
  const [clauses, setClauses] = useState<string[] | null>(item ? item.qualityClauses : null);
  const parts = useDataSources()?.parts;
  const { busy, error, save } = useSave(act, onClose);
  if (!bom) return null;
  const fromErp = Boolean(parts && parts.mode !== "off" && clauses);
  const notParents = new Set(
    item ? [item.id, ...linesUnder(item.id, bom.items).map((row) => row.id)] : [],
  );
  // The first line of a BOM is usually the part the proposal is for.
  const proposal = data.proposals.find((row) => row.id === bom.proposalId);
  const mainPart =
    item || bom.items.length || /[,;\n]/.test(proposal?.partNumber ?? "")
      ? undefined
      : proposal?.partNumber.slice(0, 120);
  return (
    <Dialog
      title={item ? `Edit ${item.partNumber}` : "Add a line"}
      onClose={onClose}
      busy={busy}
      wide
    >
      <FormShell
        busy={busy}
        error={error}
        label={item ? "Save line" : "Add line"}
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
            buyComponents: sourceType === "BUY" && Boolean(item?.buyComponents),
            parentId: input.parentId || null,
            quantity: inputText(input.quantity),
            commodityCode: details.commodityCode.trim(),
            manufacturer: details.manufacturer.trim(),
            manufacturerPartNumber: details.manufacturerPartNumber.trim(),
            qualityClauses: fromErp ? clauses : qualityLines(input.qualityClauses),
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
                  if (part.makeBuy) setSourceType(part.makeBuy);
                  setDetails({
                    commodityCode: part.commodityCode ?? "",
                    manufacturer: part.manufacturer ?? "",
                    manufacturerPartNumber: part.manufacturerPartNumber ?? "",
                  });
                  setClauses(part.qualityClauses ?? []);
                }}
                onType={(value) => {
                  if (value.trim().toUpperCase() !== item?.partNumber.toUpperCase())
                    setClauses(null);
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
            <Field label="Total quantity">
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
            <Field label="Make or buy">
              <select
                value={sourceType}
                onChange={(event) => setSourceType(event.target.value as "MAKE" | "BUY")}
              >
                <option value="BUY">Buy</option>
                <option value="MAKE">Make</option>
              </select>
            </Field>
            <div className="span-two">
              <Field label="Goes under">
                <select name="parentId" defaultValue={item?.parentId || dialog.parentId || ""}>
                  <option value="">Top level</option>
                  {bom.items
                    .filter((row) => !notParents.has(row.id))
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
                value={details.commodityCode}
                onChange={(event) =>
                  setDetails((now) => ({ ...now, commodityCode: event.target.value }))
                }
                maxLength={80}
              />
            </Field>
          </div>
        </div>
        <div className="form-section optional-section">
          <span className="section-kicker">MANUFACTURER &amp; REQUIREMENTS</span>
          <div className="form-grid">
            <Field label="Original manufacturer" optional>
              <input
                value={details.manufacturer}
                onChange={(event) =>
                  setDetails((now) => ({ ...now, manufacturer: event.target.value }))
                }
                maxLength={200}
              />
            </Field>
            <Field label="Manufacturer part number" optional>
              <input
                value={details.manufacturerPartNumber}
                onChange={(event) =>
                  setDetails((now) => ({ ...now, manufacturerPartNumber: event.target.value }))
                }
                maxLength={120}
              />
            </Field>
            <div className="full-span">
              {fromErp ? (
                <div className="field">
                  <span className="field-title">Quality clauses</span>
                  <div className="chips">
                    {clauses!.length ? (
                      clauses!.map((clause) => (
                        <span className="requirement-chip" key={clause}>
                          {clause}
                        </span>
                      ))
                    ) : (
                      <span className="muted">None on this part</span>
                    )}
                  </div>
                  <small className="field-hint">From the {parts!.label}. Change them there.</small>
                </div>
              ) : (
                <Field label="Quality clauses" optional hint="One per line.">
                  <textarea
                    name="qualityClauses"
                    defaultValue={item?.qualityClauses.join("\n")}
                    rows={3}
                    maxLength={6000}
                  />
                </Field>
              )}
            </div>
          </div>
        </div>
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
            ? "Record a price agreement's price"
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
            qualityClauses: kind === "LTA" ? [] : qualityLines(input.qualityClauses),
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
            // An agreement's charges and requirements stay in the agreement itself.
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
                <option value="LTA">Price Agreement or LTA</option>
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
        {kind === "LTA" ? null : (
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
          </div>
        )}
      </FormShell>
    </Dialog>
  );
}

function QuoteFacts({ quote, agreement }: { quote: Quote; agreement?: AgreementOption }) {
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
        <Badge tone={undatedPrice(quote.kind) ? "amber" : "teal"}>
          {quoteLabel(quote, data.agreements)}
        </Badge>
        <QuoteFacts
          quote={quote}
          agreement={data.agreements.find((row) => row.id === quote.agreementId)}
        />
      </div>
      <footer className="modal-footer">
        <span />
        <button className="button secondary" type="button" onClick={onClose}>
          Done
        </button>
      </footer>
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
      title={`Review ${bom.number} ${bom.name}`}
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
