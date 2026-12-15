import { useCallback, useEffect, useLayoutEffect, useState, type CSSProperties } from 'react';

const cx = (...p: (string | false | null | undefined)[]) => p.filter(Boolean).join(' ');

/**
 * Sliding selection indicator shared by the primary nav, tabs, segmented controls, the month
 * strip, the configuration nav and the 1–5 score picker. The active child is marked with
 * `data-active="true"`; the indicator measures it and glides to its position.
 */

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function useSlideIndicator<T extends HTMLElement>(activeKey: unknown) {
  // Callback ref, so containers that mount after the first render are still picked up.
  const [el, setEl] = useState<T | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [animate, setAnimate] = useState(false);

  const measure = useCallback(() => {
    if (!el) return;
    const a = el.querySelector<HTMLElement>('[data-active="true"]');
    if (!a) {
      setBox(null);
      return;
    }
    const next = { x: a.offsetLeft, y: a.offsetTop, w: a.offsetWidth, h: a.offsetHeight };
    setBox((b) => (b && b.x === next.x && b.y === next.y && b.w === next.w && b.h === next.h ? b : next));
  }, [el]);

  // Re-measure synchronously whenever the selection changes, so the slide starts immediately.
  useLayoutEffect(measure, [activeKey, measure]);

  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    for (const child of Array.from(el.children)) ro.observe(child);
    void document.fonts?.ready.then(measure);
    window.addEventListener('resize', measure);
    // Enable transitions only after the first placement so the indicator never flies in on load.
    const t = setTimeout(() => setAnimate(true), 60);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
      clearTimeout(t);
    };
  }, [el, measure]);

  return { ref: setEl, box, animate };
}

export function SlideIndicator({
  box,
  animate,
  variant = 'fill',
  inset = 0,
  className,
  style,
}: {
  box: Box | null;
  animate: boolean;
  variant?: 'fill' | 'underline';
  inset?: number;
  className?: string;
  style?: CSSProperties;
}) {
  if (!box) return null;
  const s: CSSProperties =
    variant === 'underline'
      ? { transform: `translateX(${box.x + inset}px)`, width: Math.max(0, box.w - inset * 2), ...style }
      : { transform: `translate(${box.x}px, ${box.y}px)`, width: box.w, height: box.h, ...style };
  return <span aria-hidden="true" className={cx('slide-ind', `slide-${variant}`, animate && 'is-anim', className)} style={s} />;
}
