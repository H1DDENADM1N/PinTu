import { describe, expect, it } from 'vitest';
import { applyLayout, computeLayout, packFrames, visualOrder } from './layout';
import { snapMove, snapResize, snapResizeDelta, snapValue } from './snap';
import {
  centerCrop,
  fitInside,
  rect,
  rectEquals,
  rotatedBounds,
  unionRect,
} from './geometry';
import { cropToAspect, fitCropToFrame, resetCrop, worldToSource } from './crop';
import { clampRadius, squirclePath } from './squircle';
import { countOverlaps, dominantAxis, pushApartItems, resolveOverlaps, separation } from './push';
import { computeExportBounds, exportSize, itemExportRect } from './exportPlan';
import {
  DEFAULT_STYLE,
  createDoc,
  uid,
  type Doc,
  type ImageItem,
  type LayoutMode,
} from './types';

/** 造一张方图（cover 语义下裁剪为正方形取样） */
function item(partial: Partial<ImageItem> = {}): ImageItem {
  return {
    id: uid(),
    name: 'a.jpg',
    url: 'blob:test',
    srcW: 1000,
    srcH: 1000,
    crop: rect(0, 0, 1000, 1000),
    frame: rect(0, 0, 400, 400),
    rotation: 0,
    fit: 'cover',
    style: { ...DEFAULT_STYLE },
    locked: false,
    hidden: false,
    ...partial,
  };
}

function docWith(mode: LayoutMode, count = 4, patch: Partial<Doc['canvas']> = {}): Doc {
  const doc = createDoc();
  doc.canvas = { ...doc.canvas, width: 1000, minWidth: 1000, minHeight: 600, padding: 0, gap: 0, ...patch };
  // 断言用的是「显式给的最小值」，避免与自动推导的画布尺寸互相拉扯
  if (patch.width !== undefined && patch.minWidth === undefined) doc.canvas.minWidth = patch.width;
  if (patch.height !== undefined && patch.minHeight === undefined) doc.canvas.minHeight = patch.height;
  doc.mode = mode;
  doc.items = Array.from({ length: count }, () => item());
  return doc;
}

const frameOf = (doc: Doc, it: ImageItem) => computeLayout(doc).frames.get(it.id)!;

describe('画布自适应与整理', () => {
  it('autoWidth 把画布向右扩到最右内容', () => {
    const doc = docWith('free', 1, { width: 1000, autoWidth: true });
    doc.items[0].frame = rect(900, 0, 400, 300);
    expect(computeLayout(doc).width).toBe(1300);
  });

  it('autoWidth 关闭时保持设置的宽度', () => {
    const doc = docWith('free', 1, { width: 1000, autoWidth: false });
    doc.items[0].frame = rect(900, 0, 400, 300);
    expect(computeLayout(doc).width).toBe(1000);
  });

  it('packFrames 只挪位置：保尺寸、按宽度折行、隐藏层不占位', () => {
    const doc = docWith('free', 4, { width: 1000, padding: 0, gap: 10, autoWidth: false });
    doc.items[0].frame = rect(0, 0, 600, 200);
    doc.items[1].frame = rect(0, 0, 600, 100);
    doc.items[2].frame = rect(0, 0, 300, 300);
    doc.items[3].frame = rect(0, 0, 300, 300);
    doc.items[3].hidden = true;
    const packed = packFrames(doc);
    expect(packed.get(doc.items[0].id)).toEqual({ x: 0, y: 0, w: 600, h: 200 });
    expect(packed.get(doc.items[1].id)).toEqual({ x: 0, y: 210, w: 600, h: 100 });
    // 600 + 10 + 300 仍放得下，所以第 3 张留在同一行
    expect(packed.get(doc.items[2].id)).toEqual({ x: 610, y: 210, w: 300, h: 300 });
    expect(packed.has(doc.items[3].id)).toBe(false);
  });

  it('隐藏图层不占格：网格第二行随之上移', () => {
    const doc = docWith('grid', 4, { width: 1000, gap: 0 });
    doc.grid.cols = 2;
    doc.items[2].hidden = true;
    const l = computeLayout(doc);
    expect(l.frames.size).toBe(3);
    expect(l.height).toBe(1000);
  });
});

describe('geometry', () => {
  it('centerCrop 取最大居中窗口', () => {
    expect(centerCrop(1600, 900, 1)).toEqual({ x: 350, y: 0, w: 900, h: 900 });
    expect(centerCrop(900, 1600, 1)).toEqual({ x: 0, y: 350, w: 900, h: 900 });
  });

  it('fitInside 按比例缩放并居中', () => {
    const r = fitInside(rect(0, 0, 500, 500), 16 / 9);
    expect(rectEquals({ ...r, y: 0 }, { x: 0, y: 0, w: 500, h: 281.25 }, 0.01)).toBe(true);
    expect(r.y).toBeCloseTo(109.375, 3);
  });

  it('rotatedBounds 90° 交换宽高并围绕中心', () => {
    const b = rotatedBounds(rect(0, 0, 100, 50), 90);
    expect(rectEquals(b, { x: 25, y: -25, w: 50, h: 100 }, 0.01)).toBe(true);
  });

  it('unionRect 包住全部矩形', () => {
    expect(unionRect([rect(0, 0, 10, 10), rect(20, 30, 5, 5)])).toEqual({
      x: 0,
      y: 0,
      w: 25,
      h: 35,
    });
  });
});

