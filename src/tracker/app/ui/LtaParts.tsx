import { useEffect, useMemo, useRef, useState } from 'react';
import { LTA_TRACKER } from '../domain/columns';
import { diffDays, fmtDate, todayISO } from '../domain/dates';
import { goalTarget } from '../domain/goals';
import { countsTowardGoal, fromEmployee, goalScale, isLink, LTA_ROLES, LTA_STATUS_LABEL, ltaStatus, parsePartNumbers, personKey, personName, roleOf, TERM_PRESETS, termEnd, type LtaStatus } from '../domain/lta';
import type { Agreement, CustomValue, Employee, LtaPerson, LtaRole } from '../domain/types';
import { useLookups, useLtaGoal } from '../state/hooks';
import { store, useData, useStore, useToday } from '../state/store';
import { toast } from '../state/ui';
import { columnsFor, CustomFieldInput } from './CustomColumns';
import { IconCopy, IconExternal, IconPlus, IconTrash } from './icons';
import { Avatar, Button, Checkbox, Field, Modal, Select, cx } from './primitives';
import { DateInput } from './ProposalDrawer';

const OTHERS_COLOR = '#7B8490';

function initials(name: string) {
  const words = name.replace(/\(.*?\)/g, '').trim().split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? '?') + (words[1]?.[0] ?? '')).toUpperCase();
}

/** Teammates use their avatar; everyone else gets a neutral one with their initials. */
export function PersonAvatar({ person, size = 24, ring }: { person: LtaPerson; size?: number; ring?: boolean }) {
  const L = useLookups();
  const emp = person.employeeId ? L.empById.get(person.employeeId) : undefined;
  if (emp) return <Avatar employee={emp} size={size} ring={ring} />;
  return (
    <span className={cx('avatar avatar-other', ring && 'avatar-ring')} style={{ width: size, height: size, background: OTHERS_COLOR, fontSize: Math.round(size * 0.38) }} aria-hidden="true">
      {initials(person.name)}
    </span>
  );
}

/** `role` adds "Supply Chain PM" or "Buyer" beside people who aren't on the team. */
export function PersonName({ person, size = 22, role }: { person: LtaPerson; size?: number; role?: boolean }) {
  const L = useLookups();
  const r = roleOf(person);
  return (
    <span className="emp-name">
      <PersonAvatar person={person} size={size} />
      <span className="lta-person-name" title={r ? `${person.name}, ${r.label}` : undefined}>
        {personName(person, L.empById)}
      </span>
      {role && r && <span className="muted small">{r.short}</span>}
    </span>
  );
}

export function PeopleStack({ people, size = 22 }: { people: LtaPerson[]; size?: number }) {
  const L = useLookups();
  if (!people.length) return <span className="muted">—</span>;
  const names = people.map((p) => personName(p, L.empById) + (roleOf(p) ? ` (${roleOf(p)!.short})` : '')).join(', ');
  return (
    <span className="collab-stack" data-tip={names} aria-label={names}>
      {people.map((p) => (
        <PersonAvatar key={personKey(p)} person={p} size={size} ring />
      ))}
    </span>
  );
}

export function LtaStatusPill({ a, size }: { a: Agreement; size?: 'sm' }) {
  const today = useToday();
  const days = useData((d) => d.settings.ltaExpiringDays);
  const s = ltaStatus(a, today, days);
  const text = s === 'expired' ? 'Expired' : s === 'expiring' ? endsIn(a.expiresDate!, today) : 'Active';
  return <span className={cx('status-pill lta-pill', `is-${s}`, size)}>{text}</span>;
}

export const STATUS_TONE: Record<LtaStatus, string> = { active: 'var(--good)', expiring: 'var(--warn)', expired: 'var(--bad)' };
export { LTA_STATUS_LABEL };

/** Shown on LTAs that are tracked but don't count toward the yearly goal. */
export function OffGoalChip() {
  return (
    <span className="sample-chip off-goal-chip" title="Doesn't count toward the yearly goal">
      Not in goal
    </span>
  );
}

