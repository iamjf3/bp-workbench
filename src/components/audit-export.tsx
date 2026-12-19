"use client";

import { SlideGroup } from "./motion";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { AuditSnapshot } from "@/shared/audit";
import type { Proposal, Workspace } from "@/shared/contracts";
import {
  READINESS_TEXT,
  SEVERITY_PLURAL,
  SEVERITY_TEXT,
  readiness,
  runAuditChecks,
  type Finding,
  type FixTarget,
  type Severity,
} from "@/domain/auditChecks";
import { PACKAGE_FOLDERS, buildAuditPackage } from "@/domain/auditPackage";
import { Badge, Field, downloadContent } from "./ui";
import type { DialogState } from "./workspace-dialogs";

const PAGE = 100;
/** Takes the user to where a finding is fixed. */
export type OnFix = (fix: FixTarget) => void;
/** Whether this user can act on a fix target; findings they can't fix stay plain text. */
export type CanFix = (fix: FixTarget) => boolean;

async function loadSnapshot(
  proposalId: string,
  purpose: "check" | "package",
): Promise<AuditSnapshot> {
  const response = await fetch("/api/audit-package", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ proposalId, purpose }),
  });
  const body = (await response.json().catch(() => null)) as
    | (AuditSnapshot & { message?: string })
    | null;
  if (!response.ok || !body)
    throw new Error(body?.message || "The proposal records could not be loaded.");
  return body;
}

