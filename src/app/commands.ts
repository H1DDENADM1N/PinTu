import { applyLayout, computeLayout, packFrames, syncAutoSize, visualOrder } from '../core/layout';
import { cropToAspect, fitCropToFrame, resetCrop } from '../core/crop';
import { pushApartItems } from '../core/push';
import {
  allowsFreeTransform,
  MIN_CANVAS_SIZE,
  type Doc,
  type ImageItem,
  type LayoutMode,
  type Rect,
} from '../core/types';
import { rect, rectEquals, rCX, rCY, rotatedBounds } from '../core/geometry';
import type { Store } from './store';

/* ───────────────────────────── 布局 ───────────────────────────── */

/** 画布外边距（图片距画布左/上边缘的最小距离） */
export function padOf(doc: Doc): number {
  return Math.max(0, doc.canvas.padding || 0);
}

/** 画布间距（图片之间留出的最小空隙） */
export function gapOf(doc: Doc): number {
  return Math.max(0, doc.canvas.gap || 0);
}

/** 防遮挡收尾：把被 moving 压住的图层推开，按当前「间距」和「外边距」留白 */
function settle(doc: Doc, moving: Iterable<string>): void {
  if (doc.avoidOverlap !== false) {
    const p = padOf(doc);
    pushApartItems(doc.items, moving, { gap: gapOf(doc), minX: p, minY: p });
  }
  // 旋转/缩放/移动之后内容的包围盒会变：开着自适应的画布要跟着长，否则
  // 转角后的外接框会顶出画布右下边缘（边距自然也跟着被突破）。
  syncAutoSize(doc);
}

/**
 * 自由模式下让所有图满足当前的间距/外边距设置：
 * 先把图拉回外边距以内，再按间距重新让位（间距变大时图会被推开，变小则保持）。
 */
function applySpacingFree(doc: Doc): void {
  const p = padOf(doc);
  for (const item of doc.items) {
    if (item.hidden) continue;
    const x = Math.max(p, item.frame.x);
    const y = Math.max(p, item.frame.y);
    if (x !== item.frame.x || y !== item.frame.y) {
      item.frame = { x, y, w: item.frame.w, h: item.frame.h };
    }
  }
  settle(doc, []);
}

export function setMode(store: Store, mode: LayoutMode): void {
  store.commit((doc) => {
    if (doc.mode === mode) return;
    doc.mode = mode;
    // 自适应是默认状态：切到任何模式都先打开，只有自由模式允许再关掉
    doc.canvas.autoWidth = true;
    doc.canvas.autoHeight = true;
    applyLayout(doc);
  }, 'mode');
}

export function setCols(store: Store, cols: number): void {
  store.commit((doc) => {
    if (doc.mode === 'masonry') doc.masonry.cols = cols;
    else doc.grid.cols = cols;
    applyLayout(doc);
  }, 'layout');
}

export function setAspect(store: Store, aspect: number): void {
  store.commit((doc) => {
    doc.grid.aspect = aspect;
    applyLayout(doc);
  }, 'layout');
}

export function setSpacing(store: Store, patch: { gap?: number; padding?: number }): void {
  store.commit((doc) => {
    const prevPad = Math.max(0, doc.canvas.padding || 0);
    if (patch.gap !== undefined) doc.canvas.gap = patch.gap;
    if (patch.padding !== undefined) doc.canvas.padding = patch.padding;
    // 自动排列的间距是排版参数，直接重排；自由模式按新值调整图片位置
    if (doc.mode !== 'free') {
      applyLayout(doc);
      return;
    }
    if (patch.padding !== undefined) {
      // 外边距变化时整体平移内容，让「最靠边的那张」始终正好贴住新的外边距
      const delta = Math.max(0, doc.canvas.padding || 0) - prevPad;
      if (delta !== 0) {
        for (const item of doc.items) {
          if (item.hidden) continue;
          item.frame = { x: item.frame.x + delta, y: item.frame.y + delta, w: item.frame.w, h: item.frame.h };
        }
      }
    }
    applySpacingFree(doc);
  }, 'layout');
}

