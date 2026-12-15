import { WorkbenchRow } from '../../workbench-row';
import { useEffect, useMemo, useRef, useState } from 'react';
import { diffDays, fmtDate, fmtDateTime, isValidISO, relativeDays } from '../domain/dates';
import { CORRECTION_REASONS, EXCEPTION_REASONS, TAG_SWATCH } from './uiConstants';
import { computeComplexity, snapshotResult } from '../domain/scoring';
import { merge3 } from '../domain/merge';
import type { Activity, ComplexityInputs, Note, Proposal } from '../domain/types';
import { useLookups } from '../state/hooks';
import { store, useData, useRows } from '../state/store';
import { closeProposal, openProposal, setUI, toast } from '../state/ui';
import { toggleComplete, undoable } from './actions';
import { ComplexityScorer } from './ComplexityScorer';
import {
  IconCheck,
  IconCopy,
  IconDots,
  IconEdit,
  IconLink,
  IconPin,
  IconRefresh,
  IconTrash,
  IconX,
} from './icons';
import { Avatar, Button, CategoryChip, Drawer, Field, IconButton, Modal, Popover, Segmented, Select, TierBadge, cx, usePopover } from './primitives';
import { TagPicker } from './TagPicker';
import { CustomFieldInput, columnsFor } from './CustomColumns';
import { SlideIndicator, useSlideIndicator } from './slide';
import { ChecklistEditor, CollaboratorPicker } from './WorkItemParts';

type Tab = 'details' | 'complexity' | 'performance' | 'notes' | 'activity';

const OTHER = '__other__';

export function ProposalDrawer({ id }: { id: string | null }) {
  const proposal = useData((d) => (id ? d.proposals.find((p) => p.id === id) : undefined));
  const [tab, setTab] = useState<Tab>('details');
  const lastId = useRef<string | null>(null);
  useEffect(() => {
    if (id && id !== lastId.current) {
      setTab('details');
      lastId.current = id;
    }
  }, [id]);
  // Keep rendering the last proposal while the drawer animates closed.
  const [shown, setShown] = useState<Proposal | undefined>(proposal);
  useEffect(() => {
    if (proposal) setShown(proposal);
  }, [proposal]);
  const p = proposal ?? shown;
  return (
    <Drawer open={!!id && !!proposal} onClose={closeProposal} label={p ? `Proposal ${p.bpNumber}` : 'Proposal'} width={720}>
      {p && <DrawerBody p={p} tab={tab} setTab={setTab} />}
    </Drawer>
  );
}