/** Audit readiness for one proposal and the numbered audit package download. */
export function AuditExportPanel({
  proposal,
  changes,
  onFix,
  canFix = () => true,
}: {
  proposal: Proposal;
  changes: string;
  onFix?: OnFix;
  canFix?: CanFix;
}) {
  const fixOf = (row: Finding) => (onFix && row.fix && canFix(row.fix) ? row.fix : undefined);
  const [snapshot, setSnapshot] = useState<AuditSnapshot | null>(null);
  const [busy, setBusy] = useState<"check" | "package" | null>("check");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [severity, setSeverity] = useState<Severity | "">("");
  const [area, setArea] = useState("");
  const [search, setSearch] = useState("");
  const [checkId, setCheckId] = useState("");
  const [view, setView] = useState<"grouped" | "all">("grouped");
  const [limit, setLimit] = useState(PAGE);
  const query = useDeferredValue(search.trim().toLowerCase());

  const latest = useRef(0);
  const check = useCallback(async () => {
    const request = ++latest.current;
    setBusy("check");
    setError("");
    try {
      const fresh = await loadSnapshot(proposal.id, "check");
      // An older request that finishes late must not replace a newer result.
      if (request === latest.current) setSnapshot(fresh);
    } catch (cause) {
      if (request !== latest.current) return;
      setSnapshot(null);
      setError(
        cause instanceof Error
          ? `${cause.message} The results were cleared so an old result isn't mistaken for a current one.`
          : "The check could not be run.",
      );
    } finally {
      if (request === latest.current) setBusy(null);
    }
  }, [proposal.id]);
  // Check again whenever anything in the workspace is saved, by anyone: a supplier or quote
  // change affects the result without changing the proposal itself.
  useEffect(() => {
    void check();
  }, [check, changes]);

  const findings = useMemo(() => (snapshot ? runAuditChecks(snapshot) : []), [snapshot]);
  const state = readiness(findings);
  const areas = useMemo(() => [...new Set(findings.map((row) => row.area))], [findings]);
  const shown = useMemo(
    () =>
      findings.filter(
        (row) =>
          (!severity || row.severity === severity) &&
          (!area || row.area === area) &&
          (!checkId || row.check === checkId) &&
          (!query ||
            `${row.message} ${row.part ?? ""} ${row.bom ?? ""} ${row.check}`
              .toLowerCase()
              .includes(query)),
      ),
    [findings, severity, area, checkId, query],
  );
  // One row per check: thousands of lines with the same gap read as one thing to fix.
  const grouped = useMemo(() => {
    const map = new Map<string, { first: Finding; count: number; boms: Set<string> }>();
    for (const row of shown) {
      const entry = map.get(row.check) ?? { first: row, count: 0, boms: new Set<string>() };
      entry.count += 1;
      if (row.bom) entry.boms.add(row.bom);
      map.set(row.check, entry);
    }
    return [...map.values()];
  }, [shown]);

  async function download() {
    setBusy("package");
    setError("");
    setNotice("");
    try {
      const fresh = await loadSnapshot(proposal.id, "package");
      setSnapshot(fresh);
      const result = await buildAuditPackage(fresh);
      downloadContent(result.name, result.zip, "application/zip");
      setNotice(
        `${result.name} downloaded: ${result.files.toLocaleString("en-US")} files. The download was recorded in the change history.`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The package could not be built.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="sbp-page" id="page-audit" role="tabpanel" aria-labelledby="tab-audit">
      <section className="panel">
        <header className="panel-header">
          <div>
            <h2>Audit package</h2>
          </div>
          <div className="sbp-actions">
            <button
              type="button"
              className="button secondary compact"
              disabled={busy !== null}
              onClick={() => void check()}
            >
              {busy === "check" ? "Checking…" : "Check again"}
            </button>
            <button
              type="button"
              className="button primary compact"
              disabled={busy !== null || !snapshot}
              onClick={() => void download()}
            >
              {busy === "package" ? "Building…" : "Download audit package"}
            </button>
          </div>
        </header>
        <div className="panel-body">
          {error ? (
            <div className="notice error" role="alert">
              {error}
            </div>
          ) : null}
          {notice ? (
            <div className="notice info" role="status">
              {notice}
            </div>
          ) : null}
          {snapshot ? (
            <div className="audit-summary" aria-live="polite">
              <span className="audit-state">{READINESS_TEXT[state.state]}</span>
              <span className="audit-counts">
                <Badge tone={state.blockers ? "amber" : "teal"}>
                  {state.blockers} {SEVERITY_PLURAL.blocker}
                </Badge>
                <Badge tone={state.warnings ? "blue" : "teal"}>
                  {state.warnings} {SEVERITY_PLURAL.warning}
                </Badge>
                <Badge tone="neutral">
                  {state.info} {SEVERITY_PLURAL.info}
                </Badge>
                <Badge tone={proposal.pricingAsOf ? "neutral" : "amber"}>
                  {proposal.pricingAsOf
                    ? `Pricing as of ${proposal.pricingAsOf}`
                    : "No pricing date: checked against today"}
                </Badge>
              </span>
            </div>
          ) : busy === "check" ? (
            <p className="muted">Checking the proposal records…</p>
          ) : null}
        </div>
        <div className="panel-note">
          Blockers stop the submission; questions are what an evaluator may ask. A passed check
          means the record is there, not that the reasoning is adequate.
        </div>
      </section>

      {snapshot ? (
        <section className="panel">
          <header className="panel-header">
            <div>
              <h2>
                {shown.length.toLocaleString("en-US")} of {findings.length.toLocaleString("en-US")}
              </h2>
            </div>
          </header>
          <div className="panel-body audit-filters">
            <SlideGroup active={view} className="segmented" role="group" aria-label="Show findings">
              <button
                type="button"
                aria-pressed={view === "grouped"}
                className={view === "grouped" ? "selected" : undefined}
                onClick={() => setView("grouped")}
              >
                By check
              </button>
              <button
                type="button"
                aria-pressed={view === "all"}
                className={view === "all" ? "selected" : undefined}
                onClick={() => setView("all")}
              >
                Every finding
              </button>
            </SlideGroup>
            <Field label="Severity">
              <select
                value={severity}
                onChange={(event) => {
                  setSeverity(event.target.value as Severity | "");
                  setLimit(PAGE);
                }}
              >
                <option value="">All</option>
                <option value="blocker">Blockers</option>
                <option value="warning">Questions</option>
                <option value="info">Notes</option>
              </select>
            </Field>
            <Field label="Area">
              <select
                value={area}
                onChange={(event) => {
                  setArea(event.target.value);
                  setLimit(PAGE);
                }}
              >
                <option value="">All areas</option>
                {areas.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </Field>
            <Field label="Search">
              <input
                type="search"
                value={search}
                placeholder="Part, BOM or text"
                onChange={(event) => {
                  setSearch(event.target.value);
                  setLimit(PAGE);
                }}
              />
            </Field>
            {checkId ? (
              <button type="button" className="button ghost compact" onClick={() => setCheckId("")}>
                Showing check {checkId} only · Clear
              </button>
            ) : null}
          </div>
          {findings.length && view === "grouped" ? (
            <div className="panel-body">
              <div className="audit-findings">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Severity</th>
                      <th className="is-number">Count</th>
                      <th>What to fix</th>
                      <th>Basis</th>
                      <th>
                        <span className="sr-only">Show</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {grouped.map(({ first, count, boms }) => (
                      <tr key={first.check}>
                        <td className={`severity sev-${first.severity}`}>
                          {SEVERITY_TEXT[first.severity]}
                        </td>
                        <td className="is-number">{count.toLocaleString("en-US")}</td>
                        <td>
                          {count > 1 ? (
                            <small className="muted">
                              For example{first.line ? `, ${first.bom} line ${first.line}` : ""}
                              :{" "}
                            </small>
                          ) : null}
                          <FixLink fix={fixOf(first)} onFix={onFix}>
                            {first.message}
                          </FixLink>
                          {boms.size > 1 ? (
                            <small className="muted"> · {boms.size} BOMs</small>
                          ) : null}
                        </td>
                        <td>
                          <small className="muted">
                            {first.check} · {first.basis}
                          </small>
                        </td>
                        <td>
                          {count > 1 ? (
                            <button
                              type="button"
                              className="button ghost compact"
                              onClick={() => {
                                setCheckId(first.check);
                                setView("all");
                                setLimit(PAGE);
                              }}
                            >
                              Show all
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : findings.length ? (
            <div className="panel-body">
              <div className="audit-findings">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Severity</th>
                      <th>Where</th>
                      <th>Finding</th>
                      <th>Basis</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.slice(0, limit).map((row, index) => (
                      <FindingRow
                        key={`${row.check}-${row.entityId}-${index}`}
                        row={row}
                        fix={fixOf(row)}
                        onFix={onFix}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
              {shown.length > limit ? (
                <button
                  type="button"
                  className="button ghost compact"
                  onClick={() => setLimit(limit + 500)}
                >
                  Show more ({(shown.length - limit).toLocaleString("en-US")} left)
                </button>
              ) : null}
            </div>
          ) : (
            <p className="panel-body muted">No findings. Every structured check passed.</p>
          )}
        </section>
      ) : null}

      <section className="panel">
        <header className="panel-header">
          <div>
            <h2>Numbered folders</h2>
          </div>
        </header>
        <div className="panel-body">
          <ol className="audit-folders">
            {PACKAGE_FOLDERS.map(([name, text]) => (
              <li key={name}>
                <code>{name}</code>
                <small className="muted">{text}</small>
              </li>
            ))}
          </ol>
        </div>
        <div className="panel-note">
          Original documents aren&apos;t stored here; each gets a placeholder naming where it&apos;s
          kept.
        </div>
      </section>
    </div>
  );
}

/** The finding's text, as a button to where it is fixed when there is one. */
function FixLink({
  fix,
  onFix,
  children,
}: {
  fix: FixTarget | undefined;
  onFix: OnFix | undefined;
  children: ReactNode;
}) {
  if (!fix || !onFix) return <>{children}</>;
  return (
    <button type="button" className="audit-fix" title="Go to fix" onClick={() => onFix(fix)}>
      {children}
    </button>
  );
}

function FindingRow({
  row,
  fix,
  onFix,
}: {
  row: Finding;
  fix: FixTarget | undefined;
  onFix: OnFix | undefined;
}) {
  const where =
    [row.bom, row.line ? `line ${row.line}` : "", row.part].filter(Boolean).join(" · ") ||
    row.entityType;
  return (
    <tr>
      <td className={`severity sev-${row.severity}`}>{SEVERITY_TEXT[row.severity]}</td>
      <td>{where}</td>
      <td>
        <FixLink fix={fix} onFix={onFix}>
          {row.message}
        </FixLink>
      </td>
      <td>
        <small className="muted">
          {row.check} · {row.basis}
        </small>
      </td>
    </tr>
  );
}

/** Where a fix led, shown on the BOM line or section until it fades. */
export type FixFocus = { itemId?: string; anchor?: FixTarget["anchor"]; at: number };

/**
 * Click-to-fix for the proposal workspace: switches tab, selects the BOM, marks the line or
 * section and opens the dialog where the finding is fixed. A dialog this user can't use is left
 * closed; the tab still opens.
 */
export function useAuditFix({
  data,
  proposal,
  page,
  bomId,
  setPage,
  onSelectBom,
  open,
}: {
  data: Workspace;
  proposal: Proposal;
  page: string;
  bomId: string | undefined;
  setPage: (page: string) => void;
  onSelectBom: (id: string) => void;
  open: (dialog: DialogState) => void;
}) {
  const [focus, setFocus] = useState<FixFocus | null>(null);
  const manager = data.user.role === "MANAGER";
  const allowed = (fix: FixTarget) => {
    switch (fix.dialog) {
      case "proposal":
      case "bom":
        return manager || proposal.ownerId === data.user.id;
      case "item": {
        const row = data.boms.find((bom) => bom.id === fix.bomId);
        return Boolean(row && (manager || row.assigneeId === data.user.id));
      }
      case "supplier":
        return manager && data.suppliers.some((supplier) => supplier.id === fix.supplierId);
      case "compare":
        return Boolean(fix.bomId && fix.itemId);
      default:
        return true;
    }
  };
  const canFix: CanFix = (fix) => Boolean(fix.tab) || allowed(fix);
  const onFix: OnFix = (fix) => {
    if (fix.tab) setPage(fix.tab);
    if (fix.bomId && fix.bomId !== bomId) onSelectBom(fix.bomId);
    if (fix.itemId || fix.anchor)
      setFocus({ itemId: fix.itemId, anchor: fix.anchor, at: Date.now() });
    if (!allowed(fix)) {
      // Someone who can't edit the supplier can still choose another source for the line.
      if (fix.dialog === "supplier" && fix.bomId && fix.itemId)
        open({ type: "compare", bomId: fix.bomId, itemId: fix.itemId });
      return;
    }
    if (fix.dialog === "proposal" || fix.dialog === "bom")
      open({ type: fix.dialog, proposalId: proposal.id });
    else if (fix.dialog === "item") open({ type: "item", bomId: fix.bomId, itemId: fix.itemId });
    else if (fix.dialog === "compare")
      open({ type: "compare", bomId: fix.bomId, itemId: fix.itemId });
    else if (fix.dialog === "supplier") open({ type: "supplier", supplierId: fix.supplierId });
  };
  // Scroll to the line or section once its tab and BOM are showing, then let the mark fade.
  useEffect(() => {
    if (!focus) return;
    const target = document.getElementById(
      focus.itemId ? `bom-line-${focus.itemId}` : `fix-${focus.anchor}`,
    );
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    target?.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
    const timer = window.setTimeout(() => setFocus(null), 4000);
    return () => window.clearTimeout(timer);
  }, [focus, page, bomId]);
  return { onFix, canFix, focus };
}