export function setCanvas(store: Store, patch: Partial<Doc['canvas']>): void {
  store.commit((doc) => {
    // 非自由模式的自适应是强制的，忽略关闭请求
    const guarded: Partial<Doc['canvas']> = doc.mode === 'free' ? { ...patch } : { ...patch, autoWidth: true, autoHeight: true };
    // 打开自适应时把当前尺寸收作下限，避免画面突然改大小
    if (patch.autoWidth === true && patch.minWidth === undefined) {
      const v = Math.max(MIN_CANVAS_SIZE, Math.round(doc.canvas.width));
      doc.canvas.minWidth = v;
      doc.canvas.minWidthFloor = v;
      guarded.minWidth = v;
    }
    if (patch.autoHeight === true && patch.minHeight === undefined) {
      const v = Math.max(MIN_CANVAS_SIZE, Math.round(doc.canvas.height));
      doc.canvas.minHeight = v;
      doc.canvas.minHeightFloor = v;
      guarded.minHeight = v;
    }
    // 手动调整最小宽/高：更新下限基线并同步成当前画布尺寸（自适应排版以它为准）
    if (patch.minWidth !== undefined) {
      const v = Math.max(MIN_CANVAS_SIZE, Math.round(patch.minWidth));
      guarded.minWidth = v;
      doc.canvas.minWidthFloor = v;
      if (doc.canvas.autoWidth) guarded.width = v;
    }
    if (patch.minHeight !== undefined) {
      const v = Math.max(MIN_CANVAS_SIZE, Math.round(patch.minHeight));
      guarded.minHeight = v;
      doc.canvas.minHeightFloor = v;
      if (doc.canvas.autoHeight) guarded.height = v;
    }
    Object.assign(doc.canvas, guarded);
    if (doc.mode !== 'free') applyLayout(doc);
    else if (patch.padding !== undefined || patch.gap !== undefined) applySpacingFree(doc);
  }, 'canvas');
}

export function relayout(store: Store): void {
  store.commit((doc) => applyLayout(doc), 'layout');
}

/* ───────────────────────────── 图层 ───────────────────────────── */

function placeFlow(doc: Doc, items: ImageItem[]): void {
  const gap = Math.max(0, doc.canvas.gap);
  const pad = Math.max(0, doc.canvas.padding);
  const maxW = Math.max(640, doc.canvas.width);
  const target = Math.min(320, Math.round((maxW - pad * 2 - gap * 2) / 3));
  let x = pad;
  let y = pad;
  let rowH = 0;
  for (const item of items) {
    const ar = item.srcW / Math.max(1, item.srcH);
    const w = ar >= 1 ? target : Math.round(target * ar);
    const h = ar >= 1 ? Math.round(target / ar) : target;
    if (x + w > maxW - pad && x > pad) {
      x = pad;
      y += rowH + gap;
      rowH = 0;
    }
    item.frame = { x, y, w, h };
    item.crop = { x: 0, y: 0, w: item.srcW, h: item.srcH };
    item.fit = 'contain';
    x += w + gap;
    rowH = Math.max(rowH, h);
  }
}

export function addItems(store: Store, incoming: ImageItem[], position?: { x: number; y: number }): void {
  if (!incoming.length) return;
  store.commit((doc) => {
    if (position) {
      incoming.forEach((item, idx) => {
        item.frame = {
          x: position.x - item.frame.w / 2 + idx * 14,
          y: position.y - item.frame.h / 2 + idx * 14,
          w: item.frame.w,
          h: item.frame.h,
        };
      });
    }
    doc.items.push(...incoming);
    if (position) {
      // 落点即中心，无需再排布
    } else if (doc.mode === 'free') {
      placeFlow(doc, incoming);
    } else {
      applyLayout(doc);
    }
    if (doc.mode === 'free' && doc.avoidOverlap !== false) {
      pushApartItems(doc.items, incoming.map((i) => i.id), { gap: gapOf(doc), minX: padOf(doc), minY: padOf(doc) });
    }
    doc.selected = incoming.map((i) => i.id);
  }, 'items');
}

export function removeItems(store: Store, ids: string[]): void {
  const set = new Set(ids);
  store.commit((doc) => {
    doc.items = doc.items.filter((i) => !set.has(i.id));
    doc.selected = doc.selected.filter((id) => !set.has(id));
    if (doc.mode !== 'free') applyLayout(doc);
  }, 'items');
}

export function duplicateItems(store: Store, ids: string[]): void {
  const set = new Set(ids);
  store.commit((doc) => {
    const copies: ImageItem[] = [];
    for (const item of doc.items) {
      if (!set.has(item.id)) continue;
      copies.push({
        ...item,
        id: Math.random().toString(36).slice(2, 10),
        frame: { ...item.frame, x: item.frame.x + 24, y: item.frame.y + 24 },
        crop: { ...item.crop },
        style: { ...item.style },
        name: `${item.name} 副本`,
      });
    }
    doc.items.push(...copies);
    if (doc.mode !== 'free') {
      // 自动排列：开着防遮挡就重新排版放好副本；关掉则允许叠放（保持 +24 偏移）
      if (doc.avoidOverlap !== false) applyLayout(doc);
    } else if (doc.avoidOverlap !== false) {
      pushApartItems(doc.items, copies.map((c) => c.id), { gap: gapOf(doc), minX: padOf(doc), minY: padOf(doc) });
    }
    doc.selected = copies.map((c) => c.id);
  }, 'items');
}