describe('layout · grid', () => {
  it('2 列铺满画布，行高由列宽与比例决定', () => {
    const doc = docWith('grid', 4);
    doc.grid = { cols: 2, aspect: 1 };
    const [a, b, c, d] = doc.items;
    expect(rectEquals(frameOf(doc, a), { x: 0, y: 0, w: 500, h: 500 })).toBe(true);
    expect(rectEquals(frameOf(doc, b), { x: 500, y: 0, w: 500, h: 500 })).toBe(true);
    expect(rectEquals(frameOf(doc, c), { x: 0, y: 500, w: 500, h: 500 })).toBe(true);
    expect(rectEquals(frameOf(doc, d), { x: 500, y: 500, w: 500, h: 500 })).toBe(true);
    expect(computeLayout(doc).height).toBe(1000);
  });

  it('gap 与 padding 同时生效', () => {
    const doc = docWith('grid', 2, { padding: 10, gap: 20 });
    doc.grid = { cols: 2, aspect: 1 };
    const [a, b] = doc.items;
    // contentW = 1000 - 20 = 980, cellW = (980 - 20) / 2 = 480
    expect(rectEquals(frameOf(doc, a), { x: 10, y: 10, w: 480, h: 480 })).toBe(true);
    expect(rectEquals(frameOf(doc, b), { x: 510, y: 10, w: 480, h: 480 })).toBe(true);
    expect(computeLayout(doc).height).toBe(20 + 480);
  });

  it('contain 保持比例并留白', () => {
    const doc = docWith('grid', 1);
    doc.grid = { cols: 1, aspect: 1 };
    doc.canvas.width = 500;
    doc.canvas.minWidth = 500;
    doc.items = [item({ srcW: 1600, srcH: 900, crop: rect(0, 0, 1600, 900), fit: 'contain' })];
    const f = frameOf(doc, doc.items[0]);
    expect(f.w).toBe(500);
    expect(f.h).toBeCloseTo(281.25, 2);
    expect(f.y).toBeCloseTo(109.375, 2);
  });
});

describe('自动尺寸下限', () => {
  it('空文档不会把画布塌成 1px', () => {
    const doc = createDoc();
    doc.items = [];
    applyLayout(doc);
    expect(doc.canvas.width).toBeGreaterThanOrEqual(doc.canvas.minWidth);
    expect(doc.canvas.height).toBeGreaterThanOrEqual(doc.canvas.minHeight);
  });

  it('默认初始最小尺寸是 1080×600，但自适应高度可随内容收缩到 600 以下', () => {
    const doc = createDoc();
    expect(doc.canvas.minWidth).toBe(1080);
    expect(doc.canvas.minHeight).toBe(600);
    doc.mode = 'grid';
    doc.items = [item(), item()];
    applyLayout(doc);
    expect(doc.canvas.width).toBeGreaterThanOrEqual(1080);
    expect(doc.canvas.height).toBeLessThan(600);
    expect(doc.canvas.minHeight).toBe(doc.canvas.height);
  });
});

describe('layout · strip', () => {
  it('横拼按原比例均分宽度', () => {
    const doc = docWith('hstrip', 2);
    const [a, b] = doc.items;
    expect(rectEquals(frameOf(doc, a), { x: 0, y: 0, w: 500, h: 500 })).toBe(true);
    expect(rectEquals(frameOf(doc, b), { x: 500, y: 0, w: 500, h: 500 })).toBe(true);
    expect(computeLayout(doc).height).toBe(500);
  });

  it('横拼混合比例时宽度按比例分配', () => {
    const doc = docWith('hstrip', 2);
    doc.items = [item({ srcW: 1000, srcH: 1000 }), item({ srcW: 2000, srcH: 1000 })];
    const [a, b] = doc.items;
    // sumAspect = 1 + 2 = 3 → h = 1000 / 3
    const h = 1000 / 3;
    expect(frameOf(doc, a).w).toBeCloseTo(h, 5);
    expect(frameOf(doc, b).w).toBeCloseTo(h * 2, 5);
    expect(computeLayout(doc).height).toBeCloseTo(h, 5);
  });

  it('横拼最小宽度不叠加间距，极大间距下也不会塌成个位数', () => {
    const doc = createDoc();
    doc.mode = 'hstrip';
    doc.canvas.width = 800;
    doc.canvas.minWidth = 800;
    doc.canvas.height = 200;
    doc.canvas.minHeight = 16;
    doc.canvas.padding = 0;
    doc.canvas.gap = 80;
    doc.items = Array.from({ length: 4 }, () => item());
    applyLayout(doc);
    // 4 张方图、总宽 800、间距 3×80：行高 = (800-240)/4 = 140，画布宽严格等于 800 不额外叠加间距
    expect(doc.items[0].frame.h).toBeCloseTo(140, 5);
    expect(doc.canvas.width).toBeCloseTo(800, 5);
    expect(doc.canvas.minWidth).toBeCloseTo(800, 5);
    expect(doc.canvas.minHeight).toBe(doc.canvas.height);
    expect(doc.canvas.minHeight).toBeGreaterThanOrEqual(140);

    // 间距大到超过最小宽度：按最小单元格尺寸兜底撑宽画布，图片高度不低于 16
    doc.canvas.gap = 500;
    applyLayout(doc);
    expect(doc.items[0].frame.h).toBeGreaterThanOrEqual(16);
    expect(doc.canvas.height).toBeGreaterThanOrEqual(16);
    expect(doc.canvas.minHeight).toBeGreaterThanOrEqual(16);
    expect(doc.canvas.minWidth).toBeGreaterThanOrEqual(200);

    // 再排一次不变
    const before = doc.items.map((it) => [it.frame.x, it.frame.y, it.frame.w, it.frame.h]);
    const widthBefore = doc.canvas.width;
    applyLayout(doc);
    expect(doc.items.map((it) => [it.frame.x, it.frame.y, it.frame.w, it.frame.h])).toEqual(before);
    expect(doc.canvas.width).toBe(widthBefore);
  });

  it('纵拼逐张堆叠，高度随比例变化', () => {
    const doc = docWith('vstrip', 2);
    const [a, b] = doc.items;
    expect(rectEquals(frameOf(doc, a), { x: 0, y: 0, w: 1000, h: 1000 })).toBe(true);
    expect(rectEquals(frameOf(doc, b), { x: 0, y: 1000, w: 1000, h: 1000 })).toBe(true);
    expect(computeLayout(doc).height).toBe(2000);
  });
});

