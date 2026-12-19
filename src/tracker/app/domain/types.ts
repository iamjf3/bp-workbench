/**
 * Shared data contract for the B&P Proposal Tracker.
 *
 * Every page (Action Item Board, Proposal Tracker, Analytics, Overview) reads and
 * writes these same records through the store. There are no page-specific datasets.
 */

/** Calendar date, `YYYY-MM-DD`. Dates are timezone-free business dates. */
export type ISODate = string;
/** Timestamp, ISO-8601 with time (`toISOString()`). */
export type ISODateTime = string;

/** Id of a proposal type (Category). Any string: types can be added in Configuration. */
export type CategoryId = string;

export type CriterionId = 'lineItems' | 'commodity' | 'supplier' | 'obsolescence' | 'otherEng';
export const CRITERION_IDS: CriterionId[] = ['lineItems', 'commodity', 'supplier', 'obsolescence', 'otherEng'];

export type Score = 1 | 2 | 3 | 4 | 5;
export type TierCode = 'C1' | 'C2' | 'C3' | 'C4' | 'C5';

export interface Employee {
  id: string;
  fullName: string;
  displayName: string;
  initials: string;
  color: string;
  active: boolean;
  /** Bucket position on the Action Item Board and default ordering elsewhere. */
  order: number;
}

export interface Category {
  id: CategoryId;
  name: string;
  color: string;
  order: number;
  /** Whether the Range BOMs field and adjustment apply to this category. */
  rangeBomsApply: boolean;
  /** Whether the Planning Start Date field is shown for this category. */
  usesPlanningStart: boolean;
  /** Baseline date for lead time (completion − baseline). */
  leadTimeBaseline: 'kickoff' | 'planningStart';
  /** Criteria that count toward the weighted score for this category. */
  criteria: CriterionId[];
  /** No longer offered for new proposals. Existing records stay on the board and in analytics. */
  archived?: boolean;
  /** Column names, order and visibility on this type's tracker tab. Missing means the standard layout. */
  columns?: ColumnLayout;
}

/** Edits to a tracker's columns (see domain/columns). Keys not listed keep their standard place. */
export interface ColumnLayout {
  order: string[];
  hidden: string[];
  /** Optional columns that were turned on. */
  shown: string[];
  /** Renamed headings, by column key. */
  labels: Record<string, string>;
}

export interface Tag {
  id: string;
  name: string;
  color: string;
  order: number;
  archived: boolean;
  /** `refresh` marks the tag that mirrors the dedicated refresh designation. */
  system?: 'refresh';
}

export interface Note {
  id: string;
  at: ISODateTime;
  author: string;
  text: string;
  pinned: boolean;
  editedAt?: ISODateTime;
}

export type ActivityType =
  | 'created'
  | 'imported'
  | 'assigned'
  | 'dueDate'
  | 'dates'
  | 'tags'
  | 'complexity'
  | 'completed'
  | 'reopened'
  | 'exception'
  | 'firstPass'
  | 'refresh'
  | 'category'
  | 'recalculated'
  | 'collaborators'
  | 'checklist'
  | 'partNumber'
  | 'custom'
  | 'edited';

export interface Activity {
  id: string;
  at: ISODateTime;
  actor: string;
  type: ActivityType;
  summary: string;
}

export interface ComplexityInputs {
  /** Actual number of line items. When present it determines the line-item score. */
  lineItemCount: number | null;
  /** Actual number of commodity groups. When present it determines the commodity score. */
  commodityGroupCount: number | null;
  /** Selected 1–5 scores. `null` means not yet assessed (never treated as 0 or 1). */
  scores: Record<CriterionId, Score | null>;
  /** Actual number of Range BOMs, stored separately from the adjustment it produces. */
  rangeBoms: number | null;
}

/** Frozen result captured when a proposal is completed (historical integrity). */
export interface ComplexitySnapshot {
  configVersion: number;
  scores: Record<CriterionId, Score>;
  base: number;
  adjustment: number;
  final: number;
  rounded: number;
  tier: TierCode;
  capturedAt: ISODateTime;
}

export interface DeliveryException {
  reason: string;
  recordedAt: ISODateTime;
  recordedBy: string;
  notes?: string;
}

export interface FirstPass {
  status: 'accurate' | 'corrections';
  reason?: string;
  notes?: string;
}

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

/**
 * A completed earlier round of a proposal. When a refresh is requested the current round is
 * archived here and the same record (same card) becomes active again with the new dates, so the
 * board keeps one card per proposal while analytics still count every completed round.
 */
export interface ProposalRound {
  isRefresh: boolean;
  kickoffDate: ISODate | null;
  planningStartDate: ISODate | null;
  dueDate: ISODate | null;
  completedDate: ISODate | null;
  completedBy: string | null;
  collaboratorIds: string[];
  partNumber: string;
  /** The inputs behind the snapshot. Rounds archived by an earlier version don't have them. */
  complexity?: ComplexityInputs;
  complexitySnapshot: ComplexitySnapshot | null;
  firstPass: FirstPass;
  deliveryException: DeliveryException | null;
  untracked?: UntrackedField[];
  archivedAt: ISODateTime;
}

