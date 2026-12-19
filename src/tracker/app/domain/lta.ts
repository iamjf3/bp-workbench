import { addDays, diffDays, fmtDate, isValidISO } from './dates';
import type { Agreement, Employee, ISODate, LtaPerson, LtaRole } from './types';

/**
 * Price agreement and long-term agreement (LTA) rules shared by the Price Agreements page,
 * Analytics and the store.
 *
 * A price agreement runs at least 6 months, from the day it was received to its expiration. One
 * running 12 months or more, or with no end date, is an LTA; a shorter one can be marked as an LTA
 * by hand. Only LTAs count toward the yearly goal.
 *
 * Status is always derived from the dates, never stored, so it can't go stale:
 *   expired   the end date has passed
 *   expiring  the end date is within the "expiring soon" window (Configuration)
 *   active    everything else, including agreements with no end date
 */

export type LtaStatus = 'active' | 'expiring' | 'expired';

export function ltaStatus(a: Pick<Agreement, 'expiresDate'>, today: ISODate, expiringDays: number): LtaStatus {
  if (!a.expiresDate) return 'active';
  if (a.expiresDate < today) return 'expired';
  return diffDays(today, a.expiresDate) <= expiringDays ? 'expiring' : 'active';
}

export const LTA_STATUS_LABEL: Record<LtaStatus, string> = { active: 'Active', expiring: 'Expiring soon', expired: 'Expired' };

/** Same person whether they were picked from the team or typed. */
export function personKey(p: LtaPerson): string {
  return p.employeeId ? `emp:${p.employeeId}` : `name:${p.name.trim().toLowerCase()}`;
}

/** Current display name: a teammate's latest name, otherwise the typed name. */
export function personName(p: LtaPerson, empById: Map<string, Employee>): string {
  return (p.employeeId && empById.get(p.employeeId)?.displayName) || p.name;
}

/** Roles for people on an LTA who aren't on the team. */
export const LTA_ROLES: { id: LtaRole; label: string; short: string; plural: string }[] = [
  { id: 'scpm', label: 'Supply Chain Project Manager', short: 'Supply Chain PM', plural: 'Supply Chain Project Managers' },
  { id: 'buyer', label: 'Buyer', short: 'Buyer', plural: 'Buyers' },
  { id: 'other', label: 'Other', short: 'Other', plural: 'Others' },
];

/** The person's role, or null for a teammate. */
export function roleOf(p: LtaPerson) {
  return p.employeeId ? null : LTA_ROLES.find((r) => r.id === p.role) ?? LTA_ROLES[0];
}

/** Shortest price agreement, in months. */
export const MIN_TERM_MONTHS = 6;
/** A term this long or longer makes an agreement an LTA. */
export const LTA_TERM_MONTHS = 12;

type Term = Pick<Agreement, 'signedDate' | 'expiresDate'>;

/**
 * Last day of a term of whole months from `start` (the day before the same date that many months
 * later). A date the later month doesn't have, such as Feb 29 or Aug 31, rolls to the 1st after it.
 */
