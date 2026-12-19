import { centerCrop, clamp, fitInside, rect, rotatedBounds, unionRect } from './geometry';
import {
  DEFAULT_MIN_HEIGHT,
  DEFAULT_MIN_WIDTH,
  MIN_CANVAS_SIZE,
  MIN_FRAME_SIZE,
  type Doc,
  type ImageItem,
  type LayoutMode,
  type Rect,
} from './types';

/**
 * 自适应轴的下限基线：只接受用户明确设定的有效下限，其余一律回落到最小安全尺寸，
 * 默认值不再把画布卡在 1080×600。
 */
function resolveFloor(raw: number | undefined): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= MIN_CANVAS_SIZE) return raw;
  return MIN_CANVAS_SIZE;
}

export interface LayoutResult {
  frames: Map<string, Rect>;
  crops: Map<string, Rect>;
  /** 画布宽度（= doc.canvas.width） */
  width: number;
  /** 画布高度（autoHeight 时由内容推导） */
  height: number;
}

const aspectOf = (it: ImageItem) => it.srcW / Math.max(1, it.srcH);

/**
 * 固定高度时把整块内容等比缩进画布。
 *
 * 网格/横拼/竖拼/瀑布流在「高度自适应」下画布会自己长高，不会溢出；
 * 一旦用户关掉自适应，行数一多就会戳出画布底部，这里按内容总高统一缩一次，
 * 间距也跟着缩，保证右侧与底部都落在画布内。
 */
function fitInto(frames: Map<string, Rect>, doc: Doc, contentH: number): void {
  const { height: fixedH, padding: p, autoHeight } = doc.canvas;
  if (autoHeight || contentH <= 0) return;
  const avail = Math.max(1, fixedH - p * 2);
  if (contentH <= avail + 0.5) return;
  const k = avail / contentH;
  for (const [id, f] of frames) {
    frames.set(
      id,
      rect(p + (f.x - p) * k, p + (f.y - p) * k, Math.max(1, f.w * k), Math.max(1, f.h * k)),
    );
  }
}

/** 单元格 → 实际显示框与取样窗口 */function applyFit(
  it: ImageItem,
  cell: Rect,
  fit: 'cover' | 'contain',
): { frame: Rect; crop: Rect } {
  if (fit === 'contain') {
    return {
      frame: fitInside(cell, aspectOf(it)),
      crop: rect(0, 0, it.srcW, it.srcH),
    };
  }
  return {
    frame: { x: cell.x, y: cell.y, w: cell.w, h: cell.h },
    crop: centerCrop(it.srcW, it.srcH, cell.w / Math.max(1e-6, cell.h)),
  };
}

