import { portalHost } from '../../bridge/portal';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import type { Category, Employee, Tag, Tier, TierCode } from '../domain/types';
import { IconCheck, IconChevronDown, IconSearch, IconX } from './icons';
import { SlideIndicator, useSlideIndicator } from './slide';

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(' ');
}

/* ───────────── Buttons ───────────── */

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'quiet';
  size?: 'sm' | 'md' | 'lg';
  icon?: ReactNode;
};

export function Button({ variant = 'secondary', size = 'md', icon, className, children, type = 'button', ...rest }: BtnProps) {
  return (
    <button type={type} className={cx('btn', `btn-${variant}`, `btn-${size}`, !children && 'btn-icon', className)} {...rest}>
      {icon}
      {children != null && <span>{children}</span>}
    </button>
  );
}

export function IconButton({ label, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" className={cx('icon-btn', className)} aria-label={label} data-tip={label} {...rest}>
      {children}
    </button>
  );
}

/* ───────────── Identity atoms ───────────── */

export function Avatar({ employee, size = 28, onClick, ring }: { employee?: Employee; size?: number; onClick?: () => void; ring?: boolean }) {
  const style = { width: size, height: size, background: employee?.color ?? '#9aa3ae', fontSize: Math.round(size * 0.38) };
  const content = employee?.initials || '?';
  if (onClick) {
    return (
      <button type="button" className={cx('avatar', ring && 'avatar-ring')} style={style} onClick={onClick} aria-label={`${employee?.displayName ?? 'Employee'} settings`}>
        {content}
      </button>
    );
  }
  return (
    <span className={cx('avatar', ring && 'avatar-ring')} style={style} aria-hidden="true">
      {content}
    </span>
  );
}

export function EmployeeName({ employee, size = 22 }: { employee?: Employee; size?: number }) {
  return (
    <span className="emp-name">
      <Avatar employee={employee} size={size} />
      <span>{employee?.displayName ?? 'Unassigned'}</span>
    </span>
  );
}

export function TagChip({ tag, onRemove }: { tag: Tag; onRemove?: () => void }) {
  return (
    <span className="tag" style={{ ['--tag' as string]: tag.color }}>
      <span className="tag-dot" />
      {tag.name}
      {onRemove && (
        <button type="button" className="tag-x" onClick={onRemove} aria-label={`Remove ${tag.name}`}>
          <IconX size={12} />
        </button>
      )}
    </span>
  );
}

export function CategoryChip({ category, compact }: { category?: Category; compact?: boolean }) {
  if (!category) return null;
  return (
    <span className={cx('cat-chip', compact && 'cat-chip-compact')} style={{ ['--cat' as string]: category.color }}>
      <span className="cat-swatch" />
      {category.name}
    </span>
  );
}

export function TierBadge({ tier, tiers, showLabel, incomplete, na }: { tier: TierCode | null; tiers: Tier[]; showLabel?: boolean; incomplete?: boolean; na?: boolean }) {
  if (na) return <span className="tier tier-na" title="Complexity was not tracked for this record">N/A</span>;
  if (!tier) {
    return incomplete ? <span className="tier tier-none" title="Complexity assessment incomplete">Unscored</span> : null;
  }
  const t = tiers.find((x) => x.code === tier);
  return (
    <span className="tier" style={{ ['--tier' as string]: t?.color ?? '#888' }} title={t ? `${t.code} — ${t.label}` : tier}>
      <span className="tier-code">{tier}</span>
      {showLabel && t && <span className="tier-label">{t.label}</span>}
    </span>
  );
}

/* ───────────── Layering: portal, modal, drawer, popover ───────────── */

export function Portal({ children }: { children: ReactNode }) {
  return createPortal(children, portalHost());
}

/** Open layers (popover, modal, drawer), newest last. Escape closes only the topmost. */
const escapeStack: { current: () => void }[] = [];
let escapeBound = false;

function useEscape(onEscape: () => void, active = true) {
  const ref = useRef(onEscape);
  ref.current = onEscape;
  useEffect(() => {
    if (!active) return;
    const entry = { get current() { return ref.current; } };
    escapeStack.push(entry);
    if (!escapeBound) {
      escapeBound = true;
      window.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || !escapeStack.length) return;
        e.stopPropagation();
        escapeStack[escapeStack.length - 1].current();
      });
    }
    return () => {
      const i = escapeStack.indexOf(entry);
      if (i >= 0) escapeStack.splice(i, 1);
    };
  }, [active]);
}

