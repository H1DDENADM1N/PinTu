import { computeLayout } from './layout';
import { rect, rotatedBounds, unionRect } from './geometry';
import type { Doc, ImageItem, ItemStyle, Rect } from './types';

/** 阴影在四周可能溢出的最大距离（世界像素） */
export function shadowExtent(style: ItemStyle): number {
  if (!style.shadow || style.opacity <= 0) return 0;
  return Math.ceil(
    style.shadowBlur * 2 +
      Math.max(Math.abs(style.shadowX), Math.abs(style.shadowY)) +
      style.strokeWidth,
  );
}

export function itemVisualBounds(it: ImageItem): Rect {
  const rb = rotatedBounds(it.frame, it.rotation);
  const s = shadowExtent(it.style);
  return rect(rb.x - s, rb.y - s, rb.w + s * 2, rb.h + s * 2);
}

export interface ExportBounds extends Rect {
  /** 是否因阴影向外扩 */
  expanded: number;
}

/** 导出画布范围：画布矩形 ∪ 所有可见图的可视包围盒（含阴影溢出）。 */
export function computeExportBounds(doc: Doc): ExportBounds {
  const layout = computeLayout(doc);
  const base = rect(0, 0, layout.width, layout.height);
  const visible = doc.items.filter((i) => !i.hidden);
  if (!visible.length) return { ...base, expanded: 0 };
  const union = unionRect([base, ...visible.map(itemVisualBounds)]);
  const x = Math.floor(union.x);
  const y = Math.floor(union.y);
  const w = Math.ceil(union.x + union.w) - x;
  const h = Math.ceil(union.y + union.h) - y;
  const expanded = Math.max(0, -x, -y);
  return { x, y, w, h, expanded };
}

export function exportSize(doc: Doc, scale = 1) {
  const b = computeExportBounds(doc);
  return { width: Math.round(b.w * scale), height: Math.round(b.h * scale) };
}

/** 每张图在导出画布中的目标矩形（按倍率缩放、扣除 bounds 偏移） */
export function itemExportRect(it: ImageItem, bounds: Rect, scale: number): Rect {
  return rect(
    (it.frame.x - bounds.x) * scale,
    (it.frame.y - bounds.y) * scale,
    it.frame.w * scale,
    it.frame.h * scale,
  );
}
