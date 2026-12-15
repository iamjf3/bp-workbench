import { mergeRecord, same } from './merge';
import type {
  Category,
  ComplexityConfig,
  ComplexityInputs,
  ComplexitySnapshot,
  Criterion,
  CriterionId,
  Proposal,
  Score,
  Threshold,
  Tier,
  TierCode,
} from './types';
import { CRITERION_IDS } from './types';

/**
 * Complexity scoring engine (single implementation used by every UI surface and test).
 *
 * Provisional normalized methodology (no established workbook formula was available to audit):
 *   normalized   = (score − 1) / 4
 *   contribution = normalized × weight          (weights are points totaling 100)
 *   base         = Σ contributions
 *   final        = min(base + Range BOM adjustment, maxScore)   (cap configurable)
 *   tier         = tier containing round(final)  (rounding configurable; unrounded value retained)
 */

export function scoreFromCount(criterion: Criterion, count: number | null | undefined): Score | null {
  if (count == null || !Number.isFinite(count) || !criterion.thresholds) return null;
  const n = Math.floor(count);
  for (let i = 0; i < 5; i++) {
    const t = criterion.thresholds[i];
    if (n >= t.min && (t.max == null || n <= t.max)) return (i + 1) as Score;
  }
  // Below the first threshold (e.g. 0 commodity groups) → lowest score.
  if (n < criterion.thresholds[0].min) return 1;
  return null;
}

/** Score used for a criterion: a recorded count wins over a manual selection. */
export function effectiveScore(criterion: Criterion, inputs: ComplexityInputs): Score | null {
  if (criterion.id === 'lineItems' && inputs.lineItemCount != null) {
    return scoreFromCount(criterion, inputs.lineItemCount);
  }
  if (criterion.id === 'commodity' && inputs.commodityGroupCount != null) {
    return scoreFromCount(criterion, inputs.commodityGroupCount);
  }
  return inputs.scores[criterion.id] ?? null;
}

/** The score to show for a criterion: the one a completed proposal was finalized with, otherwise the current one. */
export function shownScore(criterion: Criterion, p: Pick<Proposal, 'status' | 'complexity' | 'complexitySnapshot'>): Score | null {
  if (p.status === 'completed' && p.complexitySnapshot) return p.complexitySnapshot.scores[criterion.id] ?? null;
  return effectiveScore(criterion, p.complexity);
}

export function rangeBomAdjustment(config: ComplexityConfig, rangeBoms: number | null | undefined): number {
  if (rangeBoms == null || !Number.isFinite(rangeBoms) || rangeBoms < 0) return 0;
  const n = Math.floor(rangeBoms);
  const rule = config.rangeBomRules.find((r) => n >= r.min && (r.max == null || n <= r.max));
  return rule ? rule.points : 0;
}

export function roundScore(value: number, mode: ComplexityConfig['rounding']): number {
  // Guard against floating-point artefacts such as 58.249999999.
  const v = Math.round(value * 1e6) / 1e6;
  if (mode === 'floor') return Math.floor(v);
  if (mode === 'ceil') return Math.ceil(v);
  return Math.round(v);
}

export function tierFor(config: ComplexityConfig, rounded: number): Tier | null {
  for (const t of config.tiers) {
    if (rounded >= t.min && rounded <= t.max) return t;
  }
  // With the cap disabled a score can exceed the top of the scale; it still belongs to the top tier.
  const top = config.tiers[config.tiers.length - 1];
  if (top && rounded > top.max) return top;
  return null;
}

export interface CriterionBreakdown {
  criterion: Criterion;
  score: Score | null;
  derivedFromCount: boolean;
  normalized: number | null;
  contribution: number | null;
}

export interface ComplexityResult {
  complete: boolean;
  missing: CriterionId[];
  breakdown: CriterionBreakdown[];
  base: number | null;
  adjustment: number;
  adjustmentApplies: boolean;
  final: number | null;
  rounded: number | null;
  tier: Tier | null;
  configVersion: number;
}

