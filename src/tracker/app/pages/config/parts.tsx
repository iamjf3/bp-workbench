import type { ReactNode } from 'react';
import { ColorPicker, Popover, usePopover } from '../../ui/primitives';

/** Small pieces shared by the Configuration sections. */

export function ColorButton({ color, onChange, swatches, label }: { color: string; onChange: (c: string) => void; swatches: string[]; label: string }) {
  const pop = usePopover();
  return (
    <>
      <button type="button" className="color-btn" style={{ background: color }} onClick={pop.toggle} aria-label={`${label} color ${color}`} data-tip="Change color" />
      <Popover anchor={pop.anchor} open={pop.open} onClose={pop.close} width={268}>
        <div className="pad-sm">
          <ColorPicker value={color} swatches={swatches} onChange={onChange} />
        </div>
      </Popover>
    </>
  );
}

export function OrderButtons({ name, first, last, onMove }: { name: string; first: boolean; last: boolean; onMove: (dir: -1 | 1) => void }) {
  return (
    <span className="order-btns">
      <button type="button" className="icon-btn icon-btn-sm" disabled={first} onClick={() => onMove(-1)} aria-label={`Move ${name} earlier`}>↑</button>
      <button type="button" className="icon-btn icon-btn-sm" disabled={last} onClick={() => onMove(1)} aria-label={`Move ${name} later`}>↓</button>
    </span>
  );
}

export function SettingRow({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="setting-row">
      <div>
        <div className="setting-title">{title}</div>
        {hint && <div className="muted small">{hint}</div>}
      </div>
      <div className="setting-control">{children}</div>
    </div>
  );
}
