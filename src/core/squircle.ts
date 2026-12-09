/**
 * 苹果（iOS/macOS 图标）同款「连续曲率」圆角。
 *
 * 普通圆角是 1/4 圆弧：曲率从直边的 0 突跳到 1/r，观感「方里带圆」；
 * 苹果的圆角是一条超椭圆曲线 |x|^n + |y|^n = 1（n≈5），曲率连续变化，
 * 过渡更顺、更饱满。这里用同一套数学生成 SVG path（左上角为原点）。
 */

/** 超椭圆指数：2 = 正圆，5 ≈ 苹果图标，越大越方 */
export const SQUIRCLE_N = 5;

/** 把半径夹进合法范围（不超过短边的一半） */
export function clampRadius(w: number, h: number, radius: number): number {
  const max = Math.min(Math.max(1, w), Math.max(1, h)) / 2;
  if (!Number.isFinite(radius) || radius <= 0) return 0;
  return Math.min(radius, max);
}

interface Corner {
  cx: number;
  cy: number;
  sx: number;
  sy: number;
  /** true = t 从 0 走到 π/2，false = 反向 */
  ascend: boolean;
}

const round = (v: number): number => Math.round(v * 100) / 100;

/**
 * 圆角矩形的轮廓点（左上角为原点，顺时针）。
 * radius <= 0 时返回四个直角顶点。
 */
export function squirclePoints(
  w: number,
  h: number,
  radius: number,
  opts: { smoothing?: number } = {},
): Array<[number, number]> {
  const width = Math.max(1, w);
  const height = Math.max(1, h);
  const r = clampRadius(width, height, radius);
  if (r <= 0.01) {
    return [
      [0, 0],
      [width, 0],
      [width, height],
      [0, height],
    ];
  }

  const smoothing = Math.min(1, Math.max(0, opts.smoothing ?? 1));
  const n = 2 + (SQUIRCLE_N - 2) * smoothing;
  const e = 2 / n;
  const steps = Math.max(8, Math.min(64, Math.ceil(r / 3)));

  const corners: Corner[] = [
    { cx: r, cy: r, sx: -1, sy: -1, ascend: true }, // 左上：上边 → 左边
    { cx: r, cy: height - r, sx: -1, sy: 1, ascend: false }, // 左下：左边 → 下边
    { cx: width - r, cy: height - r, sx: 1, sy: 1, ascend: true }, // 右下：下边 → 右边
    { cx: width - r, cy: r, sx: 1, sy: -1, ascend: false }, // 右上：右边 → 上边
  ];

  const pts: Array<[number, number]> = [];
  for (const c of corners) {
    for (let i = 0; i <= steps; i++) {
      const f = c.ascend ? i / steps : 1 - i / steps;
      const t = (f * Math.PI) / 2;
      const x = c.cx + c.sx * r * Math.abs(Math.sin(t)) ** e;
      const y = c.cy + c.sy * r * Math.abs(Math.cos(t)) ** e;
      pts.push([x, y]);
    }
  }
  return pts;
}

/** 圆角矩形的 SVG path；radius <= 0 时是直角矩形。 */
export function squirclePath(w: number, h: number, radius: number, opts: { smoothing?: number } = {}): string {
  const width = Math.max(1, w);
  const height = Math.max(1, h);
  if (clampRadius(width, height, radius) <= 0.01) {
    return `M0 0 H${round(width)} V${round(height)} H0 Z`;
  }
  const pts = squirclePoints(width, height, radius, opts);
  const [first, ...rest] = pts;
  const body = rest.map(([x, y]) => `L${round(x)} ${round(y)}`).join(' ');
  return `M${round(first[0])} ${round(first[1])} ${body} Z`;
}

/**
 * 把圆角矩形描到 Canvas2D 上下文（导出用，和屏幕上完全同一套曲线）。
 */
export function traceSquircle(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const pts = squirclePoints(w, h, radius);
  ctx.beginPath();
  ctx.moveTo(x + pts[0][0], y + pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(x + pts[i][0], y + pts[i][1]);
  ctx.closePath();
}
