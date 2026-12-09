import { computeExportBounds, itemExportRect } from '../core/exportPlan';
import { traceSquircle } from '../core/squircle';
import type { Doc, ImageItem } from '../core/types';
import { loadImage } from './imageCache';

export type ExportFormat = 'png' | 'jpeg' | 'webp';

export interface ExportOptions {
  format: ExportFormat;
  /** 倍率：1 / 2 / 3 或自定义 */
  scale: number;
  /** JPEG/WebP 质量 0..1 */
  quality: number;
}

const MAX_PIXELS = 268_435_456; // 16384 * 16384

function drawItem(
  ctx: CanvasRenderingContext2D,
  item: ImageItem,
  img: HTMLImageElement,
  bounds: { x: number; y: number; w: number; h: number },
  scale: number,
): void {
  const r = itemExportRect(item, bounds, scale);
  const st = item.style;
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  const radius = Math.max(0, st.radius * scale);

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, st.opacity));
  ctx.translate(cx, cy);
  ctx.rotate((item.rotation * Math.PI) / 180);
  if (st.flipX || st.flipY) ctx.scale(st.flipX ? -1 : 1, st.flipY ? -1 : 1);

  // 阴影：先画一层实心轮廓把阴影投出去
  if (st.shadow && st.shadowBlur > 0) {
    ctx.save();
    ctx.shadowColor = st.shadowColor;
    ctx.shadowBlur = st.shadowBlur * scale;
    ctx.shadowOffsetX = st.shadowX * scale;
    ctx.shadowOffsetY = st.shadowY * scale;
    ctx.fillStyle = 'rgba(0,0,0,1)';
    traceSquircle(ctx, -r.w / 2, -r.h / 2, r.w, r.h, radius);
    ctx.fill();
    ctx.restore();
  }

  const sw = Math.max(0, st.strokeWidth * scale);
  // 先铺一层描边色实心轮廓：它自己就是外轮廓，不存在「两条曲线对不上」的问题
  if (sw > 0) {
    traceSquircle(ctx, -r.w / 2, -r.h / 2, r.w, r.h, radius);
    ctx.fillStyle = st.strokeColor;
    ctx.fill();
  }

  ctx.save();
  // 图片裁到内缩轮廓，内缩量就是描边宽度，于是描边色露出来的正好是 sw 宽的一圈
  const inset = sw > 0 ? sw : 0;
  traceSquircle(
    ctx,
    -r.w / 2 + inset,
    -r.h / 2 + inset,
    Math.max(1, r.w - inset * 2),
    Math.max(1, r.h - inset * 2),
    Math.max(0, radius - inset),
  );
  ctx.clip();

  const bleed = 0.6; // 半像素外扩，消除拼接白缝
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    img,
    item.crop.x,
    item.crop.y,
    item.crop.w,
    item.crop.h,
    -r.w / 2 - bleed,
    -r.h / 2 - bleed,
    r.w + bleed * 2,
    r.h + bleed * 2,
  );

  ctx.restore();
  ctx.restore();
}

export interface RenderResult {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
}

/** 导出合成：完全按原图重采样，与编辑态纹理无关。 */
export async function renderDoc(
  doc: Doc,
  opts: ExportOptions,
  backgroundOverride?: string | null,
): Promise<RenderResult> {
  const bounds = computeExportBounds(doc);
  const width = Math.max(1, Math.round(bounds.w * opts.scale));
  const height = Math.max(1, Math.round(bounds.h * opts.scale));
  if (width * height > MAX_PIXELS) {
    throw new Error(`导出尺寸过大：${width}×${height} 像素，请降低倍率`);
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建画布上下文');

  const bg = backgroundOverride !== undefined ? backgroundOverride : doc.canvas.background;
  const transparent = !bg;
  const fill = transparent
    ? opts.format === 'jpeg'
      ? '#ffffff'
      : null
    : bg;

  if (fill) {
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, width, height);
  }

  const visible = doc.items.filter((i) => !i.hidden && i.style.opacity > 0);
  for (const item of visible) {
    let img: HTMLImageElement;
    try {
      img = await loadImage(item.url);
    } catch {
      continue; // 坏图跳过，不阻塞整体导出
    }
    drawItem(ctx, item, img, bounds, opts.scale);
  }

  return { canvas, width, height };
}

export function canvasToBlob(
  canvas: HTMLCanvasElement,
  format: ExportFormat,
  quality: number,
): Promise<Blob> {
  const mime = format === 'png' ? 'image/png' : format === 'jpeg' ? 'image/jpeg' : 'image/webp';
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('编码失败：尺寸可能超出浏览器上限'))),
      mime,
      format === 'png' ? undefined : quality,
    );
  });
}

/** 剪贴板写入：浏览器只接受 image/png，JPG/WebP 会被拒绝（Type not supported for write），
 *  所以统一在写入前把画布重编码成 PNG。 */
export async function copyCanvasToClipboard(canvas: HTMLCanvasElement): Promise<void> {
  const clip = navigator.clipboard as Clipboard | undefined;
  if (typeof ClipboardItem === 'undefined' || typeof clip?.write !== 'function') {
    throw new Error('当前浏览器不支持写入图片剪贴板，请改用「导出」');
  }
  const blob = await canvasToBlob(canvas, 'png', 1);
  try {
    await clip.write([new ClipboardItem({ 'image/png': blob })]);
  } catch (first) {
    // Safari 要求值是 promise，再试一次这种写法
    try {
      await clip.write([new ClipboardItem({ 'image/png': Promise.resolve(blob) })]);
    } catch {
      const msg = (first as Error | undefined)?.message;
      throw new Error(msg ? `复制失败：${msg}` : '复制失败：浏览器拒绝了剪贴板写入');
    }
  }
}

interface SavePickerWindow extends Window {
  showSaveFilePicker?: (opts: {
    suggestedName?: string;
    types?: Array<{ description: string; accept: Record<string, string[]> }>;
  }) => Promise<{
    createWritable: () => Promise<{ write: (data: Blob) => Promise<void>; close: () => Promise<void> }>;
  }>;
}

export function suggestedName(doc: Doc, format: ExportFormat, width: number, height: number): string {
  const stamp = new Date()
    .toISOString()
    .slice(0, 19)
    .replace(/[-:T]/g, '')
    .slice(0, 14);
  const base = (doc.name || 'pintu').replace(/[\\/:*?"<>|\s]+/g, '-');
  return `${base}-${doc.mode}-${width}x${height}-${stamp}.${format === 'jpeg' ? 'jpg' : format}`;
}

/** 优先用文件选择器另存（Chromium），否则退化为下载 */
export async function saveBlob(blob: Blob, filename: string): Promise<'saved' | 'downloaded'> {
  const w = window as SavePickerWindow;
  if (typeof w.showSaveFilePicker === 'function') {
    try {
      const ext = filename.split('.').pop() || 'png';
      const handle = await w.showSaveFilePicker({
        suggestedName: filename,
        types: [
          {
            description: ext.toUpperCase() + ' 图片',
            accept: { [blob.type || `image/${ext}`]: ['.' + ext] },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return 'saved';
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      // 其它失败回落到下载
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return 'downloaded';
}