export function computeComplexity(
  inputs: ComplexityInputs,
  config: ComplexityConfig,
  category?: Pick<Category, 'rangeBomsApply' | 'criteria'>,
): ComplexityResult {
  const applicable = category?.criteria ?? CRITERION_IDS;
  const criteria = config.criteria.filter((c) => applicable.includes(c.id));
  const breakdown: CriterionBreakdown[] = criteria.map((c) => {
    const score = effectiveScore(c, inputs);
    const derived =
      (c.id === 'lineItems' && inputs.lineItemCount != null) ||
      (c.id === 'commodity' && inputs.commodityGroupCount != null);
    const normalized = score == null ? null : (score - 1) / 4;
    return {
      criterion: c,
      score,
      derivedFromCount: derived,
      normalized,
      contribution: normalized == null ? null : normalized * c.weight,
    };
  });
  const missing = breakdown.filter((b) => b.score == null).map((b) => b.criterion.id);
  const adjustmentApplies = category ? category.rangeBomsApply : true;
  const adjustment = adjustmentApplies ? rangeBomAdjustment(config, inputs.rangeBoms) : 0;
  const complete = missing.length === 0 && breakdown.length > 0;
  if (!complete) {
    return {
      complete, missing, breakdown, base: null, adjustment, adjustmentApplies,
      final: null, rounded: null, tier: null, configVersion: config.version,
    };
  }
  const base = breakdown.reduce((s, b) => s + (b.contribution ?? 0), 0);
  let final = base + adjustment;
  if (config.capAtMax) final = Math.min(final, config.maxScore);
  final = Math.round(final * 1e6) / 1e6;
  const rounded = roundScore(final, config.rounding);
  return {
    complete, missing, breakdown,
    base: Math.round(base * 1e6) / 1e6,
    adjustment, adjustmentApplies, final, rounded,
    tier: tierFor(config, rounded),
    configVersion: config.version,
  };
}

export function snapshotFrom(result: ComplexityResult, capturedAt: string): ComplexitySnapshot | null {
  if (!result.complete || result.final == null || result.rounded == null || !result.tier) return null;
  const scores = {} as Record<CriterionId, Score>;
  for (const b of result.breakdown) scores[b.criterion.id] = b.score as Score;
  return {
    configVersion: result.configVersion,
    scores,
    base: result.base ?? 0,
    adjustment: result.adjustment,
    final: result.final,
    rounded: result.rounded,
    tier: result.tier.code,
    capturedAt,
  };
}

/** The calculation behind a frozen result, whatever the proposal type's criteria are today. */
export function snapshotResult(s: ComplexitySnapshot, config: ComplexityConfig, category?: Pick<Category, 'rangeBomsApply'>): ComplexityResult {
  return {
    complete: true,
    missing: [],
    breakdown: config.criteria
      .filter((c) => s.scores[c.id] != null)
      .map((c) => {
        const normalized = (s.scores[c.id] - 1) / 4;
        return { criterion: c, score: s.scores[c.id], derivedFromCount: false, normalized, contribution: normalized * c.weight };
      }),
    base: s.base,
    adjustment: s.adjustment,
    adjustmentApplies: s.adjustment > 0 || (category?.rangeBomsApply ?? true),
    final: s.final,
    rounded: s.rounded,
    tier: config.tiers.find((t) => t.code === s.tier) ?? null,
    configVersion: s.configVersion,
  };
}

/**
 * mergeRecord for proposals. A frozen score is calculated from the inputs next to it, so when the
 * inputs of both sides are combined it is calculated again instead of mixing two results. Pass
 * `context` for proposals only; it is called when that is needed.
 */
export function mergeScored<T>(base: T, ours: T, theirs: T, context: false | (() => { versions: ComplexityConfig[]; categories: Category[] })): T {
  const merged = mergeRecord(base, ours, theirs) as T;
  if (!context || merged == null || ours == null || theirs == null || merged === ours || merged === theirs) return merged;
  const [p, a, b] = [merged, ours, theirs] as unknown as Proposal[];
  const asOn = (x: Proposal) => same(p.complexity, x.complexity) && same(p.complexitySnapshot, x.complexitySnapshot) && p.status === x.status;
  if (asOn(a) || asOn(b)) return merged;
  if (p.status !== 'completed') return p.complexitySnapshot ? ({ ...p, complexitySnapshot: null } as T) : merged;
  const { versions, categories } = context();
  const used = Math.max(a.complexitySnapshot?.configVersion ?? 0, b.complexitySnapshot?.configVersion ?? 0);
  const config = versions.find((v) => v.version === used) ?? versions.reduce<ComplexityConfig | undefined>((x, v) => (!x || v.version > x.version ? v : x), undefined);
  if (!config) return merged;
  const at = [a, b].map((x) => x.complexitySnapshot?.capturedAt ?? x.updatedAt).sort()[1];
  return { ...p, complexitySnapshot: snapshotFrom(computeComplexity(p.complexity, config, categories.find((c) => c.id === p.category)), at) } as T;
}

export interface ProposalComplexity {
  final: number | null;
  rounded: number | null;
  tier: TierCode | null;
  complete: boolean;
  /** `snapshot` = frozen at completion under `configVersion`; `live` = current configuration. */
  basis: 'snapshot' | 'live';
  configVersion: number;
  /** The record never tracked complexity (shown as N/A, left out of complexity analytics). */
  notTracked?: boolean;
}

/**
 * Complexity as reported for a proposal: completed proposals use their frozen snapshot so
 * configuration changes never silently rewrite history; active proposals use the live config.
 */
