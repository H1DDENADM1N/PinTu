import { describe, expect, it } from 'vitest';
import {
  duplicateItems,
  setAvoidOverlap,
  setCanvas,
  setFrame,
} from './commands';
import { Store } from './store';
import { rect } from '../core/geometry';
import { applyLayout, computeLayout, repairTinyCanvas } from '../core/layout';
import { countOverlaps } from '../core/push';
import {
  DEFAULT_STYLE,
  allowsFreeTransform,
  createDoc,
  type ImageItem,
  type LayoutMode,
} from '../core/types';

const AUTO_MODES: LayoutMode[] = ['grid', 'hstrip', 'vstrip', 'masonry'];

function item(id: string): ImageItem {
  return {
    id,
    name: `${id}.jpg`,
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
  };
}

function autoDoc(mode: LayoutMode): Store {
  const doc = createDoc();
  doc.mode = mode;
  doc.items = [item('a'), item('b'), item('c'), item('d')];
  applyLayout(doc);
  return new Store(doc);
}

describe('画布最小宽高同步', () => {
  it('自适应尺寸变化时最小宽高一起变，内容缩回时跟着缩小', () => {
    const store = autoDoc('free');
    const a = store.doc.items[0];
    store.doc.canvas.padding = 0;
    store.doc.canvas.gap = 0;
    store.doc.items = [a];
    applyLayout(store.doc);
    expect(store.doc.canvas.width).toBe(400);
    expect(store.doc.canvas.minWidth).toBe(400);
    expect(store.doc.canvas.height).toBe(400);
    expect(store.doc.canvas.minHeight).toBe(400);

    // 内容撑大画布：最小宽高同步为实际尺寸
    a.frame = rect(0, 0, 1500, 1300);
    applyLayout(store.doc);
    expect(store.doc.canvas.width).toBe(1500);
    expect(store.doc.canvas.minWidth).toBe(1500);
    expect(store.doc.canvas.height).toBe(1300);
    expect(store.doc.canvas.minHeight).toBe(1300);

    // 内容缩回：最小宽高跟着回落，不被默认 1080×600 卡住
    a.frame = rect(0, 0, 300, 200);
    applyLayout(store.doc);
    expect(store.doc.canvas.width).toBe(300);
    expect(store.doc.canvas.minWidth).toBe(300);
    expect(store.doc.canvas.height).toBe(200);
    expect(store.doc.canvas.minHeight).toBe(200);
  });

  it('网格/瀑布流移动图片后最小宽度可低于 1080；横拼移动后最小高度可低于 600', () => {
    for (const mode of ['grid', 'masonry'] as const) {
      const store = autoDoc(mode);
      expect(store.doc.canvas.width).toBeGreaterThanOrEqual(1080);
      store.apply((doc) => {
        doc.items.forEach((it, i) => {
          it.frame = rect(0, i * 10, 100, 100);
        });
      });
      expect(store.doc.canvas.width, mode).toBe(100);
      expect(store.doc.canvas.minWidth, mode).toBe(100);
      expect(store.doc.canvas.minWidth, mode).toBeLessThan(1080);
    }
    const hs = autoDoc('hstrip');
    expect(hs.doc.canvas.height).toBeLessThan(600);
    hs.apply((doc) => {
      doc.items.forEach((it, i) => {
        it.frame = rect(i * 10, 0, 100, 50);
      });
    });
    expect(hs.doc.canvas.height).toBe(50);
    expect(hs.doc.canvas.minHeight).toBe(50);
    expect(hs.doc.canvas.minHeight).toBeLessThan(600);
  });

  it('手动调整最小宽高可低于 200，并作为新的下限基线', () => {
    const store = autoDoc('free');
    store.doc.canvas.padding = 0;
    store.doc.canvas.gap = 0;
    store.doc.items = [item('a')];
    store.doc.items[0].frame = rect(0, 0, 80, 70);
    applyLayout(store.doc);

    setCanvas(store, { minWidth: 100, minHeight: 80 });
    expect(store.doc.canvas.width).toBe(100);
    expect(store.doc.canvas.minWidth).toBe(100);
    expect(store.doc.canvas.height).toBe(80);
    expect(store.doc.canvas.minHeight).toBe(80);
    expect(store.doc.canvas.minWidthFloor).toBe(100);
    expect(store.doc.canvas.minHeightFloor).toBe(80);

    // 内容撑大时最小宽高跟着同步
    store.doc.items[0].frame = rect(0, 0, 320, 280);
    applyLayout(store.doc);
    expect(store.doc.canvas.width).toBe(320);
    expect(store.doc.canvas.minWidth).toBe(320);
    expect(store.doc.canvas.height).toBe(280);
    expect(store.doc.canvas.minHeight).toBe(280);

    // 内容缩小时回落到手动设定的 100×80
    store.doc.items[0].frame = rect(0, 0, 20, 20);
    applyLayout(store.doc);
    expect(store.doc.canvas.width).toBe(100);
    expect(store.doc.canvas.minWidth).toBe(100);
    expect(store.doc.canvas.height).toBe(80);
    expect(store.doc.canvas.minHeight).toBe(80);
  });

  it('网格/瀑布流最小宽度与横拼最小高度都能调到 200 以下', () => {
    for (const mode of ['grid', 'masonry'] as const) {
      const store = autoDoc(mode);
      setCanvas(store, { minWidth: 120 });
      expect(store.doc.canvas.minWidth, mode).toBe(120);
      expect(store.doc.canvas.width, mode).toBe(120);
    }
    const hs = autoDoc('hstrip');
    setCanvas(hs, { minWidth: 400 });
    setCanvas(hs, { minHeight: 100 });
    expect(hs.doc.canvas.minHeight).toBe(100);
    expect(hs.doc.canvas.height).toBe(100);
    expect(hs.doc.canvas.width).toBe(400);
  });

});
describe('画布最小宽高下限保护', () => {
  it.each(AUTO_MODES)('%s：过小的最小宽高被修复，不再塌成个位数', (mode) => {
    const doc = createDoc();
    doc.mode = mode;
    doc.items = [item('a'), item('b'), item('c'), item('d')];
    applyLayout(doc);
    // 模拟旧版本/异常状态：最小宽高与画布尺寸都被压成个位数
    doc.canvas.minWidth = 1;
    doc.canvas.minHeight = 1;
    doc.canvas.minWidthFloor = 1;
    doc.canvas.minHeightFloor = 1;
    doc.canvas.width = 1;
    doc.canvas.height = 1;
    doc.items.forEach((it) => (it.frame = rect(0, 0, 1, 1)));
    expect(repairTinyCanvas(doc)).toBe(true);
    expect(doc.canvas.width).toBeGreaterThanOrEqual(16);
    expect(doc.canvas.height).toBeGreaterThanOrEqual(16);
    expect(doc.canvas.minWidth).toBeGreaterThanOrEqual(16);
    expect(doc.canvas.minHeight).toBeGreaterThanOrEqual(16);
    expect(doc.canvas.minWidthFloor).toBeGreaterThanOrEqual(16);
    expect(doc.canvas.minHeightFloor).toBeGreaterThanOrEqual(16);
    for (const it of doc.items) {
      expect(it.frame.w).toBeGreaterThan(1);
      expect(it.frame.h).toBeGreaterThan(1);
    }
    expect(countOverlaps(doc.items)).toBe(0);
  });
});

