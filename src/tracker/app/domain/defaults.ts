import { defaultLtaGoal } from './goals';
import type { Category, ComplexityConfig, Employee, Settings, Tag, UpdateNote } from './types';

/**
 * Default demonstration configuration. Everything here is editable in Configuration.
 * Employee, category, and tier palettes were checked with a categorical palette
 * validator (lightness band, chroma floor, color-vision-deficiency separation).
 */

export const DEFAULT_EMPLOYEES: Employee[] = [];

/** Curated palette for employee colors (all pass the categorical checks on white). */
export const EMPLOYEE_SWATCHES = [
  '#C83D48', '#3979C9', '#28865C', '#8A4FBF', '#C26A12', '#0E8A8A',
  '#B5407F', '#5560C8', '#6B7A1F', '#A0522D', '#2F6F9F', '#7A5C3E',
];

export const DEFAULT_CATEGORIES: Category[] = [
  {
    id: 'spares', name: 'Spares', color: '#0B8F86', order: 0,
    rangeBomsApply: true, usesPlanningStart: false, leadTimeBaseline: 'kickoff',
    criteria: ['lineItems', 'commodity', 'supplier', 'obsolescence', 'otherEng'],
  },
  {
    id: 'repairs', name: 'Repairs', color: '#B87A14', order: 1,
    rangeBomsApply: false, usesPlanningStart: true, leadTimeBaseline: 'planningStart',
    criteria: ['lineItems', 'commodity', 'supplier', 'obsolescence', 'otherEng'],
  },
  {
    id: 'production', name: 'Production', color: '#4E5FD0', order: 2,
    rangeBomsApply: true, usesPlanningStart: false, leadTimeBaseline: 'kickoff',
    criteria: ['lineItems', 'commodity', 'supplier', 'obsolescence', 'otherEng'],
  },
  {
    id: 'nuclear', name: 'Commercial Nuclear', color: '#A8479F', order: 3,
    rangeBomsApply: true, usesPlanningStart: false, leadTimeBaseline: 'kickoff',
    criteria: ['lineItems', 'commodity', 'supplier', 'obsolescence', 'otherEng'],
  },
];

/** Colors offered for proposal types; a new type gets the first one not in use. */
export const CATEGORY_SWATCHES = [
  '#0B8F86', '#B87A14', '#4E5FD0', '#A8479F', '#2F6F9F', '#B0482E',
  '#4F7C3A', '#7A6A55', '#7B4FB0', '#C2497A', '#56708A', '#6B7A1F',
];

const TAG_SPECS: [string, string][] = [
  ['Audit', '#7B4FB0'],
  ['Broker', '#6B7280'],
  ['CCA', '#2F6F9F'],
  ['CFM / GFE', '#5B6B7A'],
  ['Commercial Nuclear', '#A8479F'],
  ['Dock Pack', '#7A6A55'],
  ['ECO', '#B0482E'],
  ['Engineering', '#2E6FD0'],
  ['Hot', '#D21F32'],
  ['Material Submitted', '#22865A'],
  ['On Hold with PM', '#B87A14'],
  ['Order Form', '#56708A'],
  ['Production', '#4E5FD0'],
  ['Prototype', '#8A5A9E'],
  ['Ranges', '#3F7F7A'],
  ['Refresh', '#0B8F86'],
  ['Repairs', '#9A6A1E'],
  ['Review Needed', '#D2621C'],
  ['ROM', '#6E6E8F'],
  ['SBP', '#4F7C3A'],
  ['Supplier Onboarding', '#4B4FB5'],
  ['SVR', '#8C5B2E'],
  ['TINA', '#7B5C8A'],
  ['Various', '#7A8088'],
];

export const DEFAULT_TAGS: Tag[] = TAG_SPECS.map(([name, color], i) => ({
  id: 'tag-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''),
  name,
  color,
  order: i,
  archived: false,
  ...(name === 'Refresh' ? { system: 'refresh' as const } : {}),
}));

export const REFRESH_TAG_ID = 'tag-refresh';

