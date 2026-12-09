import type { Point, Rect } from './types';

export const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });

export const rRight = (r: Rect) => r.x + r.w;
export const rBottom = (r: Rect) => r.y + r.h;
export const rCX = (r: Rect) => r.x + r.w / 2;
export const rCY = (r: Rect) => r.y + r.h / 2;

export const cloneRect = (r: Rect): Rect => ({ x: r.x, y: r.y, w: r.w, h: r.h });

export function rectEquals(a: Rect, b: Rect, eps = 0.01): boolean {
  return (
    Math.abs(a.x - b.x) < eps &&
    Math.abs(a.y - b.y) < eps &&
    Math.abs(a.w - b.w) < eps &&
    Math.abs(a.h - b.h) < eps
  );
}

export function unionRect(list: Rect[]): Rect {
  if (!list.length) return rect(0, 0, 0, 0);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of list) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w);
    y1 = Math.max(y1, r.y + r.h);
  }
  return rect(x0, y0, x1 - x0, y1 - y0);
}

export function inflateRect(r: Rect, n: number): Rect {
  return rect(r.x - n, r.y - n, r.w + n * 2, r.h + n * 2);
}

export function pointInRect(p: Point, r: Rect): boolean {
  return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
}

export function rotatePoint(p: Point, center: Point, deg: number): Point {
  if (!deg) return { ...p };
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = p.x - center.x;
  const dy = p.y - center.y;
  return {
    x: center.x + dx * cos - dy * sin,
    y: center.y + dx * sin + dy * cos,
  };
}

/** 把世界点转换到以 frame 中心为原点、并消去 frame.rotation 的局部坐标（未平移）。 */
export function toLocal(p: Point, frame: Rect, rotation: number): Point {
  const c = { x: rCX(frame), y: rCY(frame) };
  const r = rotatePoint(p, c, -rotation);
  return { x: r.x - frame.x, y: r.y - frame.y };
}

/** 未旋转矩形按角度旋转后的轴对齐包围盒。 */
export function rotatedBounds(r: Rect, deg: number): Rect {
  if (!deg) return cloneRect(r);
  const c = { x: rCX(r), y: rCY(r) };
  const pts = [
    { x: r.x, y: r.y },
    { x: r.x + r.w, y: r.y },
    { x: r.x + r.w, y: r.y + r.h },
    { x: r.x, y: r.y + r.h },
  ].map((p) => rotatePoint(p, c, deg));
  return unionRect(pts.map((p) => rect(p.x, p.y, 0, 0)));
}

export const clamp = (v: number, min: number, max: number) =>
  Math.min(max, Math.max(min, v));

export const round = (v: number, digits = 2) => {
  const p = 10 ** digits;
  return Math.round(v * p) / p;
};

/** 中心裁剪：在 src 尺寸内取面积最大的、宽高比为 aspect 的矩形。 */
export function centerCrop(srcW: number, srcH: number, aspect: number): Rect {
  const srcAspect = srcW / srcH;
  if (Math.abs(srcAspect - aspect) < 1e-6) return rect(0, 0, srcW, srcH);
  if (srcAspect > aspect) {
    const w = srcH * aspect;
    return rect((srcW - w) / 2, 0, w, srcH);
  }
  const h = srcW / aspect;
  return rect(0, (srcH - h) / 2, srcW, h);
}

/** 把 src 按 aspect 完整放入 box 内并居中（contain），返回 box 内的框。 */
export function fitInside(box: Rect, aspect: number): Rect {
  const boxAspect = box.w / box.h;
  if (Math.abs(boxAspect - aspect) < 1e-6) return cloneRect(box);
  if (boxAspect > aspect) {
    const w = box.h * aspect;
    return rect(box.x + (box.w - w) / 2, box.y, w, box.h);
  }
  const h = box.w / aspect;
  return rect(box.x, box.y + (box.h - h) / 2, box.w, h);
}
