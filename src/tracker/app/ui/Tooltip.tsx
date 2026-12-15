import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Portal } from './primitives';

/**
 * One tooltip for the whole app: any element with `data-tip` gets it on hover or keyboard focus.
 * It is drawn at the end of the page above everything else, so rows, tables and popovers can't
 * cover or clip it. Mounted once in App.
 */
export function TooltipLayer() {
  const [tip, setTip] = useState<{ el: Element; text: string } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let current: Element | null = null;
    // After a click the tip stays away until the pointer leaves the control.
    let dismissed: Element | null = null;
    const show = (el: Element | null) => {
      if (el === current) return;
      current = el;
      const text = el?.getAttribute('data-tip');
      setTip(el && text ? { el, text } : null);
    };
    const find = (e: Event) => (e.target instanceof Element ? e.target.closest('[data-tip]') : null);
    const over = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const el = find(e);
      if (el !== dismissed) dismissed = null;
      show(el === dismissed ? null : el);
    };
    const focus = (e: FocusEvent) => {
      const el = find(e);
      if (el?.matches(':focus-visible')) show(el);
    };
    const hide = () => show(null);
    const press = (e: Event) => {
      dismissed = find(e);
      hide();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') hide();
    };
    const root = document.documentElement;
    document.addEventListener('pointerover', over);
    document.addEventListener('pointerdown', press, true);
    document.addEventListener('focusin', focus);
    document.addEventListener('focusout', hide);
    document.addEventListener('keydown', key, true);
    root.addEventListener('pointerleave', hide);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('blur', hide);
    return () => {
      document.removeEventListener('pointerover', over);
      document.removeEventListener('pointerdown', press, true);
      document.removeEventListener('focusin', focus);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('keydown', key, true);
      root.removeEventListener('pointerleave', hide);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('blur', hide);
    };
  }, []);

  // Centered under the control, above it when there is no room, and always inside the window.
  useLayoutEffect(() => {
    const el = box.current;
    if (!tip || !el) return;
    const r = tip.el.getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: h } = el;
    const below = r.bottom + 8;
    const y = below + h > window.innerHeight - 8 ? r.top - h - 8 : below;
    const x = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
    el.style.left = `${Math.round(x)}px`;
    el.style.top = `${Math.round(Math.max(8, y))}px`;
  }, [tip]);

  if (!tip) return null;
  return (
    <Portal>
      <div ref={box} className="tooltip" role="tooltip">
        {tip.text}
      </div>
    </Portal>
  );
}
