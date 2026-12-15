import { useMemo, useRef, useState, type ReactNode } from 'react';
import type { Row } from '../../domain/analytics';
import type { TrackerColumn } from '../../domain/columns';
import { fmtDate, isValidISO } from '../../domain/dates';
import { computeComplexity, effectiveScore, scoreFromCount, snapshotResult } from '../../domain/scoring';
import type { Criterion, CustomValue, Proposal, Score } from '../../domain/types';
import { useLookups, type Lookups } from '../../state/hooks';
import { store, useData } from '../../state/store';
import { openProposal } from '../../state/ui';
import { ComplexityResultBar } from '../../ui/ComplexityScorer';
import { customCsvValue } from '../../ui/CustomColumns';
import { IconExternal, IconRefresh } from '../../ui/icons';
import { Avatar, Button, Checkbox, Popover, Select, TagChip, TierBadge, cx, usePopover } from '../../ui/primitives';
import { columnAlign } from './columnView';

/** Plain value of a cell for the CSV export. */
export function csvValue(col: TrackerColumn, r: Row, L: Lookups): string | number | null {
  const p = r.p;
  if (col.custom) return customCsvValue(col.custom, p.custom?.[col.custom.id]);
  const k = col.key;
  switch (k) {
    case 'bpNumber': return p.bpNumber;
    case 'assignee': return L.exportName(p.assigneeId);
    case 'kickoff': return p.kickoffDate;
    case 'planningStart': return p.planningStartDate;
    case 'due': return p.dueDate;
    case 'completed': return p.completedDate;
    case 'part': return p.partNumber;
    case 'lineItems': case 'commodity': case 'supplier': case 'obsolescence': case 'otherEng':
      if (r.complexity.notTracked) return 'N/A';
      return effectiveScore(L.config.criteria.find((c) => c.id === k)!, p.complexity);
    case 'rangeBoms': return p.complexity.rangeBoms ?? (p.untracked?.includes('rangeBoms') ? 'N/A' : null);
    case 'weighted': if (r.complexity.notTracked) return 'N/A';
      return r.complexity.final == null ? '' : Math.round(r.complexity.final * 100) / 100;
    case 'tier': if (r.complexity.notTracked) return 'N/A';
      return r.complexity.tier ? `${r.complexity.tier} ${L.config.tiers.find((t) => t.code === r.complexity.tier)?.label ?? ''}` : 'Incomplete';
    case 'notes': return [...p.notes].sort((a, b) => a.at.localeCompare(b.at)).map((n) => `[${n.at.slice(0, 10)} ${n.author}] ${n.text}`).join(' | ');
    case 'tags': return p.tagIds.map((t) => L.tagById.get(t)?.name).filter(Boolean).join('; ');
    case 'refresh': return p.isRefresh ? 'Yes' : 'No';
    case 'status': return p.status === 'completed' ? 'Completed' : 'Active';
    case 'otdRaw': return r.onTimeRaw == null ? '' : r.onTimeRaw ? 'On time' : 'Late';
    case 'otdAdj': return r.onTimeAdjusted == null ? '' : r.onTimeAdjusted ? 'On time' : 'Late';
    case 'exception': return p.deliveryException?.reason ?? '';
    case 'firstPass': if (p.untracked?.includes('firstPass')) return 'N/A';
      return p.firstPass.status === 'accurate' ? 'First-pass accurate' : 'Corrections required';
    case 'leadTime': return r.leadTime;
    case 'original': return p.originalId ? store.get(p.originalId)?.bpNumber ?? '' : '';
    default: return '';
  }
}

const EDITABLE = ['assignee', 'kickoff', 'planningStart', 'due', 'completed', 'part', 'rangeBoms'];