export function computeLayout(doc: Doc): LayoutResult {
  const frames = new Map<string, Rect>();
  const crops = new Map<string, Rect>();
  const items = doc.items.filter((i) => !i.hidden);
  const { padding: p, gap: g, autoWidth, autoHeight } = doc.canvas;
  const mode: LayoutMode = doc.mode;
  // 自适应排版直接以当前画布尺寸为基准（minWidth/minHeight 与它同步），移动图片/改间距后能继续收缩
  let cw = Math.max(1, doc.canvas.width);
  // 各模式的最小可用宽度：保证单元格/图片不会因为间距、内边距或很小的下限被压成个位数甚至负数
  if (autoWidth && items.length) {
    let need = MIN_CANVAS_SIZE;
    if (mode === 'grid') {
      const cols = clamp(Math.round(doc.grid.cols), 1, 24);
      const aspect = clamp(doc.grid.aspect, 0.2, 5);
      need = Math.max(need, p * 2 + g * (cols - 1) + cols * MIN_FRAME_SIZE * Math.max(1, aspect));
    } else if (mode === 'masonry') {
      const cols = clamp(Math.round(doc.masonry.cols), 1, 12);
      const maxAspect = Math.max(...items.map(aspectOf));
      need = Math.max(need, p * 2 + g * (cols - 1) + cols * MIN_FRAME_SIZE * Math.max(1, maxAspect));
    } else if (mode === 'hstrip') {
      const sumAspect = items.reduce((s, it) => s + aspectOf(it), 0);
      need = Math.max(need, p * 2 + g * (items.length - 1) + sumAspect * MIN_FRAME_SIZE);
    } else if (mode === 'vstrip') {
      const maxAspect = Math.max(...items.map(aspectOf));
      need = Math.max(need, p * 2 + MIN_FRAME_SIZE * Math.max(1, maxAspect));
    }
    cw = Math.max(cw, need);
  }
  const fixedH = Math.max(1, doc.canvas.height);
  const contentW = Math.max(1, cw - p * 2);
  let contentH = 0;

  /** 收尾：autoWidth 时把画布向右扩到能装下最右内容 */
  const finish = (height: number): LayoutResult => {
    let width = cw;
    if (autoWidth) {
      // 旋转过的图要按外接框算，否则转角会顶出画布右边缘
      let right = 0;
      for (const it of items) {
        const f = frames.get(it.id);
        if (!f) continue;
        const b = rotatedBounds(f, it.rotation);
        right = Math.max(right, b.x + b.w);
      }
      width = Math.max(cw, right + p);
    }
    return { frames, crops, width, height };
  };

  if (mode === 'free') {
    for (const it of items) {
      frames.set(it.id, { ...it.frame });
      crops.set(it.id, { ...it.crop });
    }
    const bounds = items.map((i) => rotatedBounds(i.frame, i.rotation));
    const b = unionRect(bounds);
    const maxBottom = items.length ? b.y + b.h + p : p * 2;
    contentH = Math.max(0, maxBottom - p);
    return finish(autoHeight ? Math.max(p * 2, maxBottom) : fixedH);
  }

  if (mode === 'hstrip') {
    if (!items.length) return finish(autoHeight ? p * 2 : fixedH);
    const n = items.length;
    const sumAspect = items.reduce((s, it) => s + aspectOf(it), 0);
    // 横拼总宽 = 最小宽度，间距占用同一宽度预算；上方已按最小单元尺寸兜底，不会塌到 1~2px
    const h = Math.max(1, (contentW - g * (n - 1)) / Math.max(1e-6, sumAspect));
    let x = p;
    for (const it of items) {
      const cell = rect(x, p, h * aspectOf(it), h);
      const f = applyFit(it, cell, it.fit);
      frames.set(it.id, f.frame);
      crops.set(it.id, f.crop);
      x += cell.w + g;
    }
    contentH = h;
    fitInto(frames, doc, contentH);
    return finish(autoHeight ? h + p * 2 : fixedH);
  }

  if (mode === 'vstrip') {
    const n = items.length;
    if (!n) return finish(autoHeight ? p * 2 : fixedH);
    let y = p;
    for (const it of items) {
      const h = contentW / Math.max(1e-6, aspectOf(it));
      const cell = rect(p, y, contentW, h);
      const f = applyFit(it, cell, it.fit);
      frames.set(it.id, f.frame);
      crops.set(it.id, f.crop);
      y += h + g;
    }
    contentH = Math.max(0, y - p - g);
    fitInto(frames, doc, contentH);
    return finish(autoHeight ? contentH + p * 2 : fixedH);
  }

  if (mode === 'grid') {
    const cols = clamp(Math.round(doc.grid.cols), 1, 24);
    const aspect = clamp(doc.grid.aspect, 0.2, 5);
    const cellW = (contentW - g * (cols - 1)) / cols;
    const minH = cellW / aspect;
    const rows = Math.ceil(items.length / cols);
    let y = p;
    for (let r = 0; r < rows; r++) {
      const slice = items.slice(r * cols, r * cols + cols);
      // 「完整显示」的行高跟着图走：图铺满列宽，整行按最高的那张对齐，不留左右空白
      let rowH = minH;
      for (const it of slice) {
        if (it.fit === 'contain') rowH = Math.max(rowH, cellW / Math.max(1e-6, aspectOf(it)));
      }
      slice.forEach((it, c) => {
        const cell = rect(p + c * (cellW + g), y, cellW, rowH);
        const f = applyFit(it, cell, it.fit);
        frames.set(it.id, f.frame);
        crops.set(it.id, f.crop);
      });
      y += rowH + g;
    }
    contentH = rows ? y - p - g : 0;
    fitInto(frames, doc, contentH);
    return finish(autoHeight ? contentH + p * 2 : fixedH);
  }

  // masonry：列宽固定、按原比例自然高、投放到当前最短列
  const cols = clamp(Math.round(doc.masonry.cols), 1, 12);
  const colW = (contentW - g * (cols - 1)) / cols;
  const heights = new Array<number>(cols).fill(0);
  for (const it of items) {
    let target = 0;
    for (let c = 1; c < cols; c++) {
      if (heights[c] < heights[target] - 0.01) target = c;
    }
    const x = p + target * (colW + g);
    const y = p + heights[target];
    const cell = rect(x, y, colW, colW / Math.max(1e-6, aspectOf(it)));
    const f = applyFit(it, cell, 'contain');
    frames.set(it.id, f.frame);
    crops.set(it.id, f.crop);
    heights[target] += cell.h + g;
  }
  contentH = Math.max(0, Math.max(...heights) - g);
  fitInto(frames, doc, contentH);
  return finish(autoHeight ? contentH + p * 2 : fixedH);
}