describe('layout · masonry', () => {
  it('投放到当前最短列', () => {
    const doc = docWith('masonry', 4);
    doc.masonry = { cols: 2 };
    const [a, b, c, d] = doc.items;
    expect(rectEquals(frameOf(doc, a), { x: 0, y: 0, w: 500, h: 500 })).toBe(true);
    expect(rectEquals(frameOf(doc, b), { x: 500, y: 0, w: 500, h: 500 })).toBe(true);
    expect(rectEquals(frameOf(doc, c), { x: 0, y: 500, w: 500, h: 500 })).toBe(true);
    expect(rectEquals(frameOf(doc, d), { x: 500, y: 500, w: 500, h: 500 })).toBe(true);
    expect(computeLayout(doc).height).toBe(1000);
  });

  it('竖图形成错落列高', () => {
    const doc = docWith('masonry', 3);
    doc.masonry = { cols: 2 };
    doc.items = [
      item({ srcW: 1000, srcH: 2000 }), // 高 1000
      item({ srcW: 1000, srcH: 1000 }), // 高 500
      item({ srcW: 1000, srcH: 1000 }),
    ];
    const [a, b, c] = doc.items;
    expect(frameOf(doc, a).h).toBeCloseTo(1000, 5);
    expect(frameOf(doc, b).h).toBeCloseTo(500, 5);
    // 第三张投放到较矮的第 2 列，位于 b 下方
    const f = frameOf(doc, c);
    expect(f.x).toBe(500);
    expect(f.y).toBeCloseTo(500, 5);
  });
});

describe('layout · free', () => {
  it('保留各图 frame 并以内容推导高度', () => {
    const doc = docWith('free', 2, { autoHeight: true });
    doc.items = [item({ frame: rect(0, 0, 400, 300) }), item({ frame: rect(0, 300, 400, 500) })];
    const [a, b] = doc.items;
    expect(frameOf(doc, a)).toEqual({ x: 0, y: 0, w: 400, h: 300 });
    expect(frameOf(doc, b)).toEqual({ x: 0, y: 300, w: 400, h: 500 });
    expect(computeLayout(doc).height).toBe(800);
  });

  it('hidden 的图不参与布局', () => {
    const doc = docWith('grid', 3);
    doc.grid = { cols: 2, aspect: 1 };
    doc.items[1].hidden = true;
    const [a, , c] = doc.items;
    const res = computeLayout(doc);
    expect(res.frames.has(doc.items[1].id)).toBe(false);
    // 第三张顶上第二格
    expect(rectEquals(res.frames.get(c.id)!, { x: 500, y: 0, w: 500, h: 500 })).toBe(true);
    expect(rectEquals(res.frames.get(a.id)!, { x: 0, y: 0, w: 500, h: 500 })).toBe(true);
  });
});

describe('applyLayout', () => {
  it('把结果写回 items', () => {
    const doc = docWith('grid', 2);
    doc.grid = { cols: 2, aspect: 1 };
    applyLayout(doc);
    expect(rectEquals(doc.items[1].frame, { x: 500, y: 0, w: 500, h: 500 })).toBe(true);
    expect(doc.items[0].crop).toEqual({ x: 0, y: 0, w: 1000, h: 1000 });
  });
});

describe('snap', () => {
  it('snapValue 在阈值内吸附、阈值外不动', () => {
    expect(snapValue(9.6, [10], 1)).toBe(10);
    expect(snapValue(8.5, [10], 1)).toBe(8.5);
  });

  it('拖动时吸附到别人边缘并给出参考线', () => {
    const moving = rect(100, 0, 50, 50);
    const others = [rect(160, 0, 50, 50)];
    const res = snapMove(moving, { others, canvas: rect(0, 0, 500, 500), threshold: 12 });
    expect(res.dx).toBeCloseTo(10, 5);
    expect(res.guidesX).toContain(160);
  });

  it('阈值 0 时完全不吸附', () => {
    const res = snapMove(rect(100, 0, 50, 50), {
      others: [rect(160, 0, 50, 50)],
      canvas: rect(0, 0, 500, 500),
      threshold: 0,
    });
    expect(res.dx).toBe(0);
    expect(res.dy).toBe(0);
    expect(res.guidesX).toHaveLength(0);
    expect(res.spacingMarks).toHaveLength(0);
  });

  it('缩放时只吸附被拖动的边', () => {
    const r = rect(0, 0, 100, 100);
    const res = snapResize(r, { right: true }, {
      others: [],
      canvas: rect(0, 0, 102, 300),
      threshold: 4,
    });
    expect(res.rect.w).toBe(102);
    expect(res.guidesX).toContain(102);
    // 未拖动的底边不应被吸附
    expect(res.rect.h).toBe(100);
  });
});

