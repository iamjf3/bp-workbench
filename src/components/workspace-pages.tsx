"use client";

import { initials } from "@/shared/initials";
import { SlideGroup } from "./motion";
import { useState, type ReactNode } from "react";
import type { Bom, BomItem, Proposal, Rfq } from "@/shared/contracts";
import type { PageProps } from "./workbench";
import {
  Badge,
  EmptyState,
  Icon,
  Progress,
  downloadContent,
  formatDate,
  kindLabel,
  label,
  money,
} from "./ui";
import { undatedPrice } from "@/domain/commercial";
import { isQuoted, makeBuyChecks } from "@/domain/procurement";
import { longLeadRule } from "@/shared/sourcingRules";
import { quoteLabel, SavedAt } from "./dialog-parts";
import { useDataSources, useLastPos } from "./data-sources";
import { draftRfqEmails, openInOutlook } from "./rfq-emails";
import { QuoteStatus, sizeLabel } from "./supplier-dialog";
import { SmallBusinessPlanPanel } from "./small-business-plan";
import { AuditExportPanel, useAuditFix } from "./audit-export";
import { PackagingPanel, PackagingSwitch } from "./packaging";
import { bomWorkbook } from "@/domain/bomExport";
import { XLSX_TYPE } from "@/domain/xlsx";
import { go } from "./navigation";

const fileSafe = (value: string) =>
  value.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-|-$/g, "") || "bom";

export function PageHeading({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <div className="page-heading">
      <h1>{title}</h1>
      {actions ? <div className="button-row">{actions}</div> : null}
    </div>
  );
}

/** Soonest first; proposals without a due date come last. */
const byDueDate = (a: Proposal, b: Proposal) =>
  (a.materialDueDate ?? "9999").localeCompare(b.materialDueDate ?? "9999");

/** When a proposal's quotes are due, in the words and color used on the list. */
export function dueGroup(proposal: Pick<Proposal, "status" | "materialDueDate">, today: string) {
  if (proposal.status === "COMPLETE") return { id: "done", title: "Completed" };
  if (!proposal.materialDueDate) return { id: "none", title: "No due date" };
  const days = Math.round(
    (Date.parse(proposal.materialDueDate.slice(0, 10)) - Date.parse(today)) / 86_400_000,
  );
  return days < 0
    ? { id: "overdue", title: "Overdue", days }
    : days <= 7
      ? { id: "week", title: "Due in the next 7 days", days }
      : days <= 30
        ? { id: "month", title: "Due in the next 30 days", days }
        : { id: "later", title: "Due later", days };
}
const daysText = (days: number) =>
  days === 0
    ? "Today"
    : days === 1
      ? "Tomorrow"
      : days > 0
        ? `In ${days} days`
        : `${-days} ${days === -1 ? "day" : "days"} late`;
/** Today's date where the person is. */
const localToday = () => new Date().toLocaleDateString("en-CA");

/** Cards started on the tracker may not have a name yet. */
const proposalName = (proposal: Proposal) => proposal.name || proposal.number;

/** The complexity tier from the tracker, which opens the proposal's card there. */
function TrackerChip({
  proposal,
  openCard,
}: {
  proposal: Proposal;
  openCard: PageProps["openCard"];
}) {
  const { tier, number } = proposal;
  return (
    <button
      type="button"
      className="tracker-link-chip"
      aria-label={`Open ${number} in the tracker. ${tier ? `Complexity ${tier.label}` : "Complexity not scored"}`}
      title={tier?.label ?? "Complexity not scored"}
      onClick={() => openCard(proposal.id)}
    >
      {tier ? <span className="tier-dot" style={{ background: tier.color }} /> : null}
      {tier?.code ?? "Not scored"}
    </button>
  );
}