export function termEndMonths(start: ISODate, months: number): ISODate | null {
  if (!isValidISO(start)) return null;
  const total = Number(start.slice(0, 4)) * 12 + Number(start.slice(5, 7)) - 1 + months;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  let same = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}${start.slice(7)}`;
  if (!isValidISO(same)) same = m === 12 ? `${y + 1}-01-01` : `${String(y).padStart(4, '0')}-${String(m + 1).padStart(2, '0')}-01`;
  return addDays(same, -1);
}

/** End date for a term of whole years from the received date (the day before the anniversary). */
export function termEnd(signed: ISODate, years: number): ISODate | null {
  return termEndMonths(signed, years * 12);
}

/** Whether the term covers at least `months` whole months. No end date always does. */
export function runsAtLeast(a: Term, months: number): boolean {
  if (!a.expiresDate) return true;
  const end = termEndMonths(a.signedDate, months);
  return !!end && a.expiresDate >= end;
}

/** Whole months the term covers; null with no end date. */
export function termMonths(a: Term): number | null {
  if (!a.expiresDate) return null;
  if (!isValidISO(a.signedDate) || a.expiresDate < a.signedDate) return 0;
  let n = (Number(a.expiresDate.slice(0, 4)) - Number(a.signedDate.slice(0, 4))) * 12 + Number(a.expiresDate.slice(5, 7)) - Number(a.signedDate.slice(5, 7));
  while (n > 0 && !runsAtLeast(a, n)) n--;
  while (runsAtLeast(a, n + 1)) n++;
  return n;
}

/** "8 mo", "1 yr", "2.5 yr" or "No end date". */
export function termLabel(a: Term): string {
  const n = termMonths(a);
  if (n == null) return 'No end date';
  if (n < 1) return 'Under 1 mo';
  if (n < 12) return `${n} mo`;
  return `${Number((n / 12).toFixed(1))} yr`;
}

/** Runs 12 months or more, so it is an LTA whatever the toggle says. */
export function isLongTerm(a: Term): boolean {
  return runsAtLeast(a, LTA_TERM_MONTHS);
}

/** An LTA: 12 months or more, or marked as one by hand. */
export function isLta(a: Term & Pick<Agreement, 'lta'>): boolean {
  return isLongTerm(a) || a.lta === true;
}

/** Shorter than a price agreement may be. Older records can be; new and changed dates can't. */
export function underMinimum(a: Term): boolean {
  return !runsAtLeast(a, MIN_TERM_MONTHS);
}

/** Whether the goal checkbox is on. Only LTAs count, so see countsTowardGoal. */
export function goalChecked(a: Pick<Agreement, 'countsTowardGoal'>): boolean {
  return a.countsTowardGoal !== false;
}

/** LTAs count toward the yearly goal unless someone unchecked it. Other price agreements never do. */
export function countsTowardGoal(a: Term & Pick<Agreement, 'lta' | 'countsTowardGoal'>): boolean {
  return isLta(a) && goalChecked(a);
}

/**
 * What stops an agreement from being saved, as messages. The editor and the spreadsheet import
 * both use it. `checkTerm` is off when an older record is saved with its dates unchanged.
 */
export function agreementIssues(
  v: { supplier: string; partNumbers: string[]; owner: LtaPerson | null | undefined; signedDate: string | null; expiresDate: string | null },
  checkTerm = true,
): string[] {
  const out: string[] = [];
  if (!v.supplier.trim()) out.push('Add the supplier.');
  if (!v.partNumbers.length) out.push('Add at least one part number.');
  if (!v.owner?.name.trim()) out.push('Choose who owns this agreement.');
  if (!v.signedDate || !isValidISO(v.signedDate)) out.push('Add the date it was received.');
  else if (v.expiresDate && v.expiresDate < v.signedDate) out.push('The expiration date is before the received date.');
  else if (checkTerm && v.expiresDate && underMinimum({ signedDate: v.signedDate, expiresDate: v.expiresDate }))
    out.push(`Price Agreements run at least ${MIN_TERM_MONTHS} months. Set the expiration to ${fmtDate(termEndMonths(v.signedDate, MIN_TERM_MONTHS), true)} or later.`);
  return out;
}

export function fromEmployee(e: Employee): LtaPerson {
  return { employeeId: e.id, name: e.displayName };
}

/** Everyone on an agreement, owner first. */
export function people(a: Agreement): LtaPerson[] {
  return [a.owner, ...a.collaborators];
}

export function involves(a: Agreement, key: string): boolean {
  return people(a).some((p) => personKey(p) === key);
}

export function signedBetween(list: Agreement[], start: ISODate, end: ISODate): Agreement[] {
  return list.filter((a) => a.signedDate >= start && a.signedDate <= end);
}

/** Split "A-1, A-2" or one per line into clean, unique part numbers. */
export function parsePartNumbers(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[\n,;]+/)) {
    const v = raw.trim();
    if (v && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v);
  }
  return out;
}

export function isLink(ref: string): boolean {
  return /^https?:\/\/\S+$/i.test(ref.trim());
}

/**
 * Goal progress for a calendar year: LTAs received so far, and where an even pace would be by
 * `asOf`. Past years use the whole year; future years expect nothing yet. LTAs that don't count
 * toward the goal are left out and reported as `offGoal`; other price agreements aren't counted.
 */
export function goalProgress(list: Agreement[], year: number, goal: number, today: ISODate) {
  const start = `${year}-01-01`;
  const end = `${year}-12-31`;
  const made = signedBetween(list, start, end).filter(isLta);
  const signed = made.filter(countsTowardGoal).length;
  const asOf = today < start ? null : today > end ? end : today;
  const yearDays = diffDays(start, end) + 1;
  const elapsed = asOf ? diffDays(start, asOf) + 1 : 0;
  const pace = goal * (elapsed / yearDays);
  return { signed, offGoal: made.length - signed, goal, pace, remaining: Math.max(0, goal - signed), ahead: signed - pace, complete: asOf === end, pct: goal > 0 ? signed / goal : null };
}

/** "3 to go", "Goal met" or "Goal met, 2 over". */
export function goalLeft(signed: number, goal: number): string {
  if (signed < goal) return `${goal - signed} to go`;
  return signed > goal ? `Goal met, ${signed - goal} over` : 'Goal met';
}

/** LTAs counted toward the goal in a year, per owner (by `personKey`). Adds up to the goal count. */
export function goalByOwner(list: Agreement[], year: number): Map<string, number> {
  const m = new Map<string, number>();
  for (const a of signedBetween(list, `${year}-01-01`, `${year}-12-31`)) if (countsTowardGoal(a)) m.set(personKey(a.owner), (m.get(personKey(a.owner)) ?? 0) + 1);
  return m;
}

/** LTAs counted in a year, or with `samePoint` only up to today's month and day in that year. */
export function signedByNow(list: Agreement[], year: number, today: ISODate, samePoint = false): number {
  return signedBetween(list, `${year}-01-01`, samePoint ? `${year}${today.slice(4)}` : `${year}-12-31`).filter(countsTowardGoal).length;
}

/**
 * Scale for the goal bar: runs about a third past the goal (15 shows up to 20) so the goal has a
 * line of its own, and further when more than that were signed.
 */
export function goalScale(goal: number, signed: number): { max: number; ticks: number[] } {
  const reach = Math.max(1, (goal * 4) / 3, signed);
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500].find((s) => reach / s <= 5) ?? Math.ceil(reach / 5);
  const n = Math.ceil(reach / step);
  return { max: n * step, ticks: Array.from({ length: n + 1 }, (_, i) => i * step) };
}

/** Running total of agreements that count toward the goal, by the end of each month (null for months still to come). */
export function cumulativeByMonth(list: Agreement[], year: number, today: ISODate): (number | null)[] {
  const out: (number | null)[] = [];
  let total = 0;
  for (let m = 1; m <= 12; m++) {
    const key = `${year}-${String(m).padStart(2, '0')}`;
    if (key > today.slice(0, 7)) {
      out.push(null);
      continue;
    }
    total += list.filter((a) => countsTowardGoal(a) && a.signedDate.startsWith(key)).length;
    out.push(total);
  }
  return out;
}

export interface PersonTally {
  key: string;
  person: LtaPerson;
  owned: number;
  collaborated: number;
  /** Owned LTAs that count toward the goal. Adds up to the goal count across everyone. */
  towardGoal: number;
}

/** LTAs per person: as owner and as collaborator. Teammates first (team order), then everyone else by count. */
export function tallyPeople(list: Agreement[], employees: Employee[]): PersonTally[] {
  const m = new Map<string, PersonTally>();
  const bump = (p: LtaPerson, field: 'owned' | 'collaborated') => {
    const k = personKey(p);
    const t = m.get(k) ?? { key: k, person: p, owned: 0, collaborated: 0, towardGoal: 0 };
    t[field]++;
    m.set(k, t);
    return t;
  };
  for (const a of list) {
    const owner = bump(a.owner, 'owned');
    if (countsTowardGoal(a)) owner.towardGoal++;
    for (const c of a.collaborators) bump(c, 'collaborated');
  }
  const order = new Map(employees.map((e) => [`emp:${e.id}`, e.order]));
  return [...m.values()].sort((a, b) => {
    const oa = order.get(a.key);
    const ob = order.get(b.key);
    if (oa != null && ob != null) return oa - ob;
    if (oa != null) return -1;
    if (ob != null) return 1;
    return b.owned + b.collaborated - (a.owned + a.collaborated) || a.person.name.localeCompare(b.person.name);
  });
}

/** Term buttons in the editor, in months. */
export const TERM_PRESETS = [6, 12, 24, 36, 60];

/** "6 mo", "1 yr". */
export const presetLabel = (months: number) => (months < 12 ? `${months} mo` : `${months / 12} yr`);

/** True for "yes", "y", "true", "1", "x", "LTA"; false for "no", "n", "false", "0" or blank; null otherwise. */
export function parseYesNo(raw: string): boolean | null {
  const s = raw.trim().toLowerCase();
  if (!s || ['no', 'n', 'false', '0', '-'].includes(s)) return false;
  if (['yes', 'y', 'true', '1', 'x', 'lta', '✓', 'checked'].includes(s)) return true;
  return null;
}