/** One table cell. A new standard column needs a case here, one in `csvValue`, and an entry in columnView.ts. */
export function Cell({ column, row, L, editing, setEditing }: { column: TrackerColumn; row: Row; L: Lookups; editing: boolean; setEditing: (on: boolean) => void }) {
  const col = column.key;
  const align = columnAlign(column);
  const p = row.p;
  const up = (patch: Partial<Proposal>) => store.updateProposal(p.id, patch);
  const ref = useRef<HTMLTableCellElement>(null);
  const cc = column.custom;
  const isEditable = cc ? cc.type === 'text' || cc.type === 'number' || cc.type === 'date' : EDITABLE.includes(col) && !(col === 'completed' && p.status !== 'completed');
  const td = (content: ReactNode, extra?: string) => (
    <td
      ref={ref}
      className={cx(extra, align && `al-${align}`, isEditable && 'is-editable', editing && 'is-editing')}
      tabIndex={isEditable ? 0 : undefined}
      onClick={isEditable && !editing ? () => setEditing(true) : undefined}
      onKeyDown={(e) => {
        if (isEditable && !editing && (e.key === 'Enter' || e.key === 'F2')) {
          e.preventDefault();
          setEditing(true);
        }
      }}
    >
      {content}
    </td>
  );
  const done = () => {
    setEditing(false);
    // Back to the cell after Enter or Escape, unless Tab or a click already moved on.
    setTimeout(() => document.activeElement === document.body && ref.current?.focus(), 0);
  };

  if (cc) {
    const v = p.custom?.[cc.id] ?? null;
    const set = (nv: CustomValue) => store.setCustomValue(p.id, cc.id, nv);
    const keys = (ev: React.KeyboardEvent<HTMLInputElement>) => {
      if (ev.key === 'Enter') ev.currentTarget.blur();
      if (ev.key === 'Escape') done();
    };
    switch (cc.type) {
      case 'checkbox':
        return (
          <td className="custom-check-cell">
            <Checkbox checked={v === true} onChange={(c) => set(c)} label={`${cc.name} for ${p.bpNumber}`} />
          </td>
        );
      case 'select':
        return (
          <td>
            <Select
              variant="cell"
              label={`${cc.name} for ${p.bpNumber}`}
              value={v == null ? '' : String(v)}
              placeholder="—"
              onChange={(nv) => set(nv || null)}
              options={[{ value: '', label: 'Not set' }, ...cc.options.map((o) => ({ value: o, label: o })), ...(v != null && !cc.options.includes(String(v)) ? [{ value: String(v), label: String(v), hint: 'Old choice' }] : [])]}
            />
          </td>
        );
      case 'date':
        return td(
          editing ? (
            <input type="date" className="cell-input" autoFocus defaultValue={v == null ? '' : String(v)} onBlur={(ev) => { const nv = ev.target.value; set(isValidISO(nv) ? nv : null); done(); }} onKeyDown={keys} />
          ) : (
            <span>{v ? fmtDate(String(v), true) : <span className="blank">—</span>}</span>
          ),
        );
      case 'number':
        return td(
          editing ? (
            <input type="number" className="cell-input al-right" autoFocus defaultValue={v == null ? '' : String(v)} onBlur={(ev) => { const raw = ev.target.value.trim(); const n = raw === '' ? null : Number(raw); set(n == null || !Number.isFinite(n) ? null : n); done(); }} onKeyDown={keys} />
          ) : (
            <span>{v == null ? <span className="blank">—</span> : Number(v).toLocaleString()}</span>
          ),
        );
      default:
        return td(
          editing ? (
            <input className="cell-input" autoFocus defaultValue={v == null ? '' : String(v)} onBlur={(ev) => { set(ev.target.value.trim() || null); done(); }} onKeyDown={keys} />
          ) : (
            <span title={v == null ? undefined : String(v)}>{v == null ? <span className="blank">—</span> : String(v)}</span>
          ),
        );
    }
  }

  switch (col) {
    case 'bpNumber':
      return (
        <td className="sticky-col bp-col">
          <button type="button" className="bp-link mono" onClick={() => openProposal(p.id)} title="Open proposal">
            {p.bpNumber}
            {p.isRefresh && <IconRefresh size={13} className="inline-icon" aria-label="Refresh" />}
            <IconExternal size={13} className="open-ind" />
          </button>
        </td>
      );
    case 'assignee': {
      const e = L.empById.get(p.assigneeId);
      return td(
        editing ? (
          <Select variant="cell" autoOpen label="Assigned to" value={p.assigneeId} onChange={(v) => up({ assigneeId: v })} onClose={done} options={L.employees.filter((x) => x.active || x.id === p.assigneeId).map((x) => ({ value: x.id, label: x.displayName, color: x.color }))} />
        ) : (
          <span className="emp-name"><Avatar employee={e} size={22} />{e?.displayName ?? '—'}</span>
        ),
      );
    }
    case 'kickoff':
    case 'planningStart':
    case 'due':
    case 'completed': {
      const field = ({ kickoff: 'kickoffDate', planningStart: 'planningStartDate', due: 'dueDate', completed: 'completedDate' } as const)[col];
      const v = p[field];
      return td(
        editing ? (
          <input
            type="date"
            className="cell-input"
            autoFocus
            defaultValue={v ?? ''}
            onBlur={(ev) => {
              const nv = ev.target.value;
              if (col === 'completed' && !nv) return done();
              if ((nv || null) !== v) up({ [field]: isValidISO(nv) ? nv : null } as Partial<Proposal>);
              done();
            }}
            onKeyDown={(ev) => {
              if (ev.key === 'Enter') (ev.target as HTMLInputElement).blur();
              if (ev.key === 'Escape') done();
            }}
          />
        ) : (
          <span className={cx(col === 'due' && row.overdue && 'text-bad')}>{v ? fmtDate(v, true) : <span className="blank">—</span>}</span>
        ),
      );
    }
    case 'part':
      return td(
        editing ? (
          <input className="cell-input mono" autoFocus defaultValue={p.partNumber} onBlur={(ev) => { if (ev.target.value.trim() !== p.partNumber) up({ partNumber: ev.target.value.trim() }); done(); }} onKeyDown={(ev) => { if (ev.key === 'Enter') (ev.target as HTMLInputElement).blur(); if (ev.key === 'Escape') done(); }} />
        ) : (
          <span className="mono">{p.partNumber || <span className="blank">—</span>}</span>
        ),
      );
    case 'lineItems':
    case 'commodity':
    case 'supplier':
    case 'obsolescence':
    case 'otherEng':
      return <ScoreCell p={p} criterion={L.config.criteria.find((c) => c.id === col)!} />;
    case 'rangeBoms':
      return td(
        editing ? (
          <input type="number" min={0} className="cell-input al-center" autoFocus defaultValue={p.complexity.rangeBoms ?? ''} onBlur={(ev) => { const raw = ev.target.value; const nv = raw === '' ? null : Math.max(0, Math.floor(Number(raw))); store.scoreProposal(p.id, { ...p.complexity, rangeBoms: Number.isFinite(nv as number) ? nv : null }); done(); }} onKeyDown={(ev) => { if (ev.key === 'Enter') (ev.target as HTMLInputElement).blur(); if (ev.key === 'Escape') done(); }} />
        ) : p.untracked?.includes('rangeBoms') && p.complexity.rangeBoms == null ? (
          <span className="na-pill" title="Range BOMs were not tracked for this record">N/A</span>
        ) : (
          <span>{p.complexity.rangeBoms ?? <span className="blank">—</span>}</span>
        ),
      );
    case 'weighted':
      return <WeightedCell row={row} />;
    case 'tier':
      return <td><TierBadge na={row.complexity.notTracked} tier={row.complexity.tier} tiers={L.config.tiers} showLabel incomplete /></td>;
    case 'notes':
      return <NotesCell p={p} />;
    case 'tags':
      return (
        <td className="tags-cell">
          {p.tagIds.map((t) => L.tagById.get(t)).filter(Boolean).map((t) => <TagChip key={t!.id} tag={t!} />)}
        </td>
      );
    case 'refresh':
      return (
        <td className="al-center">
          <Checkbox checked={p.isRefresh} onChange={(v) => up({ isRefresh: v })} label={`${p.bpNumber} is a refresh`} />
        </td>
      );
    case 'status':
      return <td><span className={cx('status-pill sm', p.status === 'completed' ? 'is-done' : row.overdue ? 'is-overdue' : 'is-active')}>{p.status === 'completed' ? 'Completed' : row.overdue ? 'Overdue' : 'Active'}</span></td>;
    case 'otdRaw':
    case 'otdAdj': {
      const v = col === 'otdRaw' ? row.onTimeRaw : row.onTimeAdjusted;
      return <td>{v == null ? <span className="blank">—</span> : <span className={cx('outcome', v ? 'good' : 'bad')}>{v ? (col === 'otdAdj' && row.viaException ? 'On time (exc.)' : 'On time') : 'Late'}</span>}</td>;
    }
    case 'exception':
      return <td>{p.deliveryException?.reason ?? <span className="blank">—</span>}</td>;
    case 'firstPass':
      return (
        <td>
          <Select
            variant="cell"
            label="First-pass accuracy"
            value={p.untracked?.includes('firstPass') ? 'na' : p.firstPass.status}
            onChange={(v) => (v === 'na' ? store.setTracked(p.id, 'firstPass', false) : store.setFirstPass(p.id, v === 'accurate' ? { status: 'accurate' } : { status: 'corrections' }))}
            options={[{ value: 'accurate', label: 'Accurate' }, { value: 'corrections', label: 'Corrections' }, { value: 'na', label: 'N/A', hint: 'Not tracked' }]}
          />
        </td>
      );
    case 'leadTime':
      return <td className="al-right">{row.leadTime ?? <span className="blank" title={row.leadTimeIssue === 'missingBaseline' ? 'Missing baseline date' : undefined}>—</span>}</td>;
    case 'original':
      return <OriginalCell id={p.originalId} />;
    default:
      return <td />;
  }
}

