import { useEffect, useMemo, useState } from 'react';
import { buildRows, completedIn, expandRounds, firstPassStats, leadStats, monthlySeries, onTimeStats } from '../domain/analytics';
import { downloadText, toCSV } from '../domain/csv';
import { LTA_TRACKER } from '../domain/columns';
import { fmtDateTime, MONTHS_SHORT, todayISO } from '../domain/dates';
import { defaultScoringConfig } from '../domain/defaults';
import { goalTarget, isIndividual } from '../domain/goals';
import { emptyComplexity, shownScore, validateScoringConfig } from '../domain/scoring';
import type { AppData, CategoryId, ComplexityConfig, ComplexityInputs, CriterionId, Settings, Tag, UntrackedField } from '../domain/types';
import { useLookups, useLtaGoal } from '../state/hooks';
import { setLocalUser, store, useData, useLocalUser, useStore } from '../state/store';
import { navigate, toast, useUI } from '../state/ui';
import { ComplexityScorer } from '../ui/ComplexityScorer';
import { customCsvValue } from '../ui/CustomColumns';
import { IconArchive, IconChevronDown, IconDownload, IconPlus, IconRefresh, IconSearch, IconTrash, IconUpload } from '../ui/icons';
import { ImportWizard } from '../ui/ImportWizard';
import { SlideIndicator, useSlideIndicator } from '../ui/slide';
import { Avatar, Button, CommitInput, Field, Modal, Segmented, Select, Toggle, cx } from '../ui/primitives';
import { EMPLOYEE_SWATCHES, TAG_SWATCHES } from '../ui/uiConstants';
import { GoalsSection } from './config/Goals';
import { ColorButton, SettingRow } from './config/parts';
import { ProposalTypesSection } from './config/ProposalTypes';
import { TrackerColumnsSection } from './config/TrackerColumns';

const SECTIONS = [
  { key: 'team', label: 'Team members' },
  { key: 'categories', label: 'Proposal types' },
  { key: 'columns', label: 'Tracker columns' },
  { key: 'goals', label: 'Goals' },
  { key: 'tags', label: 'Tags' },
  { key: 'scoring', label: 'Complexity scoring' },
  { key: 'analytics', label: 'Analytics settings' },
  { key: 'ltas', label: 'LTA settings' },
  { key: 'data', label: 'Data management' },
];

export function Configuration() {
  const route = useUI((s) => s.route);
  const section = route.query.get('section') ?? 'team';
  const navSlide = useSlideIndicator<HTMLElement>(section);
  return (
    <div className="page page-config">
      <div className="page-head">
        <h1>Configuration</h1>
      </div>
      <div className="config-layout">
        <nav ref={navSlide.ref} className="config-nav" aria-label="Configuration sections">
          <SlideIndicator box={navSlide.box} animate={navSlide.animate} className="config-thumb" />
          {SECTIONS.map((s) => (
            <a key={s.key} href={`#/config?section=${s.key}`} className={cx('config-link', section === s.key && 'is-active')} data-active={section === s.key} aria-current={section === s.key ? 'page' : undefined}>
              {s.label}
            </a>
          ))}
        </nav>
        <div className="config-body" key={section}>
          {section === 'team' && <TeamSection />}
          {section === 'categories' && <ProposalTypesSection />}
          {section === 'columns' && <TrackerColumnsSection />}
          {section === 'goals' && <GoalsSection />}
          {section === 'tags' && <TagsSection />}
          {section === 'scoring' && <ScoringSection />}
          {section === 'analytics' && <AnalyticsSection />}
          {section === 'ltas' && <LtaSection />}
          {section === 'data' && <DataSection />}
        </div>
      </div>
    </div>
  );
}

/* ───────────── Team ───────────── */