export function moveLayer(store: Store, ids: string[], dir: 'up' | 'down' | 'top' | 'bottom'): void {
  const set = new Set(ids);
  store.commit((doc) => {
    if (dir === 'top' || dir === 'bottom') {
      const picked = doc.items.filter((i) => set.has(i.id));
      const rest = doc.items.filter((i) => !set.has(i.id));
      doc.items = dir === 'top' ? [...rest, ...picked] : [...picked, ...rest];
      reflowAfterOrder(doc);
      return;
    }
    if (dir === 'up') {
      for (let i = doc.items.length - 2; i >= 0; i--) {
        if (set.has(doc.items[i].id) && !set.has(doc.items[i + 1].id)) {
          [doc.items[i], doc.items[i + 1]] = [doc.items[i + 1], doc.items[i]];
        }
      }
    } else {
      for (let i = 1; i < doc.items.length; i++) {
        if (set.has(doc.items[i].id) && !set.has(doc.items[i - 1].id)) {
          [doc.items[i], doc.items[i - 1]] = [doc.items[i - 1], doc.items[i]];
        }
      }
    }
    reflowAfterOrder(doc);
  }, 'items');
}

/** 换序之后：自动排列模式按模式重排；自由模式按新顺序整理对齐（保尺寸、折行） */
function reflowAfterOrder(doc: Doc): void {
  if (doc.mode !== 'free') {
    applyLayout(doc);
    return;
  }
  const packed = packFrames(doc);
  for (const it of doc.items) {
    const f = packed.get(it.id);
    if (f) it.frame = f;
  }
}

export function reorderItem(store: Store, fromId: string, toIndex: number): void {
  store.commit((doc) => {
    const from = doc.items.findIndex((i) => i.id === fromId);
    if (from < 0) return;
    const [moved] = doc.items.splice(from, 1);
    const clamped = Math.max(0, Math.min(doc.items.length, toIndex));
    doc.items.splice(clamped, 0, moved);
    reflowAfterOrder(doc);
  }, 'items');
}

/**
 * 按给定 id 顺序重排图层。自动排列模式下顺带重算布局（换序 = 换位置）。
 * 拖动换序用它：一次手势里可能连续调用很多次，每次都只改顺序，不做别的。
 */
export function setOrder(store: Store, ids: string[]): void {
  const mutate = (doc: Doc) => {
    const byId = new Map(doc.items.map((i) => [i.id, i] as const));
    const next: ImageItem[] = [];
    for (const id of ids) {
      const it = byId.get(id);
      if (it) {
        next.push(it);
        byId.delete(id);
      }
    }
    byId.forEach((it) => next.push(it));
    if (next.length !== doc.items.length) return;
    doc.items = next;
    reflowAfterOrder(doc);
  };
  // 手势里连续换序不进撤销栈的每一格，整段只留一步
  if (store.inTx) store.apply(mutate);
  else store.commit(mutate, 'items');
}

export function setItemFlags(store: Store, ids: string[], patch: Partial<Pick<ImageItem, 'hidden' | 'locked'>>): void {
  const set = new Set(ids);
  store.commit((doc) => {
    for (const item of doc.items) {
      if (!set.has(item.id)) continue;
      Object.assign(item, patch);
    }
    if (patch.hidden !== undefined && doc.mode !== 'free') applyLayout(doc);
  }, 'items');
}

/* ───────────────────────────── 变换 ───────────────────────────── */

const rad = (deg: number): number => (deg * Math.PI) / 180;

function rotateFrameAbout(frame: Rect, center: { x: number; y: number }, deg: number): Rect {
  const cx = frame.x + frame.w / 2;
  const cy = frame.y + frame.h / 2;
  const dx = cx - center.x;
  const dy = cy - center.y;
  const a = rad(deg);
  const nx = center.x + dx * Math.cos(a) - dy * Math.sin(a);
  const ny = center.y + dx * Math.sin(a) + dy * Math.cos(a);
  return { x: nx - frame.w / 2, y: ny - frame.h / 2, w: frame.w, h: frame.h };
}

