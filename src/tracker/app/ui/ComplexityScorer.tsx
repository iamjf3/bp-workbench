import { useState } from 'react';
import { computeComplexity, scoreFromCount, type ComplexityResult } from '../domain/scoring';
import type { Category, ComplexityConfig, ComplexityInputs, Criterion, Score } from '../domain/types';
import { cx } from './primitives';
import { SlideIndicator, useSlideIndicator } from './slide';

const fmt = (n: number | null | undefined, d = 2) => (n == null ? '—' : n.toFixed(d).replace(/\.00$/, ''));

/** Interactive 1–5 scoring with definitions, live weighted contributions and tier result. */
export function ComplexityScorer({
  inputs,
  onChange,
  config,
  category,
  readOnly,
  frozen,
}: {
  inputs: ComplexityInputs;
  onChange: (next: ComplexityInputs) => void;
  config: ComplexityConfig;
  category?: Pick<Category, 'rangeBomsApply' | 'criteria' | 'name'>;
  readOnly?: boolean;
  /** Show this result instead of calculating one (a completed proposal's frozen score). */
  frozen?: ComplexityResult | null;
}) {
  const result = frozen ?? computeComplexity(inputs, config, category);
  const setScore = (c: Criterion, s: Score | null) => {
    const next = structuredClone(inputs);
    next.scores[c.id] = s;
    // Manual selection replaces a recorded count for that criterion.
    if (c.id === 'lineItems') next.lineItemCount = null;
    if (c.id === 'commodity') next.commodityGroupCount = null;
    onChange(next);
  };
  const setCount = (c: Criterion, raw: string) => {
    const next = structuredClone(inputs);
    const v = raw === '' ? null : Math.max(0, Math.floor(Number(raw)));
    if (c.id === 'lineItems') next.lineItemCount = Number.isFinite(v as number) ? v : null;
    if (c.id === 'commodity') next.commodityGroupCount = Number.isFinite(v as number) ? v : null;
    const derived = scoreFromCount(c, v);
    if (derived) next.scores[c.id] = derived;
    onChange(next);
  };

  return (
    <div className="scorer">
      <ComplexityResultBar result={result} config={config} />
      <div className="crit-list">
        {result.breakdown.map((b) => (
          <CriterionRow
            key={b.criterion.id}
            criterion={b.criterion}
            score={b.score}
            contribution={b.contribution}
            derived={b.derivedFromCount}
            count={b.criterion.id === 'lineItems' ? inputs.lineItemCount : b.criterion.id === 'commodity' ? inputs.commodityGroupCount : undefined}
            onScore={(s) => setScore(b.criterion, s)}
            onCount={(v) => setCount(b.criterion, v)}
            readOnly={readOnly}
          />
        ))}
        <div className={cx('crit-row', 'crit-range', !result.adjustmentApplies && 'is-muted')}>
          <div className="crit-head">
            <div>
              <div className="crit-name">Range BOMs</div>
              <div className="crit-weight">{result.adjustmentApplies ? 'Additional complexity points' : `Not applied to ${category?.name ?? 'this category'}`}</div>
            </div>
            <div className="crit-contrib">
              <span className="crit-contrib-val">+{fmt(result.adjustment, 0)}</span>
              <span className="crit-contrib-lbl">points</span>
            </div>
          </div>
          {result.adjustmentApplies && (
            <div className="range-input">
              <label className="count-field">
                <span>Number of Range BOMs</span>
                <input
                  type="number"
                  min={0}
                  inputMode="numeric"
                  value={inputs.rangeBoms ?? ''}
                  disabled={readOnly}
                  onChange={(e) => onChange({ ...inputs, rangeBoms: e.target.value === '' ? null : Math.max(0, Math.floor(Number(e.target.value))) })}
                />
              </label>
              <div className="range-rules">
                {config.rangeBomRules.map((r, i) => {
                  const on = inputs.rangeBoms != null && inputs.rangeBoms >= r.min && (r.max == null || inputs.rangeBoms <= r.max);
                  return (
                    <span key={i} className={cx('range-rule', on && 'is-on')}>
                      {r.max == null ? `${r.min}+` : r.min === r.max ? r.min : `${r.min}–${r.max}`}
                      <b>+{r.points}</b>
                      {r.provisional && <i title="Provisional rule">*</i>}
                    </span>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function CriterionRow({
  criterion: c,
  score,
  contribution,
  derived,
  count,
  onScore,
  onCount,
  readOnly,
}: {
  criterion: Criterion;
  score: Score | null;
  contribution: number | null;
  derived: boolean;
  count: number | null | undefined;
  onScore: (s: Score | null) => void;
  onCount: (v: string) => void;
  readOnly?: boolean;
}) {
  const [hover, setHover] = useState<Score | null>(null);
  const shown = hover ?? score;
  const slide = useSlideIndicator<HTMLDivElement>(score);
  return (
    <div className="crit-row">
      <div className="crit-head">
        <div>
          <div className="crit-name">{c.name}</div>
          <div className="crit-weight">Weight {c.weight}%</div>
        </div>
        <div className="crit-contrib">
          <span className="crit-contrib-val">{fmt(contribution)}</span>
          <span className="crit-contrib-lbl">of {c.weight}</span>
        </div>
      </div>
      <div className="crit-controls">
        <div ref={slide.ref} className="score-pick" role="radiogroup" aria-label={`${c.name} score`} onMouseLeave={() => setHover(null)}>
          <SlideIndicator box={slide.box} animate={slide.animate} className="score-thumb" />
          {([1, 2, 3, 4, 5] as Score[]).map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={score === s}
              data-active={score === s}
              disabled={readOnly}
              className={cx('score-btn', score === s && 'is-on', score != null && s <= score && 'is-filled')}
              onMouseEnter={() => setHover(s)}
              onFocus={() => setHover(s)}
              onBlur={() => setHover(null)}
              onClick={() => onScore(score === s && !derived ? null : s)}
              title={c.definitions[s - 1]}
            >
              {s}
            </button>
          ))}
        </div>
        {count !== undefined && (
          <label className="count-field">
            <span>{c.countLabel}</span>
            <input type="number" min={0} inputMode="numeric" value={count ?? ''} placeholder="Count" disabled={readOnly} onChange={(e) => onCount(e.target.value)} />
          </label>
        )}
      </div>
      <div className={cx('crit-def', !shown && 'is-empty')}>
        {shown ? (
          <>
            <b>{shown}</b> {c.definitions[shown - 1]}
            {c.provisional?.includes(shown) && <span className="prov">Provisional definition</span>}
            {derived && !hover && <span className="derived">From count</span>}
          </>
        ) : (
          'Not yet scored'
        )}
      </div>
    </div>
  );
}

export function ComplexityResultBar({ result, config }: { result: ComplexityResult; config: ComplexityConfig }) {
  const tier = result.tier;
  const pos = result.final == null ? null : Math.min(100, (result.final / config.maxScore) * 100);
  return (
    <div className={cx('cx-result', !result.complete && 'is-incomplete')} style={{ ['--tier' as string]: tier?.color ?? 'var(--line-strong)' }}>
      <div className="cx-score">
        <div className="cx-number">{result.final == null ? '—' : fmt(result.final)}</div>
        <div className="cx-meta">
          {tier ? (
            <>
              <span className="cx-tier">{tier.code}</span>
              <span className="cx-tier-label">{tier.label}</span>
            </>
          ) : (
            <span className="cx-tier-label">Assessment incomplete — {result.missing.length} criteri{result.missing.length === 1 ? 'on' : 'a'} unscored</span>
          )}
        </div>
        {result.complete && (
          <div className="cx-formula">
            Base {fmt(result.base)} {result.adjustment ? `+ Range BOMs ${result.adjustment}` : ''} → rounded {result.rounded}
          </div>
        )}
      </div>
      <div className="tier-scale" aria-hidden="true">
        {config.tiers.map((t) => (
          <div key={t.code} className={cx('tier-seg', tier?.code === t.code && 'is-on')} style={{ flexGrow: t.max - t.min + 1, ['--seg' as string]: t.color }}>
            <span>{t.code}</span>
          </div>
        ))}
        {pos != null && <div className="tier-marker" style={{ left: `${pos}%` }} />}
      </div>
    </div>
  );
}

