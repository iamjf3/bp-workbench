import { TooltipLayer } from './ui/Tooltip';
import { useEffect, useMemo, useRef, useState } from 'react';
import { searchCustom } from './domain/columns';
import { fmtDate } from './domain/dates';
import { useLookups } from './state/hooks';
import { store, useData, useStore } from './state/store';
import { dismissToast, getUI, openProposal, setUI, toast, useUI } from './state/ui';
import { IconSearch, IconX } from './ui/icons';
import { CategoryChip, Portal, cx } from './ui/primitives';
import { ProposalDrawer } from './ui/ProposalDrawer';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { AddRefreshModal, NewActionModal } from './ui/NewActionModal';
import { TaskDrawer } from './ui/TaskDrawer';
import { RecordsDrawer } from './ui/RecordsDrawer';
import { DeleteDialog } from './ui/DeleteDialog';
import { Overview } from './pages/Overview';
import { TrackerToolbar } from '../tracker-toolbar';
import { Board } from './pages/Board';
import { Tracker } from './pages/Tracker';
import { Analytics } from './pages/Analytics';
import { Configuration } from './pages/Configuration';
import { About, currentVersion } from './pages/About';
import { Ltas } from './pages/Ltas';
import { Sources } from './pages/Sources';

/** `short` is the phone bottom-menu label (six items share a 375px-wide bar). */
const NAV: { key: string; label: string; short?: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'board', label: 'Action Item Board' },
  { key: 'tracker', label: 'Proposal Tracker', short: 'Tracker' },
  { key: 'ltas', label: 'Price Agreements', short: 'Agreements' },
  { key: 'sources', label: 'Alternate Sources', short: 'Sources' },
  { key: 'analytics', label: 'Analytics' },
  { key: 'config', label: 'Configuration', short: 'Config' },
  { key: 'about', label: 'About' },
];

export function App() {
  const ready = useStore((s) => s.ready);
  const route = useUI((s) => s.route);
  const page = route.path[0];
  const layerKey = useUI((s) => [s.drawerId, s.refreshFrom, !!s.records, !!s.newProposal, s.searchOpen].join());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const typing = /INPUT|TEXTAREA|SELECT/.test(target.tagName) || target.isContentEditable;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setUI({ searchOpen: true });
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !typing && !e.shiftKey) {
        const label = store.undo();
        if (label) toast(`Undid: ${label}`);
      } else if (!typing && e.key === 'n' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        setUI({ newProposal: {} });
      } else if (!typing && e.key === '/') {
        e.preventDefault();
        setUI({ searchOpen: true });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
    const name = NAV.find((n) => n.key === page)?.label;
    document.title = name ? `${name} · Proposal Workbench` : 'Proposal Workbench';
  }, [page]);

  return (
    <div className="app">
      
      <TrackerToolbar />
      <div className="main" key={page}>
        <ErrorBoundary resetKey={`${route.path.join('/')}?${route.query}`}>
          {!ready ? (
            <div className="loading" role="status">
              <div className="loading-bar" />
              Loading data…
            </div>
          ) : page === 'board' ? (
            <Board />
          ) : page === 'tracker' ? (
            <Tracker />
          ) : page === 'analytics' ? (
            <Analytics />
          ) : page === 'config' ? (
            <Configuration />
          ) : page === 'ltas' ? (
            <Ltas />
          ) : page === 'sources' ? (
            <Sources />
          ) : page === 'about' ? (
            <About />
          ) : (
            <Overview />
          )}
        </ErrorBoundary>
      </div>
      {ready && page !== 'about' && <AboutLink />}
      {ready && (
        <ErrorBoundary quiet resetKey={layerKey} onError={closeLayers}>
          <GlobalLayers />
        </ErrorBoundary>
      )}
      <Toasts />
      <TooltipLayer />
    </div>
  );
}

/** A drawer or dialog that can't be drawn is closed, so the next one opens normally. */
function closeLayers() {
  const { drawerId, records, newProposal, refreshFrom, searchOpen } = getUI();
  if (!drawerId && !records && !newProposal && !refreshFrom && !searchOpen) return;
  setUI({ drawerId: null, records: null, newProposal: null, refreshFrom: null, searchOpen: false });
  toast('That could not be opened. Your data is still saved.');
}

