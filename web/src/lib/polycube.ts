/**
 * 多连骨牌前端独立实现：规范化、对称变换、朝向、统计、连通性校验与编辑校验。
 * 与 docs/SPEC.md §2 / §5.1 的引擎契约保持一致（不依赖后端）。
 */
import type { Symmetry, TileStats, Vec3 } from '../types';

export const MAX_VOLUME = 64;
export const MAX_BBOX_EDGE = 24;
export const HISTORY_LIMIT = 200;

export const DIRS: Vec3[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

export function cellKey(c: Vec3): string {
  return `${c[0]},${c[1]},${c[2]}`;
}

export function sameVec(a: Vec3, b: Vec3): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

export function vecEq(a: readonly Vec3[], b: readonly Vec3[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i][0] !== b[i][0] || a[i][1] !== b[i][1] || a[i][2] !== b[i][2]) return false;
  }
  return true;
}

export function isIntegerVec(c: unknown): c is Vec3 {
  return (
    Array.isArray(c) &&
    c.length === 3 &&
    Number.isInteger(c[0]) &&
    Number.isInteger(c[1]) &&
    Number.isInteger(c[2])
  );
}

function compareCube(a: Vec3, b: Vec3): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/** 数值字典序比较两个坐标列表（用于朝向排序与签名取最小）。 */
export function compareCubeLists(a: readonly Vec3[], b: readonly Vec3[]): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = compareCube(a[i], b[i]);
    if (d !== 0) return d;
  }
  return a.length - b.length;
}

export function idString(cubes: readonly Vec3[]): string {
  return cubes.map(cellKey).join(';');
}

/** 平移使各轴最小值为 0，再按 (x,y,z) 数值字典序排序。输入不会被修改。 */
export function normalizeCubes(cubes: readonly Vec3[]): Vec3[] {
  if (cubes.length === 0) return [];
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  for (const [x, y, z] of cubes) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
  }
  const out: Vec3[] = cubes.map(([x, y, z]) => [x - minX, y - minY, z - minZ]);
  out.sort(compareCube);
  return out;
}

export function bboxOf(cubes: readonly Vec3[]): { min: Vec3; max: Vec3; size: Vec3 } {
  if (cubes.length === 0) {
    return { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0] };
  }
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const [x, y, z] of cubes) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    size: [maxX - minX + 1, maxY - minY + 1, maxZ - minZ + 1],
  };
}

/** 面向 6 邻接的 BFS 连通性检查。 */
export function isConnected(cubes: readonly Vec3[]): boolean {
  if (cubes.length <= 1) return cubes.length === 1;
  const set = new Set<string>(cubes.map(cellKey));
  if (set.size !== cubes.length) return false;
  const start = cubes[0];
  const queue: Vec3[] = [start];
  const seen = new Set<string>([cellKey(start)]);
  while (queue.length > 0) {
    const [x, y, z] = queue.pop() as Vec3;
    for (const [dx, dy, dz] of DIRS) {
      const key = `${x + dx},${y + dy},${z + dz}`;
      if (set.has(key) && !seen.has(key)) {
        seen.add(key);
        queue.push([x + dx, y + dy, z + dz]);
      }
    }
  }
  return seen.size === cubes.length;
}

export function countAdjacencies(cubes: readonly Vec3[]): number {
  const set = new Set(cubes.map(cellKey));
  let adjacent = 0;
  for (const [x, y, z] of cubes) {
    // 只数 +x/+y/+z 三个方向，避免重复计数
    if (set.has(`${x + 1},${y},${z}`)) adjacent++;
    if (set.has(`${x},${y + 1},${z}`)) adjacent++;
    if (set.has(`${x},${y},${z + 1}`)) adjacent++;
  }
  return adjacent;
}

/* ------------------------------ 对称变换 ------------------------------ */

interface SignedPerm {
  /** 输出轴 i 取输入轴 perm[i]。 */
  perm: [number, number, number];
  signs: [number, number, number];
  det: 1 | -1;
}

const ALL_TRANSFORMS: SignedPerm[] = (() => {
  const perms: [number, number, number][] = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ];
  const parity: Record<string, 1 | -1> = {
    '0,1,2': 1,
    '0,2,1': -1,
    '1,0,2': -1,
    '1,2,0': 1,
    '2,0,1': 1,
    '2,1,0': -1,
  };
  const out: SignedPerm[] = [];
  for (const perm of perms) {
    for (const sx of [1, -1]) {
      for (const sy of [1, -1]) {
        for (const sz of [1, -1]) {
          const signs: [number, number, number] = [sx, sy, sz];
          const det = (parity[perm.join(',')] * sx * sy * sz) as 1 | -1;
          out.push({ perm, signs, det });
        }
      }
    }
  }
  return out;
})();

