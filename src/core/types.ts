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
  /** 宽度自适应时的最小画布宽度 */
  minWidth: number;
  /** 高度自适应时的最小画布高度 */
  minHeight: number;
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

export function createDoc(): Doc {
  return {
    version: 1,
    name: '未命名拼图',
    canvas: {
      width: 1080,
      autoWidth: true,
      autoHeight: true,
      minWidth: 1080,
      minHeight: 600,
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
