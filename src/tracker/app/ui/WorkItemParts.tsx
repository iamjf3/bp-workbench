import { useState } from 'react';
import type { ChecklistItem, Employee } from '../domain/types';
import { IconPlus, IconTrash } from './icons';
import { Avatar, cx } from './primitives';

/** Pick teammates who share credit. The owner is never offered as a collaborator. */
export function CollaboratorPicker({
  employees,
  ownerId,
  value,
  onChange,
}: {
  employees: Employee[];
  ownerId: string;
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const options = employees.filter((e) => e.id !== ownerId && (e.active || value.includes(e.id)));
  if (!options.length) return <span className="muted small">No other teammates yet.</span>;
  return (
    <div className="emp-choice collab-choice" role="group" aria-label="Collaborators">
      {options.map((e) => {
        const on = value.includes(e.id);
        return (
          <button
            key={e.id}
            type="button"
            aria-pressed={on}
            className={cx('emp-option', on && 'is-on')}
            style={{ ['--emp' as string]: e.color }}
            onClick={() => onChange(on ? value.filter((x) => x !== e.id) : [...value, e.id])}
          >
            <Avatar employee={e} size={24} />
            {e.displayName}
          </button>
        );
      })}
    </div>
  );
}

/** Stacked avatars for the owner's collaborators (cards, rows). */
export function CollaboratorStack({ employees, size = 20 }: { employees: (Employee | undefined)[]; size?: number }) {
  const list = employees.filter(Boolean) as Employee[];
  if (!list.length) return null;
  return (
    <span className="collab-stack" data-tip={`Shared with ${list.map((e) => e.displayName).join(', ')}`} aria-label={`Shared with ${list.map((e) => e.displayName).join(', ')}`}>
      {list.map((e) => (
        <Avatar key={e.id} employee={e} size={size} ring />
      ))}
    </span>
  );
}

/** Checklist editor. Works with local state (new items) or store actions (saved items). */
export function ChecklistEditor({
  items,
  onAdd,
  onToggle,
  onEdit,
  onRemove,
}: {
  items: ChecklistItem[];
  onAdd: (text: string) => void;
  onToggle: (id: string) => void;
  onEdit: (id: string, text: string) => void;
  onRemove: (id: string) => void;
}) {
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const done = items.filter((i) => i.done).length;
  const add = () => {
    if (!text.trim()) return;
    onAdd(text);
    setText('');
  };
  return (
    <div className="checklist">
      {items.length > 0 && (
        <div className="checklist-progress" aria-label={`${done} of ${items.length} done`}>
          <span className="checklist-bar">
            <span style={{ width: `${(done / items.length) * 100}%` }} />
          </span>
          <span className="muted small">
            {done}/{items.length}
          </span>
        </div>
      )}
      <ul className="checklist-items">
        {items.map((i) => (
          <li key={i.id} className={cx('checklist-item', i.done && 'is-done')}>
            <input type="checkbox" className="cb" checked={i.done} onChange={() => onToggle(i.id)} aria-label={`${i.done ? 'Uncheck' : 'Check'} ${i.text}`} />
            {editing === i.id ? (
              <input
                className="input input-sm"
                autoFocus
                value={editText}
                aria-label="Edit checklist item"
                onChange={(e) => setEditText(e.target.value)}
                onBlur={() => {
                  if (editText.trim() && editText.trim() !== i.text) onEdit(i.id, editText);
                  setEditing(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                  if (e.key === 'Escape') setEditing(null);
                }}
              />
            ) : (
              <button type="button" className="checklist-text" onClick={() => { setEditing(i.id); setEditText(i.text); }}>
                {i.text}
              </button>
            )}
            <button type="button" className="icon-btn icon-btn-sm checklist-remove" onClick={() => onRemove(i.id)} aria-label={`Remove ${i.text}`}>
              <IconTrash size={14} />
            </button>
          </li>
        ))}
      </ul>
      <div className="checklist-add">
        <IconPlus size={15} />
        <input
          className="checklist-input"
          value={text}
          placeholder="Add an item"
          aria-label="Add checklist item"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
          onBlur={add}
        />
      </div>
    </div>
  );
}
