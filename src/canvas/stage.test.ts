// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

// leafer-ui 需要真实画布；这里只验证 Stage 的交互与尺寸/参考线逻辑，用轻量 DOM 节点替身
vi.mock('leafer-ui', () => {
  class Node {
    children: Node[] = [];
    parent: Node | null = null;
    constructor(cfg: Record<string, unknown> = {}) {
      Object.assign(this, cfg);
    }
    add(...c: Node[]): void {
      for (const k of c) {
        this.children.push(k);
        k.parent = this;
      }
    }
    remove(): void {
      if (this.parent) this.parent.children = this.parent.children.filter((x) => x !== this);
    }
    removeAll(): void {
      this.children = [];
    }
    on(): void {}
  }
  class Leafer extends Node {
    view: unknown;
    constructor(cfg: Record<string, unknown>) {
      super(cfg);
      this.view = cfg.view;
    }
    resize(): void {}
  }
  return { Box: Node, Group: Node, Image: Node, Leafer, Line: Node, Path: Node, Rect: Node };
});

import { Stage } from './stage';
import { Store } from '../app/store';
import { applyLayout } from '../core/layout';
import { rect } from '../core/geometry';
import { DEFAULT_STYLE, createDoc, type ImageItem, type LayoutMode } from '../core/types';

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

function pointer(type: string, x: number, y: number): Event {
  const e = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, button: 0 });
  Object.defineProperty(e, 'pointerId', { value: 1 });
  return e;
}

function setup(
  mode: LayoutMode,
  opts: { padding?: number; gap?: number; items?: number; cols?: number } = {},
) {
  const doc = createDoc();
  doc.mode = mode;
  doc.canvas.padding = opts.padding ?? 0;
  doc.canvas.gap = opts.gap ?? 16;
  if (opts.cols !== undefined) {
    doc.grid.cols = opts.cols;
    doc.masonry.cols = opts.cols;
  }
  const n = opts.items ?? 4;
  doc.items = Array.from({ length: n }, (_, i) => item(String.fromCharCode(97 + i)));
  applyLayout(doc);
  doc.selected = [doc.items[0].id];
  doc.avoidOverlap = false;
  const store = new Store(doc);
  const host = document.createElement('div');
  document.body.append(host);
  const stage = new Stage(host, store);
  const view = (stage as unknown as { view: { x: number; y: number; scale: number } }).view;
  const toClient = (wx: number, wy: number) => ({ x: wx * view.scale + view.x, y: wy * view.scale + view.y });
  const guides = (): Array<Record<string, unknown>> =>
    (stage as unknown as { guidesUI: { children: Array<Record<string, unknown>> } }).guidesUI.children;
  const paper = (): { width: number; height: number } =>
    (stage as unknown as { paper: { width: number; height: number } }).paper;
  return { store, host, stage, toClient, guides, paper };
}

describe('Stage · 自动排列关闭防止遮挡后的自由拖动', () => {
  it('拖出画布右/下边界时画布与纸面同步自适应变宽变高', () => {
    const { store, host, toClient, paper } = setup('grid');
    const a = store.doc.items[0];
    const beforeW = store.doc.canvas.width;
    const start = toClient(a.frame.x + a.frame.w / 2, a.frame.y + a.frame.h / 2);
    const target = toClient(a.frame.x + 1500, a.frame.y + 1000);
    host.dispatchEvent(pointer('pointerdown', start.x, start.y));
    host.dispatchEvent(pointer('pointermove', target.x, target.y));

    expect(store.doc.items[0].frame.x).toBeGreaterThan(beforeW);
    expect(store.doc.canvas.width).toBeGreaterThan(beforeW);
    expect(store.doc.canvas.height).toBeGreaterThan(600);
    expect(store.doc.canvas.minWidth).toBe(store.doc.canvas.width);
    expect(store.doc.canvas.minHeight).toBe(store.doc.canvas.height);
    expect(paper().width).toBe(store.doc.canvas.width);
    expect(paper().height).toBe(store.doc.canvas.height);
    host.dispatchEvent(pointer('pointerup', target.x, target.y));

    // 拖回原位：画布宽高与最小宽高一起回缩
    const moved = store.doc.items[0];
    const from = toClient(moved.frame.x + moved.frame.w / 2, moved.frame.y + moved.frame.h / 2);
    const back = toClient(moved.frame.w / 2, moved.frame.h / 2);
    host.dispatchEvent(pointer('pointerdown', from.x, from.y));
    host.dispatchEvent(pointer('pointermove', back.x, back.y));
    expect(store.doc.canvas.width).toBe(beforeW);
    expect(store.doc.canvas.minWidth).toBe(beforeW);
    expect(store.doc.canvas.height).toBe(1080);
    expect(store.doc.canvas.minHeight).toBe(1080);
    expect(paper().width).toBe(beforeW);
    expect(paper().height).toBe(1080);
    host.dispatchEvent(pointer('pointerup', back.x, back.y));
  });

  it.each(['grid', 'hstrip', 'vstrip', 'masonry'] as const)('%s：拖到外边距附近吸附到 padding 线并画参考线', (mode) => {
    const pad = 40;
    const { store, host, toClient, guides } = setup(mode, { padding: pad, cols: 4 });
    const a = store.doc.items[0];
    const start = toClient(a.frame.x + a.frame.w / 2, a.frame.y + a.frame.h / 2);
    // 相对左下外边距偏移 5px，应被吸附回 padding 线
    const target = toClient(a.frame.x + a.frame.w / 2 + 5, a.frame.y + a.frame.h / 2 + 5);
    host.dispatchEvent(pointer('pointerdown', start.x, start.y));
    host.dispatchEvent(pointer('pointermove', target.x, target.y));

    expect(store.doc.items[0].frame.x).toBeCloseTo(pad, 3);
    expect(store.doc.items[0].frame.y).toBeCloseTo(pad, 3);
    const lines = guides();
    expect(lines.length).toBe(2);
    expect(lines.some((l) => Array.isArray(l.points) && l.points[0] === pad)).toBe(true);
    expect(lines.some((l) => Array.isArray(l.points) && l.points[1] === pad)).toBe(true);
    host.dispatchEvent(pointer('pointerup', target.x, target.y));
  });

  it('拖到与邻居相距正好 gap 时吸附并画出间距标记', () => {
    const gap = 20;
    const { store, host, toClient, guides } = setup('grid', { gap, items: 3 });
    const [a, b] = store.doc.items;
    const start = toClient(a.frame.x + a.frame.w / 2, a.frame.y + a.frame.h / 2);
    // 放到 b 右侧 gap 处，再偏 5px；同排另一个邻居不在 y 重叠范围内，只能靠 gap 吸附
    const wantX = b.frame.x + b.frame.w + gap + 5;
    const target = toClient(wantX + a.frame.w / 2, a.frame.y + a.frame.h / 2);
    host.dispatchEvent(pointer('pointerdown', start.x, start.y));
    host.dispatchEvent(pointer('pointermove', target.x, target.y));

    expect(store.doc.items[0].frame.x).toBeCloseTo(b.frame.x + b.frame.w + gap, 3);
    const marks = guides().filter((l) => l.stroke === '#ff8fab');
    expect(marks.length).toBe(1);
    expect(marks[0].points).toEqual([b.frame.x + b.frame.w, b.frame.h / 2, b.frame.x + b.frame.w + gap, b.frame.h / 2]);
    host.dispatchEvent(pointer('pointerup', target.x, target.y));
  });
});
