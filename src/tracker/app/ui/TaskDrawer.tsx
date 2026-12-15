import { useEffect, useState } from 'react';
import { fmtDate } from '../domain/dates';
import type { ActionTask } from '../domain/types';
import { useLookups } from '../state/hooks';
import { store, useData } from '../state/store';
import { closeProposal } from '../state/ui';
import { toggleComplete, undoable } from './actions';
import { IconCheck, IconTrash, IconX } from './icons';
import { Button, Drawer, Field, IconButton, Select, cx } from './primitives';
import { ActivityTab, DateInput, NotesTab, StoreChecklist } from './ProposalDrawer';
import { TagPicker } from './TagPicker';
import { TAG_SWATCH } from './uiConstants';
import { CollaboratorPicker } from './WorkItemParts';

/** Drawer for a miscellaneous action item: details, checklist, notes and activity. */
export function TaskDrawer({ id }: { id: string | null }) {
  const task = useData((d) => (id ? d.tasks.find((t) => t.id === id) : undefined));
  const [shown, setShown] = useState<ActionTask | undefined>(task);
  useEffect(() => {
    if (task) setShown(task);
  }, [task]);
  const t = task ?? shown;
  return (
    <Drawer open={!!id && !!task} onClose={closeProposal} label={t ? t.title : 'Action item'} width={680}>
      {t && <TaskBody t={t} />}
    </Drawer>
  );
}

function TaskBody({ t }: { t: ActionTask }) {
  const L = useLookups();
  const up = (patch: Partial<ActionTask>) => store.updateTask(t.id, patch);
  const [title, setTitle] = useState(t.title);
  const [details, setDetails] = useState(t.details);
  useEffect(() => setTitle(t.title), [t.title]);
  useEffect(() => setDetails(t.details), [t.details]);
  const done = t.status === 'completed';
  return (
    <div className="drawer-inner">
      <header className="drawer-head">
        <div className="drawer-title-row">
          <div className="drawer-id">
            <input className="input task-title-input" value={title} aria-label="Title" onChange={(e) => setTitle(e.target.value)} onBlur={() => title.trim() && title.trim() !== t.title && up({ title: title.trim() })} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
            <div className="drawer-chips">
              <span className="mini-flag">Miscellaneous</span>
              <span className={cx('status-pill', done ? 'is-done' : 'is-active')}>{done ? `Completed ${fmtDate(t.completedDate, true)}` : t.dueDate ? `Due ${fmtDate(t.dueDate)}` : 'No due date'}</span>
            </div>
          </div>
          <div className="drawer-actions">
            <Button variant={done ? 'secondary' : 'primary'} icon={done ? undefined : <IconCheck size={16} />} onClick={() => toggleComplete(t.id)}>
              {done ? 'Reopen' : 'Complete'}
            </Button>
            <IconButton label="Delete action item" onClick={() => { closeProposal(); store.deleteTask(t.id); undoable(`“${t.title}” deleted`); }}>
              <IconTrash />
            </IconButton>
            <IconButton label="Close (Esc)" onClick={closeProposal}>
              <IconX />
            </IconButton>
          </div>
        </div>
      </header>
      <div className="drawer-content stack-lg">
        <Field label="Details">
          <textarea className="input" rows={3} value={details} onChange={(e) => setDetails(e.target.value)} onBlur={() => details !== t.details && up({ details })} placeholder="What needs to happen?" />
        </Field>
        <div className="form-grid">
          <Field label="Assigned to">
            <Select label="Assigned to" value={t.assigneeId} onChange={(v) => up({ assigneeId: v })} options={L.employees.filter((e) => e.active || e.id === t.assigneeId).map((e) => ({ value: e.id, label: e.displayName, color: e.color }))} />
          </Field>
          <Field label="Start date">
            <DateInput value={t.startDate} label="Start date" onChange={(v) => up({ startDate: v })} />
          </Field>
          <Field label="Due date" hint="Optional">
            <DateInput value={t.dueDate} label="Due date" onChange={(v) => up({ dueDate: v })} />
          </Field>
        </div>
        <Field label="Collaborators">
          <CollaboratorPicker employees={L.employees} ownerId={t.assigneeId} value={t.collaboratorIds} onChange={(collaboratorIds) => up({ collaboratorIds })} />
        </Field>
        <Field label="Tags">
          <TagPicker tags={L.tags.filter((x) => x.system !== 'refresh')} value={t.tagIds} onChange={(tagIds) => up({ tagIds })} onCreate={(name) => store.addTag(name, TAG_SWATCH)} />
        </Field>
        <section className="drawer-section">
          <h3>Checklist</h3>
          <StoreChecklist id={t.id} items={t.checklist} />
        </section>
        <section className="drawer-section">
          <h3>Notes</h3>
          <NotesTab p={t} />
        </section>
        <section className="drawer-section">
          <h3>Activity</h3>
          <ActivityTab p={t} />
        </section>
      </div>
    </div>
  );
}