export function defaultScoringConfig(createdAt: string): ComplexityConfig {
  return {
    version: 1,
    createdAt,
    note: 'Original configuration',
    rounding: 'nearest',
    maxScore: 100,
    capAtMax: true,
    criteria: [
      {
        id: 'lineItems',
        name: 'Number of Line Items',
        short: 'Line Items',
        description: 'Total number of line items on the proposal.',
        weight: 40,
        countLabel: 'Line items',
        definitions: ['0–49 line items', '50–100 line items', '101–750 line items', '751–1,000 line items', '1,001+ line items'],
        thresholds: [
          { min: 0, max: 49 },
          { min: 50, max: 100 },
          { min: 101, max: 750 },
          { min: 751, max: 1000 },
          { min: 1001, max: null },
        ],
      },
      {
        id: 'commodity',
        name: 'Commodity Diversity',
        short: 'Commodity',
        description: 'Number of distinct commodity groups represented.',
        weight: 15,
        countLabel: 'Commodity groups',
        definitions: ['1–2 commodity groups', '3–4 commodity groups', '5–6 commodity groups', '7–9 commodity groups', '10+ commodity groups'],
        thresholds: [
          { min: 1, max: 2 },
          { min: 3, max: 4 },
          { min: 5, max: 6 },
          { min: 7, max: 9 },
          { min: 10, max: null },
        ],
      },
      {
        id: 'supplier',
        name: 'Supplier Availability / Onboarding',
        short: 'New Supplier',
        description: 'Sourcing and supplier qualification effort.',
        weight: 5,
        provisional: [2, 4],
        definitions: [
          'All items are covered by existing suppliers and/or existing pricing, with minimal RFQs required.',
          'Existing suppliers are generally available, but additional RFQs or minor sourcing efforts are required.',
          'One supplier onboarding effort and/or some qualification hurdles.',
          'Significant sourcing or qualification effort, potentially involving additional suppliers.',
          'Multiple supplier onboarding efforts and/or major qualification hurdles.',
        ],
      },
      {
        id: 'obsolescence',
        name: 'Engineering Support — Obsolescence',
        short: 'Obsolescence',
        description: 'Obsolescence and alternate-part engineering effort.',
        weight: 35,
        definitions: [
          'No known obsolescence and no alternate evaluations required.',
          'Alternates already identified in ePower and/or an approved alternate list.',
          'One to five items requiring SVRs.',
          'Six or more items requiring SVRs.',
          'Requires redesign and/or ECO.',
        ],
      },
      {
        id: 'otherEng',
        name: 'Other Engineering Support',
        short: 'Other Eng.',
        description: 'Engineering support beyond obsolescence.',
        weight: 5,
        definitions: [
          'No additional engineering support required.',
          'Minimal email support.',
          'One CCA order form.',
          'Multiple CCA order forms.',
          'High level of engineering support required.',
        ],
      },
    ],
    rangeBomRules: [
      { min: 0, max: 1, points: 0 },
      { min: 2, max: 3, points: 5 },
      { min: 4, max: 5, points: 7 },
      { min: 6, max: 7, points: 9 },
      { min: 8, max: null, points: 9, provisional: true },
    ],
    tiers: [
      { code: 'C1', label: 'Very Low', min: 0, max: 10, color: '#1F7A4D' },
      { code: 'C2', label: 'Low', min: 11, max: 35, color: '#5E9E34' },
      { code: 'C3', label: 'Medium', min: 36, max: 60, color: '#C98E0E' },
      { code: 'C4', label: 'High', min: 61, max: 80, color: '#DD6A1F' },
      { code: 'C5', label: 'Very High', min: 81, max: 100, color: '#C42B2B' },
    ],
  };
}

export const MODULAR_UPDATE_NOTE: UpdateNote = {
  id: 'note-v0-3',
  version: 'v0.3',
  date: '2026-12-14',
  title: 'Editable columns, proposal types and goals',
  body: [
    'The tracker can now be reshaped without code changes.',
    '- Columns: rename, reorder, hide or add columns on every tracker, including LTAs, from the column heading or in Configuration',
    '- Proposal types: add your own, reorder them, and archive the ones no longer used',
    '- Goals: edit the yearly goals or add new ones, with a different target for any year',
    '- LTAs are a team goal. Individual goals are off for now and can be turned on in Configuration under Goals',
  ].join('\n'),
  author: '',
};

export const DEFAULT_SETTINGS: Settings = {
  leadTimeUnit: 'calendar',
  holidays: [],
  defaultPeriod: 'ytd',
  refreshDefault: 'all',
  exceptionsAdjustOnTime: true,
  defaultFirstPass: 'accurate',
  fiscalYearStartMonth: 1,
  simulatedUser: '',
  density: 'comfortable',
  customColumns: [],
  updateNotes: [],
  goals: [defaultLtaGoal()],
  ltaGoal: 15,
  ltaExpiringDays: 90,
};

export const EXCEPTION_REASONS = [
  'Customer-requested scope change',
  'Engineering dependency',
  'Planning delay',
  'Supplier-related delay',
  'Approved schedule adjustment',
  'Awaiting PM clarification',
];

export const CORRECTION_REASONS = [
  'Pricing error',
  'Missing line items',
  'Incorrect quantities',
  'Supplier quote mismatch',
  'Documentation incomplete',
];

/** Semantic outcome colors (distinct from categorical palettes). */
export const OUTCOME = {
  good: '#1F8A5B',
  bad: '#C8322F',
  exception: '#6FB58F',
  neutral: '#9AA3AE',
};

/** Lead-time statistic colors (single-hue sequence: light → dark). */
export const LEAD_STAT_COLORS = { min: '#9DB6D4', avg: '#4F78A8', max: '#1F3F66' };

/** Shared credit (proposals with collaborators). Always shown with a label or table value. */
export const SHARED_COLOR = '#E0AC00';
