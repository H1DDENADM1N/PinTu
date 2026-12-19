/** 核心数据类型：全部为纯 JSON，可直接序列化进工程文件。 */

export type LayoutMode = 'free' | 'grid' | 'hstrip' | 'vstrip' | 'masonry';
export type FitMode = 'cover' | 'contain';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface ItemStyle {
  /** 圆角（屏幕/世界像素，导出按倍率放大） */
  radius: number;
  strokeWidth: number;
  strokeColor: string;
  shadow: boolean;
  shadowBlur: number;
  shadowColor: string;
  shadowX: number;
  shadowY: number;
  opacity: number;
  /** 水平镜像 / 垂直翻转（绕自身中心） */
  flipX?: boolean;
  flipY?: boolean;
}

export interface ImageItem {
  id: string;
  name: string;
  /** blob: 或 data: URL */
  url: string;
  /** 原图像素尺寸 */
  srcW: number;
  srcH: number;
  /** 原图像素坐标系下的取样窗口 */
  crop: Rect;
  /** 画布世界坐标下的显示框（未旋转） */
  frame: Rect;
  /** 角度（度），仅自由模式生效 */
  rotation: number;
  fit: FitMode;
  style: ItemStyle;
  locked: boolean;
  hidden: boolean;
}

export interface CanvasConfig {
  /** 画布宽度（autoWidth 时为最小宽度） */
  width: number;
  /** 宽度跟随内容：内容超出时向右扩展 */
  autoWidth: boolean;
  autoHeight: boolean;
  /** 宽度自适应时的最小画布宽度（随实际画布尺寸同步，面板显示的就是它） */
  minWidth: number;
  /** 宽度自适应时的下限基线（用户手动设定的最小宽度；内容撑大画布不会改它，回缩时用它兜底） */
  minWidthFloor?: number;
  /** 高度自适应时的最小画布高度（随实际画布尺寸同步，面板显示的就是它） */
  minHeight: number;
  /** 高度自适应时的下限基线（用户手动设定的最小高度；内容撑大画布不会改它，回缩时用它兜底） */
  minHeightFloor?: number;
  height: number;
  /** null 表示透明 */
  background: string | null;
  padding: number;
  gap: number;
}

export interface Doc {
  version: 1;
  name: string;
  canvas: CanvasConfig;
  mode: LayoutMode;
  /** 防止图层互相遮挡：拖动/缩放/旋转时自动推开其他图 */
  avoidOverlap: boolean;
  grid: { cols: number; aspect: number };
  masonry: { cols: number };
  items: ImageItem[];
  selected: string[];
}

export const DEFAULT_STYLE: ItemStyle = {
  radius: 0,
  strokeWidth: 0,
  strokeColor: '#ffffff',
  shadow: false,
  shadowBlur: 18,
  shadowColor: 'rgba(0,0,0,0.45)',
  shadowX: 0,
  shadowY: 6,
  opacity: 1,
  flipX: false,
  flipY: false,
};

let seq = 0;
export function uid(prefix = 'img'): string {
  seq += 1;
  return `${prefix}_${Date.now().toString(36)}_${seq.toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

/** 画布/单元格的最小安全尺寸：避免排到个位数像素甚至负数 */
export const MIN_CANVAS_SIZE = 16;
export const MIN_FRAME_SIZE = 16;
/** 新建文档默认的最小画布宽/高 */
export const DEFAULT_MIN_WIDTH = 1080;
export const DEFAULT_MIN_HEIGHT = 600;

export function createDoc(): Doc {
  return {
    version: 1,
    name: '未命名拼图',
    canvas: {
      width: 1080,
      autoWidth: true,
      autoHeight: true,
      minWidth: DEFAULT_MIN_WIDTH,
      minHeight: DEFAULT_MIN_HEIGHT,
      // 自适应下限基线默认只到最小安全尺寸：移动图片/内容收缩时画布可以跌破默认的 1080×600
      minWidthFloor: MIN_CANVAS_SIZE,
      minHeightFloor: MIN_CANVAS_SIZE,
      height: 1080,
      background: null,
      padding: 0,
      gap: 12,
    },
    mode: 'grid',
    avoidOverlap: true,
    grid: { cols: 2, aspect: 1 },
    masonry: { cols: 3 },
    items: [],
    selected: [],
  };
}

export function modeLabel(m: LayoutMode): string {
  switch (m) {
    case 'grid':
      return '网格';
    case 'hstrip':
      return '横拼';
    case 'vstrip':
      return '纵拼';
    case 'masonry':
      return '瀑布流';
    case 'free':
      return '自由';
  }
}

export function isLayoutMode(m: LayoutMode): boolean {
  return m !== 'free';
}

/**
 * 是否允许自由摆放（拖动移动、缩放、旋转）。
 * 自由模式始终允许；自动排列模式下只在关闭「防止遮挡」后允许——此时拖图不再换序，
 * 而是像自由模式一样跟着指针走、可以互相叠放；重新打开开关会回到排版结果。
 */
export function allowsFreeTransform(doc: Pick<Doc, 'mode' | 'avoidOverlap'>): boolean {
  return doc.mode === 'free' || doc.avoidOverlap === false;
}