export function ActionButton({
  children,
  action,
  className = "button secondary compact",
  disabled = false,
}: {
  children: ReactNode;
  action: () => Promise<unknown>;
  className?: string;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <span className="action-wrapper">
      <button
        type="button"
        className={className}
        disabled={busy || disabled}
        onClick={() => {
          setBusy(true);
          setError("");
          void action()
            .catch((cause) =>
              setError(cause instanceof Error ? cause.message : "The action failed."),
            )
            .finally(() => setBusy(false));
        }}
      >
        {busy ? "Working…" : children}
      </button>
      {error ? (
        <span className="inline-error" role="alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}

function Ownership({
  data,
  proposal,
  bom,
  open,
  act,
}: PageProps & { proposal: Proposal; bom?: Bom }) {
  const ownerId = bom ? bom.assigneeId : proposal.ownerId;
  const owner = data.users.find((user) => user.id === ownerId);
  const payload = bom
    ? { bomId: bom.id, expectedVersion: bom.version }
    : { proposalId: proposal.id, expectedVersion: proposal.version };
  return (
    <div className="ownership">
      <span
        className={`avatar small${owner ? "" : " unassigned"}`}
        style={owner ? { background: data.colors[owner.id] } : undefined}
      >
        {owner ? initials(owner.name) : "—"}
      </span>
      <span>
        <small>{bom ? "BOM owner" : "Proposal owner"}</small>
        <strong>{owner?.name || "Unassigned"}</strong>
      </span>
      {!owner ? (
        <ActionButton action={() => act("claimWork", payload)}>Claim work</ActionButton>
      ) : null}
      {data.user.role === "MANAGER" ? (
        <button
          className="button ghost compact"
          type="button"
          onClick={() => open({ type: "assign", proposalId: proposal.id, bomId: bom?.id })}
        >
          Reassign
        </button>
      ) : null}
    </div>
  );
}

function proposalCoverage(id: string, boms: Bom[]) {
  const list = boms.filter((bom) => bom.proposalId === id);
  return list.length
    ? Math.round(list.reduce((sum, bom) => sum + bom.completion, 0) / list.length)
    : 0;
}

export function ProposalList(props: PageProps) {
  const { data, open, openProposal } = props;
  const [scope, setScope] = useState("mine");
  const [search, setSearch] = useState("");
  const matches = data.proposals
    .filter((proposal) => {
      const boms = data.boms.filter((bom) => bom.proposalId === proposal.id);
      return (
        (scope === "all" ||
          (scope === "mine"
            ? proposal.ownerId === data.user.id ||
              boms.some((bom) => bom.assigneeId === data.user.id)
            : !proposal.ownerId || boms.some((bom) => !bom.assigneeId))) &&
        [proposal.name, proposal.number, proposal.customer, ...boms.map((bom) => bom.number)]
          .join(" ")
          .toLowerCase()
          .includes(search.toLowerCase())
      );
    })
    // Open work first, soonest material due date first, then the least priced.
    .sort(
      (a, b) =>
        Number(a.status === "COMPLETE") - Number(b.status === "COMPLETE") ||
        byDueDate(a, b) ||
        proposalCoverage(a.id, data.boms) - proposalCoverage(b.id, data.boms),
    );
  const today = localToday();
  return (
    <div className="page-stack">
      <PageHeading
        title="Proposals & BOMs"
        actions={
          <>
            <button
              className="button secondary"
              type="button"
              onClick={() => open({ type: "contract" })}
            >
              New contract
            </button>
            <button
              className="button primary"
              type="button"
              onClick={() => open({ type: "proposal" })}
            >
              <Icon name="plus" size={17} />
              New proposal
            </button>
          </>
        }
      />
      <div className="filter-bar">
        <SlideGroup active={scope} className="segmented" aria-label="Proposal scope">
          {[
            ["mine", "My BOMs"],
            ["all", "All proposals"],
            ["unassigned", "Unassigned"],
          ].map(([id, title]) => (
            <button
              type="button"
              key={id}
              aria-pressed={scope === id}
              className={scope === id ? "selected" : ""}
              onClick={() => setScope(id)}
            >
              {title}
            </button>
          ))}
        </SlideGroup>
        <div className="search-field">
          <Icon name="search" size={17} />
          <input
            aria-label="Search proposals and BOMs"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search proposal, BOM or customer"
          />
        </div>
        <span className="muted count-label">
          {matches.length} {matches.length === 1 ? "proposal" : "proposals"}, soonest due first
        </span>
      </div>
      {matches.length ? (
        matches.map((proposal, index) => {
          const due = dueGroup(proposal, today);
          const starts = !index || dueGroup(matches[index - 1]!, today).id !== due.id;
          const boms = data.boms
            .filter((bom) => bom.proposalId === proposal.id)
            .filter(
              (bom) =>
                scope !== "mine" ||
                bom.assigneeId === data.user.id ||
                proposal.ownerId === data.user.id,
            );
          return (
            <div className="due-item" key={proposal.id}>
              {starts ? (
                <h2 className={`due-heading is-${due.id}`}>
                  {due.title}
                  <span>{matches.filter((row) => dueGroup(row, today).id === due.id).length}</span>
                </h2>
              ) : null}
              <section className={`panel proposal-group is-${due.id}`}>
                <header className="proposal-group-header">
                  <div className="due-date">
                    {proposal.materialDueDate ? (
                      <>
                        <small>Due</small>
                        <strong>
                          {new Date(proposal.materialDueDate).toLocaleDateString("en-US", {
                            month: "short",
                            day: "numeric",
                            timeZone: "UTC",
                          })}
                        </strong>
                        {"days" in due ? <span>{daysText(due.days!)}</span> : null}
                      </>
                    ) : (
                      <strong>No date</strong>
                    )}
                  </div>
                  <button
                    type="button"
                    className="text-link proposal-title"
                    onClick={() => openProposal(proposal.id)}
                  >
                    <span className="mono">{proposal.number}</span>
                    <strong>{proposalName(proposal)}</strong>
                  </button>
                  <div className="proposal-meta">
                    {proposal.missing.length ? (
                      <Badge tone="amber">Needs {proposal.missing.join(", ")}</Badge>
                    ) : null}
                    <TrackerChip proposal={proposal} openCard={props.openCard} />
                    <Badge tone={proposal.status === "COMPLETE" ? "teal" : "blue"}>
                      {label(proposal.status)}
                    </Badge>
                  </div>
                </header>
                <div className="proposal-group-sub">
                  <span>{proposal.customer}</span>
                  <Ownership {...props} proposal={proposal} />
                </div>
                {boms.length ? (
                  <div className="table-scroll">
                    <table className="data-table bom-list-table">
                      <thead>
                        <tr>
                          <th>BOM / configuration</th>
                          <th>Top-level quantity</th>
                          <th>Owner</th>
                          <th>Material coverage</th>
                          <th>Status</th>
                          <th>
                            <span className="sr-only">Open</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {boms.map((bom) => (
                          <tr
                            className="clickable-row"
                            key={bom.id}
                            tabIndex={0}
                            onClick={() => openProposal(proposal.id, bom.id)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                openProposal(proposal.id, bom.id);
                              }
                            }}
                            aria-label={`Open ${bom.number}, ${bom.name}`}
                          >
                            <td>
                              <strong>{bom.name}</strong>
                            </td>
                            <td>{bom.quantity} units</td>
                            <td>
                              {data.users.find((user) => user.id === bom.assigneeId)?.name ||
                                "Unassigned"}
                            </td>
                            <td>
                              <Progress value={bom.completion} />
                            </td>
                            <td>
                              <Badge tone={bom.status === "COMPLETE" ? "teal" : "neutral"}>
                                {label(bom.status)}
                              </Badge>
                            </td>
                            <td>
                              <Icon name="arrow" size={17} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="panel-inline-empty">
                    <span>No BOMs in this view yet.</span>
                    <button
                      className="button secondary compact"
                      type="button"
                      onClick={() => openProposal(proposal.id)}
                    >
                      Open proposal
                    </button>
                  </div>
                )}
              </section>
            </div>
          );
        })
      ) : (
        <section className="panel">
          <EmptyState
            title={
              data.proposals.length
                ? "No proposals match this view"
                : "Your proposal workspace starts here"
            }
            detail={
              data.proposals.length
                ? "Show all proposals or visit the unassigned queue to claim your next piece of work."
                : "Manually enter a contract and proposal, then build the BOM options your team needs to price."
            }
            action={
              data.proposals.length ? (
                <button
                  className="button secondary"
                  type="button"
                  onClick={() => {
                    setScope("all");
                    setSearch("");
                  }}
                >
                  Show all proposals
                </button>
              ) : (
                <button
                  className="button primary"
                  type="button"
                  onClick={() => open({ type: "proposal" })}
                >
                  Create a proposal
                </button>
              )
            }
          />
        </section>
      )}
    </div>
  );
}

/**
 * Deletes a proposal after a second click. It is one record with the tracker card and the action
 * board, so it goes from all of them. Proposals with BOMs are completed instead.
 */
function DeleteProposal({
  act,
  proposal,
  hasBoms,
  allowed,
  onDeleted,
}: {
  act: PageProps["act"];
  proposal: Proposal;
  hasBoms: boolean;
  allowed: boolean;
  onDeleted: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const reason = hasBoms
    ? "A proposal with BOMs can’t be deleted. Complete it instead."
    : !allowed
      ? "Only the proposal owner or a manager can delete it."
      : undefined;
  if (!asking)
    return (
      <button
        className="button ghost danger-text"
        disabled={Boolean(reason)}
        title={reason}
        onClick={() => setAsking(true)}
        type="button"
      >
        Delete
      </button>
    );
  return (
    <span className="delete-confirm" role="group" aria-label={`Delete ${proposal.number}`}>
      Delete {proposal.number} from the tracker, action board and workbench for everyone?
      <ActionButton
        className="button danger compact"
        action={async () => {
          await act("deleteProposal", { proposalId: proposal.id });
          onDeleted();
        }}
      >
        Delete
      </ActionButton>
      <button className="button secondary compact" onClick={() => setAsking(false)} type="button">
        Cancel
      </button>
    </span>
  );
}

export function ProposalWorkspace(
  props: PageProps & {
    proposal: Proposal;
    selectedBom?: Bom;
    onSelectBom: (id: string) => void;
    onBack: () => void;
  },
) {
  const { data, proposal, selectedBom, open, openCard, onSelectBom, onBack, act } = props;
  const category = data.categories.find((row) => row.id === proposal.category);
  const [page, setPage] = useState("work");
  const boms = data.boms.filter((row) => row.proposalId === proposal.id);
  const bom = selectedBom?.proposalId === proposal.id ? selectedBom : boms[0];
  const fixes = useAuditFix({ data, proposal, page, bomId: bom?.id, setPage, onSelectBom, open });
  // The BOM line picked in the table; the quality requirements follow it.
  const [pickedId, setPickedId] = useState<string | null>(null);
  const picked = bom?.items.find((item) => item.id === pickedId) ?? null;
  const manager = data.user.role === "MANAGER";
  const canEditProposal = manager || proposal.ownerId === data.user.id;
  const canEdit = Boolean(bom && (manager || bom.assigneeId === data.user.id));
  const reviews = data.reviews.filter((review) => review.bomId === bom?.id);
  const currentReview = reviews.find(
    (review) => review.status === "PENDING" || review.status === "PASSED",
  );
  const contract = data.contracts.find((row) => row.id === proposal.contractId);
  const quotedPartNumbers = new Set((bom?.items || []).map((item) => item.partNumber));
  return (
    <div className="page-stack">
      <div className="breadcrumb">
        <button type="button" onClick={onBack}>
          Proposals &amp; BOMs
        </button>
        <span>/</span>
        <span>{proposal.number}</span>
      </div>
      <PageHeading
        title={proposalName(proposal)}
        actions={
          <>
            <DeleteProposal
              act={act}
              proposal={proposal}
              hasBoms={boms.length > 0}
              allowed={canEditProposal}
              onDeleted={onBack}
            />
            <button
              className="button secondary"
              disabled={!canEditProposal}
              title={
                !canEditProposal
                  ? "Only the proposal owner or a manager can edit details."
                  : undefined
              }
              onClick={() => open({ type: "proposal", proposalId: proposal.id })}
              type="button"
            >
              Edit details
            </button>
            <button
              className="button primary"
              disabled={!canEditProposal}
              title={
                !canEditProposal ? "Claim the proposal or ask a manager to add a BOM." : undefined
              }
              onClick={() => open({ type: "bom", proposalId: proposal.id })}
              type="button"
            >
              <Icon name="plus" size={17} />
              Add BOM
            </button>
          </>
        }
      />
      <div className="proposal-context-strip">
        <span>
          <small>Customer</small>
          <strong>{proposal.customer || "Not set"}</strong>
        </span>
        <span>
          <small>Material quote due</small>
          <strong>
            {proposal.materialDueDate ? formatDate(proposal.materialDueDate) : "Not given"}
          </strong>
        </span>
        <PackagingSwitch data={data} act={act} proposal={proposal} />
        <Ownership {...props} proposal={proposal} />
      </div>
      <div className="tracker-summary">
        <span>
          <small>Proposal type</small>
          <strong>{category?.name ?? "Not set"}</strong>
        </span>
        <span>
          <small>Part number</small>
          <strong>{proposal.partNumber || "Not set"}</strong>
        </span>
        <span>
          <small>{proposal.completedDate ? "Completed" : "Kickoff"}</small>
          <strong>{formatDate(proposal.completedDate ?? proposal.kickoffDate)}</strong>
        </span>
        <span>
          <small>Complexity</small>
          <TrackerChip proposal={proposal} openCard={openCard} />
        </span>
        {proposal.latestNote ? (
          <span className="tracker-note">
            <small>
              Latest note · {proposal.latestNote.author}, {formatDate(proposal.latestNote.at)}
            </small>
            <span>{proposal.latestNote.text}</span>
          </span>
        ) : null}
        <button
          type="button"
          className="button secondary compact"
          onClick={() => openCard(proposal.id)}
        >
          Open in tracker
        </button>
      </div>
      <LongLeadNotice boms={boms} rules={data.sourcingRules} />
      {proposal.missing.length ? (
        <div className="notice warning">
          Still needed: {proposal.missing.join(", ")}. Use Edit details to fill{" "}
          {proposal.missing.length > 1 ? "them" : "it"} in.
        </div>
      ) : null}
      <SlideGroup
        active={page}
        variant="underline"
        className="workspace-tabs"
        role="tablist"
        aria-label="Proposal pages"
      >
        {[
          ["work", "BOMs"],
          ["details", "Details"],
          ["sbplan", "Small business plan"],
          ["packaging", "Packaging"],
          ["evidence", "Quotes"],
          ["reviews", "Reviews"],
          ["audit", "Audit & export"],
        ].map(([id, title]) => (
          <button
            key={id}
            id={`tab-${id}`}
            role="tab"
            type="button"
            aria-selected={page === id}
            aria-controls={`page-${id}`}
            onClick={() => setPage(id)}
          >
            {title}
          </button>
        ))}
      </SlideGroup>
      {page === "sbplan" ? (
        bom ? (
          <>
            {boms.length > 1 ? (
              <div className="bom-selector">
                <div className="bom-options">
                  {boms.map((row) => (
                    <button
                      type="button"
                      key={row.id}
                      className={`bom-option${bom.id === row.id ? " selected" : ""}`}
                      aria-pressed={bom.id === row.id}
                      onClick={() => onSelectBom(row.id)}
                    >
                      <span>
                        <strong>{row.name}</strong>
                      </span>
                      <span>
                        <small>{row.completion}% covered</small>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            <SmallBusinessPlanPanel
              data={data}
              act={act}
              proposal={proposal}
              bom={bom}
              canEdit={canEdit}
            />
          </>
        ) : (
          <section className="panel" id="page-sbplan" role="tabpanel" aria-labelledby="tab-sbplan">
            <EmptyState title="Add a BOM first" />
          </section>
        )
      ) : null}
      {page === "packaging" ? <PackagingPanel data={data} act={act} proposal={proposal} /> : null}
      {page === "audit" ? (
        <AuditExportPanel
          proposal={proposal}
          changes={data.changes}
          onFix={fixes.onFix}
          canFix={fixes.canFix}
        />
      ) : null}
      {page === "details" ? (
        <section className="panel" id="page-details" role="tabpanel" aria-labelledby="tab-details">
          <header className="panel-header">
            <h2>Contract &amp; proposal information</h2>
          </header>
          <dl className="details-grid">
            <div>
              <dt>Contract number</dt>
              <dd>{contract?.number || "N/A"}</dd>
            </div>
            <div>
              <dt>Contract name</dt>
              <dd>{contract?.name || "N/A"}</dd>
            </div>
            <div>
              <dt>Proposal number</dt>
              <dd>{proposal.number}</dd>
            </div>
            <div>
              <dt>Customer</dt>
              <dd>{proposal.customer || "Not set"}</dd>
            </div>
            <div>
              <dt>Kickoff</dt>
              <dd>{formatDate(proposal.kickoffDate)}</dd>
            </div>
            <div>
              <dt>Material quote due</dt>
              <dd>
                {proposal.materialDueDate ? formatDate(proposal.materialDueDate) : "Not given"}
              </dd>
            </div>
            <div>
              <dt>Last updated</dt>
              <dd>{formatDate(proposal.updatedAt)}</dd>
            </div>
            <div>
              <dt>Record version</dt>
              <dd>{proposal.version}</dd>
            </div>
            <div className="full-span">
              <dt>Notes</dt>
              <dd className="preserve-lines">{proposal.notes || "No additional notes."}</dd>
            </div>
          </dl>
        </section>
      ) : null}
      {page === "work" ? (
        <div id="page-work" role="tabpanel" aria-labelledby="tab-work" className="page-stack">
          {boms.length ? (
            <>
              <div className="bom-selector">
                <div className="bom-options">
                  {boms.map((row) => (
                    <button
                      type="button"
                      key={row.id}
                      className={`bom-option${bom?.id === row.id ? " selected" : ""}`}
                      aria-pressed={bom?.id === row.id}
                      onClick={() => onSelectBom(row.id)}
                    >
                      <span>
                        <strong>{row.name}</strong>
                      </span>
                      <span>
                        <strong>{row.quantity} units</strong>
                        <small>{row.completion}% covered</small>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
              {bom ? (
                <>
                  <section className="panel bom-work-panel">
                    <header className="panel-header">
                      <div>
                        <h2>{bom.name}</h2>
                      </div>
                      <div className="button-row">
                        {!bom.assigneeId ? (
                          <ActionButton
                            action={() =>
                              act("claimWork", { bomId: bom.id, expectedVersion: bom.version })
                            }
                          >
                            Claim BOM
                          </ActionButton>
                        ) : null}
                        <button
                          type="button"
                          className="button secondary compact"
                          disabled={!canEdit}
                          onClick={() => open({ type: "item", bomId: bom.id })}
                        >
                          <Icon name="plus" size={15} />
                          Add a line
                        </button>
                        <button
                          type="button"
                          className="button secondary compact"
                          disabled={!canEdit && !canEditProposal}
                          onClick={() => open({ type: "copyBom", bomId: bom.id })}
                        >
                          Copy as revision
                        </button>
                        <button
                          type="button"
                          className="button secondary compact"
                          disabled={!bom.items.length}
                          onClick={() =>
                            downloadContent(
                              `${fileSafe(bom.number)}_${fileSafe(bom.name)}_BOM.xlsx`,
                              bomWorkbook({
                                proposal,
                                bom,
                                quotes: data.quotes,
                                suppliers: data.suppliers,
                                rfqs: data.rfqs,
                                packaging: data.packaging,
                              }),
                              XLSX_TYPE,
                            )
                          }
                        >
                          <Icon name="download" size={15} />
                          Download BOM
                        </button>
                        <button
                          type="button"
                          className="button teal compact"
                          onClick={() => open({ type: "rfq", bomId: bom.id })}
                          disabled={!bom.items.some(isQuoted)}
                        >
                          <Icon name="send" size={15} />
                          Request quotes
                        </button>
                      </div>
                    </header>
                    <div className="bom-summary">
                      <Ownership {...props} proposal={proposal} bom={bom} />
                      <div>
                        <small>Material coverage</small>
                        <Progress value={bom.completion} />
                      </div>
                      <div>
                        <small>Quotes &amp; agreements</small>
                        <strong>{bom.quoteCoverage}%</strong>
                      </div>
                      <div>
                        <small>Historical basis</small>
                        <strong>{bom.historicalCoverage}%</strong>
                      </div>
                      <div>
                        <small>Selected material total</small>
                        <strong>
                          {bom.currency && bom.currency !== "MIXED"
                            ? money(bom.materialTotal, bom.currency)
                            : "N/A"}
                        </strong>
                      </div>
                      <Badge
                        tone={
                          bom.status === "COMPLETE" && bom.completion < 100 ? "amber" : "neutral"
                        }
                      >
                        {bom.status === "COMPLETE" && bom.completion < 100
                          ? "Completed · pricing needs refresh"
                          : label(bom.status)}{" "}
                        · v{bom.version}
                      </Badge>
                    </div>
                    {!canEdit ? (
                      <div className="panel-note">
                        {bom.assigneeId
                          ? "This BOM belongs to a teammate."
                          : "Claim this BOM to add items and select sources."}
                      </div>
                    ) : null}
                    <MakeBuyAdvice act={act} bom={bom} canEdit={canEdit} />
                    {bom.items.length ? (
                      <BomTable
                        {...props}
                        bom={bom}
                        canEdit={canEdit}
                        focusItemId={fixes.focus?.itemId}
                        pickedId={picked?.id ?? null}
                        onPick={(id) => setPickedId((current) => (current === id ? null : id))}
                      />
                    ) : (
                      <EmptyState
                        title="Build this BOM"
                        detail="Add the top-level assembly and its parts."
                        action={
                          <button
                            type="button"
                            className="button primary"
                            disabled={!canEdit}
                            onClick={() => open({ type: "item", bomId: bom.id })}
                          >
                            Add first line item
                          </button>
                        }
                      />
                    )}
                  </section>
                  <div className="workspace-secondary-grid">
                    <section className="panel">
                      <header className="panel-header">
                        <h2>
                          Quality requirements
                          {picked ? (
                            <span className="panel-sub mono"> · {picked.partNumber}</span>
                          ) : null}
                        </h2>
                        <Icon name="shield" size={19} />
                      </header>
                      <div className="panel-body">
                        <QualityRequirements
                          bom={bom}
                          picked={picked}
                          onShowAll={() => setPickedId(null)}
                        />
                      </div>
                    </section>
                    <section
                      id="fix-review"
                      className={`panel${fixes.focus?.anchor === "review" ? " is-focused" : ""}`}
                    >
                      <header className="panel-header">
                        <h2>Review &amp; completion</h2>
                        <Icon name="check" size={19} />
                      </header>
                      <div className="panel-body review-summary">
                        <strong>
                          {currentReview ? label(currentReview.status) : "Not submitted for review"}
                        </strong>
                        <p>
                          Every Buy line needs a current selected basis. A teammate reviews the
                          current BOM version; a manager independently completes it.
                        </p>
                        <div className="button-row">
                          {canEdit ? (
                            <ActionButton
                              disabled={
                                bom.completion !== 100 ||
                                !bom.items.length ||
                                bom.status === "COMPLETE" ||
                                Boolean(currentReview?.status === "PENDING")
                              }
                              className="button amber compact"
                              action={() =>
                                act("requestReview", {
                                  bomId: bom.id,
                                  expectedVersion: bom.version,
                                })
                              }
                            >
                              Request review
                            </ActionButton>
                          ) : null}
                          {currentReview?.status === "PENDING" &&
                          currentReview.requestedById !== data.user.id &&
                          bom.assigneeId !== data.user.id &&
                          bom.lastEditedById !== data.user.id ? (
                            <button
                              type="button"
                              className="button amber compact"
                              onClick={() =>
                                open({ type: "review", bomId: bom.id, reviewId: currentReview.id })
                              }
                            >
                              Review BOM
                            </button>
                          ) : null}
                          {manager &&
                          currentReview?.status === "PASSED" &&
                          bom.status !== "COMPLETE" &&
                          bom.assigneeId !== data.user.id &&
                          bom.lastEditedById !== data.user.id ? (
                            <ActionButton
                              className="button primary compact"
                              action={() =>
                                act("completeBom", { bomId: bom.id, expectedVersion: bom.version })
                              }
                            >
                              Complete BOM
                            </ActionButton>
                          ) : null}
                        </div>
                        {bom.completion !== 100 ? (
                          <small className="muted">Review unlocks at 100% material coverage.</small>
                        ) : null}
                      </div>
                    </section>
                  </div>
                </>
              ) : null}
            </>
          ) : (
            <section className="panel">
              <EmptyState
                title="Add the first BOM option"
                action={
                  <button
                    type="button"
                    className="button primary"
                    disabled={!canEditProposal}
                    title={
                      !canEditProposal
                        ? "Claim the proposal or ask a manager to add a BOM."
                        : undefined
                    }
                    onClick={() => open({ type: "bom", proposalId: proposal.id })}
                  >
                    Add a BOM
                  </button>
                }
              />
            </section>
          )}
        </div>
      ) : null}
      {page === "evidence" ? (
        <section id="page-evidence" role="tabpanel" aria-labelledby="tab-evidence">
          <QuoteTable
            {...props}
            quotes={data.quotes.filter((quote) => quotedPartNumbers.has(quote.partNumber))}
            title="Quotes for this proposal's parts"
          />
        </section>
      ) : null}
      {page === "reviews" ? (
        <section id="page-reviews" role="tabpanel" aria-labelledby="tab-reviews" className="panel">
          <header className="panel-header">
            <h2>Review history</h2>
          </header>
          {reviews.length ? (
            <div className="activity-list">
              {reviews.map((review) => (
                <div className="review-history-row" key={review.id}>
                  <Badge
                    tone={
                      review.status === "PASSED"
                        ? "teal"
                        : review.status === "RETURNED"
                          ? "amber"
                          : "neutral"
                    }
                  >
                    {label(review.status)}
                  </Badge>
                  <div>
                    <strong>
                      {data.boms.find((row) => row.id === review.bomId)?.name} · version{" "}
                      {review.bomVersion}
                    </strong>
                    <p>{review.notes || "No review notes."}</p>
                    <small>
                      {review.reviewerId
                        ? `Reviewed by ${data.users.find((user) => user.id === review.reviewerId)?.name || "team member"}`
                        : `Requested by ${data.users.find((user) => user.id === review.requestedById)?.name || "team member"}`}{" "}
                      · {formatDate(review.createdAt)}
                    </small>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState
              title="No review history yet"
              detail="Request a review once this BOM is fully sourced."
              icon="shield"
            />
          )}
        </section>
      ) : null}
    </div>
  );
}

/** The quality clauses of the picked BOM line and the lines under it, or of every line. */
function QualityRequirements({
  bom,
  picked,
  onShowAll,
}: {
  bom: Bom;
  picked: BomItem | null;
  onShowAll: () => void;
}) {
  const under = (item: BomItem) => {
    for (let parent = item.parentId; parent; ) {
      if (parent === picked?.id) return true;
      parent = bom.items.find((row) => row.id === parent)?.parentId ?? null;
    }
    return false;
  };
  const lines = bom.items.filter(
    (item) =>
      (!picked || item.id === picked.id || under(item)) &&
      (item.qualityClauses.length || item.id === picked?.id),
  );
  return (
    <>
      {lines.map((item) => (
        <div className="requirement-line" key={item.id}>
          <strong className="mono">
            {item.partNumber} · Rev {item.revision}
          </strong>
          {item.qualityClauses.length ? (
            <div className="chips">
              {item.qualityClauses.map((clause) => (
                <span className="requirement-chip" key={clause}>
                  {clause}
                </span>
              ))}
            </div>
          ) : (
            <p className="muted">No quality requirements on this line.</p>
          )}
        </div>
      ))}
      {!lines.length ? <p className="muted">No quality clauses on these parts.</p> : null}
      {picked ? (
        <div className="requirement-actions">
          <button type="button" className="button ghost compact" onClick={onShowAll}>
            Show all lines
          </button>
        </div>
      ) : (
        <p className="muted requirement-hint">Click a BOM line to see only its requirements.</p>
      )}
    </>
  );
}

/** Tells the team, inside the workbench only, that a part on this proposal takes longer to quote. */
function LongLeadNotice({
  boms,
  rules,
}: {
  boms: Bom[];
  rules: PageProps["data"]["sourcingRules"];
}) {
  return rules.longLead.map((rule) => {
    const parts = [
      ...new Set(
        boms
          .filter((bom) => bom.status !== "COMPLETE")
          .flatMap((bom) => bom.items)
          .filter((item) => isQuoted(item) && longLeadRule(item, rules)?.id === rule.id)
          .map((item) => item.partNumber),
      ),
    ];
    return parts.length ? (
      <div className="notice warning" key={rule.id}>
        <strong>{rule.notice}</strong> <span className="mono">{parts.join(", ")}</span>
      </div>
    ) : null;
  });
}

const CHANGES = {
  BUY_WHOLE: { text: "Buy it whole", sourceType: "BUY", buyComponents: false },
  BUY_COMPONENTS: { text: "Quote its parts", sourceType: "BUY", buyComponents: true },
  MARK_BUY: { text: "Change to Buy", sourceType: "BUY", buyComponents: false },
} as const;

/** Lines whose make or buy code doesn't match what past purchase orders show. */
function MakeBuyAdvice({
  act,
  bom,
  canEdit,
}: {
  act: PageProps["act"];
  bom: Bom;
  canEdit: boolean;
}) {
  const pos = useLastPos(bom.items.map((item) => item.partNumber));
  const checks = pos ? makeBuyChecks(bom.items, pos) : [];
  if (!checks.length) return null;
  const decide = checks.filter((check) => check.suggest);
  return (
    <details className="make-buy-advice" open={decide.length > 0}>
      <summary>
        {decide.length
          ? `${decide.length} make or buy ${decide.length === 1 ? "code" : "codes"} to check`
          : `${checks.length} make or buy ${checks.length === 1 ? "note" : "notes"} from PO history`}
      </summary>
      <ul>
        {[...decide, ...checks.filter((check) => !check.suggest)].map((check) => {
          const change = check.suggest ? CHANGES[check.suggest] : null;
          return (
            <li key={check.itemId}>
              <span>
                <strong className="mono">{check.partNumber}</strong> {check.message}
              </span>
              {change && canEdit ? (
                <ActionButton
                  action={() =>
                    act("setMakeBuy", {
                      bomId: bom.id,
                      itemId: check.itemId,
                      expectedVersion: bom.version,
                      sourceType: change.sourceType,
                      buyComponents: change.buyComponents,
                    })
                  }
                >
                  {change.text}
                </ActionButton>
              ) : null}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/** A line's make or buy code. A Buy part with parts of its own can be bought whole or as parts. */
function MakeBuySelect({
  act,
  bom,
  item,
  hasParts,
}: {
  act: PageProps["act"];
  bom: Bom;
  item: BomItem;
  hasParts: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const value =
    item.sourceType === "MAKE" ? "MAKE" : item.buyComponents && hasParts ? "PARTS" : "BUY";
  return (
    <>
      <select
        className="make-buy"
        data-value={value}
        aria-label={`Make or buy ${item.partNumber}`}
        disabled={busy}
        value={value}
        onChange={(event) => {
          const next = event.target.value;
          setBusy(true);
          setError("");
          void act("setMakeBuy", {
            bomId: bom.id,
            itemId: item.id,
            expectedVersion: bom.version,
            sourceType: next === "MAKE" ? "MAKE" : "BUY",
            buyComponents: next === "PARTS",
          })
            .catch((cause: Error) => setError(cause.message))
            .finally(() => setBusy(false));
        }}
      >
        <option value="MAKE">Make</option>
        <option value="BUY">{hasParts ? "Buy whole" : "Buy"}</option>
        {hasParts ? <option value="PARTS">Buy its parts</option> : null}
      </select>
      {error ? (
        <span className="inline-error" role="alert">
          {error}
        </span>
      ) : null}
    </>
  );
}

function BomTable(
  props: PageProps & {
    bom: Bom;
    canEdit: boolean;
    focusItemId?: string;
    pickedId?: string | null;
    onPick?: (itemId: string) => void;
  },
) {
  const { data, act, bom, canEdit, open, focusItemId, pickedId, onPick } = props;
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  // A line an audit finding led to shows even under a collapsed parent.
  const opened = new Set<string>();
  for (
    let parent = bom.items.find((row) => row.id === focusItemId)?.parentId;
    parent && !opened.has(parent);
    parent = bom.items.find((row) => row.id === parent)?.parentId
  )
    opened.add(parent);
  function visible(item: BomItem) {
    let parent = item.parentId;
    const seen = new Set<string>();
    while (parent && !seen.has(parent)) {
      if (collapsed.has(parent) && !opened.has(parent)) return false;
      seen.add(parent);
      parent = bom.items.find((row) => row.id === parent)?.parentId || null;
    }
    return true;
  }
  const rows = bom.items.filter(visible);
  return (
    <div className="table-scroll">
      <table className="data-table bom-table">
        <thead>
          <tr>
            <th>Part / description</th>
            <th>Rev / level</th>
            <th>Quantity</th>
            <th>Make / buy</th>
            <th>Source</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((item) => {
            const hasChildren = bom.items.some((row) => row.parentId === item.id);
            const quote = data.quotes.find((row) => row.id === item.selectedQuoteId);
            return (
              <tr
                key={item.id}
                id={`bom-line-${item.id}`}
                className={`indent-level-${Math.min(item.level, 3)}${item.sourceType === "MAKE" ? " make-row" : ""}${item.role === "INCLUDED" ? " included-row" : ""}${item.id === focusItemId ? " is-focused" : ""}${onPick ? " is-pickable" : ""}${item.id === pickedId ? " is-picked" : ""}`}
                aria-selected={onPick ? item.id === pickedId : undefined}
                tabIndex={onPick ? 0 : undefined}
                onClick={(event) => {
                  // Buttons in the row keep their own job.
                  if ((event.target as HTMLElement).closest("button, a, input, select")) return;
                  onPick?.(item.id);
                }}
                onKeyDown={(event) => {
                  if (event.target !== event.currentTarget) return;
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onPick?.(item.id);
                  }
                }}
              >
                <td>
                  <div
                    className="part-cell"
                    style={{ paddingLeft: `${Math.min(item.level, 12) * 18}px` }}
                  >
                    {hasChildren ? (
                      <button
                        className={`tree-toggle${collapsed.has(item.id) ? " collapsed" : ""}`}
                        type="button"
                        aria-label={`${collapsed.has(item.id) ? "Expand" : "Collapse"} ${item.partNumber}`}
                        aria-expanded={!collapsed.has(item.id)}
                        onClick={() =>
                          setCollapsed((current) => {
                            const next = new Set(current);
                            if (next.has(item.id)) next.delete(item.id);
                            else next.add(item.id);
                            return next;
                          })
                        }
                      >
                        <Icon name="down" size={15} />
                      </button>
                    ) : (
                      <span className="tree-spacer" />
                    )}
                    <div>
                      <strong className="mono">{item.partNumber}</strong>
                      <span className="cell-sub">{item.description}</span>
                      {item.manufacturerPartNumber ? (
                        <small>
                          {item.manufacturer || "Manufacturer"} · {item.manufacturerPartNumber}
                        </small>
                      ) : null}
                    </div>
                  </div>
                </td>
                <td>
                  <strong>{item.revision}</strong>
                  <span className="cell-sub">Level {item.level}</span>
                </td>
                <td>
                  <strong>{item.quantity}</strong>
                  <span className="cell-sub">units</span>
                </td>
                <td>
                  {canEdit ? (
                    <MakeBuySelect act={act} bom={bom} item={item} hasParts={hasChildren} />
                  ) : item.sourceType === "MAKE" ? (
                    "Make"
                  ) : item.role === "COMPONENTS" ? (
                    "Buy its parts"
                  ) : (
                    "Buy"
                  )}
                </td>
                <td>
                  <div className="source-coverage">
                    <Badge
                      tone={
                        item.coverage === "MAKE"
                          ? "orange"
                          : ["UNPRICED", "INCLUDED", "COMPONENTS"].includes(item.coverage)
                            ? "neutral"
                            : item.coverage === "HISTORICAL" || item.coverage === "ESTIMATE"
                              ? "amber"
                              : "teal"
                      }
                    >
                      {quote ? quoteLabel(quote, data.agreements) : coverageLabel(item)}
                    </Badge>
                    {quote ? (
                      <span>
                        <strong>
                          {data.suppliers.find((row) => row.id === quote.supplierId)?.name}
                        </strong>
                        <small>{money(item.selectedCost, quote.currency)}</small>
                      </span>
                    ) : null}
                  </div>
                </td>
                <td>
                  <div className="line-actions">
                    {isQuoted(item) ? (
                      <>
                        <button
                          type="button"
                          className="button teal compact"
                          onClick={() => open({ type: "compare", bomId: bom.id, itemId: item.id })}
                        >
                          View sources
                        </button>
                        <button
                          type="button"
                          className="button secondary compact"
                          onClick={() => open({ type: "rfq", itemIds: [item.id] })}
                        >
                          <Icon name="send" size={14} />
                          RFQ
                        </button>
                        <button
                          type="button"
                          className="button ghost compact"
                          onClick={() => open({ type: "quote", itemId: item.id })}
                        >
                          Record quote
                        </button>
                      </>
                    ) : canEdit && item.role !== "INCLUDED" ? (
                      <button
                        type="button"
                        className="button secondary compact"
                        onClick={() => open({ type: "item", bomId: bom.id, parentId: item.id })}
                      >
                        Add a part
                      </button>
                    ) : null}
                    {canEdit ? (
                      <button
                        type="button"
                        className="button ghost compact"
                        onClick={() => open({ type: "item", bomId: bom.id, itemId: item.id })}
                      >
                        Edit
                      </button>
                    ) : null}
                    {canEdit ? (
                      <button
                        type="button"
                        className="icon-button remove-line"
                        aria-label={`Remove ${item.partNumber}`}
                        title="Remove line"
                        onClick={() => open({ type: "removeItem", bomId: bom.id, itemId: item.id })}
                      >
                        <Icon name="trash" size={16} />
                      </button>
                    ) : null}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function RfqPage(props: PageProps) {
  const { data, open, openProposal } = props;
  const [search, setSearch] = useState("");
  const entries = data.boms
    .filter((bom) => bom.status !== "COMPLETE")
    .flatMap((bom) =>
      bom.items
        .filter((item) => isQuoted(item))
        .map((item) => ({
          item,
          bom,
          proposal: data.proposals.find((row) => row.id === bom.proposalId)!,
        })),
    );
  const groups = new Map<string, typeof entries>();
  for (const entry of entries) {
    const key = `${entry.item.partNumber}\0${entry.item.revision}\0${[...entry.item.qualityClauses].sort().join("\0")}`;
    groups.set(key, [...(groups.get(key) || []), entry]);
  }
  const matching = [...groups.values()].filter((group) =>
    group
      .flatMap(({ item, proposal }) => [
        item.partNumber,
        item.description,
        proposal.number,
        proposal.name,
      ])
      .join(" ")
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  return (
    <div className="page-stack">
      <PageHeading
        title="RFQs"
        actions={
          <button
            className="button teal"
            type="button"
            onClick={() => open({ type: "rfq" })}
            disabled={!entries.length}
          >
            <Icon name="plus" size={17} />
            Request quotes
          </button>
        }
      />
      <div className="filter-bar">
        <div className="search-field">
          <Icon name="search" size={17} />
          <input
            aria-label="Search RFQ parts"
            placeholder="Search part or proposal"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
      </div>
      {matching.length ? (
        matching.map((group) => (
          <section className="panel demand-card" key={group[0].item.id}>
            <header className="panel-header">
              <div>
                <h2 className="mono">
                  {group[0].item.partNumber} <small>Rev {group[0].item.revision}</small>
                </h2>
                <p>{group[0].item.description}</p>
              </div>
              <div className="button-row">
                {longLeadRule(group[0].item, data.sourcingRules) ? (
                  <Badge tone="amber">
                    {longLeadRule(group[0].item, data.sourcingRules)!.name}
                  </Badge>
                ) : null}
                {new Set(group.map((entry) => entry.proposal.id)).size > 1 ? (
                  <Badge tone="blue">
                    {new Set(group.map((entry) => entry.proposal.id)).size} proposals
                  </Badge>
                ) : null}
                <button
                  type="button"
                  className="button teal compact"
                  onClick={() =>
                    open({ type: "rfq", itemIds: group.map((entry) => entry.item.id) })
                  }
                >
                  Request quotes
                  <Icon name="arrow" size={15} />
                </button>
              </div>
            </header>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Proposal / BOM</th>
                    <th>Analyst</th>
                    <th>Quantity</th>
                    <th>Coverage</th>
                    <th>RFQs</th>
                  </tr>
                </thead>
                <tbody>
                  {group.map(({ item, bom, proposal }) => (
                    <tr key={item.id}>
                      <td>
                        <button
                          className="text-link"
                          type="button"
                          onClick={() => openProposal(proposal.id, bom.id)}
                        >
                          {proposal.number}
                        </button>
                        <span className="cell-sub">{bom.name}</span>
                      </td>
                      <td>
                        {data.users.find((user) => user.id === bom.assigneeId)?.name ||
                          "Unassigned"}
                      </td>
                      <td>
                        <strong>{item.quantity} units</strong>
                      </td>
                      <td>
                        <Badge tone={item.coverage === "UNPRICED" ? "neutral" : "teal"}>
                          {coverageLabel(item)}
                        </Badge>
                      </td>
                      <td>
                        {data.rfqs
                          .filter((rfq) =>
                            rfq.items.some((line) => line.bomItemIds.includes(item.id)),
                          )
                          .map((rfq) => (
                            <OpenEmails {...props} rfq={rfq} key={rfq.id} />
                          ))}
                        {data.rfqs.some((rfq) =>
                          rfq.items.some((line) => line.bomItemIds.includes(item.id)),
                        ) ? null : (
                          <span className="muted">None yet</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))
      ) : (
        <section className="panel">
          <EmptyState title="Nothing to quote" icon="send" />
        </section>
      )}
    </div>
  );
}

/** Opens a saved RFQ's emails again, with its latest dates. */
function OpenEmails({ data, act, rfq }: PageProps & { rfq: Rfq }) {
  const pos = useLastPos(rfq.items.map((item) => item.partNumber));
  const rules = data.sourcingRules;
  return (
    <span className="rfq-link">
      <span>
        <strong className="mono">{rfq.number}</strong>
        <small>
          {rfq.askReturnDate ? "Return date asked" : `Due ${formatDate(rfq.responseDueDate)}`}
        </small>
      </span>
      <ActionButton
        action={async () =>
          openInOutlook(
            await draftRfqEmails(act, [rfq.id]),
            rules,
            rules.includeLastPo ? pos : null,
          )
        }
      >
        Open emails
      </ActionButton>
    </span>
  );
}

function coverageLabel(item: BomItem) {
  switch (item.coverage) {
    case "MAKE":
      return "Make";
    case "UNPRICED":
      return "Not sourced";
    case "INCLUDED":
      return `Comes with ${item.includedIn}`;
    case "COMPONENTS":
      return "Bought as parts";
    default:
      return kindLabel(item.coverage);
  }
}

export function QuotesPage(props: PageProps) {
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("ALL");
  const text = search.toLowerCase();
  const quotes = props.data.quotes.filter(
    (quote) =>
      (kind === "ALL" || quote.kind === kind) &&
      [
        quote.partNumber,
        quote.quoteNumber,
        props.data.suppliers.find((supplier) => supplier.id === quote.supplierId)?.name,
      ]
        .join(" ")
        .toLowerCase()
        .includes(text),
  );
  return (
    <div className="page-stack">
      <PageHeading
        title="Quotes"
        actions={
          <button
            className="button teal"
            onClick={() => props.open({ type: "quote" })}
            type="button"
          >
            <Icon name="plus" size={17} />
            Record quote
          </button>
        }
      />
      <div className="filter-bar">
        <SlideGroup active={kind} className="segmented">
          {[
            ["ALL", "All"],
            ["QUOTE", "Supplier Quotes"],
            ["HISTORICAL", "PO History"],
            ["ESTIMATE", "Estimates"],
          ].map(([id, title]) => (
            <button
              key={id}
              className={kind === id ? "selected" : ""}
              aria-pressed={kind === id}
              onClick={() => setKind(id)}
              type="button"
            >
              {title}
            </button>
          ))}
        </SlideGroup>
        <div className="search-field">
          <Icon name="search" size={17} />
          <input
            aria-label="Search quotes"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Part, reference or supplier"
          />
        </div>
      </div>
      <QuoteTable {...props} quotes={quotes} />
      {props.data.sourcingRules.quoteMonths ? (
        <p className="muted">
          Expired quotes are removed after {props.data.sourcingRules.quoteMonths} months, unless a
          BOM uses their price.
        </p>
      ) : null}
    </div>
  );
}

function QuoteTable({
  data,
  quotes,
  open,
  title,
}: PageProps & { quotes: PageProps["data"]["quotes"]; title?: string }) {
  return (
    <section className="panel">
      {title ? (
        <header className="panel-header">
          <h2>{title}</h2>
          <button
            className="button secondary compact"
            type="button"
            onClick={() => open({ type: "quote" })}
          >
            Record quote
          </button>
        </header>
      ) : null}
      {quotes.length ? (
        <div className="table-scroll">
          <table className="data-table fits">
            <thead>
              <tr>
                <th>Part / quote reference</th>
                <th>Supplier</th>
                <th>Type</th>
                <th>Unit price</th>
                <th>Valid through</th>
                <th>Lead time</th>
                <th>
                  <span className="sr-only">Details</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {quotes.map((quote) => (
                <tr key={quote.id}>
                  <td>
                    <strong className="mono">{quote.partNumber}</strong>
                    <span className="cell-sub">
                      {quote.quoteNumber} · Rev {quote.revision}
                    </span>
                  </td>
                  <td>
                    {data.suppliers.find((supplier) => supplier.id === quote.supplierId)?.name ||
                      "Unknown supplier"}
                  </td>
                  <td>
                    <Badge tone={undatedPrice(quote.kind) ? "amber" : "teal"}>
                      {quoteLabel(quote, data.agreements)}
                    </Badge>
                    {quote.kind === "LTA" ? (
                      <span className="cell-sub">
                        <SavedAt
                          value={
                            data.agreements.find((row) => row.id === quote.agreementId)?.fileRef ||
                            quote.evidenceReference
                          }
                          text="Open the agreement"
                        />
                      </span>
                    ) : null}
                  </td>
                  <td>
                    {quote.tiers.length ? (
                      <strong>{money(quote.tiers[0]!.unitPrice, quote.currency, 6)}</strong>
                    ) : quote.packCost ? (
                      <strong>
                        {money(quote.packCost, quote.currency)} per {quote.packQuantity}
                      </strong>
                    ) : null}
                    {quote.tiers.slice(1).map((tier) => (
                      <span className="cell-sub" key={tier.min}>
                        {money(tier.unitPrice, quote.currency, 6)} at {tier.min}+
                      </span>
                    ))}
                  </td>
                  <td>
                    {quote.kind === "HISTORICAL"
                      ? `PO ${formatDate(quote.validThrough)}`
                      : quote.kind === "ESTIMATE"
                        ? "—"
                        : formatDate(quote.validThrough)}
                  </td>
                  <td>{quote.leadTimeDays} days</td>
                  <td>
                    <button
                      className="button secondary compact"
                      type="button"
                      onClick={() => open({ type: "quoteDetails", quoteId: quote.id })}
                    >
                      View details
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState
          title="No quotes yet"
          icon="quote"
          action={
            <button type="button" className="button teal" onClick={() => open({ type: "quote" })}>
              Record quote
            </button>
          }
        />
      )}
    </section>
  );
}

export function SuppliersPage(props: PageProps) {
  const { data, act, open } = props;
  const [search, setSearch] = useState("");
  const source = useDataSources()?.suppliers;
  const suppliers = data.suppliers.filter((supplier) =>
    [supplier.name, supplier.contactName, supplier.email, ...supplier.commodityCodes]
      .join(" ")
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  const add = (
    <button className="button primary" type="button" onClick={() => open({ type: "supplier" })}>
      <Icon name="plus" size={17} />
      Add supplier
    </button>
  );
  return (
    <div className="page-stack">
      <PageHeading
        title="Suppliers"
        actions={
          <>
            {source && source.mode !== "off" ? (
              <ActionButton className="button secondary" action={() => act("syncSuppliers", {})}>
                Refresh from {source.label}
              </ActionButton>
            ) : null}
            {add}
          </>
        }
      />
      <div className="filter-bar">
        <div className="search-field">
          <Icon name="search" size={17} />
          <input
            aria-label="Search suppliers"
            placeholder="Search name, email or commodity"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <span className="muted">{suppliers.length} suppliers</span>
      </div>
      <section className="panel">
        {suppliers.length ? (
          <div className="table-scroll">
            <table className="data-table fits">
              <thead>
                <tr>
                  <th>Supplier</th>
                  <th>Contact</th>
                  <th>RFQs</th>
                  <th>Size &amp; status</th>
                  <th>Commodity codes</th>
                  <th>
                    <span className="sr-only">Edit</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {suppliers.map((supplier) => {
                  const edit = () => open({ type: "supplier", supplierId: supplier.id });
                  return (
                    <tr
                      key={supplier.id}
                      className="clickable-row"
                      tabIndex={0}
                      aria-label={`Open ${supplier.name}`}
                      onClick={edit}
                      onKeyDown={(event) => {
                        if (event.target !== event.currentTarget) return;
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          edit();
                        }
                      }}
                    >
                      <td>
                        <strong>{supplier.name}</strong>
                      </td>
                      <td>
                        {supplier.contactName ? <span>{supplier.contactName}</span> : null}
                        {[supplier.email, ...supplier.extraEmails].filter(Boolean).map((email) => (
                          <span className="cell-sub" key={email}>
                            {email}
                          </span>
                        ))}
                        {!supplier.email && !supplier.extraEmails.length ? (
                          <span className="cell-sub">No email yet</span>
                        ) : null}
                        {supplier.ccEmails.map((email) => (
                          <span className="cell-sub" key={`cc-${email}`}>
                            CC {email}
                          </span>
                        ))}
                      </td>
                      <td>
                        <QuoteStatus supplier={supplier} />
                      </td>
                      <td>
                        {sizeLabel(supplier.businessSize)}
                        {supplier.socioeconomic.length ? (
                          <span className="cell-sub">
                            {supplier.socioeconomic
                              .map((status) =>
                                status === "HUBZONE"
                                  ? "HUBZone"
                                  : status === "INDIAN_TRIBE"
                                    ? "Indian tribe"
                                    : status,
                              )
                              .join(" · ")}
                          </span>
                        ) : null}
                      </td>
                      <td>{supplier.commodityCodes.join(", ") || "None"}</td>
                      <td>
                        <button className="button secondary compact" type="button" tabIndex={-1}>
                          Edit
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title={data.suppliers.length ? "No suppliers match" : "No suppliers yet"}
            icon="supplier"
            action={data.suppliers.length ? undefined : add}
          />
        )}
      </section>
    </div>
  );
}

export function InboxPage({ data, act, open, openProposal, openTask }: PageProps) {
  const [selected, setSelected] = useState<string | null>(null);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const messages = data.notifications.filter((row) => !unreadOnly || !row.read);
  const message = data.notifications.find((row) => row.id === selected);
  const bom = data.boms.find((row) => row.id === message?.entityId);
  const proposal = data.proposals.find(
    (row) => row.id === message?.entityId || row.id === bom?.proposalId,
  );
  const supplier = data.suppliers.find((row) => row.id === message?.entityId);
  const rfq = data.rfqs.find((row) => row.id === message?.entityId);
  // Every message leads to its record, unless that record is gone.
  const target = !message
    ? null
    : proposal
      ? {
          text: bom ? "Open the BOM" : "Open the proposal",
          run: () => openProposal(proposal.id, bom?.id),
        }
      : message.title === "Action item assigned" && message.entityId
        ? { text: "Open the action item", run: () => openTask(message.entityId!) }
        : supplier
          ? {
              text: "Open the supplier",
              run: () => open({ type: "supplier", supplierId: supplier.id }),
            }
          : rfq
            ? { text: "Open RFQs", run: () => go("rfqs") }
            : null;
  const openTarget = () => {
    if (!message || !target) return;
    if (!message.read)
      void act("markNotificationRead", { notificationId: message.id }).catch(() => undefined);
    target.run();
  };
  return (
    <div className="page-stack">
      <PageHeading title="Inbox" />
      <div className="filter-bar">
        <SlideGroup active={unreadOnly} className="segmented">
          <button
            className={!unreadOnly ? "selected" : ""}
            type="button"
            aria-pressed={!unreadOnly}
            onClick={() => {
              setUnreadOnly(false);
              setSelected(null);
            }}
          >
            All messages
          </button>
          <button
            className={unreadOnly ? "selected" : ""}
            type="button"
            aria-pressed={unreadOnly}
            onClick={() => {
              setUnreadOnly(true);
              setSelected(null);
            }}
          >
            Unread ({data.notifications.filter((row) => !row.read).length})
          </button>
        </SlideGroup>
      </div>
      <section className="panel inbox-layout">
        <div className="inbox-list" aria-label="Messages">
          {messages.length ? (
            messages.map((row) => (
              <button
                type="button"
                className={`inbox-message${row.id === selected ? " selected" : ""}${row.read ? "" : " unread"}`}
                key={row.id}
                onClick={() => setSelected(row.id)}
              >
                <span className="inbox-dot" />
                <span>
                  <strong>{row.title}</strong>
                  <small>{formatDate(row.createdAt)}</small>
                  <p>{row.message}</p>
                </span>
                <Icon name="arrow" size={15} />
              </button>
            ))
          ) : (
            <EmptyState title="All clear" icon="inbox" />
          )}
        </div>
        <div className="inbox-reading">
          {message ? (
            <>
              <div className="reading-meta">
                <Badge tone={message.read ? "neutral" : "blue"}>
                  {message.read ? "Read" : "Unread"}
                </Badge>
                <span>{formatDate(message.createdAt)}</span>
              </div>
              <h2>{message.title}</h2>
              <p className="preserve-lines">{message.message}</p>
              <div className="button-row">
                {target ? (
                  <button type="button" className="button primary" onClick={openTarget}>
                    {target.text}
                    <Icon name="arrow" size={16} />
                  </button>
                ) : (
                  <span className="muted">What this was about has been deleted.</span>
                )}
                {!message.read ? (
                  <ActionButton
                    action={() => act("markNotificationRead", { notificationId: message.id })}
                  >
                    Mark as read
                  </ActionButton>
                ) : null}
              </div>
            </>
          ) : (
            <EmptyState title="Choose a message" icon="inbox" />
          )}
        </div>
      </section>
    </div>
  );
}