/**
 * 只挪位置、不改尺寸：按现有 frame 大小折行铺满内容宽度。
 * 隐藏图层不占位；行高取该行最高的一张。
 */
/**
 * 按「看到的顺序」排：先按 y 分行（与行首图垂直重叠过半算同一行），行内按 x 从左到右。
 * 自由模式的整理对齐用它——用户摆成什么样，整理后就按那个阅读顺序收进画布。
 */
export function visualOrder(items: ImageItem[]): ImageItem[] {
  const visible = items.filter((i) => !i.hidden);
  const sorted = [...visible].sort((a, b) => a.frame.y - b.frame.y || a.frame.x - b.frame.x);
  const rows: ImageItem[][] = [];
  for (const it of sorted) {
    const row = rows[rows.length - 1];
    if (row) {
      const ref = row[0].frame;
      const overlap =
        Math.min(ref.y + ref.h, it.frame.y + it.frame.h) - Math.max(ref.y, it.frame.y);
      if (overlap > Math.min(ref.h, it.frame.h) * 0.5) {
        row.push(it);
        continue;
      }
    }
    rows.push([it]);
  }
  return rows.flatMap((r) => r.sort((a, b) => a.frame.x - b.frame.x));
}

export function packFrames(doc: Doc, order: ImageItem[] = doc.items): Map<string, Rect> {
  const gap = Math.max(0, doc.canvas.gap);
  const pad = Math.max(0, doc.canvas.padding);
  const limit = Math.max(1, doc.canvas.width - pad * 2);
  const out = new Map<string, Rect>();
  let x = pad;
  let y = pad;
  let rowH = 0;
  for (const it of order) {
    if (it.hidden) continue;
    const w = Math.max(1, it.frame.w);
    const h = Math.max(1, it.frame.h);
    if (x > pad && x + w > pad + limit + 0.5) {
      x = pad;
      y += rowH + gap;
      rowH = 0;
    }
    out.set(it.id, rect(x, y, w, h));
    x += w + gap;
    rowH = Math.max(rowH, h);
  }
  return out;
}

/** 把布局结果写回 doc（就地修改 items 的 frame/crop）。 */
/**
 * 内容包围盒（外扩 padding）。画布开着「宽度/高度自适应内容」时，
 * 画布尺寸直接取这个值——所以最小宽度会跟着内容自动变化。
 */