function TeamSection() {
  const L = useLookups();
  const proposals = useData((d) => d.proposals);
  const move = (id: string, dir: -1 | 1) => {
    const ids = L.employees.map((e) => e.id);
    const i = ids.indexOf(id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    store.reorderEmployees(ids);
  };
  return (
    <section className="config-section">
      <h2>Team members</h2>
      <div className="config-table">
        <div className="config-row config-row-head team-grid">
          <span>Order</span>
          <span>Color</span>
          <span>Full name</span>
          <span>Display name</span>
          <span>Initials</span>
          <span className="num">Proposals</span>
          <span>Status</span>
        </div>
        {L.employees.map((e, i) => {
          const count = proposals.filter((p) => p.assigneeId === e.id || p.completedBy === e.id).length;
          return (
            <div key={e.id} className={cx('config-row team-grid', !e.active && 'is-archived')}>
              <span className="order-btns">
                <button type="button" className="icon-btn icon-btn-sm" onClick={() => move(e.id, -1)} disabled={i === 0} aria-label={`Move ${e.displayName} up`}>↑</button>
                <button type="button" className="icon-btn icon-btn-sm" onClick={() => move(e.id, 1)} disabled={i === L.employees.length - 1} aria-label={`Move ${e.displayName} down`}>↓</button>
              </span>
              <span className="color-cell">
                <ColorButton color={e.color} swatches={EMPLOYEE_SWATCHES} label={e.displayName} onChange={(c) => store.updateEmployee(e.id, { color: c })} />
                <Avatar employee={e} size={30} />
              </span>
              <span className="cell-field">
                <span className="m-label" aria-hidden="true">Full name</span>
                <span>{e.fullName}</span>
              </span>
              <span className="cell-field">
                <span className="m-label" aria-hidden="true">Display name</span>
                <CommitInput value={e.displayName} label="Display name" onCommit={(v) => store.updateEmployee(e.id, { displayName: v })} />
              </span>
              <span className="cell-field">
                <span className="m-label" aria-hidden="true">Initials</span>
                <CommitInput value={e.initials} label="Initials" maxLength={3} className="input-narrow" onCommit={(v) => store.updateEmployee(e.id, { initials: v.toUpperCase() })} />
              </span>
              <span className="num">
                {count}
                <span className="m-label-inline"> proposal{count === 1 ? '' : 's'}</span>
              </span>
              <span>
                <span className="muted small">{e.active ? 'Active' : 'Inactive'}</span>
              </span>
            </div>
          );
        })}
      </div>
      <p className="muted small">People come from workbench accounts. Colors apply everywhere: board, avatars, every chart and legend. Inactive people keep their completed work in analytics.</p>
    </section>
  );
}

/* ───────────── Tags ───────────── */

function TagsSection() {
  const L = useLookups();
  const proposals = useData((d) => d.proposals);
  const [q, setQ] = useState('');
  const [name, setName] = useState('');
  const [color, setColor] = useState(TAG_SWATCHES[0]);
  const [showArchived, setShowArchived] = useState(false);
  const usage = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of proposals) for (const t of p.tagIds) m.set(t, (m.get(t) ?? 0) + 1);
    return m;
  }, [proposals]);
  const list = L.tags.filter((t) => (showArchived || !t.archived) && t.name.toLowerCase().includes(q.toLowerCase()));
  const move = (t: Tag, dir: -1 | 1) => {
    const ids = L.tags.map((x) => x.id);
    const i = ids.indexOf(t.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    store.reorderTags(ids);
  };
  const add = () => {
    if (!name.trim()) return;
    if (L.tags.some((t) => t.name.toLowerCase() === name.trim().toLowerCase())) return toast('A tag with that name exists', { tone: 'error' });
    store.addTag(name, color);
    setName('');
  };
  return (
    <section className="config-section">
      <h2>Tags</h2>
      <div className="filter-bar filter-bar-flat">
        <div className="search-box">
          <IconSearch size={16} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tags" aria-label="Search tags" />
        </div>
        <Toggle checked={showArchived} onChange={setShowArchived} label="Show archived" />
      </div>
      <div className="config-table">
        <div className="config-row config-row-head tag-grid">
          <span>Order</span>
          <span>Color</span>
          <span>Name</span>
          <span className="num">Used on</span>
          <span>Behavior</span>
          <span />
        </div>
        {list.map((t) => (
          <div key={t.id} className={cx('config-row tag-grid', t.archived && 'is-archived')}>
            <span className="order-btns">
              <button type="button" className="icon-btn icon-btn-sm" onClick={() => move(t, -1)} aria-label={`Move ${t.name} up`} disabled={!!q}>↑</button>
              <button type="button" className="icon-btn icon-btn-sm" onClick={() => move(t, 1)} aria-label={`Move ${t.name} down`} disabled={!!q}>↓</button>
            </span>
            <ColorButton color={t.color} swatches={TAG_SWATCHES} label={t.name} onChange={(c) => store.updateTag(t.id, { color: c })} />
            <CommitInput value={t.name} label="Tag name" onCommit={(v) => store.updateTag(t.id, { name: v })} />
            <span className="num">
              {usage.get(t.id) ?? 0}
              <span className="m-label-inline"> use{(usage.get(t.id) ?? 0) === 1 ? '' : 's'}</span>
            </span>
            <span className="muted small">{t.system === 'refresh' ? 'Synced with the refresh designation' : 'Label'}</span>
            <span>
              {t.system ? null : t.archived ? (
                <Button size="sm" variant="ghost" onClick={() => store.updateTag(t.id, { archived: false })}>Restore</Button>
              ) : (
                <Button size="sm" variant="ghost" icon={<IconArchive size={15} />} onClick={() => { store.updateTag(t.id, { archived: true }); toast(`${t.name} archived — existing proposals keep it`); }}>Archive</Button>
              )}
            </span>
          </div>
        ))}
      </div>
      <div className="add-row">
        <ColorButton color={color} swatches={TAG_SWATCHES} label="New tag" onChange={setColor} />
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="New tag name" aria-label="New tag name" onKeyDown={(e) => e.key === 'Enter' && add()} />
        <Button variant="primary" icon={<IconPlus size={16} />} onClick={add} disabled={!name.trim()}>Add tag</Button>
      </div>
    </section>
  );
}

