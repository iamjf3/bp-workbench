import { useState } from 'react';
import { isStandardLayout, LTA_TRACKER } from '../../domain/columns';
import type { CustomColumn } from '../../domain/types';
import { useLookups } from '../../state/hooks';
import { store, useData } from '../../state/store';
import { navigate, toast, useUI } from '../../state/ui';
import { CustomColumnModal, removeColumn, typeLabel } from '../../ui/CustomColumns';
import { IconCopy, IconEdit, IconPlus, IconTrash } from '../../ui/icons';
import { Button, IconButton, cx } from '../../ui/primitives';
import { ColumnList, resetLayout, useTrackerColumns } from '../../ui/trackerColumns';

const LTA_TAB = { id: LTA_TRACKER, name: 'Price Agreements', color: '#1F3F66' };

/** Every tracker's columns: names, order, visibility and custom columns. */
export function TrackerColumnsSection() {
  const L = useLookups();
  const wanted = useUI((s) => s.route.query.get('tracker'));
  const trackers = [...L.categories.filter((c) => !c.archived || c.id === wanted), LTA_TAB];
  const tracker = trackers.find((t) => t.id === wanted) ?? trackers[0];
  const { layout } = useTrackerColumns(tracker.id);
  const custom = useData((d) => d.settings.customColumns);
  const unplaced = custom.filter((c) => c.categories.length > 0 && !c.categories.some((id) => id === LTA_TRACKER || L.catById.has(id)));
  const [modal, setModal] = useState<{ column: CustomColumn | null } | null>(null);
  const others = L.activeCategories.filter((c) => c.id !== tracker.id);

  const copyToOthers = () => {
    const before = others.map((c) => ({ id: c.id, layout: store.columnLayout(c.id) }));
    others.forEach((c) => store.setColumnLayout(c.id, structuredClone(layout)));
    toast(`All proposal trackers now match ${tracker.name}`, { tone: 'success', action: { label: 'Undo', run: () => before.forEach((b) => store.revertColumnLayout(b.id, b.layout, layout)) } });
  };

  return (
    <section className="config-section">
      <h2>Tracker columns</h2>
      <p className="muted">Rename, reorder, hide or add columns on any tracker. Changes show for everyone. You can also do this from a column heading on the tracker itself.</p>
      <div className="tracker-pick" role="group" aria-label="Tracker">
        {trackers.map((t) => (
          <button key={t.id} type="button" className={cx('emp-option', t.id === tracker.id && 'is-on')} aria-pressed={t.id === tracker.id} style={{ ['--emp' as string]: t.color }} onClick={() => navigate('config', { section: 'columns', tracker: t.id })}>
            <span className="opt-swatch" style={{ background: t.color }} />
            {t.name}
          </button>
        ))}
      </div>
      <div className="panel col-panel">
        <ColumnList key={tracker.id} tracker={tracker.id} onEdit={(column) => setModal({ column })} />
        <div className="col-panel-foot">
          <Button variant="primary" size="sm" icon={<IconPlus size={15} />} onClick={() => setModal({ column: null })}>
            Add column
          </Button>
          {tracker.id !== LTA_TRACKER && others.length > 0 && (
            <Button size="sm" icon={<IconCopy size={15} />} onClick={copyToOthers}>
              Use on all proposal types
            </Button>
          )}
          <Button size="sm" variant="ghost" disabled={isStandardLayout(layout)} onClick={() => resetLayout(tracker.id, tracker.name)}>
            Reset to standard
          </Button>
        </div>
      </div>
      {unplaced.length > 0 && (
        <div className="panel col-panel">
          <h3>Not on any tracker</h3>
          {unplaced.map((c) => (
            <div key={c.id} className="row-between">
              <span>
                <b>{c.name}</b> <span className="opt-type">{typeLabel(c.type)}</span>
              </span>
              <span>
                <IconButton className="icon-btn-sm" label={`Edit ${c.name}`} onClick={() => setModal({ column: c })}>
                  <IconEdit size={15} />
                </IconButton>
                <IconButton className="icon-btn-sm" label={`Remove ${c.name}`} onClick={() => removeColumn(c)}>
                  <IconTrash size={15} />
                </IconButton>
              </span>
            </div>
          ))}
        </div>
      )}
      <CustomColumnModal open={!!modal} column={modal?.column} tracker={tracker.id} onClose={() => setModal(null)} />
    </section>
  );
}