describe('crop', () => {
  it('cropToAspect 居中裁剪并同步缩放 frame', () => {
    const it = item({ srcW: 1600, srcH: 900, crop: rect(0, 0, 1600, 900), frame: rect(0, 0, 400, 225) });
    cropToAspect(it, 1);
    expect(rectEquals(it.crop, { x: 350, y: 0, w: 900, h: 900 }, 0.01)).toBe(true);
    // kx = 400/1600 = 0.25 → 900 * 0.25 = 225
    expect(it.frame.w).toBeCloseTo(225, 5);
    expect(it.frame.h).toBeCloseTo(225, 5);
    expect(it.frame.x + it.frame.w / 2).toBeCloseTo(200, 5);
  });

  it('resetCrop 回到完整取样', () => {
    const it = item({ crop: rect(100, 100, 400, 400) });
    resetCrop(it);
    expect(it.crop).toEqual({ x: 0, y: 0, w: 1000, h: 1000 });
  });

  it('worldToSource 双向线性映射', () => {
    const it = item({ crop: rect(100, 50, 500, 250), frame: rect(10, 20, 250, 125) });
    expect(worldToSource(it, 10, 20)).toEqual({ x: 100, y: 50 });
    expect(worldToSource(it, 135, 82.5)).toEqual({ x: 350, y: 175 });
  });

  it('1:1 与自由来回切换，尺寸不衰减（回归）', () => {
    const it = item({ srcW: 1600, srcH: 1100, crop: rect(250, 0, 1100, 1100), frame: rect(0, 0, 518, 518), fit: 'cover' });
    const square: number[] = [];
    const full: number[] = [];
    for (let i = 0; i < 4; i++) {
      cropToAspect(it, 1);
      square.push(it.frame.w);
      resetCrop(it);
      fitCropToFrame(it);
      full.push(it.frame.w);
    }
    // 同一个状态在不同轮次必须完全一致（先前每轮 ×0.69 衰减）
    for (const list of [square, full]) {
      for (let i = 1; i < list.length; i++) expect(list[i]).toBeCloseTo(list[0], 6);
    }
    expect(it.crop).toEqual({ x: 0, y: 0, w: 1600, h: 1100 });
    expect(it.frame.w / it.frame.h).toBeCloseTo(1600 / 1100, 5);
  });
});

describe('exportPlan', () => {
  it('按内容包围盒与倍率算尺寸', () => {
    const doc = docWith('grid', 4);
    doc.grid = { cols: 2, aspect: 1 };
    applyLayout(doc);
    const b = computeExportBounds(doc);
    expect(rectEquals(b, { x: 0, y: 0, w: 1000, h: 1000 }, 0.01)).toBe(true);
    expect(exportSize(doc, 1)).toEqual({ width: 1000, height: 1000 });
    expect(exportSize(doc, 2)).toEqual({ width: 2000, height: 2000 });
    const r = itemExportRect(doc.items[3], b, 2);
    expect(rectEquals(r, { x: 1000, y: 1000, w: 1000, h: 1000 }, 0.01)).toBe(true);
  });

  it('负坐标与阴影会扩边', () => {
    const doc = docWith('free', 1, { autoHeight: true });
    doc.items = [
      item({
        frame: rect(-50, -20, 100, 100),
        style: { ...DEFAULT_STYLE, shadow: true, shadowBlur: 10, shadowX: 4, shadowY: 6 },
      }),
    ];
    const b = computeExportBounds(doc);
    // shadowExtent = ceil(10*2 + max(4,6)) = 26
    expect(b.x).toBe(-76);
    expect(b.y).toBe(-46);
    expect(b.expanded).toBeGreaterThan(0);
  });
});

describe('防遮挡 push', () => {
  it('separation 沿穿透更浅的轴推开', () => {
    const a = rect(0, 0, 100, 100);
    expect(separation(a, rect(90, 10, 100, 100))).toEqual({ dx: 10, dy: 0 });
    expect(separation(a, rect(10, 90, 100, 100))).toEqual({ dx: 0, dy: 10 });
    expect(separation(a, rect(100, 0, 100, 100))).toBeNull();
    expect(separation(a, rect(0, 100, 100, 100))).toBeNull();
  });

  it('gap 留白：刚好贴边不算重叠，差 2px 才推', () => {
    const a = rect(0, 0, 100, 100);
    expect(separation(a, rect(112, 0, 100, 100), 12)).toBeNull();
    expect(separation(a, rect(110, 0, 100, 100), 12)).toEqual({ dx: 2, dy: 0 });
  });

  it('不可动的一侧保持不动，另一侧被推到位', () => {
    const { frames, moved } = resolveOverlaps([
      { id: 'a', r: rect(0, 0, 100, 100), movable: false },
      { id: 'b', r: rect(20, 20, 100, 100), movable: true },
    ]);
    expect(moved.has('b')).toBe(true);
    expect(moved.has('a')).toBe(false);
    expect(frames.get('a')).toEqual({ x: 0, y: 0, w: 100, h: 100 });
    expect(frames.get('b')).toEqual({ x: 20, y: 100, w: 100, h: 100 });
  });

  it('连锁推开第三个图层', () => {
    const { frames } = resolveOverlaps([
      { id: 'a', r: rect(0, 0, 100, 100), movable: false },
      { id: 'b', r: rect(60, 0, 100, 100), movable: true },
      { id: 'c', r: rect(140, 0, 100, 100), movable: true },
    ]);
    const b = frames.get('b')!;
    const c = frames.get('c')!;
    expect(b.x).toBe(100);
    expect(c.x).toBe(200);
  });

  it('全部不可动时保留原样（交给上层决定）', () => {
    const { frames, moved } = resolveOverlaps([
      { id: 'a', r: rect(0, 0, 100, 100), movable: false },
      { id: 'b', r: rect(10, 10, 100, 100), movable: false },
    ]);
    expect(moved.size).toBe(0);
    expect(frames.get('b')).toEqual({ x: 10, y: 10, w: 100, h: 100 });
  });

  it('推开方向取离对方最近的一侧，邻居不会被推着走', () => {
    const a = rect(420, 0, 300, 300);
    const b = rect(340, 0, 300, 300); // 中心在 a 左侧 → 往左让开
    expect(separation(a, b)).toEqual({ dx: -220, dy: 0 });

    const pushed = resolveOverlaps(
      [
        { id: 'a', r: a, movable: false },
        { id: 'b', r: b, movable: true },
      ],
      { axis: 'x' },
    );
    // 340 - 220 = 120，b 退到 a 左侧且不再重叠
    expect(pushed.frames.get('b')!.x).toBe(120);
  });

  it('pushApartItems 只位移被压住的图，尺寸与旋转不变', () => {
    const a = item({ frame: rect(0, 0, 200, 200) });
    const b = item({ frame: rect(150, 0, 200, 200) });
    const items = [a, b];
    const n = pushApartItems(items, [a.id]);
    expect(n).toBe(1);
    expect(a.frame).toEqual({ x: 0, y: 0, w: 200, h: 200 });
    expect(b.frame.x).toBe(200);
    expect(b.frame.w).toBe(200);
    expect(b.frame.h).toBe(200);
    expect(countOverlaps(items)).toBe(0);
  });

  it('锁定的图层不被推动，隐藏的图层不参与碰撞', () => {
    const a = item({ frame: rect(0, 0, 200, 200) });
    const b = item({ frame: rect(50, 50, 200, 200), locked: true });
    const c = item({ frame: rect(60, 60, 200, 200), hidden: true });
    pushApartItems([a, b, c], [a.id]);
    expect(b.frame).toEqual({ x: 50, y: 50, w: 200, h: 200 });
    expect(countOverlaps([a, b, c])).toBe(1);
  });

  it('旋转后的包围盒也参与碰撞', () => {
    const a = item({ frame: rect(0, 400, 100, 300), rotation: 90 });
    const b = item({ frame: rect(0, 450, 100, 100) });
    // a 旋转 90° 后包围盒为 300×100，覆盖 x∈[-100,200], y∈[500,600]
    expect(countOverlaps([a, b])).toBe(1);
    pushApartItems([a, b], [a.id]);
    expect(countOverlaps([a, b])).toBe(0);
    expect(a.rotation).toBe(90);
    expect(b.frame.w).toBe(100);
  });
});

