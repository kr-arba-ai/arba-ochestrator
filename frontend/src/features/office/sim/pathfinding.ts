import { PASSABLE } from "./layout";
import { Layout, Point } from "./types";

const CELL = 0.3, BODY = 0.18;   // 격자 한 칸, 몸이 가구에서 떨어지는 거리(m)

/** 가구를 피해 걷는 길을 찾는다(A* 후 꺾인 곳을 곧게 편다). */
export class Navigator {
  readonly cols: number;
  readonly rows: number;
  private blocked: Uint8Array;

  constructor(layout: Layout) {
    this.cols = Math.ceil(layout.width / CELL);
    this.rows = Math.ceil(layout.depth / CELL);
    this.blocked = new Uint8Array(this.cols * this.rows);
    for (let r = 0; r < this.rows; r++) for (let c = 0; c < this.cols; c++) {
      const x = (c + 0.5) * CELL, z = (r + 0.5) * CELL;
      const outside = x < 0.3 || z < 0.3 || x > layout.width - 0.3 || z > layout.depth - 0.3;
      const inside = layout.furniture.some((f) => {
        if (PASSABLE.has(f.type)) return false;
        const turned = Math.abs(Math.sin(f.rot)) > 0.5;
        const halfW = (turned ? f.d : f.w) / 2 + BODY, halfD = (turned ? f.w : f.d) / 2 + BODY;
        return Math.abs(x - f.x) < halfW && Math.abs(z - f.z) < halfD;
      });
      if (outside || inside) this.blocked[r * this.cols + c] = 1;
    }
  }

  private index(p: Point) {
    const c = Math.min(this.cols - 1, Math.max(0, Math.floor(p.x / CELL))), r = Math.min(this.rows - 1, Math.max(0, Math.floor(p.z / CELL)));
    return r * this.cols + c;
  }

  private center(i: number): Point {
    return { x: ((i % this.cols) + 0.5) * CELL, z: (Math.floor(i / this.cols) + 0.5) * CELL };
  }

  isFree(p: Point) { return !this.blocked[this.index(p)]; }

  /** 막힌 자리면 가장 가까운 빈 칸. */
  private nearestFree(p: Point): number {
    const start = this.index(p);
    if (!this.blocked[start]) return start;
    let best = -1, bestDistance = Infinity;
    for (let i = 0; i < this.blocked.length; i++) {
      if (this.blocked[i]) continue;
      const c = this.center(i), d = (c.x - p.x) ** 2 + (c.z - p.z) ** 2;
      if (d < bestDistance) { best = i; bestDistance = d; }
    }
    return best;
  }

  private clear(a: Point, b: Point) {
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (CELL / 3));
    for (let i = 0; i <= steps; i++) {
      const t = steps ? i / steps : 0;
      if (!this.isFree({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })) return false;
    }
    return true;
  }

  /** from 에서 to 까지 지나갈 점들(to 포함). 길이 없으면 null. */
  path(from: Point, to: Point): Point[] | null {
    const start = this.nearestFree(from), goal = this.nearestFree(to);
    if (start < 0 || goal < 0) return null;
    const cost = new Float64Array(this.blocked.length).fill(Infinity), previous = new Int32Array(this.blocked.length).fill(-1);
    const heap = new MinHeap(), end = this.center(goal);
    const guess = (i: number) => { const c = this.center(i); return Math.hypot(c.x - end.x, c.z - end.z) / CELL; };
    cost[start] = 0;
    heap.push(start, guess(start));
    while (heap.size) {
      const i = heap.pop();
      if (i === goal) break;
      const c = i % this.cols, r = Math.floor(i / this.cols);
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const nc = c + dc, nr = r + dr;
        if ((!dr && !dc) || nc < 0 || nr < 0 || nc >= this.cols || nr >= this.rows) continue;
        const n = nr * this.cols + nc;
        if (this.blocked[n] || (dr && dc && (this.blocked[r * this.cols + nc] || this.blocked[nr * this.cols + c]))) continue;
        const next = cost[i] + (dr && dc ? Math.SQRT2 : 1);
        if (next < cost[n] - 1e-6) { cost[n] = next; previous[n] = i; heap.push(n, next + guess(n)); }
      }
    }
    if (cost[goal] === Infinity) return null;
    const cells: Point[] = [];
    for (let i = goal; i !== -1; i = previous[i]) cells.push(this.center(i));
    cells.reverse();
    if (this.isFree(to)) cells[cells.length - 1] = to;
    return this.straighten(cells);
  }

  private straighten(points: Point[]): Point[] {
    const out: Point[] = [];
    let anchor = 0;
    while (anchor < points.length - 1) {
      let far = anchor + 1;
      while (far + 1 < points.length && this.clear(points[anchor], points[far + 1])) far++;
      out.push(points[far]);
      anchor = far;
    }
    return out.length ? out : points;
  }
}

class MinHeap {
  private items: [number, number][] = [];
  get size() { return this.items.length; }
  push(value: number, key: number) {
    const a = this.items;
    a.push([value, key]);
    for (let i = a.length - 1; i > 0;) {
      const p = (i - 1) >> 1;
      if (a[p][1] <= a[i][1]) break;
      [a[p], a[i]] = [a[i], a[p]]; i = p;
    }
  }
  pop(): number {
    const a = this.items, top = a[0][0], last = a.pop()!;
    if (a.length) {
      a[0] = last;
      for (let i = 0; ;) {
        let m = i;
        for (const k of [2 * i + 1, 2 * i + 2]) if (k < a.length && a[k][1] < a[m][1]) m = k;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]]; i = m;
      }
    }
    return top;
  }
}