/**
 * LTAs that count toward the goal, on a scale that runs past it so the goal has its own line.
 * The bar grows in when the page loads, like the charts.
 */
export function GoalBar({ signed, goal, label, scale = true }: { signed: number; goal: number; label: string; scale?: boolean }) {
  const { max: scaleMax, ticks } = goalScale(goal, signed);
  // Without a printed scale the goal line sits at the same place on every bar, so a list lines up.
  const max = scale ? scaleMax : Math.max((goal * 4) / 3, signed);
  const at = (n: number) => `${(n / max) * 100}%`;
  return (
    <div className="goal-bar">
      <div className="goal-bar-track" role="meter" aria-valuemin={0} aria-valuemax={max} aria-valuenow={signed} aria-valuetext={`${signed} of ${goal}`} aria-label={label}>
        <span className={cx('goal-bar-fill', signed >= goal && 'is-done')} style={{ width: at(signed) }} />
        <span className="goal-bar-line" style={{ left: at(goal) }} />
      </div>
      {scale && (
        <div className="goal-bar-scale" aria-hidden="true">
          {ticks
            .filter((t) => Math.abs(t - goal) / max > 0.12)
            .map((t) => (
              <span key={t} className={cx(t === 0 && 'is-start', t === max && 'is-end')} style={{ left: at(t) }}>
                {t}
              </span>
            ))}
          <span className="is-goal" style={{ left: at(goal) }}>
            <i>Goal </i>
            {goal}
          </span>
        </div>
      )}
    </div>
  );
}