describe('防遮挡抖动回归', () => {
  it('斜向拖动时主导轴保持，不逐帧翻跳', () => {
    expect(dominantAxis(10, 1, 'x')).toBe('x');
    expect(dominantAxis(1, 10, 'x')).toBe('y');
    // 45° 附近：保持上一次的轴
    expect(dominantAxis(10, 10, 'x')).toBe('x');
    expect(dominantAxis(10, 10, 'y')).toBe('y');
    expect(dominantAxis(-10, 9, 'y')).toBe('y');
    // 明显超过 1.2 倍才切换
    expect(dominantAxis(12, 10, 'y')).toBe('y');
    expect(dominantAxis(13, 10, 'y')).toBe('x');
  });

  it('推进结果与画布尺寸无关（吸附漂移的根因）', () => {
    const build = (width: number) => {
      const doc = createDoc();
      doc.canvas.width = width;
      const a = item({ id: 'a', frame: rect(100, 100, 300, 300) });
      const b = item({ id: 'b', frame: rect(420, 100, 300, 300) });
      const c = item({ id: 'c', frame: rect(100, 420, 300, 300) });
      doc.items = [a, b, c];
      pushApartItems(doc.items, ['a'], { axis: 'x' });
      return doc.items.map((i) => [i.id, Math.round(i.frame.x), Math.round(i.frame.y)]);
    };
    expect(build(600)).toEqual(build(4000));
  });

  it('同一输入重复推进是不动点，不会来回挪', () => {
    const a = item({ id: 'a', frame: rect(100, 100, 300, 300) });
    const b = item({ id: 'b', frame: rect(300, 100, 300, 300) });
    const c = item({ id: 'c', frame: rect(300, 300, 300, 300) });
    const items = [a, b, c];
    pushApartItems(items, ['a'], { axis: 'x' });
    const once = items.map((i) => [Math.round(i.frame.x), Math.round(i.frame.y)]);
    for (let i = 0; i < 5; i++) pushApartItems(items, ['a'], { axis: 'x' });
    const settled = items.map((i) => [Math.round(i.frame.x), Math.round(i.frame.y)]);
    expect(settled).toEqual(once);
    expect(countOverlaps(items)).toBe(0);
  });

  it('向左拖动时左侧邻居往左让开，不会被推到拖动图前方', () => {
    // 复现：可动的邻居排在拖动图之前（a=邻居, b=拖动中），旧代码会把邻居推到右侧并越推越远
    const dragged = item({ id: 'd', frame: rect(502, 1048, 534, 534) });
    const left = item({ id: 'l', frame: rect(0, 546, 534, 534) });
    const items = [left, dragged];

    pushApartItems(items, [dragged.id], { axis: 'x' });
    expect(Math.round(left.frame.x)).toBe(-32);
    expect(left.frame.y).toBe(546);
    expect(Math.round(dragged.frame.x)).toBe(502);
    expect(countOverlaps(items)).toBe(0);

    // 再推一次位置不变：邻居不会随拖动图一起滑走
    pushApartItems(items, [dragged.id], { axis: 'x' });
    expect(Math.round(left.frame.x)).toBe(-32);
    expect(countOverlaps(items)).toBe(0);
  });

  it('夹心场景：两边都可动时选不会撞上第三张的那一侧，不会来回弹', () => {
    // 拖动图在下，中间那张被夹在它和上面那张之间：往下推会立刻撞回拖动图，形成死循环
    const items = [
      item({ id: 'top', frame: rect(546, 0, 534, 534) }),
      item({ id: 'mid', frame: rect(546, 382, 534, 534) }),
      item({ id: 'drag', frame: rect(360, 916, 534, 534) }),
    ];
    pushApartItems(items, ['drag'], { axis: 'x' });
    expect(countOverlaps(items)).toBe(0);

    // 反复推进不再产生新的位移
    const once = items.map((i) => [Math.round(i.frame.x), Math.round(i.frame.y)]);
    pushApartItems(items, ['drag'], { axis: 'x' });
    expect(items.map((i) => [Math.round(i.frame.x), Math.round(i.frame.y)])).toEqual(once);
    expect(countOverlaps(items)).toBe(0);
  });

  it('向右拖动时右侧邻居往右让开，链式推开后全部不重叠', () => {
    const dragged = item({ id: 'd', frame: rect(250, 100, 300, 300) });
    const mid = item({ id: 'm', frame: rect(500, 100, 300, 300) });
    const far = item({ id: 'f', frame: rect(800, 100, 300, 300) });
    const items = [dragged, mid, far];

    pushApartItems(items, [dragged.id], { axis: 'x' });
    expect(Math.round(mid.frame.x)).toBe(550);
    expect(Math.round(far.frame.x)).toBe(850);
    expect(Math.round(dragged.frame.x)).toBe(250);
    expect(countOverlaps(items)).toBe(0);
  });
});