export function proposalComplexity(
  p: Proposal,
  config: ComplexityConfig,
  category?: Pick<Category, 'rangeBomsApply' | 'criteria'>,
): ProposalComplexity {
  if (p.untracked?.includes('complexity')) {
    return { final: null, rounded: null, tier: null, complete: false, basis: 'live', configVersion: config.version, notTracked: true };
  }
  if (p.status === 'completed' && p.complexitySnapshot) {
    const s = p.complexitySnapshot;
    return { final: s.final, rounded: s.rounded, tier: s.tier, complete: true, basis: 'snapshot', configVersion: s.configVersion };
  }
  const r = computeComplexity(p.complexity, config, category);
  return {
    final: r.final,
    rounded: r.rounded,
    tier: r.tier?.code ?? null,
    complete: r.complete,
    basis: 'live',
    configVersion: config.version,
  };
}

export function emptyComplexity(): ComplexityInputs {
  return {
    lineItemCount: null,
    commodityGroupCount: null,
    rangeBoms: null,
    scores: { lineItems: null, commodity: null, supplier: null, obsolescence: null, otherEng: null },
  };
}

/* ───────────────────────── Configuration validation ───────────────────────── */

export interface ValidationIssue {
  path: string;
  message: string;
}

function checkContiguous(
  label: string,
  ranges: { min: number; max: number | null }[],
  issues: ValidationIssue[],
  opts: { start?: number; openEnded?: boolean; end?: number },
) {
  ranges.forEach((r, i) => {
    if (!Number.isFinite(r.min)) issues.push({ path: `${label}[${i}]`, message: `${label} ${i + 1}: minimum is not a number.` });
    if (r.max != null && r.max < r.min) {
      issues.push({ path: `${label}[${i}]`, message: `${label} ${i + 1}: maximum is below minimum.` });
    }
    if (i > 0) {
      const prev = ranges[i - 1];
      if (prev.max == null) {
        issues.push({ path: `${label}[${i}]`, message: `${label} ${i}: only the last range may be open-ended.` });
      } else if (r.min <= prev.max) {
        issues.push({ path: `${label}[${i}]`, message: `${label} ${i} and ${i + 1} overlap (${prev.max} ≥ ${r.min}).` });
      } else if (r.min > prev.max + 1) {
        issues.push({ path: `${label}[${i}]`, message: `${label} ${i} and ${i + 1} leave a gap (${prev.max + 1}–${r.min - 1}).` });
      }
    }
  });
  if (opts.start != null && ranges.length && ranges[0].min !== opts.start) {
    issues.push({ path: `${label}[0]`, message: `${label} must start at ${opts.start}.` });
  }
  const last = ranges[ranges.length - 1];
  if (opts.openEnded && last && last.max != null) {
    issues.push({ path: `${label}[${ranges.length - 1}]`, message: `The last ${label.toLowerCase()} range should be open-ended so no value is unscored.` });
  }
  if (opts.end != null && last && last.max !== opts.end) {
    issues.push({ path: `${label}[${ranges.length - 1}]`, message: `${label} must end at ${opts.end}.` });
  }
}

export function validateScoringConfig(config: ComplexityConfig): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const total = config.criteria.reduce((s, c) => s + (Number(c.weight) || 0), 0);
  if (Math.abs(total - 100) > 1e-9) {
    issues.push({ path: 'weights', message: `Criterion weights total ${round2(total)} — they must total 100.` });
  }
  config.criteria.forEach((c) => {
    if (!(c.weight >= 0)) issues.push({ path: `criteria.${c.id}.weight`, message: `${c.short}: weight must be zero or more.` });
    if (!c.name.trim()) issues.push({ path: `criteria.${c.id}.name`, message: 'Every criterion needs a name.' });
    c.definitions.forEach((d, i) => {
      if (!d.trim()) issues.push({ path: `criteria.${c.id}.definitions.${i}`, message: `${c.short}: score ${i + 1} needs a definition.` });
    });
    if (c.thresholds) checkContiguous(`${c.short} threshold`, c.thresholds as Threshold[], issues, { openEnded: true });
  });
  if (!config.rangeBomRules.length) {
    issues.push({ path: 'rangeBomRules', message: 'At least one Range BOM rule is required.' });
  } else {
    checkContiguous('Range BOM rule', config.rangeBomRules, issues, { start: 0, openEnded: true });
    config.rangeBomRules.forEach((r, i) => {
      if (!(r.points >= 0)) issues.push({ path: `rangeBomRules[${i}].points`, message: `Range BOM rule ${i + 1}: points must be zero or more.` });
    });
  }
  if (config.tiers.length !== 5) issues.push({ path: 'tiers', message: 'Exactly five complexity tiers are required.' });
  checkContiguous('Tier', config.tiers, issues, { start: 0, end: config.maxScore });
  if (!(config.maxScore > 0)) issues.push({ path: 'maxScore', message: 'Maximum score must be greater than zero.' });
  return issues;
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}