export function rotateBy(store: Store, ids: string[], deg: number): void {
  const set = new Set(ids);
  store.commit((doc) => {
    const picked = doc.items.filter((i) => set.has(i.id));
    if (!picked.length) return;
    const b = computeLayout(doc);
    const center = { x: b.width / 2, y: b.height / 2 };
    if (picked.length === 1) {
      const it = picked[0];
      it.rotation = ((it.rotation + deg) % 360 + 360) % 360;
      settle(doc, set);
      return;
    }
    for (const item of picked) {
      item.rotation = ((item.rotation + deg) % 360 + 360) % 360;
      item.frame = rotateFrameAbout(item.frame, center, deg);
    }
    settle(doc, set);
  }, 'transform');
}

export function setRotation(store: Store, ids: string[], deg: number): void {
  const set = new Set(ids);
  store.commit((doc) => {
    for (const item of doc.items) {
      if (set.has(item.id)) item.rotation = ((deg % 360) + 360) % 360;
    }
    settle(doc, set);
  }, 'transform');
}

export function nudge(store: Store, ids: string[], dx: number, dy: number): void {
  const set = new Set(ids);
  store.commit((doc) => {
    // 自由模式（或关闭「防止遮挡」后的自动排列）不许越过外边距，方向键同样受限
    if (allowsFreeTransform(doc)) {
      const p = padOf(doc);
      let minX = Infinity;
      let minY = Infinity;
      for (const item of doc.items) {
        if (!set.has(item.id) || item.locked) continue;
        const b = rotatedBounds(item.frame, item.rotation);
        minX = Math.min(minX, b.x);
        minY = Math.min(minY, b.y);
      }
      if (Number.isFinite(minX)) dx = Math.max(dx, Math.min(0, p - minX));
      if (Number.isFinite(minY)) dy = Math.max(dy, Math.min(0, p - minY));
    }
    for (const item of doc.items) {
      if (!set.has(item.id) || item.locked) continue;
      item.frame.x += dx;
      item.frame.y += dy;
    }
    settle(doc, set);
  }, 'transform');
}

export function setFrame(store: Store, ids: string[], patch: Partial<Rect>, keepAspect = false): void {
  const set = new Set(ids);
  store.commit((doc) => {
    for (const item of doc.items) {
      if (!set.has(item.id) || item.locked) continue;
      const f = item.frame;
      const next: Rect = { ...f };
      const p0 = allowsFreeTransform(doc) ? padOf(doc) : 0;
      if (patch.x !== undefined) next.x = Math.max(p0, patch.x);
      if (patch.y !== undefined) next.y = Math.max(p0, patch.y);
      if (patch.w !== undefined) next.w = Math.max(8, patch.w);
      if (patch.h !== undefined) next.h = Math.max(8, patch.h);
      if (keepAspect) {
        const ar = f.w / Math.max(1, f.h);
        if (patch.w !== undefined) next.h = Math.max(8, next.w / ar);
        else if (patch.h !== undefined) next.w = Math.max(8, next.h * ar);
      }
      item.frame = next;
    }
    settle(doc, set);
  }, 'transform');
}

export type AlignKind = 'left' | 'centerH' | 'right' | 'top' | 'centerV' | 'bottom' | 'distH' | 'distV';

export function alignItems(store: Store, ids: string[], kind: AlignKind): void {
  const set = new Set(ids);
  store.commit((doc) => {
    const picked = doc.items.filter((i) => set.has(i.id) && !i.locked);
    if (picked.length < 2) return;
    const left = Math.min(...picked.map((i) => i.frame.x));
    const right = Math.max(...picked.map((i) => i.frame.x + i.frame.w));
    const top = Math.min(...picked.map((i) => i.frame.y));
    const bottom = Math.max(...picked.map((i) => i.frame.y + i.frame.h));
    const cx = (left + right) / 2;
    const cy = (top + bottom) / 2;

    if (kind === 'left') picked.forEach((i) => (i.frame.x = left));
    else if (kind === 'right') picked.forEach((i) => (i.frame.x = right - i.frame.w));
    else if (kind === 'centerH') picked.forEach((i) => (i.frame.x = cx - i.frame.w / 2));
    else if (kind === 'top') picked.forEach((i) => (i.frame.y = top));
    else if (kind === 'bottom') picked.forEach((i) => (i.frame.y = bottom - i.frame.h));
    else if (kind === 'centerV') picked.forEach((i) => (i.frame.y = cy - i.frame.h / 2));
    else if (kind === 'distH') {
      const sorted = [...picked].sort((a, b) => a.frame.x - b.frame.x);
      const total = sorted.reduce((s, i) => s + i.frame.w, 0);
      const gap = (right - left - total) / (sorted.length - 1);
      let x = left;
      for (const item of sorted) {
        item.frame.x = x;
        x += item.frame.w + gap;
      }
    } else if (kind === 'distV') {
      const sorted = [...picked].sort((a, b) => a.frame.y - b.frame.y);
      const total = sorted.reduce((s, i) => s + i.frame.h, 0);
      const gap = (bottom - top - total) / (sorted.length - 1);
      let y = top;
      for (const item of sorted) {
        item.frame.y = y;
        y += item.frame.h + gap;
      }
    }
    settle(doc, set);
  }, 'transform');
}