/** Reads the original itself, so a renamed or reopened original updates here too. */
function OriginalCell({ id }: { id: string | null | undefined }) {
  const o = useData((d) => (id ? d.proposals.find((x) => x.id === id) : undefined));
  return <td>{o ? <button type="button" className="link-btn" onClick={() => openProposal(o.id)}>{o.bpNumber} · {fmtDate(o.completedDate)}</button> : <span className="blank">—</span>}</td>;
}

function ScoreCell({ p, criterion }: { p: Proposal; criterion: Criterion }) {
  const pop = usePopover();
  const score = effectiveScore(criterion, p.complexity);
  const derived = (criterion.id === 'lineItems' && p.complexity.lineItemCount != null) || (criterion.id === 'commodity' && p.complexity.commodityGroupCount != null);
  const count = criterion.id === 'lineItems' ? p.complexity.lineItemCount : criterion.id === 'commodity' ? p.complexity.commodityGroupCount : undefined;
  const set = (s: Score | null) => {
    const c = structuredClone(p.complexity);
    c.scores[criterion.id] = s;
    if (criterion.id === 'lineItems') c.lineItemCount = null;
    if (criterion.id === 'commodity') c.commodityGroupCount = null;
    store.scoreProposal(p.id, c);
    pop.close();
  };
  const setCount = (raw: string) => {
    const v = raw === '' ? null : Math.max(0, Math.floor(Number(raw)));
    // Leaving the box without changing it must not rescore anything.
    if (v === (count ?? null) || Number.isNaN(v)) return;
    const c = structuredClone(p.complexity);
    if (criterion.id === 'lineItems') c.lineItemCount = v;
    else c.commodityGroupCount = v;
    const s = scoreFromCount(criterion, v);
    if (s) c.scores[criterion.id] = s;
    store.scoreProposal(p.id, c);
  };
  const na = !!p.untracked?.includes('complexity');
  return (
    <td className="al-center is-editable score-cell">
      {na ? (
        <button type="button" className="na-btn" onClick={pop.toggle} aria-label={`${criterion.name}: not tracked`} title="Complexity was not tracked for this record. Click to score it.">
          <span className="na-pill">N/A</span>
        </button>
      ) : (
        <button type="button" className={cx('score-chip', score == null && 'is-empty')} onClick={pop.toggle} aria-label={`${criterion.name}: ${score ?? 'not scored'}`} title={score ? `${criterion.definitions[score - 1]}${derived ? ` (from ${count} ${criterion.countLabel?.toLowerCase()})` : ''}` : 'Not scored'}>
          {score ?? '—'}
        </button>
      )}
      <Popover anchor={pop.anchor} open={pop.open} onClose={pop.close} width={360}>
        <div className="score-menu">
          <div className="score-menu-head">
            <b>{criterion.name}</b>
            <span className="muted">Weight {criterion.weight}%</span>
          </div>
          {count !== undefined && (
            <label className="count-field">
              <span>{criterion.countLabel} (sets the score)</span>
              <input type="number" min={0} defaultValue={count ?? ''} onBlur={(e) => setCount(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
            </label>
          )}
          {([1, 2, 3, 4, 5] as Score[]).map((s) => (
            <button key={s} type="button" className={cx('score-opt', score === s && 'is-on')} onClick={() => set(s)}>
              <span className="score-num">{s}</span>
              <span className="score-def">
                {criterion.definitions[s - 1]}
                {criterion.provisional?.includes(s) && <em className="prov"> Provisional</em>}
              </span>
            </button>
          ))}
          <button type="button" className="score-opt clear" onClick={() => set(null)}>
            <span className="score-num">—</span>
            <span className="score-def">Clear (not yet scored)</span>
          </button>
          {!na && (
            <button type="button" className="score-opt clear" onClick={() => { store.setTracked(p.id, 'complexity', false); pop.close(); }}>
              <span className="score-num na">N/A</span>
              <span className="score-def">Not tracked for this record (left out of complexity analytics)</span>
            </button>
          )}
        </div>
      </Popover>
    </td>
  );
}

function WeightedCell({ row }: { row: Row }) {
  const L = useLookups();
  const versions = useData((d) => d.scoringVersions);
  const pop = usePopover();
  const p = row.p;
  const cfg = row.complexity.basis === 'snapshot' ? versions.find((v) => v.version === row.complexity.configVersion) ?? L.config : L.config;
  const frozen = row.complexity.basis === 'snapshot' ? p.complexitySnapshot : null;
  const result = useMemo(() => {
    if (!pop.open) return null;
    const cat = L.catById.get(p.category);
    return frozen ? snapshotResult(frozen, cfg, cat) : computeComplexity(p.complexity, cfg, cat);
  }, [pop.open, frozen, p.complexity, cfg, L.catById, p.category]);
  if (row.complexity.notTracked) return <td className="al-right"><span className="na-pill" title="Complexity was not tracked for this record">N/A</span></td>;
  return (
    <td className="al-right">
      <button type="button" className="weighted-btn" onClick={pop.toggle} aria-label="Show calculation breakdown">
        {row.complexity.final == null ? <span className="blank">—</span> : row.complexity.final.toFixed(2)}
      </button>
      <Popover anchor={pop.anchor} open={pop.open} onClose={pop.close} width={420} align="end">
        {result && (
          <div className="breakdown">
            <ComplexityResultBar result={result} config={cfg} />
            <table className="breakdown-table">
              <thead>
                <tr><th>Criterion</th><th className="num">Score</th><th className="num">Weight</th><th className="num">Points</th></tr>
              </thead>
              <tbody>
                {result.breakdown.map((b) => (
                  <tr key={b.criterion.id}>
                    <td>{b.criterion.short}</td>
                    <td className="num">{b.score ?? '—'}</td>
                    <td className="num">{b.criterion.weight}</td>
                    <td className="num">{b.contribution == null ? '—' : b.contribution.toFixed(2)}</td>
                  </tr>
                ))}
                <tr className="sum"><td colSpan={3}>Base</td><td className="num">{result.base?.toFixed(2) ?? '—'}</td></tr>
                <tr><td colSpan={3}>Range BOMs ({p.complexity.rangeBoms ?? 0}){!result.adjustmentApplies && ' — not applied'}</td><td className="num">+{result.adjustment}</td></tr>
                <tr className="sum"><td colSpan={3}>Final (cap {cfg.maxScore})</td><td className="num">{result.final?.toFixed(2) ?? '—'}</td></tr>
              </tbody>
            </table>
            <div className="muted small">
              Normalized score = (score − 1) ÷ 4 × weight · {row.complexity.basis === 'snapshot' ? `Frozen at completion under scoring v${row.complexity.configVersion}` : `Live under scoring v${L.config.version}`}
            </div>
          </div>
        )}
      </Popover>
    </td>
  );
}

function NotesCell({ p }: { p: Proposal }) {
  const pop = usePopover();
  const [text, setText] = useState('');
  const latest = [...p.notes].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at.localeCompare(a.at))[0];
  return (
    <td className="notes-cell is-editable">
      <button type="button" className="note-cell-btn" onClick={pop.toggle}>
        {latest ? <span className="note-text">{latest.text}</span> : <span className="blank">Add note</span>}
        {p.notes.length > 1 && <span className="note-count">{p.notes.length}</span>}
      </button>
      <Popover anchor={pop.anchor} open={pop.open} onClose={pop.close} width={380} align="end">
        <div className="notes-pop">
          <div className="notes-pop-list">
            {[...p.notes].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 4).map((n) => (
              <div key={n.id} className="note-mini">
                <div className="note-meta"><b>{n.author}</b> · {fmtDate(n.at.slice(0, 10), true)}</div>
                <p>{n.text}</p>
              </div>
            ))}
            {!p.notes.length && <p className="muted">No notes yet.</p>}
          </div>
          <textarea className="input" rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a note…" autoFocus onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim()) { store.addNote(p.id, text); setText(''); } }} />
          <div className="row-between">
            <button type="button" className="link-btn" onClick={() => { pop.close(); openProposal(p.id); }}>Open full history</button>
            <Button size="sm" variant="primary" disabled={!text.trim()} onClick={() => { store.addNote(p.id, text); setText(''); }}>Add note</Button>
          </div>
        </div>
      </Popover>
    </td>
  );
}

