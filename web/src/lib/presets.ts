/**
 * 预设库：动态从 /presets.json 读取（不硬编码数量/条目），仅保留默认加载用的引导数据。
 * 分组与标签在前端根据 tags/n 计算。
 */
import type { MyTile, PresetDef, PresetFile, PresetGroupId, Vec3 } from '../types';
import { normalizeCubes, validateCubes } from './polycube';

export const DEFAULT_PRESET_ID = 'notched11';

/** 首次渲染时（预设尚未返回）的引导骨牌，与服务端 notched11 一致。 */
export const BOOTSTRAP_DEFAULT: PresetDef = {
  id: 'notched11',
  name: '缺角 2×2×3',
  subtitle: '11 联 · 2×2×3 去一角',
  n: 11,
  tags: ['11 联', '三维'],
  cubes: [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
    [1, 1, 0],
    [0, 0, 1],
    [1, 0, 1],
    [0, 1, 1],
    [1, 1, 1],
    [0, 0, 2],
    [1, 0, 2],
    [0, 1, 2],
  ],
  note: '2×2×3 长方体去掉一个角上的单位立方体，是 11 联规模的近规则研究对象。',
};

export interface PresetGroupDef {
  id: PresetGroupId;
  label: string;
  hint: string;
  test: (preset: PresetDef) => boolean;
}

export const PRESET_GROUPS: PresetGroupDef[] = [
  { id: 'all', label: '全部', hint: '完整骨牌库', test: () => true },
  {
    id: 'basic',
    label: '基础',
    hint: '基础形状',
    test: (p) => p.tags.includes('基础') || p.n <= 4,
  },
  { id: 'classic', label: '经典', hint: '经典三维', test: (p) => p.tags.includes('经典') },
  { id: 'rule', label: '规则', hint: '规则块体', test: (p) => p.tags.includes('规则') },
  {
    id: 'ten',
    label: '10 联',
    hint: '10 联规模',
    test: (p) => p.tags.includes('10 联') || p.n === 10,
  },
  {
    id: 'eleven',
    label: '11 联',
    hint: '11 联规模',
    test: (p) => p.tags.includes('11 联') || p.n === 11,
  },
];

export class PresetsError extends Error {}

/** 规范化来自 /presets.json 的预设；丢弃结构不合法的条目。 */
export function normalizePresetFile(raw: unknown): PresetFile {
  if (!raw || typeof raw !== 'object') throw new PresetsError('presets.json 格式不正确');
  const obj = raw as Record<string, unknown>;
  const list = obj.presets;
  if (!Array.isArray(list)) throw new PresetsError('presets.json 缺少 presets 数组');
  const presets: PresetDef[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    if (typeof p.id !== 'string' || typeof p.name !== 'string' || !Array.isArray(p.cubes)) continue;
    if (seen.has(p.id)) continue;
    const check = validateCubes(p.cubes as Vec3[]);
    if (!check.valid) continue;
    const cubes = normalizeCubes(p.cubes as Vec3[]);
    const tags = Array.isArray(p.tags) ? p.tags.filter((t): t is string => typeof t === 'string') : [];
    presets.push({
      id: p.id,
      name: p.name,
      subtitle: typeof p.subtitle === 'string' ? p.subtitle : undefined,
      n: cubes.length,
      tags,
      cubes,
      note: typeof p.note === 'string' ? p.note : undefined,
    });
    seen.add(p.id);
  }
  if (presets.length === 0) throw new PresetsError('presets.json 中没有可用预设');
  return {
    version: typeof obj.version === 'number' ? obj.version : 1,
    generatedFor: typeof obj.generatedFor === 'string' ? obj.generatedFor : undefined,
    presets,
  };
}

export async function fetchPresets(signal?: AbortSignal): Promise<PresetDef[]> {
  let res: Response;
  try {
    res = await fetch('/presets.json', { cache: 'no-store', signal });
  } catch (err) {
    if ((err as { name?: string }).name === 'AbortError') throw err;
    throw new PresetsError('无法读取 /presets.json（请确认本地服务已启动）');
  }
  if (!res.ok) throw new PresetsError(`读取 /presets.json 失败（HTTP ${res.status}）`);
  let raw: unknown;
  try {
    raw = await res.json();
  } catch {
    throw new PresetsError('presets.json 不是合法 JSON');
  }
  return normalizePresetFile(raw).presets;
}

/** 预设分组归属（"我的"分组由 myTiles 单独渲染）。 */
export function filterPresets(presets: readonly PresetDef[], group: PresetGroupId): PresetDef[] {
  if (group === 'mine' || group === 'all') return [...presets];
  const def = PRESET_GROUPS.find((g) => g.id === group);
  return def ? presets.filter(def.test) : [...presets];
}

/** 把预设/我的骨牌转成组合牌组条目所需的元信息。 */
export function myTileToPresetLike(tile: MyTile): PresetDef {
  return {
    id: tile.id,
    name: tile.name,
    subtitle: `${tile.n} 联 · 我的骨牌`,
    n: tile.n,
    tags: ['我的骨牌'],
    cubes: tile.cubes,
  };
}

export function tagTone(tag: string): 'mint' | 'amber' | 'violet' | 'sky' | 'neutral' | 'coral' {
  if (tag.includes('基础')) return 'sky';
  if (tag.includes('经典')) return 'mint';
  if (tag.includes('规则')) return 'violet';
  if (tag.includes('10 联')) return 'amber';
  if (tag.includes('11 联')) return 'coral';
  if (tag.includes('手性')) return 'violet';
  if (tag.includes('三维')) return 'sky';
  if (tag.includes('柱体')) return 'amber';
  return 'neutral';
}
