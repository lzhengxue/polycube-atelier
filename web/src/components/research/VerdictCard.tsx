/**
 * 结论卡：verdict-badge + 巨型占比 density-value + 含义（不夸大证明范围）+ summary/details/scope。
 */
import { CircleDashed, Info, OctagonX, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { FiniteResult, InfiniteResult, Tone } from '../../types';
import { formatPct, type ModeResult } from './researchModel';

function ToneIcon({ tone }: { tone: Tone }) {
  switch (tone) {
    case 'success':
      return <ShieldCheck size={14} aria-hidden="true" />;
    case 'warning':
      return <ShieldAlert size={14} aria-hidden="true" />;
    case 'danger':
      return <OctagonX size={14} aria-hidden="true" />;
    default:
      return <CircleDashed size={14} aria-hidden="true" />;
  }
}

function infiniteMeaning(result: InfiniteResult): string {
  const tiling = result.tiling;
  const density = result.density;
  if (tiling.found) {
    if (density.optimality === 'proven-tiling') {
      return '100% 密铺已构造证明：周期盒 / 格点证书可由验证器独立复核，全空间密度达到上界 100%。';
    }
    return '已找到 100% 周期密铺构造；证书可独立复核。';
  }
  const bits: string[] = [];
  if (!density.display) bits.push('本预算内没有生成任何密度构造（无可用 display）。');
  bits.push(`当前 ${formatPct(density.percent)}% 是最佳周期构造下界，不是全空间密度上界。`);
  if (density.optimality === 'proven-lattice') {
    bits.push('格点平移堆积已证最优（仅格点平移堆积类内，非全部堆积的全局证明）。');
  } else {
    bits.push('最佳周期构造成果，未证全局最优。');
  }
  const ps = result.proof.periodicSearch;
  if (ps.completed) {
    bits.push(
      `体积 ≤ ${ps.maxVolume ?? result.limits.periodBudget} 的候选周期盒已全部穷举，未发现完全密铺；更大周期仍未排除，因此未找到密铺不代表不可密铺。`,
    );
  } else if (ps.attempted) {
    bits.push('周期盒搜索受时间预算限制未穷尽，未发现密铺不构成否定证明（不代表不可密铺）。');
  } else {
    bits.push('周期精确搜索未执行或未完成，未发现密铺不代表不可密铺。');
  }
  return bits.join('');
}

function finiteMeaning(result: FiniteResult): string {
  const verdict = result.verdict;
  const proof = result.proof;
  const solution = result.solution;
  const bits: string[] = [];
  if (verdict.code === 'tiling_found') {
    bits.push('已构造完全密铺：有限盒证书可独立复核。');
  } else if (verdict.code === 'tiling_impossible') {
    if (proof.necessaryCondition) {
      bits.push(`严格结论：必要条件直接判否 —— ${proof.necessaryCondition}。`);
    } else {
      bits.push('严格结论：精确搜索已穷尽，盒内不存在满足约束的完全密铺。');
    }
    bits.push('视口与回放展示的是当前最佳部分填充，不代表完全密铺。');
  } else if (verdict.code === 'optimal_packing') {
    bits.push(
      proof.exhaustive
        ? '精确搜索已穷尽全部搜索空间，证明该覆盖数在给定盒、对称群、数量约束与目标下最优。'
        : '结论由必要条件 / 完整搜索给出。',
    );
    if (solution.coversAll) bits.push('覆盖达到 100%，等价于完全密铺。');
  } else if (verdict.code === 'best_packing_found') {
    bits.push('搜索未穷尽：当前为预算内最佳构造，未证明最优，也未证明不存在更优方案。');
    if (proof.timedOut) bits.push('时间预算耗尽，可提高时间预算或改用“穷举优先”策略重试。');
  } else if (verdict.code === 'no_tiling_found') {
    bits.push('未找到完全密铺，但搜索未穷尽，不代表盒内不可密铺。');
    if (proof.timedOut) bits.push('时间预算耗尽，可提高时间预算或改用“穷举优先”策略重试。');
  } else {
    bits.push(proof.exhaustive ? '搜索已穷尽。' : '搜索未穷尽，结论为预算内结果。');
  }
  if (proof.necessaryCondition && verdict.code !== 'tiling_impossible') {
    bits.push(`必要条件：${proof.necessaryCondition}`);
  }
  if (!proof.exhaustive && verdict.proven) {
    bits.push('该严格结论由必要条件判定，未遍历全部分支。');
  }
  return bits.join('');
}

function proofChipLabel(result: FiniteResult | InfiniteResult): string {
  const verdict = result.verdict;
  if (result.kind === 'finite') {
    if (verdict.code === 'tiling_found') return '已构造证明';
    if (verdict.proven && (result.proof.exhaustive || result.proof.necessaryCondition)) return '严格证明';
    if (result.proof.exhaustive) return '搜索穷尽';
    return '预算内结果';
  }
  if (verdict.proven) return '已构造证明';
  if (result.proof.latticeTilingExhausted || result.proof.latticePackingOptimal) return '部分严格结论';
  if (result.proof.periodicSearch.completed) return '有界穷举';
  return '构造 / 未决';
}

export function VerdictCard({ meta }: { meta: ModeResult }) {
  const result = meta.result;
  const verdict = result.verdict;
  const isInfinite = result.kind === 'infinite';
  const densityPct = isInfinite ? result.density.percent : result.solution.densityPct;
  let fraction: string;
  let densityLabel: string;
  if (isInfinite) {
    densityLabel = '全空间占比';
    fraction =
      result.density.periodCells !== null
        ? `${result.density.coveredCells} / ${result.density.periodCells} 格 · ${result.density.fraction || `${result.density.coveredCells}/${result.density.periodCells}`}`
        : '无可用密度构造';
  } else {
    densityLabel = '盒内填充率';
    fraction = `${result.solution.coveredCells} / ${result.solution.boxCells} 格`;
  }
  const meaning = isInfinite ? infiniteMeaning(result) : finiteMeaning(result);
  const chip = proofChipLabel(result);

  return (
    <section className={`rverdict rverdict--${verdict.tone}`} data-tone={verdict.tone} aria-label="研究结论">
      <span className="rverdict-glow" aria-hidden="true" />
      <div className="rverdict-top">
        <span
          className={`rverdict-badge rverdict-badge--${verdict.tone}`}
          data-testid="verdict-badge"
          data-tone={verdict.tone}
          data-proven={verdict.proven ? 'true' : 'false'}
          data-code={verdict.code}
        >
          <ToneIcon tone={verdict.tone} />
          <span>{verdict.title}</span>
        </span>
        <span className={`rproof-chip ${verdict.proven ? 'rproof-chip--proven' : 'rproof-chip--open'}`} data-testid="verdict-proof-chip">
          {chip}
        </span>
      </div>

      <div className="rverdict-hero">
        <div className="rdensity">
          <div className="rdensity-value" data-testid="density-value">
            <span className="rdensity-num">{formatPct(densityPct)}</span>
            <span className="rdensity-unit">%</span>
          </div>
          <div className="rdensity-label">{densityLabel}</div>
          <div className="rdensity-frac mono-num">{fraction}</div>
        </div>
        <div className="rverdict-copy">
          <p className="rverdict-summary">{verdict.summary}</p>
          <p className="rverdict-meaning">{meaning}</p>
        </div>
      </div>

      {verdict.details && verdict.details.length > 0 ? (
        <ul className="rverdict-details">
          {verdict.details.map((detail, index) => (
            <li key={index}>{detail}</li>
          ))}
        </ul>
      ) : null}

      {verdict.scope ? (
        <p className="rverdict-scope" data-testid="verdict-scope">
          <Info size={11} aria-hidden="true" />
          <span>
            <b>证明范围</b> · {verdict.scope}
          </span>
        </p>
      ) : null}
    </section>
  );
}
