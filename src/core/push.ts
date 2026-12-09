import { cloneRect, rCX, rCY, rotatedBounds } from './geometry';
import type { ImageItem, Rect } from './types';

/**
 * 防遮挡：图片之间不允许重叠。
 *
 * 拖动、缩放或旋转导致重叠时，把「被压住」的图沿穿透更浅的方向推开，
 * 推开后若又压到第三张，继续连锁处理。被拖动的图与锁定的图视为不可动。
 */

export interface PushEntry {
  id: string;
  /** 世界坐标下的轴对齐包围盒 */
  r: Rect;
  /** 是否允许被推动 */
  movable: boolean;
}

export interface Separation {
  dx: number;
  dy: number;
}

export interface PushOptions {
  /** 额外留白：重叠判定加这个间隙，0 表示刚好贴边 */
  gap?: number;
  /** 连锁处理的最大轮数 */
  passes?: number;
  /**
   * 优先沿哪个轴推开（拖动的主导轴），未指定时按穿透更浅的轴。
   *
   * 注意：推开方向一律取「离对方最近的那一侧」，不再接受外部指定的正负号。
   * 曾经按拖动方向统一推开，结果是拖动图右侧经过时，左侧邻居被推到拖动图前方，
   * 下一帧又被推一次，邻居于是被「推着走」，表现为来回乱动。
   */
  axis?: 'x' | 'y';
  /** 被推开的图允许出现的最小 x（画布左边缘，通常是 0） */
  minX?: number;
  /** 被推开的图允许出现的最小 y（画布上边缘，通常是 0） */
  minY?: number;
  /**
   * 「正在被拖的那些图」的 id：正常情况它们不动、由邻居让路；
   * 但当邻居已经贴住画布左上边缘、再让就要越界时，改为把拖动方顶回来。
   */
  anchorIds?: Iterable<string>;
}

/** 把 b 推离 a 的最短向量；返回 null 表示不重叠（含 gap 留白） */
export function separation(a: Rect, b: Rect, gap = 0, axis?: 'x' | 'y'): Separation | null {
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + gap;
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) + gap;
  if (ox <= 0 || oy <= 0) return null;
  const dirX = rCX(b) >= rCX(a) ? 1 : -1;
  const dirY = rCY(b) >= rCY(a) ? 1 : -1;
  const byShorter = (): Separation => (ox < oy ? { dx: dirX * ox, dy: 0 } : { dx: 0, dy: dirY * oy });
  if (!axis) return byShorter();
  const primary = axis === 'x' ? ox : oy;
  const secondary = axis === 'x' ? oy : ox;
  // 默认沿拖动方向推开；但角碰时该方向要挪的距离远大于另一方向（2 倍以上），
  // 改走更近的一侧，避免邻居被弹飞一大段又弹回来。
  if (primary <= secondary * 2) {
    return axis === 'x' ? { dx: dirX * ox, dy: 0 } : { dx: 0, dy: dirY * oy };
  }
  return byShorter();
}

/**
 * 选择推开方向的主导轴，带滞回（hysteresis）。
 *
 * 斜向拖动时 |dx| 与 |dy| 很接近，若逐帧取大者，推开方向会在 x / y 之间翻跳，
 * 被推的邻居因此左右上下来回挪。这里要求新轴明显大于旧轴（默认 1.2 倍）才切换。
 */
export function dominantAxis(
  dx: number,
  dy: number,
  prev: 'x' | 'y' = 'x',
  ratio = 1.2,
): 'x' | 'y' {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax > ay * ratio) return 'x';
  if (ay > ax * ratio) return 'y';
  return prev;
}

export function rectsOverlap(a: Rect, b: Rect, gap = 0): boolean {
  return separation(a, b, gap) !== null;
}

/** 某个候选位置会和多少张别的图重叠（不含自己） */
function blockedBy(
  pos: Rect,
  selfId: string,
  entries: PushEntry[],
  frames: Map<string, Rect>,
  gap: number,
): number {
  let n = 0;
  for (const e of entries) {
    if (e.id === selfId) continue;
    const r = frames.get(e.id);
    if (r && separation(pos, r, gap)) n++;
  }
  return n;
}

