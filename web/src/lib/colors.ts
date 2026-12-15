/**
 * 类型配色与颜色工具（编辑器 / 3D / 研究面板 / 回放共用）。
 * 组合牌组中的类型按 roster 下标稳定映射到 TYPE_COLORS[type]；T6 必须复用此处映射。
 */
import type { DisplayPiece, RosterEntry } from '../types';

/** 4 种骨牌类型的固定颜色（青瓷 / 琥珀 / 紫晶 / 珊瑚）。 */
export const TYPE_COLORS = ['#45e0c4', '#ffb454', '#9b9bff', '#ff7891'] as const;

/** 中文色名，用于图例与提示。 */
export const TYPE_COLOR_NAMES = ['青瓷', '琥珀', '紫晶', '珊瑚'] as const;

/** 编辑器当前骨牌的配色。 */
export const EDITOR_COLOR = '#45e0c4';

export const TONE_COLORS = {
  success: '#4fe3c1',
  warning: '#ffb454',
  danger: '#ff6f86',
  neutral: '#9fb2c8',
  info: '#6fc8ff',
} as const;

export function typeColor(type: number): string {
  if (type >= 0 && type < TYPE_COLORS.length) return TYPE_COLORS[type];
  return TYPE_COLORS[type % TYPE_COLORS.length];
}

export function rosterColor(roster: readonly RosterEntry[], uid: string): string {
  const index = roster.findIndex((r) => r.uid === uid);
  return typeColor(index < 0 ? 0 : index);
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [255, 255, 255];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const to = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

/** 按比例混合两个 hex 颜色（t=0 返回 a，t=1 返回 b），用于 SVG 迷你图标明暗面。 */
export function mixHex(a: string, b: string, t: number): string {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  return rgbToHex(ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t);
}

/** 明暗调整：amount > 0 变亮（趋向白），< 0 变暗（趋向墨黑）。 */
export function shadeHex(hex: string, amount: number): string {
  return amount >= 0 ? mixHex(hex, '#ffffff', amount) : mixHex(hex, '#04070c', -amount);
}

export function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** 汇总展示数据的类型图例（按 type 升序，标签取 piece.label 或 #type）。 */
export function buildLegendPieces(
  pieces: readonly DisplayPiece[],
): { type: number; label: string; color: string; count: number }[] {
  const map = new Map<number, { type: number; label: string; color: string; count: number }>();
  for (const piece of pieces) {
    const entry = map.get(piece.type) ?? {
      type: piece.type,
      label: piece.label ?? (piece.type < TYPE_COLORS.length ? `类型 ${String.fromCharCode(65 + piece.type)}` : `类型 ${piece.type + 1}`),
      color: typeColor(piece.type),
      count: 0,
    };
    entry.count += 1;
    if (piece.label) entry.label = piece.label;
    map.set(piece.type, entry);
  }
  return [...map.values()].sort((a, b) => a.type - b.type);
}
