import { DEFAULT_SETTINGS, MODULAR_UPDATE_NOTE } from './defaults';
import { defaultLtaGoal, LTA_GOAL_ID, withTarget } from './goals';
import { same } from './merge';
import type { Agreement, AppData, Goal, Proposal, Settings, UpdateNote } from './types';

/**
 * Fill fields added in later versions so older saved, shared or imported data still loads.
 *
 * Each function returns the same object when nothing is missing. The live-sync layer relies on
 * that: it detects unsent local edits by object identity, so incoming data is normalized once,
 * at the sync boundary, before it is recorded as agreed with the server.
 */

export function normalizeProposal(p: Proposal): Proposal {
  return p.rounds && p.checklist && p.collaboratorIds ? p : { ...p, rounds: p.rounds ?? [], checklist: p.checklist ?? [], collaboratorIds: p.collaboratorIds ?? [] };
}

/** Workspaces from before goals were editable have one LTA goal, kept as a team goal. */
function upgradeGoals(s: Partial<Settings> | undefined): Goal[] {
  const goals = Array.isArray(s?.goals) ? s.goals : [];
  if (goals.some((g) => g.id === LTA_GOAL_ID)) return goals;
  return [defaultLtaGoal(typeof s?.ltaGoal === 'number' ? s.ltaGoal : undefined, s?.ltaPersonGoals), ...goals];
}

/**
 * A workspace keeps its own list of update notes, so the note for editable goals is added with the
 * goals themselves. Once the settings are saved it is an ordinary note: removing it is final.
 */
function upgradeNotes(s: Partial<Settings> | undefined): UpdateNote[] {
  const notes = s?.updateNotes;
  if (!notes) return DEFAULT_SETTINGS.updateNotes;
  return Array.isArray(s.goals) || notes.some((n) => n.id === MODULAR_UPDATE_NOTE.id) ? notes : [MODULAR_UPDATE_NOTE, ...notes];
}

export function normalizeSettings(s: Settings): Settings {
  const complete =
    s && Array.isArray(s.customColumns) && Array.isArray(s.updateNotes) && typeof s.ltaGoal === 'number' && typeof s.ltaExpiringDays === 'number' && Array.isArray(s.goals) && s.goals.some((g) => g.id === LTA_GOAL_ID);
  if (complete) return s;
  return {
    ...DEFAULT_SETTINGS,
    ...s,
    customColumns: s?.customColumns ?? [],
    updateNotes: upgradeNotes(s),
    goals: upgradeGoals(s),
    ltaGoal: typeof s?.ltaGoal === 'number' ? s.ltaGoal : DEFAULT_SETTINGS.ltaGoal,
    ltaExpiringDays: typeof s?.ltaExpiringDays === 'number' ? s.ltaExpiringDays : DEFAULT_SETTINGS.ltaExpiringDays,
  };
}

/** A browser still on the version before editable goals changes only `ltaGoal`: use it as this year's target. */
export function adoptOldGoal(prev: Settings | undefined, next: Settings, year: number): Settings {
  if (!prev || prev.ltaGoal === next.ltaGoal || !same(prev.goals, next.goals)) return next;
  return { ...next, goals: next.goals.map((g) => (g.id === LTA_GOAL_ID ? withTarget(g, year, next.ltaGoal, year) : g)) };
}

export function normalizeAgreement(a: Agreement): Agreement {
  return a;
}

export function normalizeData(data: AppData): AppData {
  return { ...data, tasks: data.tasks ?? [], agreements: (data.agreements ?? []).map(normalizeAgreement), sources: data.sources ?? [], settings: normalizeSettings(data.settings), proposals: data.proposals.map(normalizeProposal) };
}