function DrawerBody({ p, tab, setTab }: { p: Proposal; tab: Tab; setTab: (t: Tab) => void }) {
  const L = useLookups();
  const rows = useRows();
  const row = rows.find((r) => r.key === p.id);
  const cat = L.catById.get(p.category);
  const today = new Date().toISOString().slice(0, 10);
  const more = usePopover();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const original = p.originalId ? store.get(p.originalId) : undefined;
  const tabSlide = useSlideIndicator<HTMLElement>(tab);
  const roundNo = p.rounds?.length ?? 0;

  return (
    <div className="drawer-inner">
      <header className="drawer-head">
        <WorkbenchRow proposalId={p.id} />
        <div className="drawer-title-row">
          <div className="drawer-id">
            <h2 className="mono">{p.bpNumber}</h2>
            <div className="drawer-chips">
              <CategoryChip category={cat} />
              <span className={cx('status-pill', p.status === 'completed' ? 'is-done' : row?.overdue ? 'is-overdue' : 'is-active')}>
                {p.status === 'completed' ? `Completed ${fmtDate(p.completedDate, true)}` : row?.overdue ? `Overdue · due ${fmtDate(p.dueDate)}` : p.dueDate ? `Due ${fmtDate(p.dueDate)} · ${relativeDays(p.dueDate, today)}` : 'No due date'}
              </span>
              {p.isRefresh && (
                <span className="mini-flag">
                  <IconRefresh size={13} /> {roundNo > 1 ? `Refresh #${roundNo}` : 'Refresh'}
                </span>
              )}
              <TierBadge na={row?.complexity.notTracked} tier={row?.complexity.tier ?? null} tiers={L.config.tiers} showLabel incomplete />
            </div>
          </div>
          <div className="drawer-actions">
            {p.status === 'completed' ? (
              <>
                <Button variant="primary" icon={<IconRefresh size={16} />} onClick={() => setUI({ refreshFrom: p.id })}>
                  Add refresh
                </Button>
                <Button onClick={() => toggleComplete(p.id)}>Reopen</Button>
              </>
            ) : (
              <Button variant="primary" icon={<IconCheck size={16} />} onClick={() => toggleComplete(p.id)}>
                Complete
              </Button>
            )}
            <IconButton label="More actions" onClick={more.toggle}>
              <IconDots />
            </IconButton>
            <Popover anchor={more.anchor} open={more.open} onClose={more.close} align="end" width={230}>
              <div className="menu">
                <button type="button" className="menu-item" disabled={p.status !== 'completed'} onClick={() => { more.close(); setUI({ refreshFrom: p.id }); }}>
                  <IconRefresh size={16} /> Add refresh{p.status !== 'completed' ? ' (once complete)' : ''}
                </button>
                <button type="button" className="menu-item" onClick={() => { more.close(); void navigator.clipboard?.writeText(p.bpNumber); toast('B&P number copied'); }}>
                  <IconCopy size={16} /> Copy B&P number
                </button>
                <button type="button" className="menu-item danger" onClick={() => { more.close(); setConfirmDelete(true); }}>
                  <IconTrash size={16} /> Delete proposal
                </button>
              </div>
            </Popover>
            <IconButton label="Close (Esc)" onClick={closeProposal}>
              <IconX />
            </IconButton>
          </div>
        </div>
        {original && (
          <div className="link-row">
            <IconLink size={15} />
            <button type="button" className="link-btn" onClick={() => openProposal(original.id)}>
              Imported as a refresh of {original.bpNumber} (completed {fmtDate(original.completedDate, true)})
            </button>
          </div>
        )}
        <nav ref={tabSlide.ref} className="drawer-tabs" role="tablist" aria-label="Proposal sections">
          <SlideIndicator box={tabSlide.box} animate={tabSlide.animate} variant="underline" inset={10} className="tab-underline" />
          {(
            [
              ['details', 'Details'],
              ['complexity', 'Complexity'],
              ['performance', 'Performance'],
              ['notes', `Notes${p.notes.length ? ` · ${p.notes.length}` : ''}`],
              ['activity', 'Activity'],
            ] as [Tab, string][]
          ).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} data-active={tab === k} className={cx('drawer-tab', tab === k && 'is-on')} onClick={() => setTab(k)}>
              {l}
            </button>
          ))}
        </nav>
      </header>
      <div className="drawer-content" key={tab}>
        {tab === 'details' && <DetailsTab p={p} goNotes={() => setTab('notes')} />}
        {tab === 'complexity' && <ComplexityTab p={p} />}
        {tab === 'performance' && <PerformanceTab p={p} />}
        {tab === 'notes' && <NotesTab p={p} />}
        {tab === 'activity' && <ActivityTab p={p} />}
      </div>
      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Delete ${p.bpNumber}?`}
        width={460}
        footer={
          <>
            <Button onClick={() => setConfirmDelete(false)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirmDelete(false);
                closeProposal();
                store.deleteProposal(p.id);
                undoable(`${p.bpNumber} deleted`);
              }}
            >
              Delete proposal
            </Button>
          </>
        }
      >
        <p className="prose">This removes the proposal, its notes and activity for everyone. A proposal with BOMs can’t be deleted. You can undo immediately afterward.</p>
      </Modal>
    </div>
  );
}

/* ───────────── Details ───────────── */

function TextCommit({ value, onCommit, mono, placeholder, label }: { value: string; onCommit: (v: string) => void; mono?: boolean; placeholder?: string; label: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <input
      className={cx('input', mono && 'mono')}
      value={v}
      placeholder={placeholder}
      aria-label={label}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v.trim() !== value && onCommit(v.trim())}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setV(value);
        }
      }}
    />
  );
}

export function DateInput({ value, onChange, label, min }: { value: string | null; onChange: (v: string | null) => void; label: string; min?: string | null }) {
  return <input type="date" className="input" value={value ?? ''} min={min ?? undefined} aria-label={label} onChange={(e) => onChange(isValidISO(e.target.value) ? e.target.value : null)} />;
}

function DetailsTab({ p, goNotes }: { p: Proposal; goNotes: () => void }) {
  const L = useLookups();
  const cat = L.catById.get(p.category);
  const up = (patch: Partial<Proposal>) => store.updateProposal(p.id, patch);
  const latest = [...p.notes].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at.localeCompare(a.at))[0];
  const dateWarn = p.kickoffDate && p.dueDate && p.dueDate < p.kickoffDate ? 'Due date is before kickoff.' : p.completedDate && p.kickoffDate && p.completedDate < p.kickoffDate ? 'Completion date is before kickoff.' : null;
  return (
    <div className="stack-lg">
      <div className="form-grid">
        <Field label="B&P number" required>
          <TextCommit value={p.bpNumber} mono label="B&P number" onCommit={(v) => v && up({ bpNumber: v })} />
        </Field>
        <Field label="Part number">
          <TextCommit value={p.partNumber} mono label="Part number" placeholder="Add part number" onCommit={(v) => up({ partNumber: v })} />
        </Field>
        <Field label="Proposal category">
          <Select label="Proposal category" value={p.category} onChange={(v) => up({ category: v })} options={L.categories.filter((c) => !c.archived || c.id === p.category).map((c) => ({ value: c.id, label: c.name, color: c.color, hint: c.archived ? 'Archived' : undefined }))} />
        </Field>
        <Field label="Assigned to">
          <div className="select-with-avatar">
            <Avatar employee={L.empById.get(p.assigneeId)} size={24} />
            <Select label="Assigned to" value={p.assigneeId} onChange={(v) => up({ assigneeId: v })} options={L.employees.filter((e) => e.active || e.id === p.assigneeId).map((e) => ({ value: e.id, label: e.displayName, hint: e.active ? undefined : 'Archived' }))} />
          </div>
        </Field>
        <Field label="Kickoff date">
          <DateInput value={p.kickoffDate} label="Kickoff date" onChange={(v) => up({ kickoffDate: v })} />
        </Field>
        {cat?.usesPlanningStart && (
          <Field label="Planning start date" hint="Date Planning released the proposal to the team">
            <DateInput value={p.planningStartDate} label="Planning start date" onChange={(v) => up({ planningStartDate: v })} />
          </Field>
        )}
        <Field label="Due date">
          <DateInput value={p.dueDate} label="Due date" onChange={(v) => up({ dueDate: v })} />
        </Field>
        {p.status === 'completed' && (
          <Field label="Date completed">
            <DateInput value={p.completedDate} label="Date completed" onChange={(v) => v && up({ completedDate: v })} />
          </Field>
        )}
      </div>
      {dateWarn && <div className="inline-warn">{dateWarn}</div>}
      <Field label="Collaborators" hint="Collaborators share credit for this proposal in analytics.">
        <CollaboratorPicker employees={L.employees} ownerId={(p.status === 'completed' && p.completedBy) || p.assigneeId} value={p.collaboratorIds} onChange={(collaboratorIds) => up({ collaboratorIds })} />
      </Field>
      <Field label="Tags">
        <TagPicker tags={L.tags} value={p.tagIds} onChange={(tagIds) => up({ tagIds })} onCreate={(name) => store.addTag(name, TAG_SWATCH)} />
      </Field>
      <CustomFields p={p} />
      <section className="drawer-section">
        <h3>Checklist</h3>
        <StoreChecklist id={p.id} items={p.checklist} />
      </section>
      <RefreshHistory p={p} />
      <section className="note-preview">
        <div className="section-row">
          <h3>Latest note</h3>
          <button type="button" className="link-btn" onClick={goNotes}>
            {p.notes.length ? `All notes (${p.notes.length})` : 'Add a note'}
          </button>
        </div>
        {latest ? (
          <div className="note-card">
            <div className="note-meta">
              {latest.pinned && <IconPin size={14} />}
              <b>{latest.author}</b> · {fmtDateTime(latest.at)}
            </div>
            <p>{latest.text}</p>
          </div>
        ) : (
          <QuickNote id={p.id} />
        )}
      </section>
    </div>
  );
}

export function StoreChecklist({ id, items }: { id: string; items: Proposal['checklist'] }) {
  return (
    <ChecklistEditor
      items={items ?? []}
      onAdd={(text) => store.addChecklistItem(id, text)}
      onToggle={(itemId) => store.toggleChecklistItem(id, itemId)}
      onEdit={(itemId, text) => store.editChecklistItem(id, itemId, text)}
      onRemove={(itemId) => {
        store.removeChecklistItem(id, itemId);
        undoable('Checklist item removed');
      }}
    />
  );
}

/** Every round of this proposal: the original, then each refresh, newest last. */
/** Team-defined tracker columns that apply to this proposal's category. */
function CustomFields({ p }: { p: Proposal }) {
  const all = useData((d) => d.settings.customColumns);
  const cols = columnsFor(all, p.category);
  if (!cols.length) return null;
  return (
    <section className="drawer-section">
      <div className="section-row">
        <h3>Custom fields</h3>
        <a className="link-btn" href="#/config?section=columns">Manage columns</a>
      </div>
      <div className="form-grid">
        {cols.map((c) => (
          <Field key={c.id} label={c.name}>
            <CustomFieldInput col={c} value={p.custom?.[c.id]} onChange={(v) => store.setCustomValue(p.id, c.id, v)} />
          </Field>
        ))}
      </div>
    </section>
  );
}

function RefreshHistory({ p }: { p: Proposal }) {
  const L = useLookups();
  const rounds = p.rounds ?? [];
  const name = (id: string | null) => L.empById.get(id ?? '')?.displayName ?? '—';
  const label = (i: number) => (i === 0 ? 'Original' : `Refresh${rounds.length + 1 > 2 ? ` #${i}` : ''}`);
  return (
    <section className="drawer-section">
      <div className="section-row">
        <h3>Refreshes</h3>
        <Button size="sm" icon={<IconRefresh size={15} />} disabled={p.status !== 'completed'} onClick={() => setUI({ refreshFrom: p.id })}>
          Add refresh
        </Button>
      </div>
      {!rounds.length ? (
        <p className="muted small">
          {p.status === 'completed'
            ? 'No refreshes yet. When the customer asks for one, click Add refresh: this card comes back to the board with the new dates.'
            : 'No refreshes yet. Add refresh becomes available once this proposal is complete.'}
        </p>
      ) : (
        <ol className="round-list">
          {rounds.map((r, i) => (
            <li key={i} className="round-item">
              <span className="round-label">{label(i)}</span>
              <span>
                Requested {fmtDate(r.kickoffDate, true)} · due {fmtDate(r.dueDate, true)} · completed {fmtDate(r.completedDate, true)} by {name(r.completedBy)}
                {r.dueDate && r.completedDate && r.completedDate > r.dueDate && <span className="round-late">{r.deliveryException ? ' · late (exception)' : ' · late'}</span>}
              </span>
              {r.partNumber && <span className="mono muted small">PN {r.partNumber}</span>}
            </li>
          ))}
          <li className="round-item is-current">
            <span className="round-label">{label(rounds.length)} · current</span>
            <span>
              Requested {fmtDate(p.kickoffDate, true)} · due {fmtDate(p.dueDate, true)}
              {p.status === 'completed' ? ` · completed ${fmtDate(p.completedDate, true)}` : ' · in progress'}
            </span>
            {p.partNumber && <span className="mono muted small">PN {p.partNumber}</span>}
          </li>
        </ol>
      )}
    </section>
  );
}

function QuickNote({ id }: { id: string }) {
  const [t, setT] = useState('');
  return (
    <div className="note-composer">
      <textarea className="input" rows={2} placeholder="Add a status note for teammates…" value={t} onChange={(e) => setT(e.target.value)} onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          store.addNote(id, t);
          setT('');
        }
      }} />
      <Button size="sm" variant="primary" disabled={!t.trim()} onClick={() => { store.addNote(id, t); setT(''); }}>
        Add note
      </Button>
    </div>
  );
}

/* ───────────── Complexity ───────────── */

function ComplexityTab({ p }: { p: Proposal }) {
  const L = useLookups();
  const versions = useData((d) => d.scoringVersions);
  const cat = L.catById.get(p.category);
  const [draft, setDraft] = useState<ComplexityInputs>(p.complexity);
  const [unlocked, setUnlocked] = useState(false);
  /** A change not saved yet, with the scores it was made on, so what others score meanwhile is kept. */
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; run: () => void; from: ComplexityInputs; next: ComplexityInputs } | null>(null);
  useEffect(() => {
    const w = pending.current;
    setDraft(w ? merge3(w.from, w.next, p.complexity) : p.complexity);
  }, [p.complexity]);
  const completed = p.status === 'completed';
  const snap = p.complexitySnapshot;
  const snapConfig = snap ? versions.find((v) => v.version === snap.configVersion) ?? L.config : L.config;
  const live = useMemo(() => computeComplexity(p.complexity, L.config, cat), [p.complexity, L.config, cat]);
  const commit = (next: ComplexityInputs) => {
    // The screen shows everyone's latest plus our unsaved changes, so the difference is what to save.
    const from = p.complexity;
    setDraft(next);
    if (pending.current) clearTimeout(pending.current.timer);
    const run = () => {
      pending.current = null;
      const latest = store.get(p.id)?.complexity;
      if (latest) store.scoreProposal(p.id, merge3(from, next, latest));
    };
    pending.current = { run, from, next, timer: setTimeout(run, 450) };
  };
  // Closing the proposal right after a change still saves it.
  useEffect(
    () => () => {
      if (!pending.current) return;
      clearTimeout(pending.current.timer);
      pending.current.run();
    },
    [],
  );

  const readOnly = completed && !unlocked;
  const na = !!p.untracked?.includes('complexity');
  if (na && !unlocked) {
    return (
      <div className="stack-lg">
        <div className="na-banner">
          <div>
            <b>Complexity: N/A, not tracked.</b> This record has no complexity scores (for example, an older-year sheet without those columns), so it is left out of
            complexity analytics instead of counting as unscored.
          </div>
        </div>
        <div>
          <Button size="sm" icon={<IconEdit size={15} />} onClick={() => setUnlocked(true)}>
            Score it now
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="stack-lg">
      {completed && (
        <div className="snapshot-box">
          {snap ? (
            <div>
              <b>Finalized at completion</b> under scoring v{snap.configVersion}: {snap.final.toFixed(2).replace(/\.00$/, '')} → {snap.rounded} ({snap.tier}).
              {snap.configVersion !== L.config.version && (
                <span className="muted"> Current scoring v{L.config.version} would give {live.complete ? `${live.rounded} (${live.tier?.code})` : 'an incomplete assessment'}.</span>
              )}
            </div>
          ) : (
            <div>
              <b>Completed without a full assessment.</b> Score every criterion and recalculate to include it in complexity analytics.
            </div>
          )}
          <div className="snapshot-actions">
            {!unlocked && (
              <Button size="sm" icon={<IconEdit size={15} />} onClick={() => setUnlocked(true)}>
                Edit scores
              </Button>
            )}
            {(snap?.configVersion !== L.config.version || !snap) && (
              <Button size="sm" onClick={() => { store.recalculateComplexity(p.id); toast(`Recalculated under scoring v${L.config.version}`); }}>
                Recalculate with v{L.config.version}
              </Button>
            )}
            {!snap && !na && (
              <Button size="sm" variant="ghost" onClick={() => { store.setTracked(p.id, 'complexity', false); toast('Complexity marked N/A (not tracked)', { action: { label: 'Undo', run: store.undoLatest() } }); }}>
                Mark N/A
              </Button>
            )}
          </div>
        </div>
      )}
      <ComplexityScorer inputs={draft} onChange={commit} config={readOnly && snap ? snapConfig : L.config} category={cat} readOnly={readOnly} frozen={readOnly && snap ? snapshotResult(snap, snapConfig, cat) : null} />
    </div>
  );
}

/* ───────────── Performance ───────────── */

function PerformanceTab({ p }: { p: Proposal }) {
  const L = useLookups();
  const rows = useRows();
  const settings = useData((d) => d.settings);
  const row = rows.find((r) => r.key === p.id);
  const [excReason, setExcReason] = useState(EXCEPTION_REASONS[0]);
  const [excOther, setExcOther] = useState('');
  const [excNotes, setExcNotes] = useState(p.deliveryException?.notes ?? '');
  const excIsOther = excReason === OTHER;
  const fpNA = !!p.untracked?.includes('firstPass');
  const excValid = !excIsOther || excOther.trim().length > 0;
  const corrIsOther = !!p.firstPass.reason && !CORRECTION_REASONS.includes(p.firstPass.reason);
  const corrOtherText = corrIsOther ? p.firstPass.reason!.replace(/^Other:\s*/, '') : '';
  const completed = p.status === 'completed';
  const late = completed && row?.onTimeRaw === false;
  const cat = L.catById.get(p.category);
  const baselineName = cat?.leadTimeBaseline === 'planningStart' ? 'planning start' : 'kickoff';
  return (
    <div className="stack-lg">
      <section className="perf-grid">
        <div className="perf-cell">
          <div className="perf-label">On-time delivery</div>
          <div className={cx('perf-value', row?.onTimeAdjusted === true ? 'good' : row?.onTimeAdjusted === false ? 'bad' : '')}>
            {!completed ? 'Pending' : row?.onTimeAdjusted == null ? 'No due date' : row.onTimeAdjusted ? 'On time' : 'Late'}
          </div>
          {completed && row?.onTimeRaw != null && (
            <div className="perf-sub">
              Raw: {row.onTimeRaw ? 'On time' : `Late by ${diffDays(p.dueDate!, p.completedDate!)}d`}
              {row.viaException && ' · adjusted by exception'}
            </div>
          )}
        </div>
        <div className="perf-cell">
          <div className="perf-label">Lead time</div>
          <div className="perf-value">{row?.leadTime != null ? `${row.leadTime} ${settings.leadTimeUnit === 'business' ? 'business' : 'calendar'} days` : '—'}</div>
          <div className="perf-sub">
            {!completed ? 'Calculated at completion' : row?.leadTimeIssue === 'missingBaseline' ? `Missing ${baselineName} date — excluded` : row?.leadTimeIssue === 'invalidDates' ? 'Dates out of order — excluded' : `From ${baselineName} to completion`}
          </div>
        </div>
        <div className="perf-cell">
          <div className="perf-label">First-pass accuracy</div>
          {fpNA ? (
            <>
              <div className="perf-value">N/A</div>
              <div className="perf-sub">Not tracked, so left out of accuracy</div>
            </>
          ) : (
            <>
              <div className={cx('perf-value', p.firstPass.status === 'accurate' ? 'good' : 'bad')}>{p.firstPass.status === 'accurate' ? 'Accurate' : 'Corrections required'}</div>
              <div className="perf-sub">{completed ? 'Counts toward accuracy' : 'Counts once completed'}</div>
            </>
          )}
        </div>
      </section>

      <section className="panel-lite">
        <h3>First-pass accuracy</h3>
        <Segmented
          label="First-pass accuracy"
          value={fpNA ? 'na' : p.firstPass.status}
          onChange={(v) => (v === 'na' ? store.setTracked(p.id, 'firstPass', false) : store.setFirstPass(p.id, v === 'accurate' ? { status: 'accurate' } : { status: 'corrections', reason: p.firstPass.reason ?? CORRECTION_REASONS[0] }))}
          options={[
            { value: 'accurate', label: 'First-pass accurate' },
            { value: 'corrections', label: 'Corrections required' },
            { value: 'na', label: 'N/A' },
          ]}
        />
        {!fpNA && p.firstPass.status === 'corrections' && (
          <div className="form-grid">
            <Field label="Correction reason">
              <Select
                label="Correction reason"
                value={corrIsOther ? OTHER : p.firstPass.reason ?? ''}
                onChange={(v) => store.setFirstPass(p.id, { ...p.firstPass, reason: v === OTHER ? 'Other:' : v })}
                options={[...CORRECTION_REASONS.map((r) => ({ value: r, label: r })), { value: OTHER, label: 'Other…' }]}
              />
            </Field>
            {corrIsOther && (
              <Field label="Describe the correction" required span={2}>
                <TextCommit
                  value={corrOtherText}
                  label="Other correction reason"
                  placeholder="What needed to be corrected?"
                  onCommit={(v) => store.setFirstPass(p.id, { ...p.firstPass, reason: `Other: ${v}`.trim() })}
                />
              </Field>
            )}
            <Field label="Supporting notes">
              <TextCommit value={p.firstPass.notes ?? ''} label="Correction notes" placeholder="Optional" onCommit={(v) => store.setFirstPass(p.id, { ...p.firstPass, notes: v })} />
            </Field>
          </div>
        )}
        <p className="muted small">A refresh is tracked separately and is not a first-pass accuracy failure.</p>
      </section>

      <section className="panel-lite">
        <h3>Delivery exception</h3>
        {p.deliveryException ? (
          <div className="exception-card">
            <div>
              <b>{p.deliveryException.reason}</b>
              <div className="muted small">
                Recorded by {p.deliveryException.recordedBy} · {fmtDateTime(p.deliveryException.recordedAt)}
              </div>
              {p.deliveryException.notes && <p>{p.deliveryException.notes}</p>}
            </div>
            <Button size="sm" variant="ghost" onClick={() => store.setException(p.id, null)}>
              Remove
            </Button>
          </div>
        ) : (
          <>
            <p className="muted small">
              {late ? 'Completed after the due date. A documented exception counts it as on time in the adjusted KPI; the raw status is kept.' : completed ? 'Completed on time — no exception needed.' : 'Record an exception when a documented reason will move delivery past the due date.'}
            </p>
            <div className="form-grid">
              <Field label="Reason">
                <Select label="Exception reason" value={excReason} onChange={setExcReason} options={[...EXCEPTION_REASONS.map((r) => ({ value: r, label: r })), { value: OTHER, label: 'Other…' }]} />
              </Field>
              {excIsOther && (
                <Field label="Describe the reason" required span={2}>
                  <input className="input" autoFocus value={excOther} onChange={(e) => setExcOther(e.target.value)} placeholder="e.g. Customer site closure delayed document review" />
                </Field>
              )}
              <Field label="Supporting notes">
                <input className="input" value={excNotes} onChange={(e) => setExcNotes(e.target.value)} placeholder="Optional" />
              </Field>
            </div>
            <div>
              <Button
                size="sm"
                variant={late ? 'primary' : 'secondary'}
                disabled={!excValid}
                onClick={() => {
                  store.setException(p.id, { reason: excIsOther ? `Other: ${excOther.trim()}` : excReason, notes: excNotes.trim() || undefined });
                  setExcOther('');
                }}
              >
                Record exception
              </Button>
              {!excValid && <span className="muted small"> Describe the reason to record an “Other” exception.</span>}
            </div>
          </>
        )}
        {!settings.exceptionsAdjustOnTime && <p className="inline-warn">Exceptions are currently set not to adjust on-time delivery (Configuration → Analytics).</p>}
      </section>
    </div>
  );
}

/* ───────────── Notes ───────────── */

export function NotesTab({ p }: { p: { id: string; notes: Note[] } }) {
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const user = store.actor();
  const notes = [...p.notes].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at.localeCompare(a.at));
  const add = () => {
    if (!text.trim()) return;
    store.addNote(p.id, text);
    setText('');
  };
  return (
    <div className="stack-lg">
      <div className="note-composer">
        <textarea
          className="input"
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="What’s the latest? Teammates will see it right away."
          aria-label="New note"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) add();
          }}
        />
        <div className="composer-foot">
          <span className="muted small">Posting as {user} · ⌘↵ to post</span>
          <Button variant="primary" size="sm" disabled={!text.trim()} onClick={add}>
            Add note
          </Button>
        </div>
      </div>
      {!notes.length && <p className="muted">No notes yet.</p>}
      <ul className="note-list">
        {notes.map((n) => {
          const long = n.text.length > 220;
          const open = expanded.has(n.id);
          return (
            <li key={n.id} className={cx('note-card', n.pinned && 'is-pinned')}>
              <div className="note-meta">
                {n.pinned && <IconPin size={14} />}
                <b>{n.author}</b> · {fmtDateTime(n.at)}
                {n.editedAt && <span className="muted"> · edited</span>}
                <span className="note-actions">
                  <IconButton label={n.pinned ? 'Unpin' : 'Pin'} onClick={() => store.togglePin(p.id, n.id)}>
                    <IconPin size={16} />
                  </IconButton>
                  <IconButton label="Copy" onClick={() => { void navigator.clipboard?.writeText(n.text); toast('Note copied'); }}>
                    <IconCopy size={16} />
                  </IconButton>
                  <IconButton label="Edit" onClick={() => { setEditing(n.id); setEditText(n.text); }}>
                    <IconEdit size={16} />
                  </IconButton>
                  <IconButton label="Delete" onClick={() => { store.deleteNote(p.id, n.id); undoable('Note deleted'); }}>
                    <IconTrash size={16} />
                  </IconButton>
                </span>
              </div>
              {editing === n.id ? (
                <div className="note-composer">
                  <textarea className="input" rows={3} value={editText} onChange={(e) => setEditText(e.target.value)} autoFocus aria-label="Edit note" />
                  <div className="composer-foot">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                      Cancel
                    </Button>
                    <Button size="sm" variant="primary" disabled={!editText.trim()} onClick={() => { store.editNote(p.id, n.id, editText); setEditing(null); }}>
                      Save
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <p className={cx(long && !open && 'clamp')}>{n.text}</p>
                  {long && (
                    <button type="button" className="link-btn" onClick={() => setExpanded((s) => { const x = new Set(s); if (x.has(n.id)) x.delete(n.id); else x.add(n.id); return x; })}>
                      {open ? 'Show less' : 'Show more'}
                    </button>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ───────────── Activity ───────────── */

export function ActivityTab({ p }: { p: { activity: Activity[] } }) {
  const items = [...p.activity].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <ol className="timeline">
      {items.map((a) => (
        <li key={a.id} className={cx('tl-item', `tl-${a.type}`)}>
          <span className="tl-dot" />
          <div>
            <div className="tl-summary">{a.summary}</div>
            <div className="tl-meta">
              {a.actor} · {fmtDateTime(a.at)}
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}