/**
 * Data a record never had, typically older-year sheets imported without those columns.
 * Shown as N/A and left out of the matching analytics instead of counting as blank or default.
 */
export type UntrackedField = 'complexity' | 'rangeBoms' | 'firstPass';

export interface Proposal {
  /** Stable internal identifier. B&P numbers repeat for refreshes, so they are never the key. */
  id: string;
  bpNumber: string;
  category: CategoryId;
  assigneeId: string;
  /** Position inside the assignee's bucket. */
  order: number;
  status: 'active' | 'completed';
  kickoffDate: ISODate | null;
  planningStartDate: ISODate | null;
  dueDate: ISODate | null;
  completedDate: ISODate | null;
  /** Employee who owned the proposal at completion. Analytics attribute work here. */
  completedBy: string | null;
  /** Teammates who share credit for this proposal with the owner. */
  collaboratorIds: string[];
  partNumber: string;
  tagIds: string[];
  /** True when the current round is a refresh. */
  isRefresh: boolean;
  /** For refreshes: the internal id of the original proposal, when known. */
  originalId: string | null;
  complexity: ComplexityInputs;
  complexitySnapshot: ComplexitySnapshot | null;
  firstPass: FirstPass;
  deliveryException: DeliveryException | null;
  /** Earlier completed rounds (the original, then any refreshes before the current one). */
  rounds: ProposalRound[];
  checklist: ChecklistItem[];
  /** Fields this record never tracked (shown as N/A). */
  untracked?: UntrackedField[];
  /** Values for team-defined custom columns, keyed by CustomColumn.id. */
  custom?: Record<string, CustomValue>;
  notes: Note[];
  activity: Activity[];
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
  source: 'seed' | 'user' | 'import';
}

/**
 * Someone on a long-term agreement. Teammates carry their employee id (so renames follow);
 * everyone else is a name and a role. `name` is always filled, as a readable snapshot.
 */
export interface LtaPerson {
  employeeId: string | null;
  name: string;
  /** For people who aren't on the team. Missing means Supply Chain Project Manager. */
  role?: LtaRole;
}

export type LtaRole = 'scpm' | 'buyer' | 'other';

/**
 * A price agreement with a supplier, at least 6 months long. One running 12 months or more, or
 * marked by hand, is a long-term agreement (LTA; see domain/lta). Only the record and where the
 * signed agreement is kept are tracked here; the agreement file itself is never stored in this app.
 */
export interface Agreement {
  id: string;
  supplier: string;
  partNumbers: string[];
  owner: LtaPerson;
  collaborators: LtaPerson[];
  /** Date the agreement was received. The term runs from here, and LTAs count toward that year's goal. */
  signedDate: ISODate;
  /** Optional end date; past it the agreement shows as expired. None means it runs long-term. */
  expiresDate: ISODate | null;
  /** Marked as an LTA by hand although its term is under 12 months. */
  lta?: boolean;
  /** The program the agreement supports. */
  program?: string;
  /** False when an LTA is tracked but doesn't count toward the yearly goal (e.g. a buyer's LTA). Missing means it counts. */
  countsTowardGoal?: boolean;
  /** Link or folder path to where the agreement is saved. */
  fileRef: string;
  notes: string;
  /** Values for team-defined custom columns, keyed by CustomColumn.id. */
  custom?: Record<string, CustomValue>;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
  createdBy: string;
  source: 'seed' | 'user';
}

/**
 * A supplier known to be able to supply a part. Lists every approved source for a part, including
 * ones nothing has been bought from yet.
 */
export interface AltSource {
  id: string;
  partNumber: string;
  supplier: string;
  /** When the source was found or approved. */
  addedDate: ISODate;
  /** Name of the person who added it, filled in automatically. */
  addedBy: string;
  notes: string;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
  source: 'seed' | 'user';
}

/** What a goal measures. `manual` is typed in by the team instead of calculated. */
export type GoalMetric = 'ltas' | 'completed' | 'refreshes' | 'onTime' | 'firstPass' | 'leadTime' | 'manual';

/** A yearly goal (see domain/goals). */
export interface Goal {
  id: string;
  name: string;
  metric: GoalMetric;
  /** Target before any year in `yearTargets`. Percent metrics use 0 to 100. */
  target: number;
  /** Targets by year. A year not listed carries on from the latest earlier one, then `target`. */
  yearTargets: Record<string, number>;
  /** The only year the goal applies to; null means every year. */
  year: number | null;
  /** Proposal types it covers; empty means all of them. Not used for LTAs or manual goals. */
  categoryIds: CategoryId[];
  /** Also tracked for each person. When false it is a team goal only. */
  individual: boolean;
  /** A person's own target, by employee id. Anyone not listed gets the default share. */
  personTargets: Record<string, number>;
  /** Manual goals: what is counted, and the value so far by year. */
  unit?: string;
  values?: Record<string, number>;
}

