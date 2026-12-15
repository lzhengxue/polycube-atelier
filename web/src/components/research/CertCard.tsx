/**
 * 证书 / 证据卡（testid=cert-card）：
 *  - 无限空间：方法、周期盒/格点行列式、件数与各类型计数、证书类型、密度最优性；
 *    格点平移密铺穷举、最优格点平移堆积、周期搜索范围、证明范围；可展开证书 JSON 摘要。
 *  - 有限空间：目标/策略/对称群、盒体积、覆盖与占比、计数、证书类型；
 *    proof 全部字段（exhaustive/optimal/timedOut/.../necessaryCondition）；未穷尽时明确“预算内最佳，未证最优”。
 * 关键数字大、标签小；已证 vs 未决用色块/徽章区分。
 */
import type { ReactNode } from 'react';
import { Braces, FileCheck2, Info, ShieldQuestion } from 'lucide-react';
import type { Certificate, FiniteResult, InfiniteResult, ResearchResult } from '../../types';
import { typeColor } from '../../lib/colors';
import {
  certificateKindLabel,
  formatCount,
  formatMs,
  formatPct,
  formatVec,
  infiniteMethodLabel,
  infiniteOptimalityLabel,
  objectiveLabel,
  resultTileNames,
  strategyLabel,
  symmetryLabel,
  tilingProofStatusLabel,
  type ModeResult,
} from './researchModel';

type ValueTone = 'default' | 'good' | 'warn' | 'bad' | 'muted';

function Value({ children, tone = 'default', mono = false }: { children: ReactNode; tone?: ValueTone; mono?: boolean }) {
  return <span className={`rstat-value rstat-value--${tone} ${mono ? 'rstat-value--mono' : ''}`}>{children}</span>;
}

function Stat({
  label,
  children,
  tone = 'default',
  mono = false,
  wide = false,
}: {
  label: string;
  children: ReactNode;
  tone?: ValueTone;
  mono?: boolean;
  wide?: boolean;
}) {
  return (
    <div className={`rstat ${wide ? 'rstat--wide' : ''}`}>
      <span className="rstat-label">{label}</span>
      <Value tone={tone} mono={mono}>
        {children}
      </Value>
    </div>
  );
}

function KV({ k, children, tone = 'default' }: { k: string; children: ReactNode; tone?: ValueTone }) {
  return (
    <div className="rkv">
      <span className="rkv-k">{k}</span>
      <span className={`rkv-v rkv-v--${tone}`}>{children}</span>
    </div>
  );
}

function Counts({ counts, names }: { counts: number[]; names: string[] }) {
  const length = Math.max(counts.length, names.length);
  return (
    <span className="rcounts">
      {Array.from({ length }, (_, index) => (
        <span className="rcount" key={index}>
          <i style={{ background: typeColor(index) }} aria-hidden="true" />
          <span className="rcount-name">{names[index] ?? `类型 ${String.fromCharCode(65 + index)}`}</span>
          <span className="rcount-num mono-num">×{counts[index] ?? 0}</span>
        </span>
      ))}
    </span>
  );
}

function yesNo(value: boolean | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return value ? '是' : '否';
}

function certSummaryJson(cert: Certificate | null): string | null {
  if (!cert) return null;
  return JSON.stringify(
    {
      kind: cert.kind,
      box: cert.box,
      period: cert.period,
      basis: cert.basis,
      det: cert.det,
      symmetry: cert.symmetry,
      periodic: cert.periodic,
      tiling: cert.tiling,
      cellsCounted: cert.cellsCounted,
      coveredCells: cert.coveredCells,
      cellCount: cert.cellCount,
      pieces: `${cert.pieces?.length ?? 0} 块（三维回放可逐块查看）`,
    },
    null,
    2,
  );
}

function CertJson({ cert, extra }: { cert: Certificate | null; extra?: Record<string, unknown> }) {
  const json = certSummaryJson(cert);
  const extraJson = extra ? JSON.stringify(extra, null, 2) : null;
  if (!json && !extraJson) return null;
  return (
    <>
      {json ? (
        <details className="rjson">
          <summary>
            <Braces size={12} aria-hidden="true" /> 查看证书 JSON 摘要
          </summary>
          <pre>{json}</pre>
        </details>
      ) : null}
      {extraJson ? (
        <details className="rjson">
          <summary>
            <Braces size={12} aria-hidden="true" /> 查看证明范围 JSON
          </summary>
          <pre>{extraJson}</pre>
        </details>
      ) : null}
    </>
  );
}