/** 一键整理：自由模式按等距网格排布，其它模式按当前预设重排 */
export function tidy(store: Store): void {
  store.commit((doc) => {
    // 整理对齐：按「用户现在摆出来的阅读顺序」收进画布（自由模式尤其重要，
    // 之前这里沿用数组顺序，看着像还在用上一个排列方式的结果）。
    const order = doc.mode === 'free' ? visualOrder(doc.items) : doc.items;
    const packed = packFrames(doc, order);
    for (const it of doc.items) {
      const f = packed.get(it.id);
      if (f) it.frame = f;
    }
  }, 'layout');
}

/* ───────────────────────────── 裁剪 ───────────────────────────── */

export function setFit(store: Store, ids: string[], fit: ImageItem['fit']): void {
  const set = new Set(ids);
  store.commit((doc) => {
    for (const item of doc.items) {
      if (!set.has(item.id)) continue;
      item.fit = fit;
      if (fit === 'contain') fitCropToFrame(item);
    }
    if (doc.mode !== 'free') applyLayout(doc);
  }, 'items');
}

export function resetItemCrop(store: Store, ids: string[]): void {
  const set = new Set(ids);
  store.commit((doc) => {
    for (const item of doc.items) {
      if (!set.has(item.id)) continue;
      const cx = rCX(item.frame);
      const cy = rCY(item.frame);
      // 1) 取回原图全部像素（比例）
      resetCrop(item);
      // 2) 像素 1:1：画布上按原图实际像素尺寸呈现
      const w = Math.max(1, item.srcW);
      const h = Math.max(1, item.srcH);
      const p = padOf(doc);
      item.frame = rect(Math.max(p, cx - w / 2), Math.max(p, cy - h / 2), w, h);
      if (item.fit === 'cover') {
        // frame 比例此时与原图一致，重新取样即整张原图
        fitCropToFrame(item);
      }
    }
    // 自动排列模式下画面尺寸由排版决定，这里重排一次免得坐标和网格打架；
    // 自由模式下恢复成原图像素可能压到别人，按防遮挡规则推开
    if (doc.mode !== 'free') applyLayout(doc);
    else applySpacingFree(doc);
  }, 'items');
}

export function cropAspect(store: Store, id: string, aspect: number | null): void {
  store.commit((doc) => {
    const item = doc.items.find((i) => i.id === id);
    if (!item) return;
    if (aspect === null || !Number.isFinite(aspect) || aspect <= 0) {
      // 自由：回到原图完整取样
      resetCrop(item);
      if (item.fit === 'cover') fitCropToFrame(item);
      return;
    }
    cropToAspect(item, aspect);
  }, 'items');
}

/* ───────────────────────────── 选择 ───────────────────────────── */

/** 开关「防止遮挡」：打开时立即把当前已有的重叠推开；关闭后各模式都允许叠放 */
export function setAvoidOverlap(store: Store, on: boolean): void {
  store.commit((doc) => {
    if (doc.avoidOverlap === on) return;
    doc.avoidOverlap = on;
    if (!on) return;
    // 自由模式按间距把重叠摊开；自动排列模式直接回到排版结果（同样无重叠）
    if (doc.mode === 'free') applySpacingFree(doc);
    else applyLayout(doc);
  }, 'layout');
}

export function selectAll(store: Store): void {
  store.select(store.doc.items.filter((i) => !i.hidden && !i.locked).map((i) => i.id));
}

export function isFrameLayoutEqual(doc: Doc): boolean {
  const layout = computeLayout(doc);
  return doc.items.every((i) => {
    const f = layout.frames.get(i.id);
    return f ? rectEquals(f, i.frame) : true;
  });
}