/**
 * 迭代消除重叠，直到「没有一对图挨得比 gap 更近」或迭代次数用尽。
 *
 * 每一轮都从头重新扫描第一对违规，因此处理好一对之后新产生的违规
 * 一定会在后续轮次被处理——不会再出现「推开 A 压住 B，B 就带着重叠留着」。
 * 候选落点的优先级：
 *   1. 沿最短分离方向让开（沿拖动轴优先），且不压第三张；
 *   2. 同一方向的反向（夹心场景）；
 *   3. 垂直方向（贴住画布边上时唯一的出路）；
 *   4. 仍不行就侧移到「所有人下方」，保证收敛而不是留着重叠。
 */
export function resolveOverlaps(
  entries: PushEntry[],
  opts: PushOptions = {},
): { frames: Map<string, Rect>; moved: Set<string> } {
  const gap = opts.gap ?? 0;
  const minX = opts.minX ?? Number.NEGATIVE_INFINITY;
  const minY = opts.minY ?? Number.NEGATIVE_INFINITY;
  const anchors = new Set<string>(opts.anchorIds ?? []);
  const frames = new Map<string, Rect>(entries.map((e) => [e.id, cloneRect(e.r)]));
  const moved = new Set<string>();

  const inBounds = (r: Rect): boolean => r.x >= minX - 1e-6 && r.y >= minY - 1e-6;
  const seen = new Set<string>();
  const keyOf = (id: string, r: Rect): string =>
    `${id}@${Math.round(r.x)}|${Math.round(r.y)}`;

  /** 第一对违规（含 gap 判定），没有则 null */
  const firstViolation = (): [PushEntry, PushEntry, Separation] | null => {
    for (let i = 0; i < entries.length; i++) {
      const a = entries[i];
      const ra = frames.get(a.id);
      if (!ra) continue;
      for (let j = i + 1; j < entries.length; j++) {
        const b = entries[j];
        const rb = frames.get(b.id);
        if (!rb) continue;
        const sep = separation(ra, rb, gap, opts.axis);
        if (sep) return [a, b, sep];
      }
    }
    return null;
  };

  /**
   * 候选落点：只沿分离轴（最短分离方向及其反向）。
   *
   * 不换轴是有原因的：换轴意味着整整平移一个身位「穿过对方」，
   * 视觉上就是两张图反向乱跑。同轴都让不开时，交给调用方把拖动方顶回来。
   */
  const candidates = (self: Rect, other: Rect, sep: Separation): Rect[] => {
    const list: Rect[] = [];
    const push = (dx: number, dy: number): void => {
      if (!dx && !dy) return;
      const cand = { x: self.x + dx, y: self.y + dy, w: self.w, h: self.h };
      if (!inBounds(cand)) return;
      if (separation(cand, other, gap)) return;
      if (list.some((r) => Math.abs(r.x - cand.x) < 0.01 && Math.abs(r.y - cand.y) < 0.01)) return;
      list.push(cand);
    };
    push(sep.dx, sep.dy);
    push(-sep.dx, -sep.dy);
    return list;
  };

  /** 选落点：优先不压第三张，其次位移小、且没在本轮用过（防来回弹） */
  const choose = (
    movingEntry: PushEntry,
    other: Rect,
    sep: Separation,
  ): Rect | null => {
    const self = frames.get(movingEntry.id);
    if (!self) return null;
    let best: { rect: Rect; score: number } | null = null;
    for (const cand of candidates(self, other, sep)) {
      if (seen.has(keyOf(movingEntry.id, cand))) continue;
      const dist = Math.abs(cand.x - self.x) + Math.abs(cand.y - self.y);
      const score = blockedBy(cand, movingEntry.id, entries, frames, gap) * 1e6 + dist;
      if (!best || score < best.score) best = { rect: cand, score };
    }
    return best ? best.rect : null;
  };

  /** 兜底：把一个可动的图层挪到所有图层下方（保证与谁都分开） */
  const staircase = (entry: PushEntry): boolean => {
    const self = frames.get(entry.id);
    if (!self) return false;
    let bottom = 0;
    for (const e of entries) {
      if (e.id === entry.id) continue;
      const r = frames.get(e.id);
      if (r) bottom = Math.max(bottom, r.y + r.h);
    }
    const next = { x: Math.max(minX, self.x), y: bottom + gap, w: self.w, h: self.h };
    if (blockedBy(next, entry.id, entries, frames, gap) !== 0) return false;
    self.x = next.x;
    self.y = next.y;
    moved.add(entry.id);
    return true;
  };

  const maxIter = Math.max(24, entries.length * entries.length * 4);
  solve: for (let iter = 0; iter < maxIter; iter++) {
    const violation = firstViolation();
    if (!violation) break;
    const [a, b] = violation;
    const ra = frames.get(a.id);
    const rb = frames.get(b.id);
    if (!ra || !rb) break;
    // 两张都锁住/都不可动：保留重叠，交给上层提示
    if (!a.movable && !b.movable) break;

    // 让路顺序：普通图层先让 > 拖动中的图层退让（顶回来）。
    // 拖动中的图层 movable 为 false，但它们仍然可以「被顶回去」。
    const canShift = (e: PushEntry): boolean => e.movable || anchors.has(e.id);
    const order: PushEntry[] = [];
    const byKind = (x: PushEntry, y: PushEntry): void => {
      const xPlain = x.movable && !anchors.has(x.id);
      const yPlain = y.movable && !anchors.has(y.id);
      if (xPlain && !yPlain) order.push(x, y);
      else if (yPlain && !xPlain) order.push(y, x);
      else order.push(y, x);
    };
    byKind(a, b);

    for (const m of order) {
      if (!canShift(m)) continue;
      const self = frames.get(m.id);
      const other = m.id === a.id ? rb : ra;
      if (!self) continue;
      // separation(other, self) 直接给出「让 self 离开 other」的位移
      const sep = separation(other, self, gap, opts.axis);
      if (!sep) continue;
      const dest = choose(m, other, sep);
      if (!dest) continue;
      seen.add(keyOf(m.id, dest));
      self.x = dest.x;
      self.y = dest.y;
      moved.add(m.id);
      continue solve;
    }

    // 让不开（多半是贴住画布左上角）：把可动的那张挪到所有图层下方，保证不留遮挡
    for (const m of order) {
      if (canShift(m) && staircase(m)) continue solve;
    }
    break;
  }

  return { frames, moved };
}

