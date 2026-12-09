import { centerCrop, clamp, rBottom, rCX, rCY, rRight, rect } from './geometry';
import type { ImageItem, Rect } from './types';

export interface CropEdges {
  left?: boolean;
  right?: boolean;
  top?: boolean;
  bottom?: boolean;
}

const MIN_SRC = 12;

/** 拖动画布内图片（在裁剪框里平移取样窗口）。dx/dy 为世界像素。 */
export function panCrop(item: ImageItem, dxWorld: number, dyWorld: number): void {
  const kx = item.crop.w / Math.max(1e-6, item.frame.w);
  const ky = item.crop.h / Math.max(1e-6, item.frame.h);
  const nx = clamp(item.crop.x - dxWorld * kx, 0, item.srcW - item.crop.w);
  const ny = clamp(item.crop.y - dyWorld * ky, 0, item.srcH - item.crop.h);
  item.crop = { ...item.crop, x: nx, y: ny };
}

/**
 * 拖动裁剪框边角：改变 crop 尺寸，同时以同一"每源像素对应多少世界像素"的比例
 * 调整 frame（保持内容不缩放、非被拖动边固定），因此永远不会出现拉伸。
 */
export function resizeCrop(
  item: ImageItem,
  edges: CropEdges,
  dxWorld: number,
  dyWorld: number,
  lockRatio: boolean,
): void {
  const oldCrop = item.crop;
  const oldFrame = item.frame;
  const kx = oldFrame.w / Math.max(1e-6, oldCrop.w);
  const ky = oldFrame.h / Math.max(1e-6, oldCrop.h);
  const dxSrc = dxWorld / kx;
  const dySrc = dyWorld / ky;

  // 对边固定：以旧裁剪框的"未拖动"边界作为锚点
  const anchorRight = oldCrop.x + oldCrop.w;
  const anchorBottom = oldCrop.y + oldCrop.h;

  let w = oldCrop.w + (edges.left ? -dxSrc : edges.right ? dxSrc : 0);
  let h = oldCrop.h + (edges.top ? -dySrc : edges.bottom ? dySrc : 0);

  if (lockRatio) {
    const target = oldCrop.w / Math.max(1e-6, oldCrop.h);
    const hasX = edges.left || edges.right;
    const hasY = edges.top || edges.bottom;
    if (hasX && hasY) {
      if (Math.abs(w - oldCrop.w) >= Math.abs(h - oldCrop.h)) h = w / target;
      else w = h * target;
    } else if (hasX) {
      h = w / target;
    } else if (hasY) {
      w = h * target;
    }
  }

  w = clamp(w, MIN_SRC, item.srcW);
  h = clamp(h, MIN_SRC, item.srcH);

  let x = edges.left ? anchorRight - w : oldCrop.x;
  let y = edges.top ? anchorBottom - h : oldCrop.y;
  x = clamp(x, 0, item.srcW - w);
  y = clamp(y, 0, item.srcH - h);

  const newCrop: Rect = rect(x, y, w, h);
  item.crop = newCrop;

  // 以旧 frame 的缩放比例重建 frame，被拖动的对边保持不动
  const nw = newCrop.w * kx;
  const nh = newCrop.h * ky;
  let fx = oldFrame.x;
  let fy = oldFrame.y;
  if (edges.left) fx = oldFrame.x + (oldFrame.w - nw);
  if (edges.top) fy = oldFrame.y + (oldFrame.h - nh);
  item.frame = rect(fx, fy, nw, nh);
}

/** 恢复整图（frame 按原比例重新贴合，中心不变）。 */
export function resetCrop(item: ImageItem): void {
  // 保密度：每 1 原图像素所占的画布尺寸不变，所以「全图取样」后尺寸自动回到该密度下的原图大小
  const k = density(item);
  const cx = rCX(item.frame);
  const cy = rCY(item.frame);
  item.crop = rect(0, 0, item.srcW, item.srcH);
  const w = item.srcW * k;
  const h = item.srcH * k;
  item.frame = rect(cx - w / 2, cy - h / 2, w, h);
}

/** 当前「画布像素 / 原图像素」的密度（等比，取横向） */
export function density(item: ImageItem): number {
  const k = item.frame.w / Math.max(1e-6, item.crop.w);
  return Number.isFinite(k) && k > 0 ? k : 1;
}

/** 按目标比例居中裁剪（最大化取样面积）。 */
export function cropToAspect(item: ImageItem, aspect: number): void {
  const oldCrop = item.crop;
  const oldFrame = item.frame;
  // 单一位图密度：换比例只换取样窗口，像素密度不变，所以反复切换不会越来越小
  const k = density(item);
  // 在"当前可见范围"内做最大同比例裁剪
  const c = centerCrop(oldCrop.w, oldCrop.h, aspect);
  const newCrop = rect(oldCrop.x + c.x, oldCrop.y + c.y, c.w, c.h);
  item.crop = newCrop;
  const cx = rCX(oldFrame);
  const cy = rCY(oldFrame);
  const nw = newCrop.w * k;
  const nh = newCrop.h * k;
  item.frame = rect(cx - nw / 2, cy - nh / 2, nw, nh);
}

/** 把当前 frame 的比例套回 crop（cover 语义），用于布局切换时对齐。 */
export function fitCropToFrame(item: ImageItem): void {
  const aspect = item.frame.w / Math.max(1e-6, item.frame.h);
  item.crop = centerCrop(item.srcW, item.srcH, aspect);
}

/** 裁剪框在世界坐标中的四条边（未旋转）。 */
export function cropWorldRect(item: ImageItem): Rect {
  return rect(item.frame.x, item.frame.y, item.frame.w, item.frame.h);
}

/** 世界点 → 原图像素坐标 */
export function worldToSource(item: ImageItem, wx: number, wy: number): { x: number; y: number } {
  const fx = (wx - item.frame.x) / Math.max(1e-6, item.frame.w);
  const fy = (wy - item.frame.y) / Math.max(1e-6, item.frame.h);
  return { x: item.crop.x + fx * item.crop.w, y: item.crop.y + fy * item.crop.h };
}

export const cropRectRight = rRight;
export const cropRectBottom = rBottom;
