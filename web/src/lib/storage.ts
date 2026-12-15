/**
 * localStorage 持久化（仅“我的骨牌”）。所有读写均带异常保护，不阻塞主流程。
 */
import type { MyTile, Vec3 } from '../types';
import { normalizeCubes, validateCubes } from './polycube';

const MY_TILES_KEY = 'polycube-atelier.my-tiles.v1';

function safeStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadMyTiles(): MyTile[] {
  const storage = safeStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(MY_TILES_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: MyTile[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (typeof obj.id !== 'string' || typeof obj.name !== 'string' || !Array.isArray(obj.cubes)) continue;
      const check = validateCubes(obj.cubes as Vec3[]);
      if (!check.valid) continue;
      out.push({
        id: obj.id,
        name: obj.name.slice(0, 40),
        cubes: normalizeCubes(obj.cubes as Vec3[]),
        createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : Date.now(),
        n: (obj.cubes as Vec3[]).length,
      });
    }
    return out.slice(0, 80);
  } catch {
    return [];
  }
}

export function saveMyTiles(tiles: readonly MyTile[]): boolean {
  const storage = safeStorage();
  if (!storage) return false;
  try {
    storage.setItem(MY_TILES_KEY, JSON.stringify(tiles));
    return true;
  } catch {
    return false;
  }
}

export function newMyTileId(): string {
  const rand = Math.random().toString(36).slice(2, 7);
  return `my-${Date.now().toString(36)}-${rand}`;
}