/**
 * 就地消除文档内图层重叠：只有 movingIds 之外（且未锁定、未隐藏）的图会被推开。
 * 返回被移动的图层数量。
 */
export function pushApartItems(
  items: ImageItem[],
  movingIds: Iterable<string>,
  opts: PushOptions = {},
): number {
  const moving = new Set(movingIds);
  const live = items.filter((i) => !i.hidden);
  if (live.length < 2) return 0;

  const before = new Map<string, Rect>();
  const entries: PushEntry[] = live.map((i) => {
    const b = rotatedBounds(i.frame, i.rotation);
    before.set(i.id, b);
    return { id: i.id, r: b, movable: !moving.has(i.id) && !i.locked };
  });

  const { frames, moved } = resolveOverlaps(entries, { ...opts, anchorIds: moving });
  let count = 0;
  for (const item of live) {
    if (!moved.has(item.id)) continue;
    const b0 = before.get(item.id);
    const b1 = frames.get(item.id);
    if (!b0 || !b1) continue;
    const dx = b1.x - b0.x;
    const dy = b1.y - b0.y;
    if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) continue;
    // 包围盒的位移量直接作用到 frame，尺寸与旋转都保持不变
    item.frame.x += dx;
    item.frame.y += dy;
    count += 1;
  }
  return count;
}

/** 统计当前图层之间的重叠对数（用于提示与测试） */
export function countOverlaps(items: ImageItem[], gap = 0): number {
  const live = items.filter((i) => !i.hidden);
  const boxes = live.map((i) => rotatedBounds(i.frame, i.rotation));
  let n = 0;
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (rectsOverlap(boxes[i], boxes[j], gap)) n += 1;
    }
  }
  return n;
}