function InfiniteCert({ result, mode, names }: { result: InfiniteResult; mode: ModeResult['mode']; names: string[] }) {
  const tiling = result.tiling;
  const density = result.density;
  const latticeTiling = result.latticeTiling;
  const latticePacking = result.latticePacking;
  const proof = result.proof;
  const cert = tiling.certificate ?? density.certificate;
  const viaTiling = tiling.found && tiling.display !== null;
  const counts = viaTiling ? tiling.counts : density.counts;
  const period =
    (viaTiling ? tiling.period : density.period) ??
    (density.display?.kind === 'box' ? density.display.size : null) ??
    latticePacking.periodBox ??
    cert?.period ??
    cert?.box ??
    null;
  const det = cert?.det ?? latticePacking.det;
  const basis = cert?.basis ?? latticePacking.basis;
  const optimality = density.optimality;
  const optTone: ValueTone = optimality === 'proven-tiling' ? 'good' : optimality === 'proven-lattice' ? 'warn' : 'muted';
  const periodicCompleted = proof.periodicSearch.completed;

  return (
    <>
      <div className="rcert-grid">
        <Stat label="密度最优性" tone={optTone} wide>
          {infiniteOptimalityLabel(optimality)}
        </Stat>
        <Stat label={mode === 'combo' ? '推理方法' : '推理方法'}>{infiniteMethodLabel(result)}</Stat>
        <Stat label="证书类型" tone={cert ? 'good' : 'muted'}>
          {certificateKindLabel(cert?.kind)}
        </Stat>
        <Stat label="周期盒尺寸" mono>
          {period ? formatVec(period) : cert?.period ? formatVec(cert.period) : '—'}
        </Stat>
        <Stat label="格点行列式" mono>
          {det !== null && det !== undefined
            ? `det ${det}`
            : basis
              ? `HNF ${basis.map((row) => row.join(',')).join(' / ')}`
              : '—'}
        </Stat>
        <Stat label="件数" mono>
          {viaTiling ? tiling.copies : density.counts.reduce((sum, value) => sum + value, 0)} 块
        </Stat>
        <Stat label="覆盖" mono>
          {density.periodCells !== null
            ? `${density.coveredCells} / ${density.periodCells}`
            : density.display
              ? `${density.display.coveredCount} / ${density.display.cellCount}`
              : '—'}
        </Stat>
        <Stat label="各类型计数" wide>
          <Counts counts={counts} names={names} />
        </Stat>
        {basis ? (
          <Stat label="格点基（HNF 行）" mono wide>
            {basis.map((row) => `[${row.join(', ')}]`).join('  ')}
          </Stat>
        ) : null}
      </div>

      {!tiling.found ? (
        <div className="rnotice rnotice--warn" data-testid="no-tiling-note">
          <ShieldQuestion size={14} aria-hidden="true" />
          <span>
            <b>未找到完全密铺不代表不可密铺。</b>
            {periodicCompleted
              ? `仅在体积 ≤ ${proof.periodicSearch.maxVolume ?? result.limits.periodBudget} 格的所有候选周期盒内已穷举否定；更大周期、非周期或未枚举的构造未被排除。`
              : '周期精确搜索未穷尽（或未尝试），未发现密铺不构成否定证明。'}
          </span>
        </div>
      ) : null}

      <div className="rcert-block">
        <div className="rcert-blocktitle">
          <FileCheck2 size={12} aria-hidden="true" /> 格点平移密铺穷举
          <span className={`rchip ${latticeTiling.applicable ? (latticeTiling.provenNoLatticeTiling ? 'rchip--warn' : 'rchip--good') : 'rchip--muted'}`}>
            {latticeTiling.applicable ? (latticeTiling.found ? '找到格点密铺' : latticeTiling.provenNoLatticeTiling ? '已排除全部格点' : '未穷尽') : '不适用'}
          </span>
        </div>
        <KV k="applicable" tone={latticeTiling.applicable ? 'default' : 'muted'}>
          {yesNo(latticeTiling.applicable)}
        </KV>
        <KV k="found">{yesNo(latticeTiling.found)}</KV>
        <KV k="provenNoLatticeTiling" tone={latticeTiling.provenNoLatticeTiling ? 'warn' : 'default'}>
          {yesNo(latticeTiling.provenNoLatticeTiling)}
        </KV>
        <KV k="tested / total" tone="default">
          <span className="mono-num">
            {latticeTiling.tested} / {latticeTiling.total}
          </span>
        </KV>
        {latticeTiling.periodBox ? <KV k="周期盒">{formatVec(latticeTiling.periodBox)}</KV> : null}
        {latticeTiling.basis ? (
          <KV k="格点基">
            <span className="mono-num">{latticeTiling.basis.map((row) => `[${row.join(', ')}]`).join(' ')}</span>
          </KV>
        ) : null}
        <KV k="summary">{latticeTiling.summary || '—'}</KV>
        {!latticeTiling.applicable ? <p className="rcert-muted">仅“仅平移 + 单骨牌”时执行格点穷举；多骨牌或允许旋转/镜像时为不适用。</p> : null}
      </div>

      <div className="rcert-block">
        <div className="rcert-blocktitle">
          <FileCheck2 size={12} aria-hidden="true" /> 最优格点平移堆积
          <span className={`rchip ${latticePacking.provenOptimal ? 'rchip--good' : latticePacking.found ? 'rchip--warn' : 'rchip--muted'}`}>
            {latticePacking.applicable ? (latticePacking.provenOptimal ? '已证格点最优' : latticePacking.found ? '找到堆积（未证最优）' : '未找到') : '不适用'}
          </span>
        </div>
        <KV k="applicable" tone={latticePacking.applicable ? 'default' : 'muted'}>
          {yesNo(latticePacking.applicable)}
        </KV>
        <KV k="found">{yesNo(latticePacking.found)}</KV>
        <KV k="provenOptimal" tone={latticePacking.provenOptimal ? 'good' : 'default'}>
          {yesNo(latticePacking.provenOptimal)}
        </KV>
        <KV k="det" tone="default">
          <span className="mono-num">{latticePacking.det !== null ? `det ${latticePacking.det}` : '—'}</span>
        </KV>
        <KV k="densityPct" tone="good">
          {latticePacking.densityPct !== null && latticePacking.found ? `${formatPct(latticePacking.densityPct)}%` : '—'}
        </KV>
        <KV k="tested / maxDet" tone="default">
          <span className="mono-num">
            {latticePacking.tested ?? '—'} / {latticePacking.searchMaxDet ?? '—'}
          </span>
        </KV>
        {latticePacking.periodBox ? <KV k="periodBox">{formatVec(latticePacking.periodBox)}</KV> : null}
        <KV k="summary">{latticePacking.summary || '—'}</KV>
        {!latticePacking.applicable ? <p className="rcert-muted">仅“仅平移 + 单骨牌”时执行最优格点堆积穷举。</p> : null}
      </div>

      <div className="rcert-block">
        <div className="rcert-blocktitle">
          <FileCheck2 size={12} aria-hidden="true" /> 周期搜索范围
          <span className={`rchip ${proof.periodicSearch.completed ? 'rchip--warn' : proof.periodicSearch.attempted ? 'rchip--muted' : 'rchip--muted'}`}>
            {proof.periodicSearch.completed ? '已完整穷举' : proof.periodicSearch.attempted ? '未穷尽' : '未尝试'}
          </span>
        </div>
        <KV k="attempted">{yesNo(proof.periodicSearch.attempted)}</KV>
        <KV k="completed" tone={proof.periodicSearch.completed ? 'warn' : 'default'}>
          {yesNo(proof.periodicSearch.completed)}
        </KV>
        <KV k="timedOut">{yesNo(proof.periodicSearch.timedOut)}</KV>
        <KV k="maxVolume" tone="default">
          <span className="mono-num">{proof.periodicSearch.maxVolume ?? result.limits.periodBudget}</span>
        </KV>
        <KV k="boxesTested / Total" tone="default">
          <span className="mono-num">
            {proof.periodicSearch.boxesTested ?? 0} / {proof.periodicSearch.boxesTotal ?? '—'}
            {typeof proof.periodicSearch.boxesCompleted === 'number' ? `（完成 ${proof.periodicSearch.boxesCompleted}）` : ''}
          </span>
        </KV>
        <KV k="summary">{proof.periodicSearch.summary || '—'}</KV>
      </div>

      {mode === 'combo' ? (
        <div className="rcert-block">
          <div className="rcert-blocktitle">组合类型约束</div>
          <KV k="要求全部使用">
            {result.tiles.length > 1 ? '由请求 requireAllTypes 决定；开启时每种骨牌至少出现一块（计数见上）' : '仅在多骨牌时生效'}
          </KV>
          <KV k="类型顺序">牌组顺序 → type 0..{names.length - 1} → 颜色 / 计数 / 回放一致</KV>
        </div>
      ) : null}

      <div className="rcert-block">
        <div className="rcert-blocktitle">
          <Info size={12} aria-hidden="true" /> 证明状态与范围
        </div>
        <KV k="tiling.status" tone={proof.tiling.status === 'certified' ? 'good' : 'default'}>
          {tilingProofStatusLabel(proof.tiling.status)}
          {proof.tiling.method ? ` · ${proof.tiling.method}` : ''}
        </KV>
        {proof.tiling.scope ? <KV k="tiling.scope">{proof.tiling.scope}</KV> : null}
        <KV k="latticeTilingExhausted">{yesNo(proof.latticeTilingExhausted)}</KV>
        <KV k="latticePackingOptimal">{yesNo(proof.latticePackingOptimal)}</KV>
        <KV k="densityIsGlobalOptimum" tone={proof.densityIsGlobalOptimum ? 'good' : 'muted'}>
          {yesNo(proof.densityIsGlobalOptimum)}
        </KV>
        <KV k="densityScope">{proof.densityScope}</KV>
        {proof.notes.map((note, index) => (
          <KV k={`note ${index + 1}`} key={index} tone="muted">
            {note}
          </KV>
        ))}
      </div>

      <CertJson
        cert={cert}
        extra={{
          verdict: result.verdict,
          proof: result.proof,
          density: {
            percent: result.density.percent,
            optimality: result.density.optimality,
            method: result.density.method,
            coveredCells: result.density.coveredCells,
            periodCells: result.density.periodCells,
            fraction: result.density.fraction,
          },
          limits: result.limits,
        }}
      />
    </>
  );
}