/** 保定向 24 旋转与全 48 变换（静态数量用于自检）。 */
export const ROTATION_TRANSFORM_COUNT = ALL_TRANSFORMS.filter((t) => t.det === 1).length;
export const FULL_TRANSFORM_COUNT = ALL_TRANSFORMS.length;

function applyTransform(cubes: readonly Vec3[], t: SignedPerm): Vec3[] {
  const out: Vec3[] = cubes.map((c) => [
    t.signs[0] * c[t.perm[0]],
    t.signs[1] * c[t.perm[1]],
    t.signs[2] * c[t.perm[2]],
  ]);
  return normalizeCubes(out);
}

/**
 * 按对称群生成唯一朝向：每个矩阵作用后规范化、去重，按坐标列表数值字典序排序。
 * 顺序与 SPEC §2 的证书 orientation 下标定义一致（前端独立实现）。
 */
export function orientations(cubes: readonly Vec3[], symmetry: Symmetry): Vec3[][] {
  const base = normalizeCubes(cubes);
  if (base.length === 0) return [];
  if (symmetry === 'translations') return [base];
  const seen = new Map<string, Vec3[]>();
  for (const t of ALL_TRANSFORMS) {
    if (symmetry === 'rotations' && t.det !== 1) continue;
    const oriented = applyTransform(base, t);
    const key = idString(oriented);
    if (!seen.has(key)) seen.set(key, oriented);
  }
  return [...seen.values()].sort(compareCubeLists);
}

/** 空骨牌统计（用于清空/非法输入的稳定结构）。 */
export function emptyStats(error?: string): TileStats {
  return {
    valid: false,
    error,
    volume: 0,
    bbox: [0, 0, 0],
    normalized: [],
    freeId: '',
    oneSidedId: '',
    chiral: false,
    adjacencies: 0,
    surfaceFaces: 0,
    orientationCounts: { translations: 0, rotations: 0, full: 0 },
  };
}

export interface CubeValidation {
  valid: boolean;
  error?: string;
  normalized: Vec3[];
}

/** 结构校验（用于导入/保存/研究输入）：1–64、整数、不重复、面连通、单轴包围盒 ≤ 24。 */
export function validateCubes(cubes: readonly Vec3[]): CubeValidation {
  if (!Array.isArray(cubes) || cubes.length === 0) {
    return { valid: false, error: '骨牌不能为空', normalized: [] };
  }
  if (cubes.length > MAX_VOLUME) {
    return { valid: false, error: `骨牌最多 ${MAX_VOLUME} 联，当前 ${cubes.length} 联`, normalized: [] };
  }
  const seen = new Set<string>();
  for (const c of cubes) {
    if (!isIntegerVec(c)) {
      return { valid: false, error: '坐标必须为整数三元组', normalized: [] };
    }
    const key = cellKey(c);
    if (seen.has(key)) {
      return { valid: false, error: `坐标重复：(${key})`, normalized: [] };
    }
    seen.add(key);
  }
  const normalized = normalizeCubes(cubes);
  const { size } = bboxOf(normalized);
  if (size[0] > MAX_BBOX_EDGE || size[1] > MAX_BBOX_EDGE || size[2] > MAX_BBOX_EDGE) {
    return {
      valid: false,
      error: `单轴包围盒不能超过 ${MAX_BBOX_EDGE} 格（当前 ${size[0]}×${size[1]}×${size[2]}）`,
      normalized: [],
    };
  }
  if (!isConnected(normalized)) {
    return { valid: false, error: '骨牌必须面连通', normalized: [] };
  }
  return { valid: true, normalized };
}

/**
 * 完整统计（前端独立计算）：
 * freeId = 全 48 变换下规范化列表最小者的 idString；oneSidedId = 24 旋转下最小者；
 * chiral = freeId !== oneSidedId；orientationCounts 为三群朝向数。
 */