describe('被推开的图不越过画布左上边缘', () => {
  it('邻居贴住左上角让不开时，改为把拖动方顶回来（邻居不动）', () => {
    const dragged = item({ id: 'd', frame: rect(0, 100, 300, 300) });
    const left = item({ id: 'l', frame: rect(0, 0, 300, 300) });
    const items = [dragged, left];

    pushApartItems(items, [dragged.id], { minX: 0, minY: 0 });

    for (const it of items) {
      expect(it.frame.x).toBeGreaterThanOrEqual(0);
      expect(it.frame.y).toBeGreaterThanOrEqual(0);
    }
    expect(countOverlaps(items)).toBe(0);
    // 邻居不再被推成负坐标，也不再「穿过」拖动图跑到右边
    expect(Math.round(left.frame.x)).toBe(0);
    expect(Math.round(left.frame.y)).toBe(0);
    // 让不动的是邻居，所以被顶回来的是拖动方自己
    expect(Math.round(dragged.frame.y)).toBe(300);
  });

  it('上方邻居同样不被推出画布', () => {
    const dragged = item({ id: 'd', frame: rect(100, 0, 300, 300) });
    const above = item({ id: 'a', frame: rect(0, 0, 300, 300) });
    const items = [dragged, above];

    pushApartItems(items, [dragged.id], { minX: 0, minY: 0 });

    for (const it of items) {
      expect(it.frame.x).toBeGreaterThanOrEqual(0);
      expect(it.frame.y).toBeGreaterThanOrEqual(0);
    }
    expect(countOverlaps(items)).toBe(0);
    expect(Math.round(above.frame.x)).toBe(0);
    expect(Math.round(above.frame.y)).toBe(0);
  });

  it('不给 minX/minY 时保持旧行为（可以推到负坐标）', () => {
    const dragged = item({ id: 'd', frame: rect(250, 100, 300, 300) });
    const left = item({ id: 'l', frame: rect(0, 100, 300, 300) });
    const items = [dragged, left];
    pushApartItems(items, [dragged.id], { axis: 'x' });
    expect(Math.round(left.frame.x)).toBe(-50);
  });
});