/* ───────────── Scoring ───────────── */

function ScoringSection() {
  const L = useLookups();
  const versions = useData((d) => d.scoringVersions);
  const proposals = useData((d) => d.proposals);
  const [draft, setDraft] = useState<ComplexityConfig>(() => structuredClone(L.config));
  const [note, setNote] = useState('');
  const [calc, setCalc] = useState<ComplexityInputs>(() => {
    const c = emptyComplexity();
    c.scores = { lineItems: 3, commodity: 4, supplier: 2, obsolescence: 3, otherEng: 2 };
    c.rangeBoms = 4;
    return c;
  });
  const [calcCat, setCalcCat] = useState<CategoryId>(() => L.activeCategories[0].id);
  const [confirmRecalc, setConfirmRecalc] = useState(false);
  const [openCrit, setOpenCrit] = useState<CriterionId | null>('lineItems');
  const issues = useMemo(() => validateScoringConfig(draft), [draft]);
  const dirty = JSON.stringify({ ...draft, version: 0, createdAt: '', note: '' }) !== JSON.stringify({ ...L.config, version: 0, createdAt: '', note: '' });
  const total = draft.criteria.reduce((s, c) => s + (Number(c.weight) || 0), 0);
  const stale = proposals.filter((p) => p.status === 'completed' && p.complexitySnapshot && p.complexitySnapshot.configVersion !== L.config.version).length;

  const upCrit = (id: CriterionId, patch: Partial<ComplexityConfig['criteria'][number]>) => setDraft((d) => ({ ...d, criteria: d.criteria.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
  const activate = () => {
    const r = store.activateScoring(draft, note);
    if (!r.ok) return toast('Configuration has validation errors', { tone: 'error' });
    setNote('');
    toast(`Scoring v${r.version} is now active. Active proposals use it immediately; completed proposals keep their frozen scores.`, { tone: 'success' });
  };
  useEffect(() => {
    if (!dirty) setDraft(structuredClone(L.config));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [L.config.version]);

  return (
    <section className="config-section">
      <div className="section-row">
        <h2>Complexity scoring</h2>
        <span className="version-pill">Active: v{L.config.version}</span>
      </div>

      <div className="grid-2-1 align-start">
        <div className="stack-lg">
          <div className={cx('weight-bar', Math.abs(total - 100) > 1e-9 && 'is-bad')}>
            {draft.criteria.map((c, i) => (
              <span key={c.id} style={{ flexGrow: Math.max(0.5, c.weight), background: ['#1F3F66', '#4F78A8', '#9DB6D4', '#2E6B5A', '#86B3A0'][i] }} title={`${c.short}: ${c.weight}`}>
                {c.weight >= 8 ? (
                  <>
                    <span className="w-name">{c.short} </span>
                    {c.weight}
                  </>
                ) : (
                  ''
                )}
              </span>
            ))}
            <b className="weight-total">{Math.round(total * 100) / 100} / 100</b>
          </div>

          {draft.criteria.map((c) => (
            <div key={c.id} className={cx('crit-editor', openCrit === c.id && 'is-open')}>
              <button type="button" className="crit-editor-head" aria-expanded={openCrit === c.id} onClick={() => setOpenCrit((o) => (o === c.id ? null : c.id))}>
                <IconChevronDown size={18} className={cx('chev', openCrit === c.id && 'is-open')} />
                <span className="crit-editor-name">{c.name}</span>
                <span className="crit-editor-weight">{c.weight}%</span>
              </button>
              {openCrit === c.id && (
                <div className="crit-editor-body">
                  <div className="form-grid">
                    <Field label="Criterion name">
                      <input className="input" value={c.name} onChange={(e) => upCrit(c.id, { name: e.target.value })} />
                    </Field>
                    <Field label="Weight (points of 100)">
                      <input className="input" type="number" min={0} max={100} step={1} value={c.weight} onChange={(e) => upCrit(c.id, { weight: Number(e.target.value) })} />
                    </Field>
                    <Field label="Description" span={2}>
                      <input className="input" value={c.description} onChange={(e) => upCrit(c.id, { description: e.target.value })} />
                    </Field>
                  </div>
                  <table className="def-table">
                    <thead>
                      <tr>
                        <th>Score</th>
                        {c.thresholds && <th>From</th>}
                        {c.thresholds && <th>To</th>}
                        <th>Definition</th>
                      </tr>
                    </thead>
                    <tbody>
                      {c.definitions.map((d, i) => (
                        <tr key={i}>
                          <td className="score-num-cell">
                            {i + 1}
                            {c.provisional?.includes((i + 1) as 1) && <span className="prov" title="Provisional definition">P</span>}
                          </td>
                          {c.thresholds && (
                            <>
                              <td>
                                <input className="input input-sm input-narrow" type="number" min={0} value={c.thresholds[i].min} onChange={(e) => { const t = structuredClone(c.thresholds!); t[i].min = Number(e.target.value); upCrit(c.id, { thresholds: t }); }} aria-label={`Score ${i + 1} from`} />
                              </td>
                              <td>
                                <input className="input input-sm input-narrow" type="number" min={0} value={c.thresholds[i].max ?? ''} placeholder="∞" onChange={(e) => { const t = structuredClone(c.thresholds!); t[i].max = e.target.value === '' ? null : Number(e.target.value); upCrit(c.id, { thresholds: t }); }} aria-label={`Score ${i + 1} to`} />
                              </td>
                            </>
                          )}
                          <td>
                            <input className="input input-sm" value={d} onChange={(e) => { const defs = [...c.definitions] as typeof c.definitions; defs[i] = e.target.value; upCrit(c.id, { definitions: defs }); }} aria-label={`Score ${i + 1} definition`} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {c.provisional?.length ? (
                    <label className="check-line">
                      <input type="checkbox" checked={false} onChange={() => upCrit(c.id, { provisional: [] })} /> Mark provisional definitions ({c.provisional.join(', ')}) as confirmed
                    </label>
                  ) : null}
                </div>
              )}
            </div>
          ))}

          <div className="grid-2 align-start">
            <div className="sub-panel">
              <h3>Range BOM adjustment</h3>
              <table className="def-table">
                <thead>
                  <tr><th>From</th><th>To</th><th>Points</th><th /></tr>
                </thead>
                <tbody>
                  {draft.rangeBomRules.map((r, i) => (
                    <tr key={i}>
                      <td><input className="input input-sm input-narrow" type="number" min={0} value={r.min} onChange={(e) => setDraft((d) => ({ ...d, rangeBomRules: d.rangeBomRules.map((x, j) => (j === i ? { ...x, min: Number(e.target.value) } : x)) }))} aria-label="Range BOMs from" /></td>
                      <td><input className="input input-sm input-narrow" type="number" min={0} value={r.max ?? ''} placeholder="∞" onChange={(e) => setDraft((d) => ({ ...d, rangeBomRules: d.rangeBomRules.map((x, j) => (j === i ? { ...x, max: e.target.value === '' ? null : Number(e.target.value) } : x)) }))} aria-label="Range BOMs to" /></td>
                      <td><input className="input input-sm input-narrow" type="number" min={0} value={r.points} onChange={(e) => setDraft((d) => ({ ...d, rangeBomRules: d.rangeBomRules.map((x, j) => (j === i ? { ...x, points: Number(e.target.value), provisional: false } : x)) }))} aria-label="Points" />{r.provisional && <span className="prov" title="Provisional — final rule not established">P</span>}</td>
                      <td><button type="button" className="icon-btn icon-btn-sm" aria-label="Remove rule" onClick={() => setDraft((d) => ({ ...d, rangeBomRules: d.rangeBomRules.filter((_, j) => j !== i) }))}><IconTrash size={15} /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button type="button" className="link-btn" onClick={() => setDraft((d) => { const last = d.rangeBomRules[d.rangeBomRules.length - 1]; const start = last ? (last.max ?? last.min) + 1 : 0; return { ...d, rangeBomRules: [...d.rangeBomRules.map((r, i, a) => (i === a.length - 1 && r.max == null ? { ...r, max: r.min } : r)), { min: start, max: null, points: last?.points ?? 0 }] }; })}>
                Add rule
              </button>
            </div>
            <div className="sub-panel">
              <h3>Tiers</h3>
              <table className="def-table">
                <thead>
                  <tr><th>Tier</th><th>Label</th><th>From</th><th>To</th><th /></tr>
                </thead>
                <tbody>
                  {draft.tiers.map((t, i) => (
                    <tr key={t.code}>
                      <td><span className="tier" style={{ ['--tier' as string]: t.color }}><span className="tier-code">{t.code}</span></span></td>
                      <td><input className="input input-sm" value={t.label} onChange={(e) => setDraft((d) => ({ ...d, tiers: d.tiers.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) }))} aria-label={`${t.code} label`} /></td>
                      <td><input className="input input-sm input-narrow" type="number" value={t.min} onChange={(e) => setDraft((d) => ({ ...d, tiers: d.tiers.map((x, j) => (j === i ? { ...x, min: Number(e.target.value) } : x)) }))} aria-label={`${t.code} from`} /></td>
                      <td><input className="input input-sm input-narrow" type="number" value={t.max} onChange={(e) => setDraft((d) => ({ ...d, tiers: d.tiers.map((x, j) => (j === i ? { ...x, max: Number(e.target.value) } : x)) }))} aria-label={`${t.code} to`} /></td>
                      <td><ColorButton color={t.color} swatches={['#1F7A4D', '#5E9E34', '#C98E0E', '#DD6A1F', '#C42B2B', '#2F6F9F', '#7B4FB0', '#5D6672']} label={t.code} onChange={(c) => setDraft((d) => ({ ...d, tiers: d.tiers.map((x, j) => (j === i ? { ...x, color: c } : x)) }))} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="sub-panel">
            <h3>Calculation</h3>
            <div className="form-grid form-grid-3">
              <Field label="Rounding for tier classification">
                <Select label="Rounding for tier classification" value={draft.rounding} onChange={(v) => setDraft((d) => ({ ...d, rounding: v }))} options={[{ value: 'nearest', label: 'Nearest integer' }, { value: 'floor', label: 'Round down' }, { value: 'ceil', label: 'Round up' }] as { value: ComplexityConfig['rounding']; label: string }[]} />
              </Field>
              <Field label="Maximum score">
                <input className="input" type="number" min={1} value={draft.maxScore} onChange={(e) => setDraft((d) => ({ ...d, maxScore: Number(e.target.value) }))} />
              </Field>
              <Field label="Cap final score">
                <Toggle checked={draft.capAtMax} onChange={(v) => setDraft((d) => ({ ...d, capAtMax: v }))} label={draft.capAtMax ? `Capped at ${draft.maxScore}` : 'Not capped'} />
              </Field>
            </div>
            <p className="muted small">Normalized criterion score = (score − 1) ÷ 4 × weight. Final = base + Range BOM points. The unrounded score is retained; rounding only selects the tier.</p>
          </div>
        </div>

        <aside className="stack-lg sticky-aside">
          <div className="sub-panel activate-panel">
            <h3>{dirty ? 'Unsaved changes' : 'Up to date'}</h3>
            {issues.length > 0 ? (
              <ul className="issue-list">
                {issues.map((i) => (
                  <li key={i.path + i.message}>{i.message}</li>
                ))}
              </ul>
            ) : (
              <p className="muted small">{dirty ? 'Configuration is valid.' : `Matches active version ${L.config.version}.`}</p>
            )}
            <Field label="Version note">
              <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Confirmed 8+ Range BOM rule" disabled={!dirty} />
            </Field>
            <div className="btn-row">
              <Button variant="primary" disabled={!dirty || issues.length > 0} onClick={activate}>
                Activate as v{L.config.version + 1}
              </Button>
              <Button variant="ghost" disabled={!dirty} onClick={() => setDraft(structuredClone(L.config))}>
                Discard
              </Button>
            </div>
            <button type="button" className="link-btn" onClick={() => { setDraft({ ...defaultScoringConfig(new Date().toISOString()), version: L.config.version }); toast('Original configuration loaded as a draft — activate to apply'); }}>
              Restore original configuration
            </button>
          </div>

          <div className="sub-panel">
            <div className="section-row">
              <h3>Live calculator</h3>
              <Select size="sm" label="Calculator category" value={calcCat} onChange={setCalcCat} options={L.categories.map((c) => ({ value: c.id, label: c.name, color: c.color }))} />
            </div>
            <p className="muted small">Uses the draft above.</p>
            <ComplexityScorer inputs={calc} onChange={setCalc} config={draft} category={L.catById.get(calcCat)} />
          </div>

          <div className="sub-panel">
            <h3>Version history</h3>
            <ol className="version-list">
              {[...versions].sort((a, b) => b.version - a.version).map((v) => (
                <li key={v.version} className={cx(v.version === L.config.version && 'is-active')}>
                  <span className="version-pill">v{v.version}</span>
                  <span className="version-note">{v.note}</span>
                  <span className="muted small">{fmtDateTime(v.createdAt)}</span>
                  <button type="button" className="link-btn" onClick={() => { setDraft({ ...structuredClone(v), version: L.config.version }); toast(`v${v.version} loaded as a draft`); }}>
                    Load as draft
                  </button>
                </li>
              ))}
            </ol>
            <div className="recalc-box">
              <b>{stale}</b> completed proposal{stale === 1 ? '' : 's'} scored under an earlier version.
              <Button size="sm" icon={<IconRefresh size={15} />} disabled={!stale} onClick={() => setConfirmRecalc(true)}>
                Recalculate with v{L.config.version}
              </Button>
            </div>
          </div>
        </aside>
      </div>
      <Modal
        open={confirmRecalc}
        onClose={() => setConfirmRecalc(false)}
        title={`Recalculate ${stale} completed proposals?`}
        width={500}
        footer={
          <>
            <Button onClick={() => setConfirmRecalc(false)}>Cancel</Button>
            <Button variant="primary" onClick={() => { const n = store.recalculateAllCompleted(); setConfirmRecalc(false); toast(`${n} completed proposals recalculated under v${L.config.version}`, { tone: 'success', action: { label: 'Undo', run: store.undoLatest() } }); }}>
              Recalculate
            </Button>
          </>
        }
      >
        <p className="prose">Historical complexity scores, tiers and complexity analytics for these proposals will change to scoring v{L.config.version}. Each change is recorded in the proposal’s activity history and can be undone now.</p>
      </Modal>
    </section>
  );
}

/* ───────────── LTAs ───────────── */

const EXPIRING_WINDOWS = [30, 60, 90, 180];

function LtaSection() {
  const settings = useData((d) => d.settings);
  const agreements = useData((d) => d.agreements);
  const goal = useLtaGoal();
  const year = Number(todayISO().slice(0, 4));
  return (
    <section className="config-section">
      <h2>LTA settings</h2>
      <div className="settings-list">
        <SettingRow title="Yearly goal" hint={isIndividual(goal) ? 'A team goal, also tracked for each person.' : 'A team goal. Individual goals can be turned on in Goals.'}>
          <div className="goal-input">
            <b>
              {goalTarget(goal, year)} LTAs in {year}
            </b>
            <a className="link-btn" href="#/config?section=goals">
              Change in Goals
            </a>
          </div>
        </SettingRow>
        <SettingRow title="Expiring soon" hint="An LTA ending within this window is flagged as expiring soon.">
          <Segmented
            label="Expiring soon window"
            value={String(settings.ltaExpiringDays)}
            onChange={(v) => store.updateSettings({ ltaExpiringDays: Number(v) })}
            options={[...new Set([...EXPIRING_WINDOWS, settings.ltaExpiringDays])].sort((a, b) => a - b).map((d) => ({ value: String(d), label: `${d} days` }))}
          />
        </SettingRow>
      </div>
    </section>
  );
}

/* ───────────── Analytics settings ───────────── */

function AnalyticsSection() {
  const settings = useData((d) => d.settings);
  const localUser = useLocalUser();
  const L = useLookups();
  const [hol, setHol] = useState('');
  const up = (p: Partial<Settings>) => store.updateSettings(p);
  return (
    <section className="config-section">
      <h2>Analytics settings</h2>
      <div className="settings-list">
        <SettingRow title="Lead-time unit" hint="Business days count Monday–Friday, excluding the holidays below.">
          <Segmented label="Lead-time unit" value={settings.leadTimeUnit} onChange={(v) => up({ leadTimeUnit: v })} options={[{ value: 'calendar', label: 'Calendar days' }, { value: 'business', label: 'Business days' }]} />
        </SettingRow>
        <SettingRow title="Holidays" hint="Excluded from business-day lead times.">
          <div className="holiday-list">
            {settings.holidays.map((h) => (
              <span key={h} className="tag">
                {h}
                <button type="button" className="tag-x" onClick={() => up({ holidays: settings.holidays.filter((x) => x !== h) })} aria-label={`Remove ${h}`}>×</button>
              </span>
            ))}
            <input type="date" className="input input-sm" value={hol} onChange={(e) => setHol(e.target.value)} aria-label="Holiday date" />
            <Button size="sm" disabled={!hol || settings.holidays.includes(hol)} onClick={() => { up({ holidays: [...settings.holidays, hol].sort() }); setHol(''); }}>Add</Button>
          </div>
        </SettingRow>
        <SettingRow title="Lead-time baseline" hint="Per proposal type; edit in Proposal types.">
          <div className="baseline-list">
            {L.categories.map((c) => (
              <span key={c.id}><b>{c.name}</b>: {c.leadTimeBaseline === 'planningStart' ? 'Planning start → completion' : 'Kickoff → completion'}</span>
            ))}
            <button type="button" className="link-btn" onClick={() => navigate('config', { section: 'categories' })}>Edit</button>
          </div>
        </SettingRow>
        <SettingRow title="Default reporting period" hint="Used when Analytics first opens in a session.">
          <Segmented label="Default period" value={settings.defaultPeriod} onChange={(v) => up({ defaultPeriod: v })} options={[{ value: 'month', label: 'Current month' }, { value: 'ytd', label: 'Year to date' }]} />
        </SettingRow>
        <SettingRow title="Refresh inclusion default" hint="Originals and refreshes count as separate work events by default.">
          <Segmented label="Refresh default" value={settings.refreshDefault} onChange={(v) => up({ refreshDefault: v })} options={[{ value: 'all', label: 'All' }, { value: 'original', label: 'Originals only' }, { value: 'refresh', label: 'Refreshes only' }]} />
        </SettingRow>
        <SettingRow title="On-time delivery exceptions" hint="When on, a documented exception counts a late proposal as on time in the adjusted KPI. Raw status is always kept.">
          <Toggle checked={settings.exceptionsAdjustOnTime} onChange={(v) => up({ exceptionsAdjustOnTime: v })} label={settings.exceptionsAdjustOnTime ? 'Exceptions adjust on-time delivery' : 'Exceptions recorded only'} />
        </SettingRow>
        <SettingRow title="First-pass accuracy default" hint="Applied to newly created proposals.">
          <Segmented label="First-pass default" value={settings.defaultFirstPass} onChange={(v) => up({ defaultFirstPass: v })} options={[{ value: 'accurate', label: 'First-pass accurate' }, { value: 'corrections', label: 'Corrections required' }]} />
        </SettingRow>
        <SettingRow title="Reporting year" hint="Calendar year (January–December). A fiscal-year offset is a future option.">
          <span className="muted">January – December</span>
        </SettingRow>
      </div>
    </section>
  );
}

/* ───────────── Data management ───────────── */

function DataSection() {
  const L = useLookups();
  const data = useData((d) => d);
  const [importOpen, setImportOpen] = useState(false);
  const bySource = { seed: 0, user: 0, import: 0 } as Record<'seed' | 'user' | 'import', number>;
  for (const p of data.proposals) bySource[p.source]++;

  const exportAll = () => {
    // Columns only LTAs use have nothing to show here.
    const custom = data.settings.customColumns.filter((c) => !c.categories.length || c.categories.some((id) => id !== LTA_TRACKER));
    const head = ['Internal ID', 'Round', 'B&P Number', 'Proposal Category', 'Assigned To', 'Status', 'Kickoff Date', 'Planning Start Date', 'Due Date', 'Date Completed', 'Completed By', 'Collaborators', 'Part Number', 'Line Items', 'Line Item Score', 'Commodity Groups', 'Commodity Group Score', 'New Supplier Score', 'Obsolescence Score', 'Other Engineering Support Score', 'Range BOMs', 'Tags', 'Refresh', 'Original Internal ID', 'First Pass', 'Correction Reason', 'Delivery Exception', 'Source', 'Notes', ...custom.map((c) => c.name)];
    // One row per round, oldest first, so earlier completions keep their own dates, people and results.
    const rows = data.proposals.flatMap(expandRounds).map(({ p, round, historical }) => {
      const na = (f: UntrackedField) => !!p.untracked?.includes(f);
      const score = (id: CriterionId) => (na('complexity') ? 'N/A' : shownScore(L.config.criteria.find((c) => c.id === id)!, p));
      return [
        p.id, round + 1, p.bpNumber, L.catById.get(p.category)?.name, L.exportName(p.assigneeId), p.status, p.kickoffDate, p.planningStartDate, p.dueDate, p.completedDate,
        L.exportName(p.completedBy), p.collaboratorIds.map(L.exportName).join('; '), p.partNumber, p.complexity.lineItemCount, score('lineItems'), p.complexity.commodityGroupCount,
        score('commodity'), score('supplier'), score('obsolescence'), score('otherEng'), p.complexity.rangeBoms ?? (na('rangeBoms') ? 'N/A' : null),
        p.tagIds.map((t) => L.tagById.get(t)?.name).join('; '), p.isRefresh ? 'Yes' : 'No', p.originalId, na('firstPass') ? 'N/A' : p.firstPass.status, p.firstPass.reason, p.deliveryException?.reason, p.source,
        historical ? null : p.notes.map((n) => `[${n.at.slice(0, 10)} ${n.author}] ${n.text}`).join(' | '),
        ...custom.map((c) => customCsvValue(c, p.custom?.[c.id])),
      ];
    });
    downloadText(`bp-tracker-all-proposals-${todayISO()}.csv`, toCSV([head, ...rows]));
  };

  const exportSummary = () => {
    const today = todayISO();
    const year = Number(today.slice(0, 4));
    const rows = buildRows(data.proposals, { config: L.config, categories: L.categories, settings: data.settings, today });
    const out: (string | number | null)[][] = [['Year', 'Month', 'Scope', 'Incoming', 'Completed', 'On-time %', 'First-pass %', 'Avg lead time', 'Refreshes', 'Avg complexity']];
    const scopes: { label: string; employeeIds: string[]; categoryIds: CategoryId[] }[] = [
      { label: 'Team', employeeIds: [], categoryIds: [] },
      ...L.employees.map((e) => ({ label: e.displayName, employeeIds: [e.id], categoryIds: [] as CategoryId[] })),
      ...L.categories.map((c) => ({ label: c.name, employeeIds: [], categoryIds: [c.id] })),
    ];
    for (const s of scopes) {
      const dims = { employeeIds: s.employeeIds, categoryIds: s.categoryIds, tiers: [], refresh: 'all' as const };
      const series = (m: Parameters<typeof monthlySeries>[3]) => monthlySeries(rows, year, dims, m, today);
      const inc = series('incoming'), comp = series('completed'), ot = series('onTime'), fp = series('firstPass'), lt = series('leadTime'), rf = series('refreshes'), cx2 = series('complexity');
      for (let i = 0; i < 12; i++) {
        if (inc[i].future) continue;
        const pc = (v: number | null) => (v == null ? '' : Math.round(v * 1000) / 10);
        out.push([year, MONTHS_SHORT[i], s.label, inc[i].value, comp[i].value, pc(ot[i].value), pc(fp[i].value), lt[i].value == null ? '' : Math.round(lt[i].value! * 10) / 10, rf[i].value, cx2[i].value == null ? '' : Math.round(cx2[i].value! * 10) / 10]);
      }
      const ytd = completedIn(rows, { ...dims, start: `${year}-01-01`, end: today });
      out.push([year, 'YTD', s.label, '', ytd.length, onTimeStats(ytd).rate == null ? '' : Math.round(onTimeStats(ytd).rate! * 1000) / 10, firstPassStats(ytd).rate == null ? '' : Math.round(firstPassStats(ytd).rate! * 1000) / 10, leadStats(ytd).avg == null ? '' : Math.round(leadStats(ytd).avg! * 10) / 10, ytd.filter((r) => r.p.isRefresh).length, '']);
    }
    downloadText(`bp-tracker-analytics-summary-${year}.csv`, toCSV(out));
  };

  return (
    <section className="config-section">
      <h2>Data management</h2>
      <div className="data-stats">
        <div><span className="big-num">{data.proposals.length}</span><span className="big-lbl">proposals stored</span></div>
        <div><span className="big-num">{bySource.user}</span><span className="big-lbl">added by the team</span></div>
        <div><span className="big-num">{bySource.import}</span><span className="big-lbl">imported</span></div>
      </div>
      <div className="action-grid">
        <ActionCard title="Import proposals" body="CSV per category with column mapping, preview, validation and duplicate checks." button={<Button icon={<IconUpload size={16} />} onClick={() => setImportOpen(true)}>Import CSV</Button>} />
        <ActionCard title="Export proposal records" body="Every proposal with all fields, notes and tags, one row per refresh round (opens in Excel)." button={<Button icon={<IconDownload size={16} />} onClick={exportAll}>Export CSV</Button>} />
        <ActionCard title="Export analytical summary" body="Monthly and YTD metrics for the team, each employee and each category." button={<Button icon={<IconDownload size={16} />} onClick={exportSummary}>Export summary</Button>} />
      </div>
      <ImportWizard open={importOpen} onClose={() => setImportOpen(false)} />
    </section>
  );
}

function ActionCard({ title, body, button, danger }: { title: string; body: React.ReactNode; button: React.ReactNode; danger?: boolean }) {
  return (
    <div className={cx('action-card', danger && 'is-danger')}>
      <div>
        <h3>{title}</h3>
        <p className="muted small">{body}</p>
      </div>
      {button}
    </div>
  );
}