export function computeTileStats(cubes: readonly Vec3[]): TileStats {
  const validation = validateCubes(cubes);
  if (!validation.valid) {
    return emptyStats(validation.error);
  }
  const normalized = validation.normalized;
  const n = normalized.length;
  const { size } = bboxOf(normalized);
  const adjacencies = countAdjacencies(normalized);
  const rots = orientations(normalized, 'rotations');
  const full = orientations(normalized, 'full');
  // rotations 是 full 的子集，先取 free 再取 oneSided
  const freeId = idString(full[0]);
  const oneSidedId = idString(rots[0]);
  return {
    valid: true,
    volume: n,
    bbox: size,
    normalized,
    freeId,
    oneSidedId,
    chiral: freeId !== oneSidedId,
    adjacencies,
    surfaceFaces: 6 * n - 2 * adjacencies,
    orientationCounts: {
      translations: 1,
      rotations: rots.length,
      full: full.length,
    },
  };
}

/** 由规范化坐标列表求 freeId（用于比较两骨牌是否同形，忽略名称）。 */
export function shapeId(cubes: readonly Vec3[]): string {
  const normalized = normalizeCubes(cubes);
  if (normalized.length === 0) return '';
  return idString(orientations(normalized, 'full')[0]);
}

/* ------------------------------ 整块变换 ------------------------------ */

export type Axis = 'x' | 'y' | 'z';

/** 绕指定坐标轴旋转 90°（右手系，行列式 +1）。 */
export function rotateCubes(cubes: readonly Vec3[], axis: Axis): Vec3[] {
  const mapped: Vec3[] = cubes.map(([x, y, z]) => {
    if (axis === 'x') return [x, -z, y];
    if (axis === 'y') return [z, y, -x];
    return [-y, x, z];
  });
  return normalizeCubes(mapped);
}

/** 关于指定坐标平面镜像（保持连通，规范化回原点）。 */
export function mirrorCubes(cubes: readonly Vec3[], axis: Axis): Vec3[] {
  const mapped: Vec3[] = cubes.map(([x, y, z]) => {
    if (axis === 'x') return [-x, y, z];
    if (axis === 'y') return [x, -y, z];
    return [x, y, -z];
  });
  return normalizeCubes(mapped);
}

/* ------------------------------ 编辑校验 ------------------------------ */

export interface EditCheck {
  ok: boolean;
  reason?: string;
}

export function isAdjacentToTile(cubes: readonly Vec3[], cell: Vec3): boolean {
  for (const c of cubes) {
    const dx = Math.abs(c[0] - cell[0]);
    const dy = Math.abs(c[1] - cell[1]);
    const dz = Math.abs(c[2] - cell[2]);
    if (dx + dy + dz === 1) return true;
  }
  return false;
}

/** 添加校验：空骨牌任意格可作首块；否则必须面相邻，并受 64 联 / 单轴 24 约束。 */
export function checkAdd(cubes: readonly Vec3[], cell: Vec3): EditCheck {
  if (!isIntegerVec(cell)) return { ok: false, reason: '坐标必须为整数' };
  if (cubes.length === 0) return { ok: true };
  if (cubes.length >= MAX_VOLUME) {
    return { ok: false, reason: `骨牌最多 ${MAX_VOLUME} 联，已达上限` };
  }
  if (cubes.some((c) => sameVec(c, cell))) {
    return { ok: false, reason: '该位置已有方块' };
  }
  if (!isAdjacentToTile(cubes, cell)) {
    return { ok: false, reason: '新方块必须与现有骨牌面相邻' };
  }
  const { min, max } = bboxOf(cubes);
  const nmin: Vec3 = [Math.min(min[0], cell[0]), Math.min(min[1], cell[1]), Math.min(min[2], cell[2])];
  const nmax: Vec3 = [Math.max(max[0], cell[0]), Math.max(max[1], cell[1]), Math.max(max[2], cell[2])];
  const size: Vec3 = [nmax[0] - nmin[0] + 1, nmax[1] - nmin[1] + 1, nmax[2] - nmin[2] + 1];
  if (size[0] > MAX_BBOX_EDGE || size[1] > MAX_BBOX_EDGE || size[2] > MAX_BBOX_EDGE) {
    return { ok: false, reason: `单轴包围盒不能超过 ${MAX_BBOX_EDGE} 格` };
  }
  return { ok: true };
}

/** 删除校验：必须存在、至少保留一块、且删除后仍面连通。 */
export function checkRemove(cubes: readonly Vec3[], cell: Vec3): EditCheck {
  const index = cubes.findIndex((c) => sameVec(c, cell));
  if (index < 0) return { ok: false, reason: '此处没有方块' };
  if (cubes.length <= 1) return { ok: false, reason: '至少保留一个方块（可直接清空后重建）' };
  const remaining = cubes.filter((_, i) => i !== index);
  if (!isConnected(remaining)) {
    return { ok: false, reason: '删除后方块会断开面连通，已拒绝' };
  }
  return { ok: true };
}