describe('防止遮挡开关 · 各排列模式下都生效', () => {
  it('自由模式始终可自由摆放；自动排列只在关闭防遮挡后可自由摆放', () => {
    expect(allowsFreeTransform({ mode: 'free', avoidOverlap: true })).toBe(true);
    expect(allowsFreeTransform({ mode: 'free', avoidOverlap: false })).toBe(true);
    for (const mode of AUTO_MODES) {
      expect(allowsFreeTransform({ mode, avoidOverlap: true })).toBe(false);
      expect(allowsFreeTransform({ mode, avoidOverlap: false })).toBe(true);
    }
  });

  it.each(AUTO_MODES)('%s：关闭开关后允许叠放，重新打开恢复无遮挡排版', (mode) => {
    const store = autoDoc(mode);
    const before = store.doc.items.map((i) => ({ ...i.frame }));

    setAvoidOverlap(store, false);
    expect(store.doc.avoidOverlap).toBe(false);
    expect(allowsFreeTransform(store.doc)).toBe(true);
    // 关闭本身不重排，现有位置保持
    expect(store.doc.items.map((i) => i.frame)).toEqual(before);

    // 把 a 移到 b 的位置：不被推开，允许完全重叠
    const b = store.doc.items.find((i) => i.id === 'b')!;
    setFrame(store, ['a'], { x: b.frame.x, y: b.frame.y });
    const a = store.doc.items.find((i) => i.id === 'a')!;
    expect(a.frame.x).toBe(b.frame.x);
    expect(a.frame.y).toBe(b.frame.y);
    expect(countOverlaps(store.doc.items)).toBe(1);

    // 重新打开：自动排列回到排版结果，不再有重叠
    setAvoidOverlap(store, true);
    expect(store.doc.avoidOverlap).toBe(true);
    expect(allowsFreeTransform(store.doc)).toBe(false);
    expect(countOverlaps(store.doc.items)).toBe(0);
    const layout = computeLayout(store.doc);
    for (const it of store.doc.items) {
      expect(it.frame).toEqual(layout.frames.get(it.id));
    }
  });

  it.each(AUTO_MODES)('%s：开着开关时同样的移动会被推开', (mode) => {
    const store = autoDoc(mode);
    const b = store.doc.items.find((i) => i.id === 'b')!;
    setFrame(store, ['a'], { x: b.frame.x, y: b.frame.y });
    expect(countOverlaps(store.doc.items, 12)).toBe(0);
  });

  it.each(AUTO_MODES)('%s：复制图层时开着开关自动排开，关掉后允许叠放', (mode) => {
    const store = autoDoc(mode);
    duplicateItems(store, ['a']);
    expect(store.doc.items).toHaveLength(5);
    expect(countOverlaps(store.doc.items)).toBe(0);

    const off = autoDoc(mode);
    const src = off.doc.items.find((i) => i.id === 'a')!;
    setAvoidOverlap(off, false);
    duplicateItems(off, ['a']);
    expect(off.doc.items).toHaveLength(5);
    const copy = off.doc.items.find((i) => !['a', 'b', 'c', 'd'].includes(i.id))!;
    expect(copy.frame.x).toBe(src.frame.x + 24);
    expect(copy.frame.y).toBe(src.frame.y + 24);
    expect(countOverlaps(off.doc.items)).toBeGreaterThan(0);
  });
});
