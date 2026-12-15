import { useMemo, useState } from 'react';
import { CATEGORY_SWATCHES } from '../../domain/defaults';
import { CRITERION_IDS, type Category } from '../../domain/types';
import { useLookups } from '../../state/hooks';
import { store, useData } from '../../state/store';
import { toast } from '../../state/ui';
import { IconArchive, IconColumns, IconPlus, IconTrash } from '../../ui/icons';
import { Button, CommitInput, Select, Toggle, cx } from '../../ui/primitives';
import { ColorButton, OrderButtons } from './parts';

/** Add, edit, reorder, archive and remove proposal types. */
export function ProposalTypesSection() {
  const L = useLookups();
  const proposals = useData((d) => d.proposals);
  const usage = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of proposals) m.set(p.category, (m.get(p.category) ?? 0) + 1);
    return m;
  }, [proposals]);
  const taken = (name: string, except?: string) => L.categories.some((c) => c.id !== except && c.name.toLowerCase() === name.trim().toLowerCase());
  const move = (id: string, dir: -1 | 1) => {
    const ids = L.categories.map((c) => c.id);
    const i = ids.indexOf(id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    store.reorderCategories(ids);
  };
  return (
    <section className="config-section">
      <h2>Proposal types</h2>
      <p className="muted">Each type gets its own tracker tab, color, columns and scoring rules, and appears in the board, imports and analytics.</p>
      <AddType taken={taken} />
      <div className="cat-config">
        {L.categories.map((c, i) => (
          <TypeCard
            key={c.id}
            c={c}
            used={usage.get(c.id) ?? 0}
            lastInUse={!c.archived && L.activeCategories.length === 1}
            order={<OrderButtons name={c.name} first={i === 0} last={i === L.categories.length - 1} onMove={(d) => move(c.id, d)} />}
            taken={taken}
          />
        ))}
      </div>
      <p className="muted small">Removing a criterion makes that type score out of fewer points. Completed proposals keep their frozen scores until recalculated.</p>
    </section>
  );
}

function AddType({ taken }: { taken: (name: string) => boolean }) {
  const L = useLookups();
  const free = CATEGORY_SWATCHES.find((s) => !L.categories.some((c) => c.color.toLowerCase() === s.toLowerCase())) ?? CATEGORY_SWATCHES[0];
  const [name, setName] = useState('');
  const [color, setColor] = useState<string | null>(null);
  const [copyFrom, setCopyFrom] = useState('');
  const add = () => {
    const n = name.trim();
    if (!n) return;
    if (taken(n)) return toast(`There is already a type called ${n}.`, { tone: 'error' });
    const id = store.addCategory({ name: n, color: color ?? free, copyFrom: copyFrom || undefined });
    setName('');
    setColor(null);
    toast(`${n} added`, { tone: 'success', action: { label: 'Undo', run: () => store.removeCategory(id) } });
  };
  return (
    <div className="add-row type-add">
      <ColorButton color={color ?? free} swatches={CATEGORY_SWATCHES} label="New proposal type" onChange={setColor} />
      <input className="input" value={name} maxLength={40} placeholder="New proposal type" aria-label="New proposal type name" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
      <Select
        className="type-copy"
        label="Start from"
        value={copyFrom}
        onChange={setCopyFrom}
        options={[{ value: '', label: 'Standard setup' }, ...L.categories.map((c) => ({ value: c.id, label: `Same setup as ${c.name}`, color: c.color }))]}
      />
      <Button variant="primary" icon={<IconPlus size={16} />} onClick={add} disabled={!name.trim()}>
        Add type
      </Button>
    </div>
  );
}

