import { rBottom, rCX, rCY, rRight, rect } from './geometry';
import type { Rect } from './types';

export type Axis = 'x' | 'y';

export interface SnapContext {
  /** 其它图（世界坐标、未旋转的世界 AABB） */
  others: Rect[];
  /** 画布矩形 */
  canvas: Rect;
  /** 阈值（世界像素） */
  threshold: number;
  /** 是否画布三等分线 */
  thirds?: boolean;
  /** 是否做等距提示 */
  spacing?: boolean;
  /** 画布外边距：图片边缘吸附到内缩 padding 的边界 */
  padding?: number;
  /** 排列间距：与相邻图保持 gap 时吸附并显示间距标记 */
  gap?: number;
}

export interface SnapResult {
  dx: number;
  dy: number;
  /** 命中的参考线（世界坐标） */
  guidesX: number[];
  guidesY: number[];
  /** 等距提示线段 [x1,y1,x2,y2] */
  spacingMarks: Array<[number, number, number, number]>;
}

interface LineHit {
  delta: number;
  line: number;
  priority: number;
}

const EPS = 0.5;

function canvasLines(ctx: SnapContext, axis: Axis): Array<{ v: number; p: number }> {
  const c = ctx.canvas;
  const pad = Math.max(0, ctx.padding ?? 0);
  if (axis === 'x') {
    const list = [
      { v: c.x, p: 3 },
      { v: rCX(c), p: 2 },
      { v: rRight(c), p: 3 },
    ];
    // 外边距内边界：拖到留白线时吸附并画参考线（优先级高于最外沿）
    if (pad > 0 && pad * 2 < c.w) {
      list.push({ v: c.x + pad, p: 4 }, { v: rRight(c) - pad, p: 4 });
    }
    if (ctx.thirds) list.push({ v: c.x + c.w / 3, p: 1 }, { v: c.x + (c.w * 2) / 3, p: 1 });
    return list;
  }
  const list = [
    { v: c.y, p: 3 },
    { v: rCY(c), p: 2 },
    { v: rBottom(c), p: 3 },
  ];
  if (pad > 0 && pad * 2 < c.h) {
    list.push({ v: c.y + pad, p: 4 }, { v: rBottom(c) - pad, p: 4 });
  }
  if (ctx.thirds) list.push({ v: c.y + c.h / 3, p: 1 }, { v: c.y + (c.h * 2) / 3, p: 1 });
  return list;
}

function siblingLines(ctx: SnapContext, axis: Axis): Array<{ v: number; p: number }> {
  const out: Array<{ v: number; p: number }> = [];
  for (const r of ctx.others) {
    if (axis === 'x') {
      out.push({ v: r.x, p: 5 }, { v: rCX(r), p: 4 }, { v: rRight(r), p: 5 });
    } else {
      out.push({ v: r.y, p: 5 }, { v: rCY(r), p: 4 }, { v: rBottom(r), p: 5 });
    }
  }
  return out;
}

function movingValues(r: Rect, axis: Axis): number[] {
  return axis === 'x' ? [r.x, rCX(r), rRight(r)] : [r.y, rCY(r), rBottom(r)];
}

function bestHit(
  moving: number[],
  targets: Array<{ v: number; p: number }>,
  threshold: number,
): LineHit | null {
  let best: LineHit | null = null;
  for (const m of moving) {
    for (const t of targets) {
      const d = t.v - m;
      if (Math.abs(d) > threshold + EPS) continue;
      if (
        !best ||
        Math.abs(d) < Math.abs(best.delta) - 0.01 ||
        (Math.abs(Math.abs(d) - Math.abs(best.delta)) <= 0.01 && t.p > best.priority)
      ) {
        best = { delta: d, line: t.v, priority: t.p };
      }
    }
  }
  return best;
}