/** Keeps focus inside a dialog and restores it on close. */
function useFocusTrap(ref: React.RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    if (!active) return;
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const first = el?.querySelector<HTMLElement>('[data-autofocus]') ?? el?.querySelector<HTMLElement>('input, select, textarea, button:not([disabled])');
    setTimeout(() => first?.focus(), 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !el) return;
      const f = [...el.querySelectorAll<HTMLElement>('a, button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((n) => n.offsetParent !== null);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) {
        e.preventDefault();
        f[f.length - 1].focus();
      } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) {
        e.preventDefault();
        f[0].focus();
      }
    };
    el?.addEventListener('keydown', onKey);
    return () => {
      el?.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, [active, ref]);
}

/** Mount/unmount with exit animation. */
function usePresence(open: boolean, ms = 200) {
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    if (open) {
      setMounted(true);
      setClosing(false);
    } else if (mounted) {
      setClosing(true);
      const t = setTimeout(() => {
        setMounted(false);
        setClosing(false);
      }, ms);
      return () => clearTimeout(t);
    }
  }, [open, mounted, ms]);
  return { mounted, closing };
}

export function Modal({ open, onClose, title, children, footer, width = 620 }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; width?: number }) {
  const { mounted, closing } = usePresence(open);
  const ref = useRef<HTMLDivElement>(null);
  useEscape(onClose, open);
  useFocusTrap(ref, open && mounted);
  const titleId = useId();
  if (!mounted) return null;
  return (
    <Portal>
      <div className={cx('overlay', closing && 'is-closing')} inert={!open} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
        <div ref={ref} className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId} style={{ width: '100%', maxWidth: width }}>
          <header className="modal-head">
            <h2 id={titleId}>{title}</h2>
            <IconButton label="Close" onClick={onClose}>
              <IconX />
            </IconButton>
          </header>
          <div className="modal-body">{children}</div>
          {footer && <footer className="modal-foot">{footer}</footer>}
        </div>
      </div>
    </Portal>
  );
}

export function Drawer({ open, onClose, children, width = 680, label }: { open: boolean; onClose: () => void; children: ReactNode; width?: number; label: string }) {
  const { mounted, closing } = usePresence(open, 240);
  const ref = useRef<HTMLDivElement>(null);
  useEscape(onClose, open);
  useFocusTrap(ref, open && mounted);
  if (!mounted) return null;
  return (
    <Portal>
      <div className={cx('drawer-scrim', closing && 'is-closing')} onMouseDown={onClose} />
      <aside ref={ref} inert={!open} className={cx('drawer', closing && 'is-closing')} style={{ width }} role="dialog" aria-modal="true" aria-label={label}>
        {children}
      </aside>
    </Portal>
  );
}

/** Anchored popover. Positions below the anchor and flips when there is no room. */
export function Popover({
  anchor,
  open,
  onClose,
  children,
  align = 'start',
  width,
}: {
  anchor: HTMLElement | null;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  align?: 'start' | 'end';
  width?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number } | null>(null);
  useEscape(onClose, open);
  useLayoutEffect(() => {
    if (!open || !anchor) return;
    const place = () => {
      const r = anchor.getBoundingClientRect();
      const el = ref.current;
      const w = el?.offsetWidth ?? width ?? 260;
      const h = el?.scrollHeight ?? 200;
      let left = align === 'end' ? r.right - w : r.left;
      left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
      // Below if it fits, else above if it fits, else whichever side has more room (scrolls inside).
      const below = window.innerHeight - r.bottom - 14;
      const above = r.top - 14;
      const cap = Math.min(520, window.innerHeight - 24);
      const want = Math.min(h, cap);
      const useAbove = want > below && (want <= above || above > below);
      const maxHeight = Math.min(cap, useAbove ? above : below);
      const top = useAbove ? r.top - 6 - Math.min(want, maxHeight) : r.bottom + 6;
      setPos({ top, left, maxHeight });
    };
    place();
    const raf = requestAnimationFrame(place);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, anchor, align, width]);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor?.contains(t)) return;
      onClose();
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open, onClose, anchor]);
  if (!open) return null;
  return (
    <Portal>
      <div ref={ref} className="popover" style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, width, maxHeight: pos?.maxHeight }} role="dialog">
        {children}
      </div>
    </Portal>
  );
}