/**
 * 键盘光标默认位置：空骨牌在原点；否则选第一个“与现有骨牌相邻的空位”，
 * 依次优先 +z、+x、+y、-x、-y、-z（保证可以立即添加）。
 */
export function defaultCursor(cubes: readonly Vec3[]): Vec3 {
  if (cubes.length === 0) return [0, 0, 0];
  const sorted = [...cubes].sort(compareCube);
  const occupied = new Set(cubes.map(cellKey));
  const dirs: Vec3[] = [
    [0, 0, 1],
    [1, 0, 0],
    [0, 1, 0],
    [-1, 0, 0],
    [0, -1, 0],
    [0, 0, -1],
  ];
  for (const [x, y, z] of sorted) {
    for (const [dx, dy, dz] of dirs) {
      const cell: Vec3 = [x + dx, y + dy, z + dz];
      if (!occupied.has(cellKey(cell)) && checkAdd(cubes, cell).ok) return cell;
    }
  }
  return [cubes[0][0], cubes[0][1], cubes[0][2] + 1];
}

/* ------------------------------ 签名导入 ------------------------------ */

export interface ParsedTileInput {
  cubes: Vec3[];
  name?: string;
  error?: string;
}

function coerceCube(raw: unknown): Vec3 | null {
  if (Array.isArray(raw) && raw.length === 3) {
    const nums = raw.map((v) => (typeof v === 'string' ? Number(v.trim()) : v));
    if (nums.every((v) => typeof v === 'number' && Number.isInteger(v))) {
      return [nums[0], nums[1], nums[2]] as Vec3;
    }
    return null;
  }
  if (raw && typeof raw === 'object') {
    const o = raw as Record<string, unknown>;
    const xs = [o.x, o.y, o.z];
    if (xs.every((v) => typeof v === 'number' && Number.isInteger(v))) {
      return [o.x, o.y, o.z] as Vec3;
    }
  }
  return null;
}

/**
 * 解析导入内容：
 * 1) 签名文本 `x,y,z;x,y,z;...`（允许空白/换行）；
 * 2) JSON：`[[x,y,z],...]`、`{cubes:[...], name?}`、或包含 cubes 的预设/我的骨牌对象；
 * 3) 也接受导出文件中的 `{ cubes, name }`。
 */
export function parseTileInput(text: string): ParsedTileInput {
  const trimmed = text.trim();
  if (!trimmed) return { cubes: [], error: '内容为空' };
  let name: string | undefined;
  let rawCubes: unknown;
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return { cubes: [], error: 'JSON 解析失败，请检查格式' };
    }
    if (Array.isArray(parsed)) {
      rawCubes = parsed;
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      rawCubes = obj.cubes;
      if (typeof obj.name === 'string') name = obj.name;
      if (!rawCubes && obj.tile && typeof obj.tile === 'object') {
        const tile = obj.tile as Record<string, unknown>;
        rawCubes = tile.cubes;
        if (!name && typeof tile.name === 'string') name = tile.name;
      }
      if (!rawCubes && Array.isArray(obj.normalized)) rawCubes = obj.normalized;
    }
  } else {
    const pieces = trimmed.split(';').map((p) => p.trim()).filter(Boolean);
    const cubes: Vec3[] = [];
    for (const piece of pieces) {
      const parts = piece.split(',').map((p) => p.trim());
      if (parts.length !== 3 || parts.some((p) => !/^-?\d+$/.test(p))) {
        return { cubes: [], error: `无法解析签名片段：${piece}` };
      }
      cubes.push([Number(parts[0]), Number(parts[1]), Number(parts[2])]);
    }
    rawCubes = cubes;
  }
  if (!Array.isArray(rawCubes)) {
    return { cubes: [], error: '未找到 cubes 坐标数组' };
  }
  const cubes: Vec3[] = [];
  for (let i = 0; i < rawCubes.length; i++) {
    const c = coerceCube(rawCubes[i]);
    if (!c) return { cubes: [], error: `第 ${i + 1} 个坐标不是整数三元组` };
    cubes.push(c);
  }
  const check = validateCubes(cubes);
  if (!check.valid) return { cubes: [], error: check.error ?? '骨牌不合法' };
  return { cubes: normalizeCubes(cubes), name };
}

/** 导出规范化签名。 */
export function signatureOf(cubes: readonly Vec3[]): string {
  return idString(normalizeCubes(cubes));
}