function equalSpacing(
  r: Rect,
  ctx: SnapContext,
  axis: Axis,
): { delta: number; marks: Array<[number, number, number, number]> } | null {
  if (!ctx.spacing || ctx.others.length < 2) return null;
  const th = ctx.threshold;
  const boxes = [...ctx.others];
  // 仅考虑在另一轴上与移动框有重叠的邻居
  const overlap = (a: Rect, b: Rect, ax: Axis) =>
    ax === 'x'
      ? Math.min(rBottom(a), rBottom(b)) - Math.max(a.y, b.y) > 0
      : Math.min(rRight(a), rRight(b)) - Math.max(a.x, b.x) > 0;

  if (axis === 'x') {
    const pool = boxes.filter((b) => overlap(b, r, 'x')).sort((a, b) => a.x - b.x);
    for (let i = 0; i < pool.length; i++) {
      for (let j = i + 1; j < pool.length; j++) {
        const a = pool[i];
        const b = pool[j];
        if (rRight(a) > b.x) continue;
        const gap = b.x - rRight(a);
        // 方案：放在 a 右侧，间距 = gap
        const d1 = rRight(a) + gap - r.x;
        if (Math.abs(d1) <= th) {
          return {
            delta: d1,
            marks: [[rRight(a), rCY(a), rRight(a) + gap, rCY(a)]],
          };
        }
        // 方案：放在 b 左侧，间距 = gap
        const d2 = b.x - gap - rRight(r);
        if (Math.abs(d2) <= th) {
          return {
            delta: d2,
            marks: [[b.x - gap, rCY(b), b.x, rCY(b)]],
          };
        }
      }
    }
  } else {
    const pool = boxes.filter((b) => overlap(b, r, 'y')).sort((a, b) => a.y - b.y);
    for (let i = 0; i < pool.length; i++) {
      for (let j = i + 1; j < pool.length; j++) {
        const a = pool[i];
        const b = pool[j];
        if (rBottom(a) > b.y) continue;
        const gap = b.y - rBottom(a);
        const d1 = rBottom(a) + gap - r.y;
        if (Math.abs(d1) <= th) {
          return {
            delta: d1,
            marks: [[rCX(a), rBottom(a), rCX(a), rBottom(a) + gap]],
          };
        }
        const d2 = b.y - gap - rBottom(r);
        if (Math.abs(d2) <= th) {
          return {
            delta: d2,
            marks: [[rCX(b), b.y - gap, rCX(b), b.y]],
          };
        }
      }
    }
  }
  return null;
}

/**
 * 按画布「间距」吸附到相邻图旁边：与邻居留出正好 gap 的距离并画出间距标记。
 * 等距吸附需要两张参考图才能推断间距，这里补上只有一张邻居、或邻居只是散放时的情形。
 */
function gapSpacing(
  r: Rect,
  ctx: SnapContext,
  axis: Axis,
): { delta: number; marks: Array<[number, number, number, number]> } | null {
  const gap = ctx.gap ?? 0;
  if (!ctx.spacing || gap <= 0 || !ctx.others.length) return null;
  const th = ctx.threshold;
  let best: { delta: number; marks: Array<[number, number, number, number]> } | null = null;
  const consider = (delta: number, mark: [number, number, number, number]): void => {
    if (Math.abs(delta) > th + EPS) return;
    if (!best || Math.abs(delta) < Math.abs(best.delta)) best = { delta, marks: [mark] };
  };
  for (const o of ctx.others) {
    if (axis === 'x') {
      // 仅在另一轴上有投影重叠的邻居才参与横向间距吸附
      const top = Math.max(o.y, r.y);
      const bottom = Math.min(rBottom(o), rBottom(r));
      if (bottom <= top) continue;
      const yMid = (top + bottom) / 2;
      const rightTarget = rRight(o) + gap;
      consider(rightTarget - r.x, [rRight(o), yMid, rightTarget, yMid]);
      const leftEdge = o.x - gap;
      consider(leftEdge - rRight(r), [leftEdge, yMid, o.x, yMid]);
    } else {
      const left = Math.max(o.x, r.x);
      const right = Math.min(rRight(o), rRight(r));
      if (right <= left) continue;
      const xMid = (left + right) / 2;
      const bottomTarget = rBottom(o) + gap;
      consider(bottomTarget - r.y, [xMid, rBottom(o), xMid, bottomTarget]);
      const topEdge = o.y - gap;
      consider(topEdge - rBottom(r), [xMid, topEdge, xMid, o.y]);
    }
  }
  return best;
}