export function usePopover() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const open = !!anchor;
  const toggle = useCallback((e: React.MouseEvent<HTMLElement>) => {
    const t = e.currentTarget;
    setAnchor((a) => (a ? null : t));
  }, []);
  const close = useCallback(() => setAnchor(null), []);
  return { anchor, open, toggle, close };
}

/* ───────────── Selection controls ───────────── */

export interface Option<T extends string = string> {
  value: T;
  label: string;
  color?: string;
  hint?: string;
  disabled?: boolean;
}

/** Filter dropdown with search and multi-select; empty selection = all. */
export function MultiSelect<T extends string>({
  label,
  options,
  value,
  onChange,
  searchable,
  allLabel = 'All',
  width = 260,
}: {
  label: string;
  options: Option<T>[];
  value: T[];
  onChange: (v: T[]) => void;
  searchable?: boolean;
  allLabel?: string;
  width?: number;
}) {
  const pop = usePopover();
  const [q, setQ] = useState('');
  const shown = options.filter((o) => !q || o.label.toLowerCase().includes(q.toLowerCase()));
  const summary =
    value.length === 0 ? allLabel : value.length === 1 ? options.find((o) => o.value === value[0])?.label ?? '1 selected' : `${value.length} selected`;
  const toggle = (v: T) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  return (
    <>
      <button type="button" className={cx('filter-btn', value.length > 0 && 'is-active')} onClick={pop.toggle} aria-haspopup="listbox" aria-expanded={pop.open}>
        <span className="filter-label">{label}</span>
        <span className="filter-value">{summary}</span>
        <IconChevronDown size={16} />
      </button>
      <Popover anchor={pop.anchor} open={pop.open} onClose={pop.close} width={width}>
        {searchable && (
          <div className="pop-search">
            <IconSearch size={16} />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${label.toLowerCase()}`} aria-label={`Search ${label}`} />
          </div>
        )}
        <div className="option-list" role="listbox" aria-multiselectable="true">
          {shown.map((o) => {
            const on = value.includes(o.value);
            return (
              <button type="button" key={o.value} role="option" aria-selected={on} className={cx('option', on && 'is-on')} onClick={() => toggle(o.value)}>
                <span className="check-box">{on && <IconCheck size={13} />}</span>
                {o.color && <span className="opt-swatch" style={{ background: o.color }} />}
                <span className="opt-label">{o.label}</span>
                {o.hint && <span className="opt-hint">{o.hint}</span>}
              </button>
            );
          })}
          {!shown.length && <div className="option-empty">No matches</div>}
        </div>
        {value.length > 0 && (
          <div className="pop-foot">
            <button type="button" className="link-btn" onClick={() => onChange([])}>
              Clear
            </button>
          </div>
        )}
      </Popover>
    </>
  );
}

/** Single-choice dropdown styled like MultiSelect (used for Due and Sort filters). */
export function SingleSelect<T extends string>({
  label,
  options,
  value,
  onChange,
  defaultValue,
  icon,
  width = 240,
}: {
  label: string;
  options: Option<T>[];
  value: T;
  onChange: (v: T) => void;
  /** The "no filter" value; anything else highlights the button. */
  defaultValue: T;
  icon?: ReactNode;
  width?: number;
}) {
  const pop = usePopover();
  const current = options.find((o) => o.value === value);
  return (
    <>
      <button type="button" className={cx('filter-btn', value !== defaultValue && 'is-active')} onClick={pop.toggle} aria-haspopup="listbox" aria-expanded={pop.open}>
        {icon}
        <span className="filter-label">{label}</span>
        <span className="filter-value">{current?.label ?? ''}</span>
        <IconChevronDown size={16} />
      </button>
      <Popover anchor={pop.anchor} open={pop.open} onClose={pop.close} width={width}>
        <div className="option-list" role="listbox" aria-label={label}>
          {options.map((o) => {
            const on = o.value === value;
            return (
              <button
                type="button"
                key={o.value}
                role="option"
                aria-selected={on}
                className={cx('option option-single', on && 'is-on')}
                onClick={() => {
                  onChange(o.value);
                  pop.close();
                }}
              >
                <span className="radio-dot" aria-hidden="true" />
                {o.color && <span className="opt-swatch" style={{ background: o.color }} />}
                <span className="opt-label">{o.label}</span>
                {o.hint && <span className="opt-hint">{o.hint}</span>}
              </button>
            );
          })}
        </div>
      </Popover>
    </>
  );
}

/**
 * Form dropdown: looks like an input, opens the same option list as the board filters.
 * Replaces native <select> so every dropdown shares one look.
 */
export function Select<T extends string>({
  value,
  onChange,
  options,
  label,
  size = 'md',
  variant = 'field',
  className,
  minWidth = 224,
  autoOpen,
  onClose,
  leading,
  placeholder,
}: {
  value: T;
  onChange: (v: T) => void;
  options: Option<T>[];
  /** Accessible name. */
  label: string;
  size?: 'sm' | 'md';
  /** "field" looks like an input; "cell" is borderless for table cells. */
  variant?: 'field' | 'cell';
  className?: string;
  minWidth?: number;
  /** Open immediately on mount (inline table editing). */
  autoOpen?: boolean;
  /** Called whenever the list closes, picked or not. */
  onClose?: () => void;
  leading?: ReactNode;
  /** Shown (muted) when the value is empty or not in the list. */
  placeholder?: string;
}) {
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value);
  const close = useCallback(() => {
    setOpen(false);
    onClose?.();
  }, [onClose]);
  useEffect(() => {
    if (autoOpen) setOpen(true);
  }, [autoOpen]);
  // Focus the selected option when the list opens so arrow keys work at once.
  useEffect(() => {
    if (!open) return;
    const raf = requestAnimationFrame(() => {
      const el = list.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]:not(:disabled)') ?? list.current?.querySelector<HTMLButtonElement>('button:not(:disabled)');
      el?.focus({ preventScroll: true });
      el?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(raf);
  }, [open]);
  const pick = (v: T) => {
    if (v !== value) onChange(v);
    setOpen(false);
    onClose?.();
    btn.current?.focus({ preventScroll: true });
  };
  const onListKey = (e: React.KeyboardEvent) => {
    const items = [...(list.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const go = (n: number) => {
      e.preventDefault();
      items[(n + items.length) % items.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(items.length - 1);
    else if (e.key === 'Tab') close();
  };
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={cx('select-btn', variant === 'field' ? 'input' : 'select-cell', size === 'sm' && 'input-sm', open && 'is-open', className)}
        onClick={() => (open ? close() : setOpen(true))}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
      >
        {leading}
        {current?.color && <span className="opt-swatch" style={{ background: current.color }} />}
        {placeholder != null && (!current || current.value === '') ? <span className="select-value is-placeholder">{placeholder}</span> : <span className="select-value">{current?.label ?? ''}</span>}
        <IconChevronDown size={16} />
      </button>
      <Popover anchor={open ? btn.current : null} open={open} onClose={close} width={Math.max(minWidth, btn.current?.offsetWidth ?? 0)}>
        <div ref={list} className="option-list select-list" role="listbox" aria-label={label} onKeyDown={onListKey}>
          {options.map((o) => {
            const on = o.value === value;
            return (
              <button type="button" key={o.value} role="option" aria-selected={on} disabled={o.disabled} className={cx('option option-single', on && 'is-on')} onClick={() => pick(o.value)}>
                <span className="radio-dot" aria-hidden="true" />
                {o.color && <span className="opt-swatch" style={{ background: o.color }} />}
                <span className="opt-label">{o.label}</span>
                {o.hint && <span className="opt-hint">{o.hint}</span>}
              </button>
            );
          })}
        </div>
      </Popover>
    </>
  );
}

export function Segmented<T extends string>({ options, value, onChange, label, size = 'md' }: { options: Option<T>[]; value: T; onChange: (v: T) => void; label: string; size?: 'sm' | 'md' }) {
  const slide = useSlideIndicator<HTMLDivElement>(value);
  return (
    <div ref={slide.ref} className={cx('segmented', size === 'sm' && 'segmented-sm')} role="radiogroup" aria-label={label}>
      <SlideIndicator box={slide.box} animate={slide.animate} className="seg-thumb" />
      {options.map((o) => (
        <button type="button" key={o.value} role="radio" aria-checked={value === o.value} data-active={value === o.value} className={cx('seg', value === o.value && 'is-on')} onClick={() => onChange(o.value)}>
          {o.color && <span className="opt-swatch" style={{ background: o.color }} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * After a completion the next card slides up under the pointer; hide the hover preview until the
 * pointer actually moves, so that card never looks already checked.
 */
function suppressCheckHover() {
  document.body.classList.add('suppress-check-hover');
  const clear = () => document.body.classList.remove('suppress-check-hover');
  // Ignore the tiny movements that come with the click itself.
  setTimeout(() => window.addEventListener('pointermove', clear, { once: true }), 400);
}

export function CompleteCheck({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      className={cx('complete-check', checked && 'is-checked')}
      onClick={(e) => {
        e.stopPropagation();
        if (!checked) suppressCheckHover();
        onChange();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <IconCheck size={14} />
    </button>
  );
}

export function Checkbox({ checked, onChange, label, indeterminate, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; indeterminate?: boolean; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = !!indeterminate;
  }, [indeterminate]);
  return <input ref={ref} type="checkbox" className="cb" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-label={label} onClick={(e) => e.stopPropagation()} />;
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <label className={cx('toggle', disabled && 'is-disabled')}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="toggle-track" aria-hidden="true">
        <span className="toggle-thumb" />
      </span>
      <span>{label}</span>
    </label>
  );
}

/** `group` is for fields made of several buttons: a label would pass clicks on its text to the first one. */
export function Field({ label, children, hint, required, span, group }: { label: string; children: ReactNode; hint?: ReactNode; required?: boolean; span?: 1 | 2; group?: boolean }) {
  const Tag = group ? 'div' : 'label';
  return (
    <Tag className={cx('field', span === 2 && 'field-span')} {...(group && { role: 'group', 'aria-label': label })}>
      <span className="field-label">
        {label}
        {required && <span className="req" aria-hidden="true"> *</span>}
      </span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </Tag>
  );
}

/**
 * Text input that saves when you leave it or press Enter; Escape puts the old text back. It also
 * saves if it disappears while being edited (clicking outside a popover closes it before the blur).
 */
export function CommitInput({ value, onCommit, onEnter, className, label, maxLength, placeholder, allowEmpty }: { value: string; /** Return false to refuse the change. */ onCommit: (v: string) => boolean | void; onEnter?: () => void; className?: string; label: string; maxLength?: number; placeholder?: string; allowEmpty?: boolean }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const draft = useRef<string | null>(null);
  const commit = () => {
    const v = draft.current?.trim();
    draft.current = null;
    if (v == null || v === value) return;
    if (!v && !allowEmpty) setText(value);
    // Refused, or cleared back to a default: show the saved text again.
    else if (onCommit(v) === false || !v) setText(value);
  };
  const latest = useRef(commit);
  latest.current = commit;
  useEffect(() => () => latest.current(), []);
  return (
    <input
      className={cx('input', className)}
      value={text}
      aria-label={label}
      maxLength={maxLength}
      placeholder={placeholder}
      onChange={(e) => {
        draft.current = e.target.value;
        setText(e.target.value);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
          e.currentTarget.blur();
          onEnter?.();
        }
        if (e.key === 'Escape') {
          draft.current = null;
          setText(value);
        }
      }}
    />
  );
}

/** Number input that saves when you leave it. `parse` returns null to refuse a value; empty is allowed with `onClear`. */
export function NumberCommit({ value, onCommit, onClear, parse, label, placeholder, step, className }: { value: number | null; onCommit: (n: number) => void; onClear?: () => void; parse: (text: string) => number | null; label: string; placeholder?: string; step?: number; className?: string }) {
  const saved = value == null ? '' : String(value);
  const [text, setText] = useState(saved);
  useEffect(() => setText(saved), [saved]);
  const commit = () => {
    if (text.trim() === saved) return;
    if (text.trim() === '' && onClear) return onClear();
    const n = parse(text);
    if (n == null || n === value) setText(saved);
    else onCommit(n);
  };
  return <input type="number" className={cx('input', className)} min={0} step={step} value={text} placeholder={placeholder} aria-label={label} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />;
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-title">{title}</div>
      {children && <div className="empty-body">{children}</div>}
      {action}
    </div>
  );
}

export function ColorPicker({ value, onChange, swatches }: { value: string; onChange: (c: string) => void; swatches: string[] }) {
  return (
    <div className="color-picker">
      <div className="swatches" role="radiogroup" aria-label="Color">
        {swatches.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={c.toLowerCase() === value.toLowerCase()}
            aria-label={c}
            className={cx('swatch', c.toLowerCase() === value.toLowerCase() && 'is-on')}
            style={{ background: c }}
            onClick={() => onChange(c)}
          />
        ))}
      </div>
      <label className="custom-color">
        <input type="color" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Custom color" />
        <span className="mono">{value.toUpperCase()}</span>
      </label>
    </div>
  );
}