export function contentSize(doc: Doc): { width: number; height: number } {
  const p = Math.max(0, doc.canvas.padding);
  let right = 0;
  let bottom = 0;
  for (const it of doc.items) {
    if (it.hidden) continue;
    const b = rotatedBounds(it.frame, it.rotation);
    right = Math.max(right, b.x + b.w);
    bottom = Math.max(bottom, b.y + b.h);
  }
  return {
    width: Math.max(1, Math.ceil(right + p)),
    height: Math.max(1, Math.ceil(bottom + p)),
  };
}

/** 把画布尺寸同步到内容（只处理开了自适应的那条轴） */
export function syncAutoSize(doc: Doc): void {
  const c = doc.canvas;
  const { autoWidth, autoHeight } = c;
  if (!autoWidth && !autoHeight) return;
  const size = contentSize(doc);
  if (autoWidth) {
    // 默认下限只到 16px：内容收缩时画布与 minWidth 一起变小，不被最初的 1080 卡住；
    // 只有用户手动设定的下限基线（minWidthFloor）才会拦住继续收缩。
    const floor = resolveFloor(c.minWidthFloor);
    c.minWidthFloor = floor;
    const w = Math.max(floor, size.width);
    c.width = w;
    c.minWidth = w;
  }
  if (autoHeight) {
    const floor = resolveFloor(c.minHeightFloor);
    c.minHeightFloor = floor;
    const h = Math.max(floor, size.height);
    c.height = h;
    c.minHeight = h;
  }
}

export function applyLayout(doc: Doc): LayoutResult {
  const res = computeLayout(doc);
  for (const it of doc.items) {
    const f = res.frames.get(it.id);
    const c = res.crops.get(it.id);
    if (f) it.frame = f;
    if (c) it.crop = c;
  }
  syncAutoSize(doc);
  return res;
}

/** 内容区（不含 padding）在画布中的矩形 */
export function contentRectOf(doc: Doc): Rect {
  const res = computeLayout(doc);
  return rect(
    doc.canvas.padding,
    doc.canvas.padding,
    Math.max(1, doc.canvas.width - doc.canvas.padding * 2),
    Math.max(1, res.height - doc.canvas.padding * 2),
  );
}

/**
 * 修复被极端最小宽高污染过的文档：自适应轴尺寸掉到安全下限以下时，
 * 把下限恢复到默认值并按当前模式重排，避免所有模式都塌成几个像素。
 */
export function repairTinyCanvas(doc: Doc): boolean {
  const c = doc.canvas;
  const badW =
    c.autoWidth &&
    (c.width < MIN_CANVAS_SIZE ||
      c.minWidth < MIN_CANVAS_SIZE ||
      (c.minWidthFloor !== undefined && c.minWidthFloor < MIN_CANVAS_SIZE));
  const badH =
    c.autoHeight &&
    (c.height < MIN_CANVAS_SIZE ||
      c.minHeight < MIN_CANVAS_SIZE ||
      (c.minHeightFloor !== undefined && c.minHeightFloor < MIN_CANVAS_SIZE));
  if (!badW && !badH) return false;
  if (badW) {
    const target = c.width >= MIN_CANVAS_SIZE ? Math.round(c.width) : DEFAULT_MIN_WIDTH;
    c.width = target;
    c.minWidth = target;
    c.minWidthFloor = MIN_CANVAS_SIZE;
  }
  if (badH) {
    const target = c.height >= MIN_CANVAS_SIZE ? Math.round(c.height) : DEFAULT_MIN_HEIGHT;
    c.height = target;
    c.minHeight = target;
    c.minHeightFloor = MIN_CANVAS_SIZE;
  }
  if (doc.mode === 'free') syncAutoSize(doc);
  else applyLayout(doc);
  return true;
}