/** Where the signed agreement lives: links open in a new tab, folder paths can be copied. */
export function FileRef({ value, compact }: { value: string; compact?: boolean }) {
  if (!value) return <span className="muted">—</span>;
  if (isLink(value)) {
    return (
      <a className="lta-file" href={value.trim()} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} title={value}>
        <IconExternal size={15} />
        <span>{compact ? 'Open link' : value.replace(/^https?:\/\//, '')}</span>
      </a>
    );
  }
  return (
    <button
      type="button"
      className="lta-file is-path"
      title={`${value}\nClick to copy`}
      onClick={(e) => {
        e.stopPropagation();
        navigator.clipboard?.writeText(value).then(
          () => toast('Path copied', { tone: 'success' }),
          () => toast('Could not copy. Select the path in the LTA to copy it.', { tone: 'error' }),
        );
      }}
    >
      <IconCopy size={15} />
      <span>{compact ? 'Copy path' : value}</span>
    </button>
  );
}

/**
 * Choose teammates, or add Supply Chain Project Managers, buyers and others by name. People already
 * on other LTAs are offered again so the same person is spelled the same way.
 */
export function PersonPicker({ value, onChange, single, exclude = [], label }: { value: LtaPerson[]; onChange: (v: LtaPerson[]) => void; single?: boolean; exclude?: LtaPerson[]; label: string }) {
  const L = useLookups();
  const agreements = useData((d) => d.agreements);
  const [name, setName] = useState('');
  const [role, setRole] = useState<LtaRole>('scpm');
  const chosen = new Set(value.map(personKey));
  const excluded = new Set(exclude.map(personKey));
  const known = useMemo(() => {
    const m = new Map<string, LtaPerson>();
    for (const a of agreements) for (const p of [a.owner, ...a.collaborators]) if (!p.employeeId) m.set(personKey(p), p);
    return m;
  }, [agreements]);
  // A role picked here wins over the one saved on earlier LTAs.
  const others = [...new Map([...known, ...value.filter((p) => !p.employeeId).map((p) => [personKey(p), p] as const)]).values()].sort((a, b) => a.name.localeCompare(b.name));
  const available = (p: LtaPerson) => !excluded.has(personKey(p));
  const groups = [
    { label: 'Team', people: L.employees.filter((e) => e.active || chosen.has(`emp:${e.id}`)).map(fromEmployee).filter(available) },
    ...LTA_ROLES.map((r) => ({ label: r.plural, people: others.filter((p) => roleOf(p)!.id === r.id && available(p)) })),
  ];

  const toggle = (p: LtaPerson) => {
    const k = personKey(p);
    if (single) onChange(chosen.has(k) ? [] : [p]);
    else onChange(chosen.has(k) ? value.filter((x) => personKey(x) !== k) : [...value, p]);
  };
  const add = () => {
    const n = name.trim().replace(/\s+/g, ' ');
    if (!n) return;
    const emp = L.employees.find((e) => e.displayName.toLowerCase() === n.toLowerCase() || e.fullName.toLowerCase() === n.toLowerCase());
    const p: LtaPerson = emp ? fromEmployee(emp) : { employeeId: null, name: known.get(personKey({ employeeId: null, name: n }))?.name ?? n, role };
    if (excluded.has(personKey(p))) {
      toast(single ? 'That person is already a collaborator.' : 'That person is the owner.', { tone: 'error' });
      return;
    }
    onChange(single ? [p] : [...value.filter((x) => personKey(x) !== personKey(p)), p]);
    setName('');
  };

  return (
    <div className="person-picker">
      {groups.map(
        (g) =>
          g.people.length > 0 && (
            <div key={g.label} className="person-group" role="group" aria-label={`${label}: ${g.label}`}>
              <span className="person-group-label">{g.label}</span>
              <div className="emp-choice collab-choice">
                {g.people.map((p) => {
                  const k = personKey(p);
                  const on = chosen.has(k);
                  const emp = p.employeeId ? L.empById.get(p.employeeId) : undefined;
                  return (
                    <button key={k} type="button" aria-pressed={on} className={cx('emp-option', on && 'is-on', !emp && 'is-other')} style={{ ['--emp' as string]: emp?.color ?? OTHERS_COLOR }} onClick={() => toggle(p)}>
                      <PersonAvatar person={p} size={24} />
                      {personName(p, L.empById)}
                    </button>
                  );
                })}
              </div>
            </div>
          ),
      )}
      <div className="person-add">
        <input
          className="input input-sm"
          value={name}
          maxLength={60}
          placeholder="Add someone by name"
          aria-label={`${label}: add someone by name`}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <Select size="sm" className="person-role" label={`${label}: role`} minWidth={170} value={role} onChange={setRole} options={LTA_ROLES.map((r) => ({ value: r.id, label: r.short }))} />
        <Button size="sm" icon={<IconPlus size={15} />} onClick={add} disabled={!name.trim()}>
          Add
        </Button>
      </div>
    </div>
  );
}

/** Remove an LTA for everyone, with Undo. */
export function removeAgreement(a: Agreement) {
  const gone = store.removeAgreement(a.id);
  if (gone) toast(`${a.supplier} LTA removed`, { action: { label: 'Undo', run: () => store.restoreAgreements([gone]) } });
}

/** Add (agreement = null) or edit an LTA. */
export function LtaEditor({ open, agreement, onClose }: { open: boolean; agreement: Agreement | null; onClose: () => void }) {
  const live = useStore((s) => s.live !== 'local');
  const L = useLookups();
  const [supplier, setSupplier] = useState('');
  const [parts, setParts] = useState('');
  const [owner, setOwner] = useState<LtaPerson[]>([]);
  const [collabs, setCollabs] = useState<LtaPerson[]>([]);
  const [signed, setSigned] = useState<string | null>(null);
  const [expires, setExpires] = useState<string | null>(null);
  const [fileRef, setFileRef] = useState('');
  const [notes, setNotes] = useState('');
  const [inGoal, setInGoal] = useState(true);
  const ltaGoal = useLtaGoal();
  const [custom, setCustom] = useState<Record<string, CustomValue>>({});
  const allColumns = useData((d) => d.settings.customColumns);
  const customColumns = useMemo(() => columnsFor(allColumns, LTA_TRACKER), [allColumns]);
  const [tried, setTried] = useState(false);
  /** The LTA as it was when the dialog opened, to keep what others change meanwhile. */
  const opened = useRef<Agreement | null>(null);
  const suppliers = useData((d) => d.agreements);
  const supplierList = useMemo(() => [...new Set(suppliers.map((a) => a.supplier))].sort(), [suppliers]);

  useEffect(() => {
    if (!open) return;
    setSupplier(agreement?.supplier ?? '');
    opened.current = agreement;
    setParts(agreement?.partNumbers.join('\n') ?? '');
    const me = L.activeEmployees.find((e) => e.displayName === store.actor());
    setOwner(agreement ? [agreement.owner] : me ? [fromEmployee(me)] : []);
    setCollabs(agreement?.collaborators ?? []);
    setSigned(agreement?.signedDate ?? todayISO());
    setExpires(agreement?.expiresDate ?? null);
    setFileRef(agreement?.fileRef ?? '');
    setNotes(agreement?.notes ?? '');
    setCustom(agreement?.custom ?? {});
    setInGoal(agreement ? countsTowardGoal(agreement) : true);
    setTried(false);
    // Reset only when the dialog opens or switches record.
  }, [open, agreement?.id]);

  const partList = parsePartNumbers(parts);
  const today = todayISO();
  const goalYear = Number((signed ?? today).slice(0, 4));
  const issues = [
    !supplier.trim() && 'Add the supplier.',
    !partList.length && 'Add at least one part number.',
    !owner.length && 'Choose who owns this LTA.',
    !signed && 'Add the date the agreement was made.',
    signed && expires && expires < signed && 'The expiration date is before the date it was made.',
  ].filter(Boolean) as string[];

  const save = () => {
    setTried(true);
    if (issues.length) return;
    const saved = store.saveAgreement({ id: agreement?.id, supplier, partNumbers: partList, owner: owner[0], collaborators: collabs, signedDate: signed!, countsTowardGoal: inGoal, expiresDate: expires, fileRef, notes, custom }, opened.current);
    if (!saved) {
      toast(`The ${agreement!.supplier} LTA was removed by someone else, so it wasn’t saved.`, { tone: 'error' });
      return;
    }
    toast(agreement ? 'LTA updated' : `${supplier.trim()} LTA added`, { tone: 'success' });
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      width={720}
      title={agreement ? 'Edit long-term agreement' : 'New long-term agreement'}
      footer={
        <>
          {agreement && (
            <Button variant="ghost" className="btn-danger-text foot-left" icon={<IconTrash size={16} />} onClick={() => { onClose(); removeAgreement(agreement); }}>
              Remove LTA
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>
            {agreement ? 'Save' : 'Add LTA'}
          </Button>
        </>
      }
    >
      <div className="stack-lg lta-form">
        <div className="form-grid">
          <Field label="Supplier" required>
            <input className={cx('input', tried && !supplier.trim() && 'is-invalid')} data-autofocus value={supplier} maxLength={120} list="lta-suppliers" placeholder="Supplier name" onChange={(e) => setSupplier(e.target.value)} />
            <datalist id="lta-suppliers">
              {supplierList.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </Field>
          <Field label="Part numbers" required hint={partList.length > 1 ? `${partList.length} part numbers` : 'One per line, or separated by commas.'}>
            <textarea className={cx('input mono', tried && !partList.length && 'is-invalid')} rows={2} value={parts} maxLength={4000} placeholder="e.g. SYN-12345-01" onChange={(e) => setParts(e.target.value)} />
          </Field>
        </div>
        <Field label="Owner" group required hint="Who this LTA is credited to. A teammate, Supply Chain PM, buyer or anyone else.">
          <PersonPicker label="Owner" single value={owner} onChange={(v) => { setOwner(v); setCollabs((c) => c.filter((x) => !v.some((o) => personKey(o) === personKey(x)))); }} />
        </Field>
        <Field label="Collaborators" group hint="Optional. Shown on their individual analytics as collaborations.">
          <PersonPicker label="Collaborators" value={collabs} exclude={owner} onChange={setCollabs} />
        </Field>
        <label className={cx('goal-check', !inGoal && 'is-off')}>
          <Checkbox checked={inGoal} onChange={setInGoal} label="Counts toward our goal" />
          <span>
            <b>
              Counts toward our {goalYear} goal of {goalTarget(ltaGoal, goalYear)}
            </b>
            <span className="field-hint">{goalHint(inGoal, owner[0], L.empById)}</span>
          </span>
        </label>
        <div className="form-grid">
          <Field label="Date made" required hint={signed && signed > today ? 'This date is in the future.' : inGoal ? 'Counts toward the goal for that year.' : 'The date on the agreement.'}>
            <DateInput value={signed} label="Date made" onChange={setSigned} />
          </Field>
          <Field label="Expiration date" hint={expires ? ltaHint(expires, today) : 'Optional. Leave empty if it has no end date.'}>
            <div className="lta-expiry">
              <DateInput value={expires} label="Expiration date" min={signed} onChange={setExpires} />
              <div className="lta-terms" role="group" aria-label="Set term from the date made">
                {TERM_PRESETS.map((y) => (
                  <button key={y} type="button" className="chip-btn" disabled={!signed} onClick={() => signed && setExpires(termEnd(signed, y))}>
                    {y} yr
                  </button>
                ))}
                {expires && (
                  <button type="button" className="chip-btn" onClick={() => setExpires(null)}>
                    No end date
                  </button>
                )}
              </div>
            </div>
          </Field>
        </div>
        <Field
          label="Where the agreement is saved"
          hint={`A link or folder path. Only the location is kept here; the file is never uploaded.${live ? ' Everyone with the site link can see it.' : ''}`}
        >
          <input className="input" value={fileRef} maxLength={600} placeholder="https://… or S:\Supply Chain\LTAs\…" onChange={(e) => setFileRef(e.target.value)} />
        </Field>
        <Field label="Notes">
          <textarea className="input" rows={3} value={notes} maxLength={3000} placeholder="Terms worth remembering, renewal plans…" onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {customColumns.length > 0 && (
          <div className="form-grid">
            {customColumns.map((c) => (
              <Field key={c.id} label={c.name} group>
                <CustomFieldInput col={c} value={custom[c.id]} onChange={(v) => setCustom((m) => ({ ...m, [c.id]: v }))} />
              </Field>
            ))}
          </div>
        )}
        {tried && issues.length > 0 && (
          <ul className="form-issues" role="alert">
            {issues.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}

function goalHint(inGoal: boolean, owner: LtaPerson | undefined, empById: Map<string, Employee>) {
  if (!inGoal) return 'Still tracked with its dates and expiration, but left out of the goal.';
  const role = owner && roleOf(owner);
  if (role && role.id !== 'scpm') return `${personName(owner, empById)} is ${role.id === 'buyer' ? 'a buyer' : 'not on the team'}. Uncheck this if the LTA isn’t one of ours.`;
  return 'Uncheck it for LTAs made by a buyer or anyone else that aren’t directly ours.';
}

function ltaHint(expires: string, today: string) {
  if (expires < today) return `Expired ${fmtDate(expires, true)}.`;
  return `${endsIn(expires, today)}.`;
}

/** "Ends today", "Ends in 34 days", "Ends in about 3 years". */
export function endsIn(expires: string, today: string) {
  const n = diffDays(today, expires);
  if (n <= 0) return 'Ends today';
  if (n === 1) return 'Ends tomorrow';
  if (n <= 60) return `Ends in ${n} days`;
  if (n <= 540) return `Ends in about ${Math.round(n / 30.4)} months`;
  return `Ends in about ${Math.round(n / 365)} years`;
}

/** Teammate lookups for people lists that may include archived employees. */
export function employeeOf(p: LtaPerson, empById: Map<string, Employee>) {
  return p.employeeId ? empById.get(p.employeeId) : undefined;
}
