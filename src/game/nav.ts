// language: TypeScript, file: src/game/nav.ts
// Floor navigation for the soldier AI. A coarse walkability grid is rasterized
// once per mission from the world colliders (obstacles inflated by the body
// radius), A* routes around walls / crates / pillars in 8 directions without
// corner cutting, and the cell path is string-pulled with clearance-checked
// straight segments before it reaches the soldiers. Also hosts the shared
// geometry helpers (slab ray test, LOS, circle-vs-AABB) used by enemy.ts.

import type { Collider } from './movement';

export interface NavBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Slab test: t in [0, maxT] where origin + t·d enters the AABB, or null. */
export function slab(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  c: Collider,
  maxT: number,
): number | null {
  let tmin = 0;
  let tmax = maxT;
  if (Math.abs(dx) < 1e-9) {
    if (ox < c.minX || ox > c.maxX) return null;
  } else {
    let t1 = (c.minX - ox) / dx;
    let t2 = (c.maxX - ox) / dx;
    if (t1 > t2) {
      const s = t1;
      t1 = t2;
      t2 = s;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  if (Math.abs(dy) < 1e-9) {
    if (oy < c.minY || oy > c.maxY) return null;
  } else {
    let t1 = (c.minY - oy) / dy;
    let t2 = (c.maxY - oy) / dy;
    if (t1 > t2) {
      const s = t1;
      t1 = t2;
      t2 = s;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  if (Math.abs(dz) < 1e-9) {
    if (oz < c.minZ || oz > c.maxZ) return null;
  } else {
    let t1 = (c.minZ - oz) / dz;
    let t2 = (c.maxZ - oz) / dz;
    if (t1 > t2) {
      const s = t1;
      t1 = t2;
      t2 = s;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  return tmin;
}

/** True if any world collider blocks the segment a→b (endpoints excluded). */
export function losBlocked(
  colliders: Collider[],
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  for (const c of colliders) {
    const t = slab(ax, ay, az, dx, dy, dz, c, 1);
    if (t !== null && t > 0.015 && t < 0.985) return true;
  }
  return false;
}

/** Circle (xz) vs colliders; ignores low walkable ledges and overhead boxes. */
export function blockedAt(x: number, z: number, r: number, colliders: Collider[]): boolean {
  for (const c of colliders) {
    if (c.maxY <= 0.32 || c.minY > 1.2) continue;
    const cx = clamp(x, c.minX, c.maxX);
    const cz = clamp(z, c.minZ, c.maxZ);
    const dx = x - cx;
    const dz = z - cz;
    if (dx * dx + dz * dz < r * r) return true;
  }
  return false;
}

/** Straight floor segment a→b clear for a circle of radius r (2D, inflated AABBs). */
export function segmentClear(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  r: number,
  colliders: Collider[],
): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  for (const c of colliders) {
    if (c.maxY <= 0.32 || c.minY > 1.2) continue;
    const minX = c.minX - r;
    const maxX = c.maxX + r;
    const minZ = c.minZ - r;
    const maxZ = c.maxZ + r;
    let tmin = 0;
    let tmax = 1;
    if (Math.abs(dx) < 1e-9) {
      if (ax <= minX || ax >= maxX) continue;
    } else {
      let t1 = (minX - ax) / dx;
      let t2 = (maxX - ax) / dx;
      if (t1 > t2) {
        const s = t1;
        t1 = t2;
        t2 = s;
      }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }
    if (Math.abs(dz) < 1e-9) {
      if (az <= minZ || az >= maxZ) continue;
    } else {
      let t1 = (minZ - az) / dz;
      let t2 = (maxZ - az) / dz;
      if (t1 > t2) {
        const s = t1;
        t1 = t2;
        t2 = s;
      }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }
    return false;
  }
  return true;
}

/** Length of a waypoint path starting at (fx, fz). */
export function pathLength(fx: number, fz: number, path: ReadonlyArray<readonly [number, number]>): number {
  let len = 0;
  let x = fx;
  let z = fz;
  for (const p of path) {
    len += Math.hypot(p[0] - x, p[1] - z);
    x = p[0];
    z = p[1];
  }
  return len;
}

const DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

/** Clearance used when string-pulling segments between waypoints. */
const SMOOTH_R = 0.4;

export class NavGrid {
  readonly bounds: NavBounds;
  private readonly colliders: Collider[];
  private readonly cell: number;
  private readonly cols: number;
  private readonly rows: number;
  private readonly free: Uint8Array;

  constructor(colliders: Collider[], bounds: NavBounds, inflate = 0.55, cell = 0.5) {
    this.colliders = colliders;
    this.bounds = bounds;
    this.cell = cell;
    this.cols = Math.ceil((bounds.maxX - bounds.minX) / cell);
    this.rows = Math.ceil((bounds.maxZ - bounds.minZ) / cell);
    this.free = new Uint8Array(this.cols * this.rows);
    const margin = 0.6;
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const x = this.centreX(c);
        const z = this.centreZ(r);
        const inside =
          x >= bounds.minX + margin &&
          x <= bounds.maxX - margin &&
          z >= bounds.minZ + margin &&
          z <= bounds.maxZ - margin;
        this.free[r * this.cols + c] = inside && !blockedAt(x, z, inflate, colliders) ? 1 : 0;
      }
    }
  }

  /** True if a body circle of radius r can stand at (x, z). */
  isWalkable(x: number, z: number, r = 0.4): boolean {
    const b = this.bounds;
    if (x < b.minX + r || x > b.maxX - r || z < b.minZ + r || z > b.maxZ - r) return false;
    return !blockedAt(x, z, r, this.colliders);
  }

  /** Straight floor segment clear for a circle of radius r. */
  clearWalk(ax: number, az: number, bx: number, bz: number, r = SMOOTH_R): boolean {
    return segmentClear(ax, az, bx, bz, r, this.colliders);
  }

  /**
   * A* from (fx, fz) to (tx, tz). Returns waypoints (not including the start
   * point; the last one is the exact target when it is reachable and clear,
   * otherwise the nearest walkable cell centre), or null when unreachable.
   */
  findPath(fx: number, fz: number, tx: number, tz: number): Array<[number, number]> | null {
    if (Math.hypot(tx - fx, tz - fz) < 0.05) return [];
    const total = this.cols * this.rows;
    const sCell = this.nearestFree(this.cellIndex(fx, fz), 6);
    const gCell = this.nearestFree(this.cellIndex(tx, tz), 10);
    if (sCell < 0 || gCell < 0) return null;

    const gScore = new Float32Array(total).fill(Infinity);
    const came = new Int32Array(total).fill(-1);
    const state = new Uint8Array(total); // 0 unseen, 1 open, 2 closed
    const gx = gCell % this.cols;
    const gz = (gCell / this.cols) | 0;
    const heur = (idx: number): number => {
      const cx = idx % this.cols;
      const cz = (idx / this.cols) | 0;
      const dx = Math.abs(cx - gx);
      const dz = Math.abs(cz - gz);
      return dx + dz + (Math.SQRT2 - 2) * Math.min(dx, dz);
    };

    const open: number[] = [sCell];
    gScore[sCell] = 0;
    state[sCell] = 1;
    let found = false;
    while (open.length > 0) {
      let bi = 0;
      let bf = Infinity;
      for (let i = 0; i < open.length; i++) {
        const f = gScore[open[i]] + heur(open[i]);
        if (f < bf) {
          bf = f;
          bi = i;
        }
      }
      const cur = open[bi];
      open[bi] = open[open.length - 1];
      open.pop();
      state[cur] = 2;
      if (cur === gCell) {
        found = true;
        break;
      }
      const cx = cur % this.cols;
      const cz = (cur / this.cols) | 0;
      for (const [dx, dz] of DIRS) {
        const nx = cx + dx;
        const nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= this.cols || nz >= this.rows) continue;
        const ni = nz * this.cols + nx;
        if (!this.free[ni] || state[ni] === 2) continue;
        if (dx !== 0 && dz !== 0) {
          // no corner cutting: both orthogonal neighbours must be free
          if (!this.free[cz * this.cols + nx] || !this.free[nz * this.cols + cx]) continue;
        }
        const step = dx !== 0 && dz !== 0 ? Math.SQRT2 : 1;
        const ng = gScore[cur] + step;
        if (ng < gScore[ni]) {
          gScore[ni] = ng;
          came[ni] = cur;
          if (state[ni] !== 1) {
            open.push(ni);
            state[ni] = 1;
          }
        }
      }
    }
    if (!found) return null;

    // reconstruct cell centres (start cell → goal cell)
    const pts: Array<[number, number]> = [];
    for (let c = gCell; c !== -1; c = came[c]) {
      pts.push([this.centreX(c % this.cols), this.centreZ((c / this.cols) | 0)]);
    }
    pts.reverse();

    // string-pull from the real start position
    const path: Array<[number, number]> = [];
    let ax = fx;
    let az = fz;
    let i = 0;
    while (i < pts.length) {
      let j = pts.length - 1;
      while (j > i && !segmentClear(ax, az, pts[j][0], pts[j][1], SMOOTH_R, this.colliders)) j--;
      path.push(pts[j]);
      ax = pts[j][0];
      az = pts[j][1];
      i = j + 1;
    }

    // finish on the exact target when it is walkable and the last leg is clear
    if (this.isWalkable(tx, tz, 0.36) && segmentClear(ax, az, tx, tz, SMOOTH_R, this.colliders)) {
      path[path.length - 1] = [tx, tz];
    }
    return path;
  }

  private centreX(col: number): number {
    return this.bounds.minX + (col + 0.5) * this.cell;
  }

  private centreZ(row: number): number {
    return this.bounds.minZ + (row + 0.5) * this.cell;
  }

  private cellIndex(x: number, z: number): number {
    const col = clamp(Math.floor((x - this.bounds.minX) / this.cell), 0, this.cols - 1);
    const row = clamp(Math.floor((z - this.bounds.minZ) / this.cell), 0, this.rows - 1);
    return row * this.cols + col;
  }

  /** Nearest walkable cell to idx, searching expanding rings; −1 if none. */
  private nearestFree(idx: number, maxRing: number): number {
    if (this.free[idx]) return idx;
    const col = idx % this.cols;
    const row = (idx / this.cols) | 0;
    for (let ring = 1; ring <= maxRing; ring++) {
      let best = -1;
      let bestD = Infinity;
      for (let dr = -ring; dr <= ring; dr++) {
        for (let dc = -ring; dc <= ring; dc++) {
          if (Math.max(Math.abs(dr), Math.abs(dc)) !== ring) continue;
          const c = col + dc;
          const r = row + dr;
          if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) continue;
          const ni = r * this.cols + c;
          if (!this.free[ni]) continue;
          const d = dc * dc + dr * dr;
          if (d < bestD) {
            bestD = d;
            best = ni;
          }
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  }
}
