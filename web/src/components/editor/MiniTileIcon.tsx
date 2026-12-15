/**
 * 骨牌的等轴测迷你图标（纯 SVG，按方块坐标精确投影，支持任意形状）。
 * 画家算法：按 x+y+z 升序（远 → 近）绘制每个立方体的三个可见面。
 */
import { memo, useMemo } from 'react';
import type { Vec3 } from '../../types';
import { normalizeCubes } from '../../lib/polycube';
import { shadeHex } from '../../lib/colors';

interface MiniTileIconProps {
  cubes: readonly Vec3[];
  color?: string;
  className?: string;
  /** 无障碍标题，默认“骨牌缩略图”。 */
  label?: string;
}

const COS30 = Math.sqrt(3) / 2;

function project(x: number, y: number, z: number): [number, number] {
  return [(x - y) * COS30, (x + y) * 0.5 - z];
}

function pointsStr(points: [number, number][]): string {
  return points.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join(' ');
}

interface FaceShape {
  points: string;
  fill: string;
}

function buildIcon(cubes: readonly Vec3[], color: string): { viewBox: string; faces: FaceShape[] } {
  const normalized = normalizeCubes(cubes);
  const sorted = [...normalized].sort(
    (a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]) || a[2] - b[2] || a[0] - b[0],
  );
  const topFill = shadeHex(color, 0.3);
  const rightFill = shadeHex(color, -0.14);
  const leftFill = shadeHex(color, -0.34);
  const faces: FaceShape[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const extend = (pts: [number, number][]) => {
    for (const [x, y] of pts) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  };
  for (const [x, y, z] of sorted) {
    const top: [number, number][] = [
      project(x, y, z + 1),
      project(x + 1, y, z + 1),
      project(x + 1, y + 1, z + 1),
      project(x, y + 1, z + 1),
    ];
    const right: [number, number][] = [
      project(x + 1, y, z),
      project(x + 1, y + 1, z),
      project(x + 1, y + 1, z + 1),
      project(x + 1, y, z + 1),
    ];
    const left: [number, number][] = [
      project(x, y + 1, z),
      project(x + 1, y + 1, z),
      project(x + 1, y + 1, z + 1),
      project(x, y + 1, z + 1),
    ];
    // 同方块内：先左面/右面，再顶面，保证棱线衔接自然
    faces.push({ points: pointsStr(left), fill: leftFill });
    faces.push({ points: pointsStr(right), fill: rightFill });
    faces.push({ points: pointsStr(top), fill: topFill });
    extend(top);
    extend(right);
    extend(left);
  }
  if (!Number.isFinite(minX)) {
    return { viewBox: '0 0 10 10', faces: [] };
  }
  const pad = 0.55;
  const width = Math.max(0.001, maxX - minX);
  const height = Math.max(0.001, maxY - minY);
  return {
    viewBox: `${(minX - pad).toFixed(3)} ${(minY - pad).toFixed(3)} ${(width + pad * 2).toFixed(3)} ${(height + pad * 2).toFixed(3)}`,
    faces,
  };
}

export const MiniTileIcon = memo(function MiniTileIcon({
  cubes,
  color = '#45e0c4',
  className,
  label = '骨牌缩略图',
}: MiniTileIconProps) {
  const icon = useMemo(() => buildIcon(cubes, color), [cubes, color]);
  const stroke = shadeHex(color, -0.48);
  return (
    <svg
      className={className}
      viewBox={icon.viewBox}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={label}
      focusable="false"
    >
      {icon.faces.map((face, index) => (
        <polygon
          key={index}
          points={face.points}
          fill={face.fill}
          stroke={stroke}
          strokeOpacity={0.55}
          strokeWidth={0.035}
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
});