export type CustomColumnType = 'text' | 'number' | 'date' | 'select' | 'checkbox';
export type CustomValue = string | number | boolean | null;

/** A team-defined column on the Proposal Tracker or the Price Agreements page. */
export interface CustomColumn {
  id: string;
  name: string;
  type: CustomColumnType;
  /** Choices for a "select" column. */
  options: string[];
  /** Trackers the column appears on (category ids or LTA_TRACKER); empty means every proposal type. */
  categories: CategoryId[];
  createdAt: ISODateTime;
}

/**
 * A miscellaneous action item: work that is not a proposal (onboarding a supplier, building a
 * tool, training). Lives in the same employee buckets as proposals but never enters proposal
 * analytics.
 */
export interface ActionTask {
  id: string;
  title: string;
  details: string;
  assigneeId: string;
  collaboratorIds: string[];
  order: number;
  status: 'active' | 'completed';
  startDate: ISODate | null;
  dueDate: ISODate | null;
  completedDate: ISODate | null;
  completedBy: string | null;
  tagIds: string[];
  checklist: ChecklistItem[];
  notes: Note[];
  activity: Activity[];
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
}

export interface Threshold {
  min: number;
  /** `null` = open-ended (e.g. 1,001+). */
  max: number | null;
}

export interface Criterion {
  id: CriterionId;
  name: string;
  short: string;
  description: string;
  /** Points out of 100. */
  weight: number;
  /** Five definitions, index 0 → score 1. */
  definitions: [string, string, string, string, string];
  /** Optional numeric thresholds, index 0 → score 1. */
  thresholds?: [Threshold, Threshold, Threshold, Threshold, Threshold];
  countLabel?: string;
  /** Definitions still awaiting business confirmation (shown as provisional). */
  provisional?: Score[];
}

export interface RangeBomRule {
  min: number;
  max: number | null;
  points: number;
  provisional?: boolean;
}

export interface Tier {
  code: TierCode;
  label: string;
  min: number;
  max: number;
  color: string;
}

export interface ComplexityConfig {
  version: number;
  createdAt: ISODateTime;
  note: string;
  criteria: Criterion[];
  rangeBomRules: RangeBomRule[];
  tiers: Tier[];
  rounding: 'nearest' | 'floor' | 'ceil';
  maxScore: number;
  capAtMax: boolean;
}

export interface Settings {
  leadTimeUnit: 'calendar' | 'business';
  holidays: ISODate[];
  defaultPeriod: 'month' | 'ytd';
  refreshDefault: RefreshMode;
  exceptionsAdjustOnTime: boolean;
  defaultFirstPass: FirstPass['status'];
  fiscalYearStartMonth: number;
  /** Simulated user for note attribution. Not an authenticated identity. */
  simulatedUser: string;
  density: 'comfortable' | 'compact';
  /** Team-defined Proposal Tracker columns (shared with everyone in live mode). */
  customColumns: CustomColumn[];
  /** Release notes shown on the About page, editable in the app. */
  updateNotes: UpdateNote[];
  /** Yearly goals, in display order. The LTA goal is always included. */
  goals: Goal[];
  /** Before `goals` existed: the yearly LTA goal. Kept in step so older open tabs show the same number. */
  ltaGoal: number;
  /** Before `goals` existed: LTA goals per person. Only read when upgrading. */
  ltaPersonGoals?: Record<string, number>;
  /** Column names, order and visibility on the Price Agreements page. */
  ltaColumns?: ColumnLayout;
  /** An agreement ending within this many days shows as expiring soon. */
  ltaExpiringDays: number;
}

/** One entry on the About page. In `body`, lines starting with "-" become bullets. */
export interface UpdateNote {
  id: string;
  version: string;
  date: ISODate;
  title: string;
  body: string;
  author: string;
}

export type RefreshMode = 'all' | 'original' | 'refresh';

export interface AppMeta {
  schemaVersion: number;
  seededAt: ISODateTime;
  /** Anchor date used by the deterministic generator. */
  seedAnchor: ISODate;
  seed: number;
  /** Sample LTAs were added once (so deleting them all doesn't bring them back). */
  ltaSamples?: boolean;
}

export interface AppData {
  employees: Employee[];
  categories: Category[];
  tags: Tag[];
  proposals: Proposal[];
  tasks: ActionTask[];
  agreements: Agreement[];
  /** Alternate Sources: suppliers that can supply a part. */
  sources: AltSource[];
  /** All complexity configuration versions; the highest version is active. */
  scoringVersions: ComplexityConfig[];
  settings: Settings;
  meta: AppMeta;
}
