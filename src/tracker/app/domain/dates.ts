import type { ISODate } from './types';

/** Date helpers. All business dates are `YYYY-MM-DD` and handled in UTC to avoid DST drift. */

export function parseISO(d: ISODate): Date {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day));
}

export function toISO(d: Date): ISODate {
  return d.toISOString().slice(0, 10);
}

export function isValidISO(d: unknown): d is ISODate {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const p = parseISO(d);
  return !Number.isNaN(p.getTime()) && toISO(p) === d;
}

export function todayISO(now: Date = new Date()): ISODate {
  // Local calendar date of the viewer.
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(d: ISODate, n: number): ISODate {
  const p = parseISO(d);
  p.setUTCDate(p.getUTCDate() + n);
  return toISO(p);
}

export function diffDays(from: ISODate, to: ISODate): number {
  return Math.round((parseISO(to).getTime() - parseISO(from).getTime()) / 86_400_000);
}

export function dayOfWeek(d: ISODate): number {
  return parseISO(d).getUTCDay();
}

export function isWeekend(d: ISODate): boolean {
  const w = dayOfWeek(d);
  return w === 0 || w === 6;
}

/**
 * Business days elapsed from `from` to `to`: counts Monday–Friday dates after `from`
 * up to and including `to`, excluding configured holidays. Same day → 0.
 * Returns a negative count when `to` precedes `from`.
 */
export function businessDaysBetween(from: ISODate, to: ISODate, holidays: ISODate[] = []): number {
  const sign = from <= to ? 1 : -1;
  const [a, b] = sign === 1 ? [from, to] : [to, from];
  const hol = new Set(holidays);
  let count = 0;
  let cur = addDays(a, 1);
  // Bounded loop: lead times are days to months, never years of iteration in practice.
  for (let i = 0; i < 4000 && cur <= b; i++) {
    if (!isWeekend(cur) && !hol.has(cur)) count++;
    cur = addDays(cur, 1);
  }
  return count * sign;
}

export function addBusinessDays(d: ISODate, n: number, holidays: ISODate[] = []): ISODate {
  const hol = new Set(holidays);
  let cur = d;
  let left = n;
  while (left > 0) {
    cur = addDays(cur, 1);
    if (!isWeekend(cur) && !hol.has(cur)) left--;
  }
  return cur;
}

export function startOfMonth(d: ISODate): ISODate {
  return d.slice(0, 8) + '01';
}

export function endOfMonth(year: number, month: number): ISODate {
  // month: 1–12
  return toISO(new Date(Date.UTC(year, month, 0)));
}

export function monthKey(d: ISODate): string {
  return d.slice(0, 7);
}

/** Monday of the week containing `d`. */
export function startOfWeek(d: ISODate): ISODate {
  const w = dayOfWeek(d);
  return addDays(d, w === 0 ? -6 : 1 - w);
}

export const MONTHS_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
export const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const FMT_SHORT = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const FMT_FULL = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export function fmtDate(d: ISODate | null | undefined, withYear = false): string {
  if (!d || !isValidISO(d)) return '—';
  return (withYear ? FMT_FULL : FMT_SHORT).format(parseISO(d));
}

export function fmtDateTime(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function relativeDays(d: ISODate, today: ISODate): string {
  const n = diffDays(today, d);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  if (n < 0) return `${-n}d overdue`;
  return `In ${n}d`;
}