/** Shown under the page on narrow screens, where the top menu has no room for About. */
function AboutLink() {
  const notes = useData((d) => d.settings.updateNotes);
  const version = currentVersion(notes);
  return (
    <footer className="about-link">
      <a href="#/about">About{version && ` · ${version}`}</a>
    </footer>
  );
}

function GlobalLayers() {
  const drawerId = useUI((s) => s.drawerId);
  const records = useUI((s) => s.records);
  const np = useUI((s) => s.newProposal);
  const refreshFrom = useUI((s) => s.refreshFrom);
  const searchOpen = useUI((s) => s.searchOpen);
  return (
    <>
      <RecordsDrawer view={records} onClose={() => setUI({ records: null })} />
      <ProposalDrawer id={drawerId?.startsWith('task-') ? null : drawerId} />
      <TaskDrawer id={drawerId?.startsWith('task-') ? drawerId : null} />
      <NewActionModal open={!!np} preset={np ?? {}} onClose={() => setUI({ newProposal: null })} />
      <AddRefreshModal proposalId={refreshFrom} onClose={() => setUI({ refreshFrom: null })} />
      {searchOpen && <GlobalSearch onClose={() => setUI({ searchOpen: false })} />}
      <DeleteDialog />
    </>
  );
}

function GlobalSearch({ onClose }: { onClose: () => void }) {
  const customCols = useData((d) => d.settings.customColumns);
  const proposals = useData((d) => d.proposals);
  const L = useLookups();
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return proposals.filter((p) => p.status === 'active').sort((a, b) => (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9')).slice(0, 8);
    return proposals
      .filter((p) => p.bpNumber.toLowerCase().includes(s) || p.partNumber.toLowerCase().includes(s) || p.notes.some((n) => n.text.toLowerCase().includes(s)) || searchCustom(p.custom, customCols, s))
      .sort((a, b) => (a.status === b.status ? (b.kickoffDate ?? '').localeCompare(a.kickoffDate ?? '') : a.status === 'active' ? -1 : 1))
      .slice(0, 12);
  }, [q, proposals, customCols]);
  useEffect(() => inputRef.current?.focus(), []);
  useEffect(() => setIdx(0), [q]);
  const choose = (id: string) => {
    onClose();
    openProposal(id);
  };
  return (
    <Portal>
      <div className="overlay overlay-top" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div className="search-panel" role="dialog" aria-modal="true" aria-label="Search proposals">
          <div className="search-input">
            <IconSearch size={20} />
            <input
              ref={inputRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search by B&P number, part number, or note text"
              aria-label="Search proposals"
              onKeyDown={(e) => {
                if (e.key === 'Escape') onClose();
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setIdx((i) => Math.min(results.length - 1, i + 1));
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setIdx((i) => Math.max(0, i - 1));
                }
                if (e.key === 'Enter' && results[idx]) choose(results[idx].id);
              }}
            />
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close search">
              <IconX />
            </button>
          </div>
          <div className="search-section">{q ? `${results.length} result${results.length === 1 ? '' : 's'}` : 'Next due'}</div>
          <ul className="search-results" role="listbox">
            {results.map((p, i) => {
              const note = q && p.notes.find((n) => n.text.toLowerCase().includes(q.toLowerCase()));
              return (
                <li key={p.id}>
                  <button type="button" role="option" aria-selected={i === idx} className={cx('search-row', i === idx && 'is-on')} onMouseEnter={() => setIdx(i)} onClick={() => choose(p.id)}>
                    <span className="mono strong">{p.bpNumber}</span>
                    {p.isRefresh && <span className="mini-flag">Refresh</span>}
                    <CategoryChip category={L.catById.get(p.category)} compact />
                    <span className="search-meta">{p.partNumber}</span>
                    <span className="search-meta">{L.empById.get(p.assigneeId)?.displayName}</span>
                    <span className="search-meta right">{p.status === 'completed' ? `Completed ${fmtDate(p.completedDate)}` : `Due ${fmtDate(p.dueDate)}`}</span>
                    {note && <span className="search-note">“{note.text}”</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </Portal>
  );
}

function Toasts() {
  const toasts = useUI((s) => s.toasts);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={cx('toast', t.tone && `toast-${t.tone}`)}>
          <span>{t.message}</span>
          {t.action && (
            <button
              type="button"
              className="toast-action"
              onClick={() => {
                t.action!.run();
                dismissToast(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
          <button type="button" className="toast-x" onClick={() => dismissToast(t.id)} aria-label="Dismiss">
            <IconX size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
