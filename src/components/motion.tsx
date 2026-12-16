"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  type HTMLAttributes,
  type ReactNode,
} from "react";

/**
 * The tracker's motion, for the workbench's own controls: a selection highlight that glides
 * between options instead of jumping, and a switch whose thumb slides. Plain CSS transforms, so
 * it stays smooth on any computer and turns off for people who ask for reduced motion.
 */

type Box = { x: number; y: number; w: number; h: number };
const ACTIVE = '[data-active="true"], .selected, [aria-selected="true"], [aria-pressed="true"]';

/** Measures the selected child and returns where the highlight should sit. */
function useSlide(activeKey: unknown) {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [animate, setAnimate] = useState(false);
  const measure = useCallback(() => {
    const active = element?.querySelector<HTMLElement>(
      `:scope > ${ACTIVE.split(", ").join(", :scope > ")}`,
    );
    if (!active) return setBox(null);
    const next = {
      x: active.offsetLeft,
      y: active.offsetTop,
      w: active.offsetWidth,
      h: active.offsetHeight,
    };
    setBox((was) =>
      was && was.x === next.x && was.y === next.y && was.w === next.w && was.h === next.h
        ? was
        : next,
    );
  }, [element]);
  // Measured before paint, so the glide starts on the same frame as the click.
  useLayoutEffect(measure, [activeKey, measure]);
  useEffect(() => {
    if (!element) return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const child of Array.from(element.children)) observer.observe(child);
    void document.fonts?.ready.then(measure);
    // Transitions start after the first placement, so the highlight never flies in on load.
    const timer = setTimeout(() => setAnimate(true), 60);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [element, measure]);
  return { ref: setElement, box, animate };
}

/**
 * A row of options (segmented buttons or tabs) with a highlight that slides to the selected one.
 * The selected child is the one marked `.selected`, `aria-selected`, `aria-pressed` or `data-active`.
 */
export function SlideGroup({
  active,
  variant = "fill",
  className = "",
  children,
  ...rest
}: {
  active: unknown;
  variant?: "fill" | "underline";
  className?: string;
  children: ReactNode;
} & HTMLAttributes<HTMLDivElement>) {
  const slide = useSlide(active);
  const box = slide.box;
  return (
    <div ref={slide.ref} className={`${className} slide-group slide-group-${variant}`} {...rest}>
      {box ? (
        <span
          aria-hidden="true"
          className={`slide-thumb slide-thumb-${variant}${slide.animate ? " is-anim" : ""}`}
          style={
            variant === "underline"
              ? { transform: `translateX(${box.x}px)`, width: box.w }
              : { transform: `translate(${box.x}px, ${box.y}px)`, width: box.w, height: box.h }
          }
        />
      ) : null}
      {children}
    </div>
  );
}

/** An on/off switch. It is a real checkbox underneath, so keyboards and screen readers work. */
export function Switch({
  checked,
  onChange,
  label,
  hint,
  disabled = false,
  busy = false,
  hideLabel = false,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  hint?: ReactNode;
  disabled?: boolean;
  busy?: boolean;
  /** Keep the label for screen readers only, for a switch in a table cell. */
  hideLabel?: boolean;
}) {
  return (
    <label className={`switch${disabled ? " is-disabled" : ""}${busy ? " is-busy" : ""}`}>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        aria-checked={checked}
        disabled={disabled || busy}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="switch-track" aria-hidden="true">
        <span className="switch-thumb" />
      </span>
      <span className={hideLabel ? "switch-text sr-only" : "switch-text"}>
        <span className="switch-label">{label}</span>
        {hint ? <small>{hint}</small> : null}
      </span>
    </label>
  );
}