function FiniteCert({ result, names }: { result: FiniteResult; names: string[] }) {
  const proof = result.proof;
  const solution = result.solution;
  const cert = solution.certificate;
  const countTone: ValueTone = proof.exhaustive && proof.optimal ? 'good' : 'warn';
  return (
    <>
      <div className="rcert-grid">
        <Stat label="目标">{objectiveLabel(result.objective)}</Stat>
        <Stat label="策略">{strategyLabel('finite', result.strategy)}</Stat>
        <Stat label="对称群">{symmetryLabel(result.symmetry)}</Stat>
        <Stat label="盒体积" mono>
          {result.box.join('×')} = {result.boxCells} 格
        </Stat>
        <Stat label="覆盖与占比" tone={solution.coversAll ? 'good' : 'default'} wide>
          <span className="mono-num">
            {solution.coveredCells} / {solution.boxCells} 格 · {formatPct(solution.densityPct)}%
            {solution.coversAll ? ' · 100% 密铺' : ''}
          </span>
        </Stat>
        <Stat label="各类型计数" wide>
          <Counts counts={solution.counts} names={names} />
        </Stat>
        <Stat label="证书类型" tone={cert ? 'good' : 'muted'}>
          {certificateKindLabel(cert?.kind)}
        </Stat>
        <Stat label="搜索状态" tone={countTone}>
          {proof.exhaustive
            ? '已穷尽'
            : proof.necessaryCondition
              ? '必要条件判否'
              : result.verdict.code === 'tiling_found'
                ? '已构造证明（未穷尽）'
                : '未穷尽'}
        </Stat>
        <Stat label="是否已证最优 / 严格结论" tone={result.verdict.proven ? 'good' : 'warn'} wide>
          {result.verdict.proven
            ? result.verdict.code === 'tiling_found'
              ? '是（构造证书）'
              : '是（见结论卡证明范围）'
            : '否：预算内最佳，未证最优'}
        </Stat>
      </div>

      {!proof.exhaustive && !proof.necessaryCondition && result.verdict.code !== 'tiling_found' ? (
        <div className="rnotice rnotice--warn" data-testid="finite-not-exhaustive-note">
          <ShieldQuestion size={14} aria-hidden="true" />
          <span>
            <b>预算内最佳，未证最优。</b> 搜索未穷尽（{proof.timedOut ? '时间预算耗尽' : '提前结束'}），当前构造与覆盖数不构成最优性或不可密铺证明。
          </span>
        </div>
      ) : null}

      <div className="rcert-block">
        <div className="rcert-blocktitle">
          <FileCheck2 size={12} aria-hidden="true" /> 精确搜索证明
          <span className={`rchip ${proof.exhaustive && proof.optimal ? 'rchip--good' : result.verdict.code === 'tiling_found' ? 'rchip--good' : proof.exhaustive || proof.necessaryCondition ? 'rchip--warn' : 'rchip--muted'}`}>
            {proof.exhaustive && proof.optimal
              ? '已证最优'
              : result.verdict.code === 'tiling_found'
                ? '已构造证明'
                : proof.exhaustive
                  ? '搜索穷尽'
                  : proof.necessaryCondition
                    ? '必要条件判否'
                    : '未穷尽'}
          </span>
        </div>
        <KV k="exhaustive" tone={proof.exhaustive ? 'good' : 'default'}>
          {yesNo(proof.exhaustive)}
        </KV>
        <KV k="optimal" tone={proof.optimal ? 'good' : 'warn'}>
          {yesNo(proof.optimal)}
        </KV>
        <KV k="timedOut" tone={proof.timedOut ? 'warn' : 'default'}>
          {yesNo(proof.timedOut)}
        </KV>
        <KV k="searchCompleted">{yesNo(proof.searchCompleted)}</KV>
        <KV k="necessaryCondition" tone={proof.necessaryCondition ? 'warn' : 'muted'}>
          {proof.necessaryCondition ?? '无'}
        </KV>
        <KV k="nodes / leaves">
          <span className="mono-num">
            {formatCount(proof.nodes) ?? '—'} / {formatCount(proof.leaves) ?? '—'}
          </span>
        </KV>
        <KV k="pruned / placements">
          <span className="mono-num">
            {formatCount(proof.pruned) ?? '—'} / {formatCount(proof.placements) ?? '—'}
          </span>
        </KV>
        <KV k="lowerBound / upperBound">
          <span className="mono-num">
            {formatCount(proof.lowerBound) ?? '—'} / {formatCount(proof.upperBound) ?? '—'} 格
          </span>
        </KV>
        {typeof proof.elapsedInSearchMs === 'number' ? (
          <KV k="elapsedInSearchMs">
            <span className="mono-num">{formatMs(proof.elapsedInSearchMs)}</span>
          </KV>
        ) : null}
        <KV k="summary">{proof.summary || '—'}</KV>
      </div>

      <div className="rcert-block">
        <div className="rcert-blocktitle">
          <Info size={12} aria-hidden="true" /> 证明范围与限制
        </div>
        <KV k="verdict.code">{result.verdict.code}</KV>
        <KV k="verdict.proven" tone={result.verdict.proven ? 'good' : 'default'}>
          {yesNo(result.verdict.proven)}
        </KV>
        {result.verdict.scope ? <KV k="scope">{result.verdict.scope}</KV> : null}
        {result.warnings.length > 0 ? (
          <KV k="warnings" tone="warn">
            {result.warnings.join('；')}
          </KV>
        ) : null}
        <KV k="结论边界">
          {proof.exhaustive
            ? '严格结论仅在给定盒、对称群、数量约束与目标下成立。'
            : '未穷尽时不声称最优或不可行，仅报告预算内最佳构造。'}
        </KV>
      </div>

      <CertJson
        cert={cert}
        extra={{
          verdict: result.verdict,
          proof: result.proof,
          solution: {
            found: solution.found,
            coversAll: solution.coversAll,
            coveredCells: solution.coveredCells,
            boxCells: solution.boxCells,
            densityPct: solution.densityPct,
            counts: solution.counts,
          },
          limits: result.limits,
        }}
      />
    </>
  );
}

export function CertCard({ meta }: { meta: ModeResult }) {
  const result: ResearchResult = meta.result;
  const names = resultTileNames(result, meta.tileNames);
  const cert = result.kind === 'finite' ? result.solution.certificate : result.tiling.certificate ?? result.density.certificate;
  return (
    <section className="rcard rcard--cert" aria-label="证书与证据" data-testid="cert-card" data-kind={result.kind} data-has-cert={cert ? 'true' : 'false'}>
      <div className="rcard-head">
        <span className="section-kicker">
          <FileCheck2 size={12} aria-hidden="true" /> 证书与证据
        </span>
        <span className={`rcard-note ${cert ? 'rcard-note--good' : ''}`}>
          {result.kind === 'finite' ? 'finite-box' : certificateKindLabel(cert?.kind).split(' · ')[0]}
        </span>
      </div>
      {result.kind === 'infinite' ? (
        <InfiniteCert result={result} mode={meta.mode} names={names} />
      ) : (
        <FiniteCert result={result} names={names} />
      )}
    </section>
  );
}
