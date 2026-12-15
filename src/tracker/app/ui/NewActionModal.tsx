import { defaultOwner, possibleOwners } from '../../bridge/workbench';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { addBusinessDays, fmtDate, isValidISO, todayISO } from '../domain/dates';
import { emptyComplexity } from '../domain/scoring';
import type { CategoryId, ChecklistItem, ComplexityInputs } from '../domain/types';
import { useLookups } from '../state/hooks';
import { store, uid, useData } from '../state/store';
import { openProposal, setUI, toast } from '../state/ui';
import { ComplexityScorer } from './ComplexityScorer';
import { IconChevronDown } from './icons';
import { Avatar, Button, Field, Modal, Segmented, cx } from './primitives';
import { TagPicker } from './TagPicker';
import { TAG_SWATCH } from './uiConstants';
import { ChecklistEditor, CollaboratorPicker } from './WorkItemParts';

export type NewActionKind = 'proposal' | 'misc';
export interface NewActionPreset {
  assigneeId?: string;
  category?: CategoryId;
  kind?: NewActionKind;
}

/** “New action”: a proposal, or a miscellaneous action item (supplier onboarding, building a tool…). */
export function NewActionModal({ open, preset, onClose }: { open: boolean; preset: NewActionPreset; onClose: () => void }) {
  const [kind, setKind] = useState<NewActionKind>('proposal');
  useEffect(() => {
    if (open) setKind(preset.kind ?? 'proposal');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const kindSwitch = (
    <div className="action-kind">
      <Segmented
        label="Type of action"
        value={kind}
        onChange={setKind}
        options={[
          { value: 'proposal', label: 'New proposal' },
          { value: 'misc', label: 'Miscellaneous' },
        ]}
      />
    </div>
  );
  // One dialog for both kinds, so the slider glides between them; each form puts its own
  // buttons into the shared footer.
  const [footSlot, setFootSlot] = useState<HTMLElement | null>(null);
  return (
    <Modal open={open} onClose={onClose} title="New action" width={760} footer={<div ref={setFootSlot} className="foot-slot" />}>
      {kindSwitch}
      {kind === 'proposal' ? (
        <NewProposalModal open={open} preset={preset} onClose={onClose} header={null} footSlot={footSlot} />
      ) : (
        <NewTaskModal open={open} preset={preset} onClose={onClose} header={null} footSlot={footSlot} />
      )}
    </Modal>
  );
}

/** Miscellaneous action item: title, details, owner, collaborators, tags, optional dates, checklist. */
function NewTaskModal({ open, preset, onClose, header, footSlot }: { open: boolean; preset: NewActionPreset; onClose: () => void; header: React.ReactNode; footSlot: HTMLElement | null }) {
  const L = useLookups();
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [collaboratorIds, setCollaboratorIds] = useState<string[]>([]);
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [start, setStart] = useState(todayISO());
  const [due, setDue] = useState('');
  const [checklist, setChecklist] = useState<ChecklistItem[]>([]);
  const [note, setNote] = useState('');
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (!open) return;
    setTitle('');
    setDetails('');
    setAssigneeId(defaultOwner(preset.assigneeId) ?? L.activeEmployees[0]?.id ?? '');
    setCollaboratorIds([]);
    setTagIds([]);
    setStart(todayISO());
    setDue('');
    setChecklist([]);
    setNote('');
    setTouched(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const errors = {
    title: !title.trim() ? 'Give the action item a title.' : null,
    assignee: !assigneeId ? 'Choose an owner.' : null,
    due: due && start && due < start ? 'Due date is before the start date.' : null,
  };
  const valid = !errors.title && !errors.assignee && !errors.due;
  const submit = () => {
    setTouched(true);
    if (!valid) return;
    const id = store.createTask(
      {
        title,
        details,
        assigneeId,
        collaboratorIds,
        tagIds,
        startDate: isValidISO(start) ? start : null,
        dueDate: isValidISO(due) ? due : null,
        checklist,
      },
      note,
    );
    onClose();
    toast(`“${title.trim()}” added for ${L.empById.get(assigneeId)?.displayName}`, {
      tone: 'success',
      action: { label: 'Open', run: () => openProposal(id) },
    });
  };
  return (
    <>
      {footSlot &&
        createPortal(
          <>
            <span className="muted small foot-hint">Only a title and owner are required.</span>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" onClick={submit} disabled={touched && !valid}>
              Add action item
            </Button>
          </>,
          footSlot,
        )}
      <form
        className="stack-lg"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {header}
        <Field label="Title" required hint={touched && errors.title ? <span className="err">{errors.title}</span> : undefined}>
          <input
            className={cx('input', touched && errors.title && 'is-invalid')}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Onboard supplier, Build B&P Proposal Tracker"
            data-autofocus
          />
        </Field>
        <Field label="Details">
          <textarea className="input" rows={3} value={details} onChange={(e) => setDetails(e.target.value)} placeholder="What needs to happen? Links, contacts, context." />
        </Field>
        <Field label="Assigned to" required>
          <div className="emp-choice" role="radiogroup" aria-label="Assigned to">
            {L.activeEmployees.map((e) => (
              <button
                key={e.id}
                type="button"
                role="radio"
                aria-checked={assigneeId === e.id}
                className={cx('emp-option', assigneeId === e.id && 'is-on')}
                style={{ ['--emp' as string]: e.color }}
                onClick={() => {
                  setAssigneeId(e.id);
                  setCollaboratorIds((c) => c.filter((x) => x !== e.id));
                }}
              >
                <Avatar employee={e} size={26} />
                {e.displayName}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Collaborators" hint="Optional. Shows the item as shared with these teammates.">
          <CollaboratorPicker employees={L.employees} ownerId={assigneeId} value={collaboratorIds} onChange={setCollaboratorIds} />
        </Field>
        <div className="form-grid">
          <Field label="Start date">
            <input type="date" className="input" value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field label="Due date" hint={errors.due ? <span className="err">{errors.due}</span> : 'Optional'}>
            <input type="date" className={cx('input', errors.due && 'is-invalid')} value={due} onChange={(e) => setDue(e.target.value)} />
          </Field>
        </div>
        <Field label="Tags">
          <TagPicker tags={L.tags.filter((t) => t.system !== 'refresh')} value={tagIds} onChange={setTagIds} onCreate={(name) => store.addTag(name, TAG_SWATCH)} />
        </Field>
        <Field label="Checklist">
          <ChecklistEditor
            items={checklist}
            onAdd={(text) => setChecklist((c) => [...c, { id: uid('ck'), text: text.trim(), done: false }])}
            onToggle={(id) => setChecklist((c) => c.map((x) => (x.id === id ? { ...x, done: !x.done } : x)))}
            onEdit={(id, text) => setChecklist((c) => c.map((x) => (x.id === id ? { ...x, text: text.trim() } : x)))}
            onRemove={(id) => setChecklist((c) => c.filter((x) => x.id !== id))}
          />
        </Field>
        <Field label="First note">
          <textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />
        </Field>
        <button type="submit" hidden />
      </form>
    </>
  );
}

/** Create a proposal. Only B&P, category and owner are required; everything else can follow later. */
function NewProposalModal({ open, preset, onClose, header, footSlot }: { open: boolean; preset: NewActionPreset; onClose: () => void; header: React.ReactNode; footSlot: HTMLElement | null }) {
  const L = useLookups();
  const proposals = useData((d) => d.proposals);
  const holidays = useData((d) => d.settings.holidays);
  const [bpNumber, setBnp] = useState('');
  const [category, setCategory] = useState<CategoryId>('');
  const [assigneeId, setAssigneeId] = useState('');
  const [kickoff, setKickoff] = useState(todayISO());
  const [planning, setPlanning] = useState<string>('');
  const [due, setDue] = useState('');
  const [part, setPart] = useState('');
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [collaboratorIds, setCollaboratorIds] = useState<string[]>([]);
  const [checklist, setChecklist] = useState<ChecklistItem[]>([]);
  const [note, setNote] = useState('');
  const [showScore, setShowScore] = useState(false);
  const [complexity, setComplexity] = useState<ComplexityInputs>(emptyComplexity());
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!open) return;
    setBnp('');
    setCategory(preset.category ?? L.activeCategories[0]?.id ?? '');
    setAssigneeId(defaultOwner(preset.assigneeId) ?? L.activeEmployees[0]?.id ?? '');
    setKickoff(todayISO());
    setPlanning('');
    setDue(addBusinessDays(todayISO(), 10, holidays));
    setPart('');
    setTagIds([]);
    setCollaboratorIds([]);
    setChecklist([]);
    setNote('');
    setShowScore(false);
    setComplexity(emptyComplexity());
    setTouched(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const cat = L.catById.get(category);
  const existing = bpNumber.trim() ? proposals.filter((p) => p.bpNumber.toLowerCase() === bpNumber.trim().toLowerCase()) : [];
  const errors = {
    bpNumber: !bpNumber.trim() ? 'B&P number is required.' : null,
    // Someone may have removed or archived the type while this was open.
    category: !cat || (cat.archived && cat.id !== preset.category) ? 'Choose a proposal type.' : null,
    assignee: !assigneeId ? 'Choose an owner.' : null,
    due: due && kickoff && due < kickoff ? 'Due date is before kickoff.' : null,
  };
  const valid = !errors.bpNumber && !errors.category && !errors.assignee && !errors.due;

  const submit = () => {
    setTouched(true);
    if (!valid) return;
    const id = store.createProposal(
      {
        bpNumber,
        category,
        assigneeId,
        kickoffDate: isValidISO(kickoff) ? kickoff : null,
        planningStartDate: cat?.usesPlanningStart && isValidISO(planning) ? planning : null,
        dueDate: isValidISO(due) ? due : null,
        partNumber: part,
        tagIds: tagIds.filter((t) => t !== 'tag-refresh'),
        collaboratorIds,
        checklist,
        complexity,
      },
      note,
    );
    onClose();
    toast(`${bpNumber.trim()} created for ${L.empById.get(assigneeId)?.displayName}`, {
      tone: 'success',
      action: { label: 'Open', run: () => openProposal(id) },
    });
  };

  return (
    <>
      {footSlot &&
        createPortal(
          <>
            <span className="muted small foot-hint">Only B&P number, category and owner are required.</span>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" onClick={submit} disabled={touched && !valid}>
              Create proposal
            </Button>
          </>,
          footSlot,
        )}
      <form
        className="stack-lg"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {header}
        <div className="form-grid">
          <Field label="B&P number" required hint={touched && errors.bpNumber ? <span className="err">{errors.bpNumber}</span> : undefined}>
            <input className={cx('input mono', touched && errors.bpNumber && 'is-invalid')} value={bpNumber} onChange={(e) => setBnp(e.target.value)} placeholder="B&P-26-0000" data-autofocus />
          </Field>
          <Field label="Part number">
            <input className="input mono" value={part} onChange={(e) => setPart(e.target.value)} placeholder="Optional" />
          </Field>
        </div>
        {existing.length > 0 && (
          <div className="inline-info">
            {existing[0].bpNumber} already exists ({existing[0].status === 'completed' ? `completed ${fmtDate(existing[0].completedDate, true)}` : 'in progress'}
            ). A refresh goes on the existing card instead of a new one.
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                onClose();
                if (existing[0].status === 'completed') setUI({ refreshFrom: existing[0].id });
                else openProposal(existing[0].id);
              }}
            >
              {existing[0].status === 'completed' ? 'Add refresh to it' : 'Open it'}
            </button>
          </div>
        )}
        <Field label="Proposal category" required hint={touched && errors.category ? <span className="err">{errors.category}</span> : undefined}>
          <div className="cat-choice" role="radiogroup" aria-label="Proposal category">
            {L.categories.filter((c) => !c.archived || c.id === preset.category).map((c) => (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={category === c.id}
                className={cx('cat-option', category === c.id && 'is-on')}
                style={{ ['--cat' as string]: c.color }}
                onClick={() => setCategory(c.id)}
              >
                <span className="cat-swatch" />
                {c.name}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Assigned to" required>
          <div className="emp-choice" role="radiogroup" aria-label="Assigned to">
            {possibleOwners(L.employees).map((e) => (
              <button
                key={e.id}
                type="button"
                role="radio"
                aria-checked={assigneeId === e.id}
                className={cx('emp-option', assigneeId === e.id && 'is-on')}
                style={{ ['--emp' as string]: e.color }}
                onClick={() => {
                  setAssigneeId(e.id);
                  setCollaboratorIds((c) => c.filter((x) => x !== e.id));
                }}
              >
                <Avatar employee={e} size={26} />
                {e.displayName}
              </button>
            ))}
          </div>
        </Field>
        <div className="form-grid form-grid-3">
          <Field label="Kickoff date">
            <input type="date" className="input" value={kickoff} onChange={(e) => setKickoff(e.target.value)} />
          </Field>
          {cat?.usesPlanningStart && (
            <Field label="Planning start date">
              <input type="date" className="input" value={planning} onChange={(e) => setPlanning(e.target.value)} />
            </Field>
          )}
          <Field label="Due date" hint={errors.due ? <span className="err">{errors.due}</span> : undefined}>
            <input type="date" className={cx('input', errors.due && 'is-invalid')} value={due} onChange={(e) => setDue(e.target.value)} />
          </Field>
        </div>
        <Field label="Collaborators" hint="Optional. Collaborators share credit for this proposal in analytics.">
          <CollaboratorPicker employees={L.employees} ownerId={assigneeId} value={collaboratorIds} onChange={setCollaboratorIds} />
        </Field>
        <Field label="Tags">
          <TagPicker tags={L.tags.filter((t) => t.system !== 'refresh')} value={tagIds} onChange={setTagIds} onCreate={(name) => store.addTag(name, TAG_SWATCH)} />
        </Field>
        <Field label="Checklist">
          <ChecklistEditor
            items={checklist}
            onAdd={(text) => setChecklist((c) => [...c, { id: uid('ck'), text: text.trim(), done: false }])}
            onToggle={(id) => setChecklist((c) => c.map((x) => (x.id === id ? { ...x, done: !x.done } : x)))}
            onEdit={(id, text) => setChecklist((c) => c.map((x) => (x.id === id ? { ...x, text: text.trim() } : x)))}
            onRemove={(id) => setChecklist((c) => c.filter((x) => x.id !== id))}
          />
        </Field>
        <Field label="First note">
          <textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional — e.g. BOM received, RFQs going out today." />
        </Field>
        <div className="collapsible">
          <button type="button" className="collapse-head" aria-expanded={showScore} onClick={() => setShowScore((s) => !s)}>
            <IconChevronDown size={18} className={cx('chev', showScore && 'is-open')} />
            Complexity scoring <span className="muted">— optional now, can be completed later</span>
          </button>
          {showScore && (
            <div className="collapse-body">
              <ComplexityScorer inputs={complexity} onChange={setComplexity} config={L.config} category={cat} />
            </div>
          )}
        </div>
        <button type="submit" hidden />
      </form>
    </>
  );
}

/**
 * Add a refresh to an existing (completed) proposal. The same card comes back to the board with
 * the new request and due dates; the finished round is kept for analytics.
 */
export function AddRefreshModal({ proposalId, onClose }: { proposalId: string | null; onClose: () => void }) {
  const L = useLookups();
  const holidays = useData((d) => d.settings.holidays);
  const p = useData((d) => (proposalId ? d.proposals.find((x) => x.id === proposalId) : undefined));
  const [requested, setRequested] = useState(todayISO());
  const [due, setDue] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [part, setPart] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!p) return;
    setRequested(todayISO());
    setDue(addBusinessDays(todayISO(), 7, holidays));
    setAssigneeId(L.empById.get(p.assigneeId)?.active ? p.assigneeId : (L.activeEmployees[0]?.id ?? ''));
    setPart(p.partNumber);
    setNote('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proposalId]);
  if (!p)
    return (
      <Modal open={false} onClose={onClose} title="">
        {null}
      </Modal>
    );
  const dueErr = !isValidISO(due) ? 'Enter the new due date.' : isValidISO(requested) && due < requested ? 'Due date is before the request date.' : null;
  const reqErr = !isValidISO(requested)
    ? 'Enter the date the refresh was requested.'
    : p.completedDate && requested < p.completedDate
      ? `The last round was completed ${fmtDate(p.completedDate, true)}.`
      : null;
  const valid = !dueErr && !reqErr && !!assigneeId;
  const n = (p.rounds?.length ?? 0) + 1;
  const submit = () => {
    if (!valid) return;
    const added = store.addRefresh(p.id, {
      requestedDate: requested,
      dueDate: due,
      assigneeId,
      partNumber: part,
      note,
    });
    onClose();
    if (!added) {
      toast(`${p.bpNumber} was just reopened by someone else, so no refresh was added.`, { tone: 'error' });
      return;
    }
    toast(`Refresh added to ${p.bpNumber}. It's back on ${L.empById.get(assigneeId)?.displayName}'s board.`, {
      tone: 'success',
      action: { label: 'Undo', run: store.undoLatest() },
    });
  };
  return (
    <Modal
      open={!!proposalId}
      onClose={onClose}
      title={`Add refresh${n > 1 ? ` #${n}` : ''} to ${p.bpNumber}`}
      width={600}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={!valid}>
            Add refresh
          </Button>
        </>
      }
    >
      <form
        className="stack-lg"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <p className="muted">
          This card goes back to the board as active with the new dates. The round completed {fmtDate(p.completedDate, true)} is kept, so its on-time, accuracy and complexity results still count.
        </p>
        <div className="form-grid">
          <Field label="Refresh requested" required hint={reqErr ? <span className="err">{reqErr}</span> : 'The date this request came in'}>
            <input type="date" className={cx('input', reqErr && 'is-invalid')} value={requested} onChange={(e) => setRequested(e.target.value)} data-autofocus />
          </Field>
          <Field label="New due date" required hint={dueErr ? <span className="err">{dueErr}</span> : undefined}>
            <input type="date" className={cx('input', dueErr && 'is-invalid')} value={due} onChange={(e) => setDue(e.target.value)} />
          </Field>
        </div>
        <Field
          label="Part number"
          hint={
            part.trim() !== p.partNumber ? (
              <span className="warn-text">Changes from {p.partNumber || 'none'}. This is logged in the activity.</span>
            ) : (
              'Change it if the refresh is for a different part number'
            )
          }
        >
          <input className="input mono" value={part} onChange={(e) => setPart(e.target.value)} placeholder="Part number" />
        </Field>
        <Field label="Assigned to">
          <div className="emp-choice">
            {L.activeEmployees.map((e) => (
              <button
                key={e.id}
                type="button"
                className={cx('emp-option', assigneeId === e.id && 'is-on')}
                style={{ ['--emp' as string]: e.color }}
                onClick={() => setAssigneeId(e.id)}
                aria-pressed={assigneeId === e.id}
              >
                <Avatar employee={e} size={26} />
                {e.displayName}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Note">
          <textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional, e.g. Customer asked for refreshed pricing; quotes expired." />
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
