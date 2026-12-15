import { useMemo, useState } from 'react';
import { fmtDate } from '../domain/dates';
import { useLookups } from '../state/hooks';
import { useRows } from '../state/store';
import { openProposal, type RecordsView } from '../state/ui';
import { IconRefresh, IconX } from './icons';
import { CategoryChip, Drawer, EmployeeName, IconButton, Select, TierBadge, cx } from './primitives';

/** Drill-down list behind any chart segment, KPI or table cell, so analytics reconcile to records. */
export function RecordsDrawer({ view, onClose }: { view: RecordsView | null; onClose: () => void }) {
  const rows = useRows();
  const L = useLookups();
  const [sort, setSort] = useState<'date' | 'bpNumber'>('date');
  const list = useMemo(() => {
    if (!view) return [];
    const ids = new Set(view.ids);
    const r = rows.filter((x) => ids.has(x.key));
    return r.sort((a, b) =>
      sort === 'bpNumber' ? a.p.bpNumber.localeCompare(b.p.bpNumber) : (b.p.completedDate ?? b.p.dueDate ?? '').localeCompare(a.p.completedDate ?? a.p.dueDate ?? ''),
    );
  }, [view, rows, sort]);
  return (
    <Drawer open={!!view} onClose={onClose} label={view?.title ?? 'Records'} width={760}>
      {view && (
        <div className="drawer-inner">
          <header className="drawer-head">
            <div className="drawer-title-row">
              <div>
                <h2>{view.title}</h2>
                <div className="muted">
                  {list.length} record{list.length === 1 ? '' : 's'}
                  {view.subtitle ? ` · ${view.subtitle}` : ''}
                </div>
              </div>
              <div className="drawer-actions">
                <Select size="sm" label="Sort records" value={sort} onChange={setSort} options={[{ value: 'date', label: 'Newest first' }, { value: 'bpNumber', label: 'B&P number' }]} />
                <IconButton label="Close (Esc)" onClick={onClose}>
                  <IconX />
                </IconButton>
              </div>
            </div>
          </header>
          <div className="drawer-content">
            <div className="table-scroll">
            <table className="records-table">
              <thead>
                <tr>
                  <th>B&P</th>
                  <th>Category</th>
                  <th>Owner</th>
                  <th>Due</th>
                  <th>Completed</th>
                  <th>Tier</th>
                  <th>On time</th>
                  <th className="num">Lead</th>
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.key} onClick={() => openProposal(r.p.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && openProposal(r.p.id)}>
                    <td className="mono strong">
                      {r.p.bpNumber}
                      {r.p.isRefresh && <IconRefresh size={13} className="inline-icon" aria-label="Refresh" />}
                    </td>
                    <td>
                      <CategoryChip category={L.catById.get(r.p.category)} compact />
                    </td>
                    <td>
                      <EmployeeName employee={L.empById.get(r.ownerId)} size={20} />
                    </td>
                    <td>{fmtDate(r.p.dueDate)}</td>
                    <td>{fmtDate(r.p.completedDate)}</td>
                    <td>
                      <TierBadge na={r.complexity.notTracked} tier={r.complexity.tier} tiers={L.config.tiers} incomplete />
                    </td>
                    <td>
                      {r.onTimeAdjusted == null ? (
                        <span className="muted">—</span>
                      ) : (
                        <span className={cx('outcome', r.onTimeAdjusted ? 'good' : 'bad')}>{r.onTimeAdjusted ? (r.viaException ? 'Exception' : 'On time') : 'Late'}</span>
                      )}
                    </td>
                    <td className="num">{r.leadTime ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            {!list.length && <p className="muted">No records.</p>}
          </div>
        </div>
      )}
    </Drawer>
  );
}
