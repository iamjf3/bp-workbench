"use client";

import { SlideGroup } from "./motion";
import { useDeferredValue, useMemo, useState } from "react";
import type { Bom, BomItem, CommodityGroup, Proposal, Workspace } from "@/shared/contracts";
import {
  COLUMN_HEADINGS,
  PLAN_COLUMNS,
  PLAN_RULES,
  SOCIOECONOMIC_LABELS,
  buildSmallBusinessPlan,
  dollars,
  type PlanIssue,
  type SmallBusinessPlan,
} from "@/domain/smallBusiness";
import {
  DEFAULT_TITLE,
  goalsTable,
  plansDocx,
  tablesCsv,
  tablesHtml,
  tableText,
  typesTable,
  type PlanTable,
} from "@/domain/planExport";
import type { Act } from "./workbench";
import { Badge, Dialog, Field, Icon, downloadContent, formatDate, label } from "./ui";

type Props = { data: Workspace; act: Act; proposal: Proposal; bom: Bom; canEdit: boolean };

const fileSafe = (value: string) =>
  value.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-|-$/g, "") || "plan";

/** The two small business subcontracting plan tables for one BOM, ready to paste into a proposal. */
export function SmallBusinessPlanPanel({ data, act, proposal, bom, canEdit }: Props) {
  const [title, setTitle] = useState(DEFAULT_TITLE);
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const plan = useMemo(
    () =>
      buildSmallBusinessPlan({
        items: bom.items,
        quotes: data.quotes,
        suppliers: data.suppliers,
        groups: data.commodityGroups,
        proposalAmount: bom.proposalAmount,
      }),
    [bom.items, bom.proposalAmount, data.quotes, data.suppliers, data.commodityGroups],
  );
  const tables = useMemo(() => [goalsTable(plan, title), typesTable(plan, title)], [plan, title]);
  const base = `${fileSafe(proposal.number)}_${fileSafe(bom.number)}_small-business-plan`;
  const source = `${proposal.number} · ${bom.name} (${bom.number}), BOM version ${bom.version}. Generated ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC from the suppliers selected on the BOM.`;

  async function copy(which: PlanTable[]) {
    const html = tablesHtml(which);
    const text = which.map(tableText).join("\n\n");
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([text], { type: "text/plain" }),
        }),
      ]);
    } catch {
      // Older browsers: copy a rendered copy of the tables the classic way.
      const holder = document.createElement("div");
      holder.innerHTML = html;
      holder.style.position = "fixed";
      holder.style.left = "-10000px";
      document.body.append(holder);
      const range = document.createRange();
      range.selectNodeContents(holder);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      document.execCommand("copy");
      selection?.removeAllRanges();
      holder.remove();
    }
    setNotice(
      which.length > 1
        ? "Both tables copied. Paste them into Word."
        : "Table copied. Paste it into Word.",
    );
    window.setTimeout(() => setNotice(""), 4000);
  }

  const blockers = plan.issues.filter((issue) => issue.level === "blocker").length;
  return (
    <div className="page-stack" id="page-sbplan" role="tabpanel" aria-labelledby="tab-sbplan">
      <section className="panel">
        <header className="panel-header">
          <div>
            <span className="section-kicker">FAR 52.219-9 · {bom.number}</span>
            <h2>Small business subcontracting plan</h2>
            <p>
              Worked out from the supplier selected on each Buy line of {bom.name}. Change a
              selection or a supplier’s status and the tables update.
            </p>
          </div>
          <div className="button-row">
            <button
              type="button"
              className="button primary compact"
              onClick={() => void copy(tables)}
            >
              <Icon name="table" size={15} />
              Copy for Word
            </button>
            <button
              type="button"
              className="button secondary compact"
              onClick={() =>
                downloadContent(
                  `${base}.docx`,
                  plansDocx(
                    tables,
                    `Small Business Subcontracting Plan — ${proposal.number} ${bom.name}`,
                    source,
                  ),
                  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                )
              }
            >
              Word
            </button>
            <button
              type="button"
              className="button secondary compact"
              onClick={() =>
                downloadContent(`${base}.csv`, tablesCsv(tables), "text/csv;charset=utf-8")
              }
            >
              CSV
            </button>
            <button
              type="button"
              className="button secondary compact"
              onClick={() => setGroupsOpen(true)}
            >
              Commodity groups
            </button>
          </div>
        </header>
        <div className="panel-body sbp-controls">
          <ProposalAmount key={bom.id} act={act} bom={bom} canEdit={canEdit} />
          <Field label="Table title" hint="Shown in capitals across the top of both tables.">
            <input
              value={title}
              maxLength={60}
              onChange={(event) => setTitle(event.target.value)}
            />
          </Field>
          <div className="sbp-status" aria-live="polite">
            {notice ? <span className="notice info">{notice}</span> : null}
            {blockers ? (
              <Badge tone="amber">
                {blockers} {blockers === 1 ? "thing" : "things"} to fix before submitting
              </Badge>
            ) : (
              <Badge tone="teal">Every Buy line is counted</Badge>
            )}
          </div>
        </div>
        <div className="sbp-tables">
          <TablePreview
            table={tables[0]}
            caption="Goals by business category"
            onCopy={() => void copy([tables[0]])}
          />
          {plan.groups.length ? (
            <TablePreview
              table={tables[1]}
              caption="Principal supplies and services by business category"
              onCopy={() => void copy([tables[1]])}
            />
          ) : (
            <p className="muted sbp-empty">
              The second table lists each commodity group once a Buy line is priced.
            </p>
          )}
        </div>
        <div className="panel-note">
          Line 1 is a percent of the total proposal amount. Lines 2–8 are percents of the
          subcontracted dollars; only lines 2 and 3 add up to 100%, because one small business can
          also be VOSB, HUBZone, SDB or WOSB. ANCs and Indian tribes count as small and SDB whatever
          their size. A supplier with no recorded size is counted as large. A plan is generally
          required above {dollars(PLAN_RULES.planThreshold)} (
          {dollars(PLAN_RULES.constructionThreshold)} for construction) when the prime is other than
          small and subcontracting is possible; confirm the solicitation and the exceptions in FAR
          19.702.
        </div>
        {plan.issues.length ? <h3 className="sbp-subhead">Checks on this plan</h3> : null}
        <Issues plan={plan} bom={bom} data={data} />
      </section>
      <PlanMethods key={bom.id} act={act} bom={bom} canEdit={canEdit} />
      <Breakdown plan={plan} bom={bom} data={data} />
      {groupsOpen ? (
        <CommodityGroupsDialog
          data={data}
          act={act}
          plan={plan}
          onClose={() => setGroupsOpen(false)}
        />
      ) : null}
    </div>
  );
}

