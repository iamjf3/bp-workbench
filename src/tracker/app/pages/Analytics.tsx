import { useEffect, useMemo, useRef, useState } from 'react';
import { dataYears, makePeriod, type Filters, type Period } from '../domain/analytics';
import { MONTHS_SHORT } from '../domain/dates';
import { goalYears } from '../domain/goals';
import type { TierCode } from '../domain/types';
import { useLookups } from '../state/hooks';
import { useData, useRows, useToday } from '../state/store';
import { navigate, setUI, toast, useUI, type AnalyticsState } from '../state/ui';
import { IconChevronLeft, IconChevronRight, IconDownload } from '../ui/icons';
import { Button, MultiSelect, Portal, Segmented, cx } from '../ui/primitives';
import { periodLabel } from './analytics/shared';
import { SlideIndicator, useSlideIndicator } from '../ui/slide';
import { TeamAnalytics } from './analytics/TeamAnalytics';
import { IndividualAnalytics } from './analytics/IndividualAnalytics';

export interface AnalyticsScope {
  period: Period;
  filters: Filters;
  dims: Omit<Filters, 'start' | 'end'>;
  year: number;
  today: string;
}

export function Analytics() {
  const L = useLookups();
  const rows = useRows();
  const settings = useData((d) => d.settings);
  const route = useUI((s) => s.route);
  const st = useUI((s) => s.analytics);
  const today = useToday();
  const view = route.query.get('view') === 'individual' ? 'individual' : 'team';

  // Initialize once per session from Configuration defaults; afterward the selection persists.
  useEffect(() => {
    if (!st) {
      const init: AnalyticsState = {
        kind: settings.defaultPeriod,
        year: Number(today.slice(0, 4)),
        month: Number(today.slice(5, 7)),
        customStart: `${today.slice(0, 4)}-01-01`,
        customEnd: today,
        employeeIds: [],
        categoryIds: [],
        tiers: [],
        refresh: settings.refreshDefault,
        individualId: route.query.get('employee') ?? null,
      };
      setUI({ analytics: init });
    } else if (route.query.get('employee') && route.query.get('employee') !== st.individualId) {
      setUI({ analytics: { ...st, individualId: route.query.get('employee') } });
    }
  }, [st, settings, today, route.query]);

  const focus = route.query.get('focus');
  useEffect(() => {
    if (!focus || !st) return;
    const t = setTimeout(() => document.getElementById(`sec-${focus}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
    return () => clearTimeout(t);
  }, [focus, st]);

  const goals = useData((d) => d.settings.goals);
  const agreements = useData((d) => d.agreements);
  const years = useMemo(() => {
    const list = [...dataYears(rows, today), ...goals.flatMap(goalYears), ...agreements.map((a) => Number(a.signedDate.slice(0, 4)))];
    return [Math.min(...list), Math.max(...list)];
  }, [rows, today, goals, agreements]);
  const viewSlide = useSlideIndicator<HTMLElement>(view);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [exporting, setExporting] = useState(false);
  const monthSlide = useSlideIndicator<HTMLDivElement>(st ? `${st.kind}-${st.month}` : '');

  if (!st) return null;
  const set = (patch: Partial<AnalyticsState>) => setUI({ analytics: { ...st, ...patch } });
  const period = makePeriod(st.kind, st.year, st.month, today, { start: st.customStart, end: st.customEnd });
  const dims = { employeeIds: view === 'team' ? st.employeeIds : [], categoryIds: st.categoryIds, tiers: st.tiers, refresh: st.refresh };
  const scope: AnalyticsScope = { period, filters: { ...dims, start: period.start, end: period.end }, dims, year: st.year, today };
  const todayKey = today.slice(0, 7);
  const isFutureMonth = (m: number) => `${st.year}-${String(m).padStart(2, '0')}` > todayKey;
  const filtered = st.employeeIds.length + st.categoryIds.length + st.tiers.length > 0 || st.refresh !== 'all';
  const individualId = route.query.get('employee') ?? st.individualId ?? L.activeEmployees[0]?.id ?? L.employees[0]?.id;
  const individual = L.empById.get(individualId ?? '');

  const downloadPdf = async () => {
    if (!bodyRef.current || exporting) return;
    const names = (ids: string[], map: Map<string, { name?: string; displayName?: string }>) =>
      ids.map((id) => map.get(id)?.displayName ?? map.get(id)?.name ?? id).join(', ');
    const filterParts = [
      view === 'team' && st.employeeIds.length ? `Employees: ${names(st.employeeIds, L.empById)}` : null,
      st.categoryIds.length ? `Categories: ${names(st.categoryIds, L.catById as Map<string, { name: string }>)}` : null,
      st.tiers.length ? `Tiers: ${st.tiers.join(', ')}` : null,
      st.refresh !== 'all' ? (st.refresh === 'original' ? 'Original proposals only' : 'Refreshes only') : null,
    ].filter(Boolean);
    const title = view === 'team' ? 'Team Analytics' : `Individual Analytics  |  ${individual?.displayName ?? ''}`;
    const subtitle = `${periodLabel(period).replace(/·/g, '|')}  |  ${filterParts.length ? filterParts.join('  |  ') : 'No filters'}`;
    const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    const periodSlug = st.kind === 'month' ? `${st.year}-${String(st.month).padStart(2, '0')}` : st.kind === 'custom' ? `${st.customStart}_to_${st.customEnd}` : `${st.year}-${st.kind}`;
    const filename = `bp-tracker-${view === 'team' ? 'team' : slug(individual?.displayName ?? 'individual')}-analytics-${periodSlug}.pdf`;
    setExporting(true);
    try {
      const { exportAnalyticsPdf } = await import('../ui/pdfExport');
      await exportAnalyticsPdf({ root: bodyRef.current, title, subtitle, filename, logoUrl: "/brand/jf-concept-mark.png" });
      toast(`Downloaded ${filename}`, { tone: 'success' });
    } catch {
      toast('Could not create the PDF in this browser. Use Print → Save as PDF instead.', { tone: 'error', action: { label: 'Print', run: () => window.print() } });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="page page-analytics">
      <div className="page-head">
        <h1>Analytics</h1>
        <nav ref={viewSlide.ref} className="subtabs subtabs-inline" aria-label="Analytics views">
          <SlideIndicator box={viewSlide.box} animate={viewSlide.animate} variant="underline" inset={6} className="tab-underline" />
          <a href="#/analytics?view=team" className={cx('subtab', view === 'team' && 'is-active')} data-active={view === 'team'} aria-current={view === 'team' ? 'page' : undefined}>
            Team
          </a>
          <a href="#/analytics?view=individual" className={cx('subtab', view === 'individual' && 'is-active')} data-active={view === 'individual'} aria-current={view === 'individual' ? 'page' : undefined}>
            Individual
          </a>
        </nav>
        <div className="page-actions">
          <Button icon={<IconDownload size={17} />} onClick={downloadPdf} disabled={exporting} aria-label={`Download ${view === 'team' ? 'team' : individual?.displayName ?? 'individual'} analytics as PDF`}>
            {exporting ? 'Preparing PDF…' : `Download PDF`}
          </Button>
        </div>
      </div>
      {exporting && (
        <Portal>
          <div className="pdf-overlay" role="status" aria-live="polite">
            <div className="pdf-overlay-card">
              <div className="loading-bar" />
              <b>Preparing your PDF</b>
              <span className="muted small">{view === 'team' ? 'Team analytics' : individual?.displayName} · {periodLabel(period)}</span>
            </div>
          </div>
        </Portal>
      )}

      <div className="period-bar">
        <div className="year-picker">
          <button type="button" className="icon-btn" aria-label="Previous year" disabled={st.year <= years[0]} onClick={() => set({ year: st.year - 1 })}>
            <IconChevronLeft />
          </button>
          <span className="year-value">{st.year}</span>
          <button type="button" className="icon-btn" aria-label="Next year" disabled={st.year >= years[years.length - 1]} onClick={() => set({ year: st.year + 1 })}>
            <IconChevronRight />
          </button>
        </div>
        <div ref={monthSlide.ref} className="month-strip" role="radiogroup" aria-label="Reporting period">
          <SlideIndicator box={monthSlide.box} animate={monthSlide.animate} className="month-thumb" />
          {MONTHS_SHORT.map((m, i) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={st.kind === 'month' && st.month === i + 1}
              data-active={st.kind === 'month' && st.month === i + 1}
              className={cx('month', st.kind === 'month' && st.month === i + 1 && 'is-on', isFutureMonth(i + 1) && 'is-future')}
              onClick={() => set({ kind: 'month', month: i + 1 })}
              title={isFutureMonth(i + 1) ? 'Future period — no data yet' : undefined}
            >
              {m}
            </button>
          ))}
          <span className="month-sep" />
          <button type="button" role="radio" aria-checked={st.kind === 'ytd'} data-active={st.kind === 'ytd'} className={cx('month', 'month-wide', st.kind === 'ytd' && 'is-on')} onClick={() => set({ kind: 'ytd' })}>
            YTD
          </button>
          <button type="button" role="radio" aria-checked={st.kind === 'year'} data-active={st.kind === 'year'} className={cx('month', 'month-wide', st.kind === 'year' && 'is-on')} onClick={() => set({ kind: 'year' })}>
            Full year
          </button>
          <button type="button" role="radio" aria-checked={st.kind === 'custom'} data-active={st.kind === 'custom'} className={cx('month', 'month-wide', st.kind === 'custom' && 'is-on')} onClick={() => set({ kind: 'custom' })}>
            Custom
          </button>
        </div>
        {st.kind === 'custom' && (
          <div className="custom-range">
            <input type="date" className="input input-sm" value={st.customStart} max={st.customEnd} onChange={(e) => e.target.value && set({ customStart: e.target.value })} aria-label="Custom range start" />
            <span>to</span>
            <input type="date" className="input input-sm" value={st.customEnd} min={st.customStart} onChange={(e) => e.target.value && set({ customEnd: e.target.value })} aria-label="Custom range end" />
          </div>
        )}
      </div>
      <div className="filter-bar analytics-filters">
        <div className="period-label" aria-live="polite">
          {periodLabel(period)}
        </div>
        <span className="filter-spacer" />
        {view === 'team' && (
          <MultiSelect label="Employee" options={L.employees.map((e) => ({ value: e.id, label: e.displayName + (e.active ? '' : ' (archived)'), color: e.color }))} value={st.employeeIds} onChange={(v) => set({ employeeIds: v })} />
        )}
        <MultiSelect label="Category" options={L.categories.map((c) => ({ value: c.id, label: c.name, color: c.color }))} value={st.categoryIds} onChange={(v) => set({ categoryIds: v })} />
        <MultiSelect label="Tier" options={L.config.tiers.map((t) => ({ value: t.code as TierCode, label: `${t.code} ${t.label}`, color: t.color }))} value={st.tiers} onChange={(v) => set({ tiers: v })} />
        <Segmented
          size="sm"
          label="Originals or refreshes"
          value={st.refresh}
          onChange={(v) => set({ refresh: v })}
          options={[
            { value: 'all', label: 'All' },
            { value: 'original', label: 'Originals' },
            { value: 'refresh', label: 'Refreshes' },
          ]}
        />
        {(filtered || st.kind !== settings.defaultPeriod) && (
          <button
            type="button"
            className="link-btn"
            onClick={() => set({ employeeIds: [], categoryIds: [], tiers: [], refresh: 'all', kind: settings.defaultPeriod, year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) })}
          >
            Reset
          </button>
        )}
      </div>
      <div className="analytics-body" key={view} ref={bodyRef}>
        {view === 'team' ? (
          <TeamAnalytics scope={scope} onEmployee={(id) => navigate('analytics', { view: 'individual', employee: id })} />
        ) : (
          <IndividualAnalytics scope={scope} employeeId={individualId} onSelect={(id) => navigate('analytics', { view: 'individual', employee: id })} />
        )}
      </div>
    </div>
  );
}