describe('推开之后不留遮挡（回归）', () => {
  it('推着一张图压到第三张时，第三张也会被让开', () => {
    const drag = item({ id: 'd', frame: rect(0, 0, 100, 100) });
    const mid = item({ id: 'm', frame: rect(60, 0, 100, 100) });
    const far = item({ id: 'f', frame: rect(140, 0, 100, 100) });
    const items = [drag, mid, far];

    pushApartItems(items, [drag.id]);
    expect(countOverlaps(items)).toBe(0);
    // 拖动中的那张原地不动，其余依次让开
    expect(Math.round(drag.frame.x)).toBe(0);
    expect(Math.round(mid.frame.x)).toBe(100);
    expect(Math.round(far.frame.x)).toBe(200);
  });

  it('三张挤在左上角、拖动方压进去，不会留下任何遮挡也不会越界', () => {
    const drag = item({ id: 'd', frame: rect(0, 0, 120, 120) });
    const a = item({ id: 'a', frame: rect(0, 0, 120, 120) });
    const b = item({ id: 'b', frame: rect(120, 0, 120, 120) });
    const c = item({ id: 'c', frame: rect(0, 120, 120, 120) });
    const items = [drag, a, b, c];

    pushApartItems(items, [drag.id], { minX: 0, minY: 0 });
    expect(countOverlaps(items)).toBe(0);
    for (const it of items) {
      expect(it.frame.x).toBeGreaterThanOrEqual(0);
      expect(it.frame.y).toBeGreaterThanOrEqual(0);
    }
  });

  it('间距变大后四张密排的图全部重新让开，且不小于新间距', () => {
    const items = [
      item({ id: 'a', frame: rect(0, 0, 100, 100) }),
      item({ id: 'b', frame: rect(100, 0, 100, 100) }),
      item({ id: 'c', frame: rect(0, 100, 100, 100) }),
      item({ id: 'd', frame: rect(100, 100, 100, 100) }),
    ];
    expect(countOverlaps(items)).toBe(0);

    pushApartItems(items, [], { gap: 20 });
    // 用同一个 gap 再判一次：任何一对都不能挨得比 20 更近
    expect(countOverlaps(items, 20)).toBe(0);
  });

  it('间距变化时贴住外边距的图也不会被推成负坐标', () => {
    const items = [
      item({ id: 'a', frame: rect(10, 10, 100, 100) }),
      item({ id: 'b', frame: rect(110, 10, 100, 100) }),
      item({ id: 'c', frame: rect(10, 110, 100, 100) }),
    ];
    pushApartItems(items, [], { gap: 30, minX: 0, minY: 0 });
    expect(countOverlaps(items, 30)).toBe(0);
    for (const it of items) {
      expect(it.frame.x).toBeGreaterThanOrEqual(0);
      expect(it.frame.y).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('间距与外边距', () => {
  it('给 gap 后两张图之间至少留出这么大的空隙', () => {
    const a = item({ id: 'a', frame: rect(0, 0, 100, 100) });
    const b = item({ id: 'b', frame: rect(100, 0, 100, 100) });
    const items = [a, b];
    expect(countOverlaps(items)).toBe(0);

    pushApartItems(items, [], { gap: 24 });
    const left = Math.min(a.frame.x, b.frame.x);
    const right = Math.max(a.frame.x, b.frame.x);
    // 两张 100 宽的图并排，留出 24 的缝 → 左边缘相距至少 124
    expect(right - left).toBeGreaterThanOrEqual(124 - 0.5);
  });

  it('gap 为 0 时两张贴边的图不会被拆开', () => {
    const a = item({ id: 'a', frame: rect(0, 0, 100, 100) });
    const b = item({ id: 'b', frame: rect(100, 0, 100, 100) });
    const items = [a, b];
    pushApartItems(items, [], { gap: 0 });
    expect(Math.round(a.frame.x)).toBe(0);
    expect(Math.round(b.frame.x)).toBe(100);
  });

  it('外边距限制住被推开的图（不会贴到画布边缘以内）', () => {
    const dragged = item({ id: 'd', frame: rect(40, 40, 100, 100) });
    const other = item({ id: 'o', frame: rect(40, 40, 100, 100) });
    const items = [dragged, other];
    pushApartItems(items, [dragged.id], { gap: 12, minX: 40, minY: 40 });
    for (const it of items) {
      expect(it.frame.x).toBeGreaterThanOrEqual(40 - 0.5);
      expect(it.frame.y).toBeGreaterThanOrEqual(40 - 0.5);
    }
  });
});

describe('自动排列不越界', () => {
  /** 所有可见图层都落在画布内 */
  const expectInside = (doc: Doc) => {
    const res = computeLayout(doc);
    for (const f of res.frames.values()) {
      expect(f.x).toBeGreaterThanOrEqual(-0.001);
      expect(f.y).toBeGreaterThanOrEqual(-0.001);
      expect(f.x + f.w).toBeLessThanOrEqual(res.width + 0.001);
      expect(f.y + f.h).toBeLessThanOrEqual(res.height + 0.001);
    }
    return res;
  };

  it('网格：固定高度时装不下就整体等比缩进画布', () => {
    const doc = docWith('grid', 9, { width: 1000, height: 600, autoHeight: false, gap: 10, padding: 10 });
    doc.grid.cols = 2;
    const res = expectInside(doc);
    const f = res.frames.get(doc.items[0].id)!;
    expect(f.w).toBeCloseTo(f.h, 3); // 单元比例没有走形
    expect(f.x).toBeCloseTo(10, 3); // 仍贴住 padding
  });

  it('横拼：固定高度不足时等比缩小', () => {
    const doc = docWith('hstrip', 4, { width: 1000, height: 200, autoHeight: false, padding: 0 });
    const res = expectInside(doc);
    expect(res.frames.get(doc.items[0].id)!.h).toBeLessThanOrEqual(200);
  });

  it('竖拼：总高超出固定画布时等比缩小', () => {
    const doc = docWith('vstrip', 6, { width: 600, height: 600, autoHeight: false, padding: 0, gap: 8 });
    const res = expectInside(doc);
    expect(res.frames.get(doc.items[5].id)!.y).toBeLessThanOrEqual(600);
  });

  it('瀑布流：总高超出固定画布时等比缩小', () => {
    const doc = docWith('masonry', 8, { width: 800, height: 400, autoHeight: false, padding: 6, gap: 6 });
    doc.masonry.cols = 3;
    expectInside(doc);
  });

  it('完整显示时网格行高跟着图走：铺满列宽、同比例下间距为 0', () => {
    const doc = docWith('grid', 2, { width: 800, height: 800, autoHeight: true, gap: 0, padding: 0 });
    doc.grid.cols = 2;
    doc.grid.aspect = 1;
    doc.items.forEach((it) => {
      it.srcW = 1272;
      it.srcH = 2800;
      it.fit = 'contain';
    });
    applyLayout(doc);
    const [a, b] = doc.items.map((i) => i.frame);
    // 两张同比例竖图：各自铺满 400 的列宽，横向不留白，彼此贴住
    expect(Math.round(a.w)).toBe(400);
    expect(Math.round(b.x)).toBe(400);
    expect(a.w * (2800 / 1272)).toBeCloseTo(a.h, 0);
    // 整行按最高者对齐，没有纵向错位
    expect(a.y).toBe(b.y);
    expect(countOverlaps(doc.items)).toBe(0);
  });

  it('四种自动排列都不产生遮挡：混合比例 + 间距 + padding', () => {
    const modes: LayoutMode[] = ['grid', 'hstrip', 'vstrip', 'masonry'];
    for (const mode of modes) {
      const doc = docWith(mode, 7, { width: 900, height: 900, autoHeight: true, gap: 8, padding: 12 });
      doc.items.forEach((it, i) => {
        it.srcW = 600 + i * 120;
        it.srcH = 600;
      });
      doc.grid.cols = 3;
      doc.masonry.cols = 3;
      applyLayout(doc);
      expect(countOverlaps(doc.items), mode).toBe(0);
      expectInside(doc);
      // 再排一次结果不变：布局是幂等的，不会越排越歪
      const before = doc.items.map((it) => [it.frame.x, it.frame.y, it.frame.w, it.frame.h]);
      applyLayout(doc);
      expect(doc.items.map((it) => [it.frame.x, it.frame.y, it.frame.w, it.frame.h]), mode).toEqual(before);
    }
  });

  it('固定高度缩进画布后也不重叠', () => {
    const doc = docWith('grid', 8, { width: 800, height: 500, autoHeight: false, gap: 10, padding: 10 });
    doc.grid.cols = 2;
    applyLayout(doc);
    expect(countOverlaps(doc.items)).toBe(0);
    expectInside(doc);
  });

  it('高度自适应时不缩放，画布自己长高', () => {
    const doc = docWith('grid', 9, { width: 1000, height: 600, autoHeight: true, gap: 0 });
    doc.grid.cols = 2;
    const res = expectInside(doc);
    expect(res.height).toBeGreaterThan(600);
  });

});

describe('squircle 圆角', () => {
  it('半径为 0 时退化为直角矩形', () => {
    expect(squirclePath(100, 50, 0)).toBe('M0 0 H100 V50 H0 Z');
  });

  it('圆角不会超出矩形边界，且首尾闭合', () => {
    const d = squirclePath(300, 200, 40);
    const nums = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
    const xs = nums.filter((_, i) => i % 2 === 0);
    const ys = nums.filter((_, i) => i % 2 === 1);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(-0.01);
    expect(Math.max(...xs)).toBeLessThanOrEqual(300.01);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(-0.01);
    expect(Math.max(...ys)).toBeLessThanOrEqual(200.01);
    expect(d.startsWith('M')).toBe(true);
    expect(d.trim().endsWith('Z')).toBe(true);
  });

  it('半径被夹到短边的一半', () => {
    expect(clampRadius(100, 60, 999)).toBe(30);
    expect(clampRadius(100, 60, -5)).toBe(0);
  });

  it('超椭圆的角比同半径圆弧更“鼓”（中点在弧外侧）', () => {
    // 取左上角 45° 点：圆弧到圆心距离恒为 r，超椭圆在该点更靠外
    const d = squirclePath(200, 200, 50);
    const nums = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < nums.length; i += 2) pts.push([nums[i], nums[i + 1]]);
    // 左上角圆心 (50,50)：找最接近 45° 的采样点
    const near = pts.reduce((best, p) => {
      const ang = Math.atan2(50 - p[1], 50 - p[0]);
      return Math.abs(ang - Math.PI / 4) < Math.abs(best.ang - Math.PI / 4) ? { p, ang } : best;
    }, { p: pts[0], ang: Math.PI });
    const dist = Math.hypot(near.p[0] - 50, near.p[1] - 50);
    expect(dist).toBeGreaterThan(50 * 1.02);
  });
});

describe('自由模式的整理顺序与旋转边界', () => {
  const mk = (id: string, x: number, y: number, w = 100, h = 100) =>
    ({ id, frame: { x, y, w, h }, hidden: false }) as never;

  it('整理按阅读顺序（先分行，行内从左到右），不是数组顺序', () => {
    const items = [mk('c', 300, 400), mk('b', 100, 10), mk('a', 10, 10), mk('d', 900, 10)];
    expect(visualOrder(items).map((i: { id: string }) => i.id)).toEqual(['a', 'b', 'd', 'c']);
  });

  it('竖直方向错开不到半行高仍算同一行', () => {
    const items = [mk('b', 200, 20), mk('a', 10, 0, 100, 100)];
    expect(visualOrder(items).map((i: { id: string }) => i.id)).toEqual(['a', 'b']);
  });

  it('旋转后的外接框参与画布宽度自适应', () => {
    const doc = {
      mode: 'free',
      canvas: { width: 200, height: 200, autoWidth: true, autoHeight: true, minWidth: 1, minHeight: 1, padding: 0, gap: 0 },
      grid: { cols: 2, aspect: 1 },
      masonry: { cols: 2 },
      padding: 0,
      gap: 0,
      items: [
        { id: 'x', frame: { x: 0, y: 0, w: 100, h: 100 }, rotation: 45, crop: { x: 0, y: 0, w: 100, h: 100 }, srcW: 100, srcH: 100, hidden: false, style: {} },
      ],
    } as never;
    const res = computeLayout(doc);
    // 45° 时外接框约 141.4 宽，从 -20.7 开始 → 右边界 ≈ 120.7
    expect(res.width).toBeGreaterThanOrEqual(120);
  });
});

describe('裁剪时的吸附', () => {
  const ctx = {
    others: [{ x: 400, y: 0, w: 100, h: 100 }],
    canvas: { x: 0, y: 0, w: 800, h: 600 },
    threshold: 8,
    thirds: false,
    spacing: false,
  };

  it('右边缘吸附到相邻图片的左边缘', () => {
    const r = snapResizeDelta({ x: 100, y: 100, w: 200, h: 200 }, { right: true }, 95, 0, ctx);
    expect(r.dx).toBe(100);
    expect(r.guidesX).toEqual([400]);
  });

  it('左边缘吸附时对边保持不动', () => {
    const start = { x: 100, y: 100, w: 200, h: 200 };
    const r = snapResizeDelta(start, { left: true }, -95, 0, ctx);
    // 左边缘 100-95=5 落在画布左边 0 的阈值内 → 吸到 0，右边缘 300 不动
    expect(r.dx).toBe(-100);
    expect(r.guidesX).toEqual([0]);
  });

  it('下边缘吸附到画布底边', () => {
    const r = snapResizeDelta({ x: 100, y: 100, w: 200, h: 200 }, { bottom: true }, 0, 297, ctx);
    expect(r.dy).toBe(300);
    expect(r.guidesY).toEqual([600]);
  });

  it('阈值外不吸附', () => {
    const r = snapResizeDelta({ x: 100, y: 100, w: 200, h: 200 }, { right: true }, 20, 0, ctx);
    expect(r.dx).toBe(20);
    expect(r.guidesX).toEqual([]);
  });
});