/** "1234.5" to "1234.50" without floating point, which loses cents above about 9 trillion dollars. */
function money(value: string): string | null {
  const match = /^(\d+)(?:\.(\d{0,2}))?$/.exec(value);
  if (!match) return value ? value : null;
  return `${match[1].replace(/^0+(?=\d)/, "")}.${(match[2] ?? "").padEnd(2, "0")}`;
}

function ProposalAmount({ act, bom, canEdit }: { act: Act; bom: Bom; canEdit: boolean }) {
  const [value, setValue] = useState(bom.proposalAmount ?? "");
  const [opened, setOpened] = useState(bom.proposalAmount);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Someone else saved a new amount while this was open: show it unless there is a local edit.
  if (opened !== bom.proposalAmount && value === (opened ?? "")) {
    setOpened(bom.proposalAmount);
    setValue(bom.proposalAmount ?? "");
  }
  const clean = value.replace(/[$,\s]/g, "");
  const canonical = money(clean);
  const changed = canonical !== bom.proposalAmount && clean !== (bom.proposalAmount ?? "");
  async function save() {
    setBusy(true);
    setError("");
    try {
      await act("setProposalAmount", { bomId: bom.id, amount: clean || null, expected: opened });
      setOpened(canonical);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The amount could not be saved.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="sbp-amount"
      onSubmit={(event) => {
        event.preventDefault();
        if (changed) void save();
      }}
    >
      <Field
        label="Total proposal amount (USD)"
        hint={
          canEdit
            ? "The full price of this configuration."
            : "The BOM owner or a manager can change it."
        }
      >
        <input
          inputMode="decimal"
          value={value}
          disabled={!canEdit || busy}
          placeholder="0.00"
          onChange={(event) => setValue(event.target.value)}
        />
      </Field>
      {canEdit ? (
        <button className="button secondary compact" type="submit" disabled={!changed || busy}>
          {busy ? "Saving…" : "Save"}
        </button>
      ) : null}
      {error ? (
        <span className="notice error" role="alert">
          {error}
        </span>
      ) : null}
    </form>
  );
}

/** The FAR 52.219-9(d)(4) and (d)(5) narratives that go with the goal tables. */
function PlanMethods({ act, bom, canEdit }: { act: Act; bom: Bom; canEdit: boolean }) {
  const [goal, setGoal] = useState(bom.goalMethod);
  const [source, setSource] = useState(bom.sourceMethod);
  const [opened, setOpened] = useState({
    goalMethod: bom.goalMethod,
    sourceMethod: bom.sourceMethod,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const local = goal !== opened.goalMethod || source !== opened.sourceMethod;
  // Someone else saved while this was open: show their text unless there is a local edit.
  if (
    !local &&
    (opened.goalMethod !== bom.goalMethod || opened.sourceMethod !== bom.sourceMethod)
  ) {
    setOpened({ goalMethod: bom.goalMethod, sourceMethod: bom.sourceMethod });
    setGoal(bom.goalMethod);
    setSource(bom.sourceMethod);
  }
  async function save() {
    setBusy(true);
    setError("");
    try {
      await act("savePlanMethods", {
        bomId: bom.id,
        goalMethod: goal.trim(),
        sourceMethod: source.trim(),
        expected: opened,
      });
      setOpened({ goalMethod: goal.trim(), sourceMethod: source.trim() });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The methods could not be saved.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel">
      <header className="panel-header">
        <div>
          <span className="section-kicker">PLAN NARRATIVE</span>
          <h2>How the goals and sources were found</h2>
        </div>
      </header>
      <form
        className="panel-body sbp-methods"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Field
          label="How the goals were set"
          optional
          hint="FAR 52.219-9(d)(4). For example: from the selected suppliers on this BOM and their size and status in SAM.gov."
        >
          <textarea
            rows={3}
            maxLength={8000}
            value={goal}
            disabled={!canEdit || busy}
            onChange={(event) => setGoal(event.target.value)}
          />
        </Field>
        <Field
          label="How small business sources were identified"
          optional
          hint="FAR 52.219-9(d)(5). For example: SBA Dynamic Small Business Search, SAM.gov, past suppliers."
        >
          <textarea
            rows={3}
            maxLength={8000}
            value={source}
            disabled={!canEdit || busy}
            onChange={(event) => setSource(event.target.value)}
          />
        </Field>
        {canEdit ? (
          <div className="form-actions">
            <button className="button secondary compact" type="submit" disabled={!local || busy}>
              {busy ? "Saving…" : "Save narrative"}
            </button>
          </div>
        ) : null}
        {error ? (
          <span className="notice error" role="alert">
            {error}
          </span>
        ) : null}
      </form>
    </section>
  );
}

function TablePreview({
  table,
  caption,
  onCopy,
}: {
  table: PlanTable;
  caption: string;
  onCopy: () => void;
}) {
  return (
    <figure className="sbp-figure">
      <figcaption>
        <span>{caption}</span>
        <button type="button" className="button ghost compact" onClick={onCopy}>
          Copy this table
        </button>
      </figcaption>
      <div className="table-scroll">
        <table className="sbp-table">
          <tbody>
            {table.map((row, index) => (
              <tr key={index}>
                {row.map((cell, column) => {
                  const Tag = cell.bold || cell.title ? "th" : "td";
                  return (
                    <Tag
                      key={column}
                      colSpan={cell.span}
                      scope={cell.title ? "colgroup" : cell.bold && index === 1 ? "col" : undefined}
                      className={
                        [cell.title && "is-title", cell.align === "right" && "is-number"]
                          .filter(Boolean)
                          .join(" ") || undefined
                      }
                    >
                      {cell.text}
                    </Tag>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

const TONES: Record<PlanIssue["level"], string> = {
  blocker: "error",
  warning: "warning",
  info: "info",
};

function Issues({ plan, bom, data }: { plan: SmallBusinessPlan; bom: Bom; data: Workspace }) {
  const [shown, setShown] = useState<string | null>(null);
  if (!plan.issues.length) return null;
  const items = new Map(bom.items.map((item) => [item.id, item]));
  return (
    <ul className="sbp-issues" aria-label="Checks on this plan">
      {plan.issues.map((issue) => {
        const lines = (issue.itemIds ?? [])
          .map((id) => items.get(id))
          .filter((item): item is BomItem => !!item);
        const open = shown === issue.code;
        return (
          <li key={issue.code} className={`notice ${TONES[issue.level]}`}>
            <span>
              <strong>
                {issue.level === "blocker" ? "Fix" : issue.level === "warning" ? "Check" : "Note"}:
              </strong>{" "}
              {issue.message}
            </span>
            {lines.length ? (
              <>
                <button
                  type="button"
                  className="button ghost compact"
                  aria-expanded={open}
                  onClick={() => setShown(open ? null : issue.code)}
                >
                  {open
                    ? "Hide lines"
                    : `Show ${lines.length === 1 ? "line" : `${lines.length} lines`}`}
                </button>
                {open ? <LineList items={lines} data={data} /> : null}
              </>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

const PAGE = 100;

function LineList({ items, data }: { items: BomItem[]; data: Workspace }) {
  const [limit, setLimit] = useState(PAGE);
  return (
    <div className="sbp-lines">
      <table className="data-table">
        <thead>
          <tr>
            <th>Part</th>
            <th>Description</th>
            <th>Commodity code</th>
            <th>Selected source</th>
          </tr>
        </thead>
        <tbody>
          {items.slice(0, limit).map((item) => {
            const quote = data.quotes.find((row) => row.id === item.selectedQuoteId);
            const supplier = quote && data.suppliers.find((row) => row.id === quote.supplierId);
            return (
              <tr key={item.id}>
                <td className="mono">
                  {item.partNumber} · {item.revision}
                </td>
                <td>{item.description}</td>
                <td>{item.commodityCode || "None"}</td>
                <td>
                  {supplier ? `${supplier.name} (${quote!.currency})` : "No current selection"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {items.length > limit ? (
        <button
          type="button"
          className="button ghost compact"
          onClick={() => setLimit(limit + PAGE * 5)}
        >
          Show {Math.min(PAGE * 5, items.length - limit)} more of {items.length - limit}
        </button>
      ) : null}
    </div>
  );
}

/** Where the dollars come from, summarized so a BOM of thousands of lines stays readable. */
function Breakdown({ plan, bom, data }: { plan: SmallBusinessPlan; bom: Bom; data: Workspace }) {
  const [view, setView] = useState<"suppliers" | "groups" | "lines">("suppliers");
  const [search, setSearch] = useState("");
  const query = useDeferredValue(search.trim().toLowerCase());
  const [limit, setLimit] = useState(PAGE);
  const suppliers = plan.suppliers.filter(
    (row) => !query || row.supplier.name.toLowerCase().includes(query),
  );
  const groups = plan.groups.filter(
    (row) => !query || [row.name, ...row.codes].join(" ").toLowerCase().includes(query),
  );
  const names = useMemo(
    () => new Map(data.suppliers.map((row) => [row.id, row.name])),
    [data.suppliers],
  );
  const groupNames = useMemo(
    () => new Map(plan.groups.map((row) => [row.key, row.name])),
    [plan.groups],
  );
  const lines = useMemo(
    () =>
      plan.lines.filter(
        (line) =>
          !query ||
          [line.partNumber, line.description, line.commodityCode, names.get(line.supplierId) ?? ""]
            .join(" ")
            .toLowerCase()
            .includes(query),
      ),
    [plan.lines, query, names],
  );
  const counted = plan.lines.length;
  const buy = bom.items.filter((item) => item.sourceType === "BUY").length;
  return (
    <section className="panel">
      <header className="panel-header">
        <div>
          <h2>Where the numbers come from</h2>
          <p>
            {counted.toLocaleString("en-US")} of {buy.toLocaleString("en-US")} Buy lines counted ·{" "}
            {plan.suppliers.length} suppliers · {plan.notCounted.make.toLocaleString("en-US")} Make
            lines are work done in house and not subcontracted.
          </p>
        </div>
        <SlideGroup
          active={view}
          className="segmented"
          role="tablist"
          aria-label="Group the dollars by"
        >
          {(
            [
              ["suppliers", "By supplier"],
              ["groups", "By commodity group"],
              ["lines", "Every line"],
            ] as const
          ).map(([id, text]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={view === id}
              className={view === id ? "selected" : undefined}
              onClick={() => {
                setView(id);
                setLimit(PAGE);
              }}
            >
              {text}
            </button>
          ))}
        </SlideGroup>
      </header>
      <div className="filter-bar sbp-filter">
        <div className="search-field">
          <Icon name="search" size={17} />
          <input
            aria-label="Search the breakdown"
            placeholder={view === "lines" ? "Search part, description, code or supplier" : "Search"}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
      </div>
      <div className="table-scroll sbp-breakdown">
        {view === "suppliers" ? (
          <table className="data-table">
            <thead>
              <tr>
                <th>Supplier</th>
                <th>Size</th>
                <th>Counts toward</th>
                <th>Status checked</th>
                <th className="is-number">Lines</th>
                <th className="is-number">Dollars</th>
              </tr>
            </thead>
            <tbody>
              {suppliers.slice(0, limit).map(({ supplier, lines: count, amount, credit }) => (
                <tr key={supplier.id}>
                  <td>
                    <strong>{supplier.name}</strong>
                    {supplier.socioeconomic.length ? (
                      <span className="cell-sub">
                        {supplier.socioeconomic
                          .map((status) => SOCIOECONOMIC_LABELS[status])
                          .join(" · ")}
                      </span>
                    ) : null}
                  </td>
                  <td>
                    <Badge tone={supplier.businessSize === "UNKNOWN" ? "amber" : "neutral"}>
                      {supplier.businessSize === "UNKNOWN"
                        ? "Not recorded"
                        : label(supplier.businessSize)}
                    </Badge>
                  </td>
                  <td>
                    {PLAN_COLUMNS.filter((column) => credit[column])
                      .map((column) => COLUMN_HEADINGS[column])
                      .join(", ")}
                  </td>
                  <td>
                    {supplier.statusVerifiedOn ? formatDate(supplier.statusVerifiedOn) : "Never"}
                  </td>
                  <td className="is-number">{count.toLocaleString("en-US")}</td>
                  <td className="is-number">{dollars(amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : view === "groups" ? (
          <table className="data-table">
            <thead>
              <tr>
                <th>Supplies/Services</th>
                <th>Commodity codes</th>
                <th className="is-number">Lines</th>
                <th className="is-number">Dollars</th>
                <th className="is-number">Small</th>
              </tr>
            </thead>
            <tbody>
              {groups.slice(0, limit).map((row) => (
                <tr key={row.key}>
                  <td>
                    <strong>{row.name}</strong>
                    {row.ungrouped ? <span className="cell-sub">Not in a group</span> : null}
                  </td>
                  <td className="mono">{row.codes.join(", ") || "None"}</td>
                  <td className="is-number">{row.lines.toLocaleString("en-US")}</td>
                  <td className="is-number">{dollars(row.amount)}</td>
                  <td className="is-number">{dollars(row.dollars.small)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Part</th>
                <th>Description</th>
                <th>Group</th>
                <th>Supplier</th>
                <th className="is-number">Dollars</th>
              </tr>
            </thead>
            <tbody>
              {lines.slice(0, limit).map((line) => (
                <tr key={line.itemId}>
                  <td className="mono">{line.partNumber}</td>
                  <td>{line.description}</td>
                  <td>{groupNames.get(line.group) ?? line.commodityCode}</td>
                  <td>{names.get(line.supplierId)}</td>
                  <td className="is-number">{dollars(line.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {(view === "suppliers"
        ? suppliers.length
        : view === "groups"
          ? groups.length
          : lines.length) > limit ? (
        <div className="panel-note">
          <button
            type="button"
            className="button ghost compact"
            onClick={() => setLimit(limit + PAGE * 5)}
          >
            Show more (
            {(
              (view === "suppliers"
                ? suppliers.length
                : view === "groups"
                  ? groups.length
                  : lines.length) - limit
            ).toLocaleString("en-US")}{" "}
            left)
          </button>
        </div>
      ) : null}
    </section>
  );
}

function CommodityGroupsDialog({
  data,
  act,
  plan,
  onClose,
}: {
  data: Workspace;
  act: Act;
  plan: SmallBusinessPlan;
  onClose: () => void;
}) {
  const [editing, setEditing] = useState<CommodityGroup | "new" | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const ungrouped = plan.groups
    .filter((row) => row.ungrouped && row.codes.length)
    .map((row) => row.codes[0]);
  async function run(action: string, payload: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      await act(action, payload);
      setEditing(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The change could not be saved.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title="Commodity groups"
      description="Codes in a group are reported together as one line of the supplies and services table. Every proposal uses the same groups."
      onClose={onClose}
      busy={busy}
      wide
    >
      <div className="modal-body sbp-groups">
        {data.commodityGroups.length ? (
          <table className="data-table">
            <thead>
              <tr>
                <th>Supplies/Services</th>
                <th>Commodity codes</th>
                <th>Last changed</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.commodityGroups.map((group) =>
                editing !== "new" && editing?.id === group.id ? (
                  <tr key={group.id}>
                    <td colSpan={4}>
                      <GroupForm
                        group={editing}
                        busy={busy}
                        onCancel={() => setEditing(null)}
                        // The version the form opened with: someone else's later edit is a conflict, not overwritten.
                        onSave={(payload) =>
                          run("saveCommodityGroup", {
                            groupId: editing.id,
                            expectedVersion: editing.version,
                            ...payload,
                          })
                        }
                      />
                    </td>
                  </tr>
                ) : (
                  <tr key={group.id}>
                    <td>
                      <strong>{group.name}</strong>
                    </td>
                    <td className="mono">{group.codes.join(", ")}</td>
                    <td>
                      {formatDate(group.updatedAt)}
                      {group.updatedBy ? <span className="cell-sub">{group.updatedBy}</span> : null}
                    </td>
                    <td>
                      <div className="button-row">
                        <button
                          type="button"
                          className="button secondary compact"
                          disabled={busy}
                          onClick={() => setEditing(group)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="button ghost compact"
                          disabled={busy}
                          onClick={() => {
                            if (
                              window.confirm(
                                `Remove the group “${group.name}”? Its codes will be listed on their own.`,
                              )
                            )
                              void run("deleteCommodityGroup", {
                                groupId: group.id,
                                expectedVersion: group.version,
                              });
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        ) : (
          <p className="muted">
            No groups yet. Until a code is in a group, it is listed on its own line.
          </p>
        )}
        {editing === "new" ? (
          <GroupForm
            busy={busy}
            suggestions={ungrouped}
            onCancel={() => setEditing(null)}
            onSave={(payload) => run("saveCommodityGroup", payload)}
          />
        ) : (
          <button
            type="button"
            className="button primary compact"
            disabled={busy}
            onClick={() => setEditing("new")}
          >
            <Icon name="plus" size={15} />
            Add a group
          </button>
        )}
        {ungrouped.length && editing !== "new" ? (
          <p className="muted">
            Codes on this BOM that are not in a group: {ungrouped.join(", ")}.
          </p>
        ) : null}
        {error ? (
          <div className="notice error" role="alert">
            {error}
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

function GroupForm({
  group,
  busy,
  suggestions = [],
  onSave,
  onCancel,
}: {
  group?: CommodityGroup;
  busy: boolean;
  suggestions?: string[];
  onSave: (payload: { name: string; codes: string[] }) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(group?.name ?? "");
  const [codes, setCodes] = useState(group?.codes.join(", ") ?? "");
  const list = codes
    .split(/[\n,]/)
    .map((code) => code.trim().toUpperCase())
    .filter(Boolean);
  return (
    <form
      className="sbp-group-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSave({ name: name.trim(), codes: [...new Set(list)] });
      }}
    >
      <Field
        label="Supplies/Services name"
        hint="As it should read in the table, for example COTS or Packaging."
      >
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          required
          maxLength={120}
          autoFocus
        />
      </Field>
      <Field
        label="Commodity codes"
        hint="Separate codes with commas. A code belongs to one group."
      >
        <textarea
          value={codes}
          onChange={(event) => setCodes(event.target.value)}
          rows={2}
          required
          maxLength={4000}
        />
      </Field>
      {suggestions.length ? (
        <div className="chips" aria-label="Add a code from this BOM">
          {suggestions
            .filter((code) => !list.includes(code))
            .slice(0, 30)
            .map((code) => (
              <button
                key={code}
                type="button"
                className="requirement-chip"
                onClick={() => setCodes(list.concat(code).join(", "))}
              >
                + {code}
              </button>
            ))}
        </div>
      ) : null}
      <div className="button-row">
        <button
          type="button"
          className="button secondary compact"
          onClick={onCancel}
          disabled={busy}
        >
          Cancel
        </button>
        <button
          type="submit"
          className="button primary compact"
          disabled={busy || !name.trim() || !list.length}
        >
          {busy ? "Saving…" : group ? "Save group" : "Add group"}
        </button>
      </div>
    </form>
  );
}
