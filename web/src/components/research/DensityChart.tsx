/**
 * 自绘 SVG 密度曲线（无外部依赖）：面积 + 折线 + 网格 + 当前值标注。
 * 样本来自轮询 progress 的累计（见 researchStore）；完成后追加最终结果点。
 */
import { useId } from 'react';
import { formatPct, type DensitySample } from './researchModel';

const W = 360;
const H = 132;
const PAD_L = 30;
const PAD_R = 12;
const PAD_T = 14;
const PAD_B = 20;

function xAt(count: number, maxT: number, t: number): number {
  const usable = W - PAD_L - PAD_R;
  if (count <= 1 || maxT <= 0) return PAD_L + usable / 2;
  return PAD_L + (t / maxT) * usable;
}

function yAt(pct: number): number {
  const usable = H - PAD_T - PAD_B;
  return PAD_T + (1 - Math.max(0, Math.min(100, pct)) / 100) * usable;
}

export function DensityChart({ samples }: { samples: DensitySample[] }) {
  const rawId = useId();
  const gradId = `rdensity-grad-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const glowId = `rdensity-glow-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const last = samples[samples.length - 1] ?? null;
  const maxT = Math.max(1, last?.t ?? 1);
  const coords = samples.map((sample) => ({
    x: xAt(samples.length, maxT, sample.t),
    y: yAt(sample.densityPct),
    sample,
  }));

  let linePath = '';
  let areaPath = '';
  if (coords.length === 1) {
    linePath = `M ${coords[0].x.toFixed(2)} ${coords[0].y.toFixed(2)}`;
  } else if (coords.length > 1) {
    linePath = coords
      .map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`)
      .join(' ');
    const first = coords[0];
    const lastCoord = coords[coords.length - 1];
    const baseline = H - PAD_B;
    areaPath = `${linePath} L ${lastCoord.x.toFixed(2)} ${baseline} L ${first.x.toFixed(2)} ${baseline} Z`;
  }

  const gridValues = [0, 25, 50, 75, 100];
  const lastCoord = coords[coords.length - 1] ?? null;
  const lastPctText = last ? `${formatPct(last.densityPct)}%` : '';
  const lastX = lastCoord?.x ?? 0;
  const lastY = lastCoord?.y ?? 0;

  return (
    <figure className="rchart" data-testid="density-chart" data-points={samples.length}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={last ? `最佳密度曲线，当前 ${lastPctText}` : '最佳密度曲线（等待采样）'}>
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#4fe3c1" stopOpacity="0.32" />
            <stop offset="70%" stopColor="#4fe3c1" stopOpacity="0.06" />
            <stop offset="100%" stopColor="#4fe3c1" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={glowId} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#6fc8ff" />
            <stop offset="55%" stopColor="#4fe3c1" />
            <stop offset="100%" stopColor="#ffb454" />
          </linearGradient>
        </defs>

        {/* 横向网格与 Y 轴刻度 */}
        {gridValues.map((value) => {
          const y = yAt(value);
          return (
            <g key={value}>
              <line
                x1={PAD_L}
                x2={W - PAD_R}
                y1={y}
                y2={y}
                stroke="rgba(148,190,225,0.12)"
                strokeWidth="1"
                strokeDasharray={value === 0 || value === 100 ? undefined : '2 4'}
              />
              <text x={PAD_L - 6} y={y + 3} textAnchor="end" fontSize="8.5" fill="rgba(148,167,187,0.85)" fontFamily="ui-monospace, monospace">
                {value}
              </text>
            </g>
          );
        })}

        {/* 面积 + 折线 */}
        {areaPath ? <path d={areaPath} fill={`url(#${gradId})`} /> : null}
        {coords.length > 1 ? (
          <path d={linePath} fill="none" stroke={`url(#${glowId})`} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        ) : null}

        {/* 末点与当前值标注 */}
        {lastCoord && last ? (
          <g>
            <line x1={lastX} x2={lastX} y1={lastY} y2={H - PAD_B} stroke="rgba(79,227,193,0.28)" strokeWidth="1" strokeDasharray="2 3" />
            <circle cx={lastX} cy={lastY} r="6" fill="rgba(79,227,193,0.16)" />
            <circle cx={lastX} cy={lastY} r="3" fill="#9ff4e5" stroke="#04231f" strokeWidth="1" />
            <text
              x={Math.min(W - PAD_R, Math.max(PAD_L + 26, lastX + 8))}
              y={Math.max(PAD_T + 8, lastY - 7)}
              textAnchor={lastX > W - PAD_R - 50 ? 'end' : 'start'}
              fontSize="10.5"
              fontWeight="700"
              fill="#c7fff5"
              fontFamily="ui-monospace, monospace"
            >
              {lastPctText}
            </text>
          </g>
        ) : null}

        {/* X 轴时间标注 */}
        <text x={PAD_L} y={H - 6} fontSize="8.5" fill="rgba(148,167,187,0.75)" fontFamily="ui-monospace, monospace">
          0s
        </text>
        {samples.length > 0 ? (
          <text x={W - PAD_R} y={H - 6} textAnchor="end" fontSize="8.5" fill="rgba(148,167,187,0.75)" fontFamily="ui-monospace, monospace">
            {(maxT / 1000).toFixed(1)}s
          </text>
        ) : null}
      </svg>
      {samples.length === 0 ? <figcaption className="rchart-empty">等待首个进度样本…</figcaption> : null}
    </figure>
  );
}
