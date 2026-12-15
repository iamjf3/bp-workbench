import { useState } from 'react';
import type { Tag } from '../domain/types';
import { IconCheck, IconPlus, IconSearch } from './icons';
import { Popover, TagChip, cx, usePopover } from './primitives';

/** Searchable multi-select tag picker. Shows selected tags as chips with remove buttons. */
export function TagPicker({ tags, value, onChange, onCreate }: { tags: Tag[]; value: string[]; onChange: (ids: string[]) => void; onCreate?: (name: string) => string }) {
  const pop = usePopover();
  const [q, setQ] = useState('');
  const available = tags.filter((t) => !t.archived || value.includes(t.id));
  const shown = available.filter((t) => t.name.toLowerCase().includes(q.trim().toLowerCase()));
  const exact = available.some((t) => t.name.toLowerCase() === q.trim().toLowerCase());
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const selected = value.map((id) => tags.find((t) => t.id === id)).filter((t): t is Tag => !!t);
  return (
    <div className="tag-picker">
      <div className="tag-list">
        {selected.map((t) => (
          <TagChip key={t.id} tag={t} onRemove={() => toggle(t.id)} />
        ))}
        <button type="button" className="add-tag" onClick={pop.toggle} aria-haspopup="listbox" aria-expanded={pop.open}>
          <IconPlus size={14} /> {selected.length ? 'Tag' : 'Add tags'}
        </button>
      </div>
      <Popover anchor={pop.anchor} open={pop.open} onClose={() => { pop.close(); setQ(''); }} width={280}>
        <div className="pop-search">
          <IconSearch size={16} />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search tags"
            aria-label="Search tags"
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (shown[0]) toggle(shown[0].id);
                else if (onCreate && q.trim()) {
                  const id = onCreate(q.trim());
                  onChange([...value, id]);
                  setQ('');
                }
              }
            }}
          />
        </div>
        <div className="option-list" role="listbox" aria-multiselectable="true">
          {shown.map((t) => {
            const on = value.includes(t.id);
            return (
              <button type="button" key={t.id} role="option" aria-selected={on} className={cx('option', on && 'is-on')} onClick={() => toggle(t.id)}>
                <span className="check-box">{on && <IconCheck size={13} />}</span>
                <span className="opt-swatch" style={{ background: t.color }} />
                <span className="opt-label">{t.name}</span>
                {t.system === 'refresh' && <span className="opt-hint">Syncs refresh</span>}
              </button>
            );
          })}
          {onCreate && q.trim() && !exact && (
            <button
              type="button"
              className="option"
              onClick={() => {
                const id = onCreate(q.trim());
                onChange([...value, id]);
                setQ('');
              }}
            >
              <IconPlus size={14} />
              <span className="opt-label">Create “{q.trim()}”</span>
            </button>
          )}
          {!shown.length && !onCreate && <div className="option-empty">No matching tags</div>}
        </div>
      </Popover>
    </div>
  );
}