function TypeCard({ c, used, lastInUse, order, taken }: { c: Category; used: number; lastInUse: boolean; order: React.ReactNode; taken: (name: string, except?: string) => boolean }) {
  const L = useLookups();
  const goals = useData((d) => d.settings.goals).filter((g) => g.categoryIds.includes(c.id));
  const removable = used === 0 && goals.length === 0;
  const up = (patch: Partial<Category>) => store.updateCategory(c.id, patch);
  const rename = (name: string) => {
    if (taken(name, c.id)) {
      toast(`There is already a type called ${name}.`, { tone: 'error' });
      return false;
    }
    up({ name });
  };
  const archive = () => {
    if (store.archiveCategory(c.id, true)) toast(`${c.name} archived. Its proposals are kept.`, { action: { label: 'Undo', run: () => store.archiveCategory(c.id, false) } });
  };
  const remove = () => {
    const gone = store.removeCategory(c.id);
    if (gone) toast(`${c.name} removed`, { action: { label: 'Undo', run: () => store.restoreCategory(gone) } });
  };
  return (
    <div className={cx('cat-card', c.archived && 'is-archived')} style={{ ['--cat' as string]: c.color }}>
      <div className="cat-card-head">
        <ColorButton color={c.color} swatches={CATEGORY_SWATCHES} label={c.name} onChange={(color) => up({ color })} />
        <CommitInput value={c.name} label="Proposal type name" maxLength={40} onCommit={rename} />
        {order}
      </div>
      <div className="cat-card-body">
        <Toggle checked={c.rangeBomsApply} onChange={(v) => up({ rangeBomsApply: v })} label="Range BOMs field and adjustment apply" />
        <Toggle checked={c.usesPlanningStart} onChange={(v) => up({ usesPlanningStart: v, ...(!v && { leadTimeBaseline: 'kickoff' }) })} label="Planning Start Date field" />
        <label className="inline-field">
          <span>Lead time starts at</span>
          <Select
            size="sm"
            label="Lead time starts at"
            value={c.leadTimeBaseline}
            onChange={(v) => up({ leadTimeBaseline: v, ...(v === 'planningStart' && { usesPlanningStart: true }) })}
            options={[
              { value: 'kickoff', label: 'Kickoff date' },
              { value: 'planningStart', label: 'Planning start date' },
            ]}
          />
        </label>
        <div className="crit-checks">
          <span className="field-label">Scoring criteria</span>
          {L.config.criteria.map((cr) => (
            <label key={cr.id} className="check-line">
              <input
                type="checkbox"
                checked={c.criteria.includes(cr.id)}
                onChange={(e) => {
                  const next = e.target.checked ? [...c.criteria, cr.id] : c.criteria.filter((x) => x !== cr.id);
                  if (!next.length) return toast('At least one criterion is required', { tone: 'error' });
                  up({ criteria: CRITERION_IDS.filter((id) => next.includes(id)) });
                }}
              />
              {cr.short} <span className="muted">({cr.weight}%)</span>
            </label>
          ))}
        </div>
      </div>
      <div className="cat-card-foot">
        <span className="muted small">
          {c.archived && 'Archived · '}
          {used} proposal{used === 1 ? '' : 's'}
          {goals.length > 0 && ` · used in goals: ${goals.map((g) => g.name).join(', ')}`}
        </span>
        <span className="cat-card-actions">
          <a className="btn btn-ghost btn-sm" href={`#/config?section=columns&tracker=${c.id}`}>
            <IconColumns size={15} />
            <span>Columns</span>
          </a>
          {c.archived ? (
            <Button size="sm" variant="ghost" onClick={() => store.archiveCategory(c.id, false)}>
              Restore
            </Button>
          ) : !removable ? (
            <Button size="sm" variant="ghost" icon={<IconArchive size={15} />} disabled={lastInUse} onClick={archive}>
              Archive
            </Button>
          ) : null}
          {removable && (
            <Button size="sm" variant="ghost" icon={<IconTrash size={15} />} disabled={lastInUse} onClick={remove}>
              Remove
            </Button>
          )}
        </span>
      </div>
    </div>
  );
}