/** 拖动吸附：返回需要施加的位移增量（世界像素）。 */
export function snapMove(r: Rect, ctx: SnapContext): SnapResult {
  if (ctx.threshold <= 0) return { dx: 0, dy: 0, guidesX: [], guidesY: [], spacingMarks: [] };

  const hitX = bestHit(
    movingValues(r, 'x'),
    [...siblingLines(ctx, 'x'), ...canvasLines(ctx, 'x')],
    ctx.threshold,
  );
  const hitY = bestHit(
    movingValues(r, 'y'),
    [...siblingLines(ctx, 'y'), ...canvasLines(ctx, 'y')],
    ctx.threshold,
  );

  let dx = hitX ? hitX.delta : 0;
  let dy = hitY ? hitY.delta : 0;
  const guidesX: number[] = hitX ? [hitX.line] : [];
  const guidesY: number[] = hitY ? [hitY.line] : [];
  const spacingMarks: Array<[number, number, number, number]> = [];

  if (!hitX) {
    const sp = equalSpacing(r, ctx, 'x') ?? gapSpacing(r, ctx, 'x');
    if (sp) {
      dx = sp.delta;
      spacingMarks.push(...sp.marks);
    }
  }
  if (!hitY) {
    const sp = equalSpacing(r, ctx, 'y') ?? gapSpacing(r, ctx, 'y');
    if (sp) {
      dy = sp.delta;
      spacingMarks.push(...sp.marks);
    }
  }

  return { dx, dy, guidesX, guidesY, spacingMarks };
}

export interface ResizeEdges {
  left?: boolean;
  right?: boolean;
  top?: boolean;
  bottom?: boolean;
}

/** 缩放吸附：只吸附被拖动的边/中线。 */
export function snapResize(
  r: Rect,
  edges: ResizeEdges,
  ctx: SnapContext,
): { rect: Rect; guidesX: number[]; guidesY: number[] } {
  const next = { ...r };
  const guidesX: number[] = [];
  const guidesY: number[] = [];
  const targetsX = [...siblingLines(ctx, 'x'), ...canvasLines(ctx, 'x')];
  const targetsY = [...siblingLines(ctx, 'y'), ...canvasLines(ctx, 'y')];

  if (edges.left || edges.right) {
    const v = edges.left ? r.x : rRight(r);
    const hit = bestHit([v], targetsX, ctx.threshold);
    if (hit) {
      if (edges.left) {
        next.x = hit.line;
        next.w = rRight(r) - hit.line;
      } else {
        next.w = hit.line - r.x;
      }
      guidesX.push(hit.line);
    }
  }
  if (edges.top || edges.bottom) {
    const v = edges.top ? r.y : rBottom(r);
    const hit = bestHit([v], targetsY, ctx.threshold);
    if (hit) {
      if (edges.top) {
        next.y = hit.line;
        next.h = rBottom(r) - hit.line;
      } else {
        next.h = hit.line - r.y;
      }
      guidesY.push(hit.line);
    }
  }
  if (next.w < 2) next.w = 2;
  if (next.h < 2) next.h = 2;
  return { rect: next, guidesX, guidesY };
}

/** 单轴吸附（缩放选中图时用于居中缩放，不需要 guide） */
export function snapValue(v: number, lines: number[], threshold: number): number {
  let best = v;
  let bestD = threshold;
  for (const l of lines) {
    const d = Math.abs(l - v);
    if (d <= bestD) {
      bestD = d;
      best = l;
    }
  }
  return best;
}

export const emptySnap = (): SnapResult => ({
  dx: 0,
  dy: 0,
  guidesX: [],
  guidesY: [],
  spacingMarks: [],
});

/** 便于测试：构造画布矩形 */
export const canvasRect = (w: number, h: number, x = 0, y = 0): Rect => rect(x, y, w, h);

/**
 * 手势位移版的吸附：给「拖动边」的位移量做吸附修正。
 * start 是手势开始时的矩形，dx/dy 是本帧的位移，返回修正后的位移与命中的参考线。
 * 只用于未旋转的矩形（旋转后的边不是轴对齐线，吸附无意义）。
 */
export function snapResizeDelta(
  start: Rect,
  edges: ResizeEdges,
  dx: number,
  dy: number,
  ctx: SnapContext,
): { dx: number; dy: number; guidesX: number[]; guidesY: number[] } {
  const px = edges.left ? start.x + dx : start.x;
  const pw = (edges.left ? -dx : 0) + (edges.right ? dx : 0) + start.w;
  const py = edges.top ? start.y + dy : start.y;
  const ph = (edges.top ? -dy : 0) + (edges.bottom ? dy : 0) + start.h;

  const snapped = snapResize({ x: px, y: py, w: pw, h: ph }, edges, ctx);
  let outDx = dx;
  let outDy = dy;
  if (edges.left) outDx = snapped.rect.x - start.x;
  else if (edges.right) outDx = snapped.rect.x + snapped.rect.w - (start.x + start.w);
  if (edges.top) outDy = snapped.rect.y - start.y;
  else if (edges.bottom) outDy = snapped.rect.y + snapped.rect.h - (start.y + start.h);

  return { dx: outDx, dy: outDy, guidesX: snapped.guidesX, guidesY: snapped.guidesY };
}
