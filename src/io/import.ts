import { DEFAULT_STYLE, uid, type ImageItem } from '../core/types';
import { loadImage } from './imageCache';
import { putAsset } from './project';

const ACCEPT = /^image\/(png|jpeg|jpg|webp|gif|bmp|avif|svg\+xml)$/i;

export interface ImportFailure {
  name: string;
  reason: string;
}

export interface ImportResult {
  items: ImageItem[];
  failures: ImportFailure[];
  skipped: number;
}

function ext(name: string): string {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
}

export async function fileToItem(file: File): Promise<ImageItem> {
  const url = URL.createObjectURL(file);
  const img = await loadImage(url);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH) throw new Error('无法读取尺寸');
  return {
    id: uid(),
    name: file.name.replace(/\.[^.]+$/, '') || '图片',
    url,
    srcW,
    srcH,
    crop: { x: 0, y: 0, w: srcW, h: srcH },
    frame: { x: 0, y: 0, w: srcW, h: srcH },
    rotation: 0,
    fit: 'contain',
    style: { ...DEFAULT_STYLE },
    locked: false,
    hidden: false,
  };
}

export async function importFiles(files: File[]): Promise<ImportResult> {
  const items: ImageItem[] = [];
  const failures: ImportFailure[] = [];
  let skipped = 0;
  const queue = files.slice();
  const workers = Math.min(4, queue.length);
  await Promise.all(
    Array.from({ length: workers }, async () => {
      for (;;) {
        const file = queue.shift();
        if (!file) return;
        if (!ACCEPT.test(file.type) && !/^(png|jpe?g|webp|gif|bmp|avif)$/.test(ext(file.name))) {
          if (file.name) failures.push({ name: file.name, reason: '不是支持的图片格式' });
          else skipped += 1;
          continue;
        }
        try {
          const item = await fileToItem(file);
          items.push(item);
          // 原图存进 assets，刷新后可恢复
          if (file.size) await putAsset(item.id, file);
        } catch (err) {
          failures.push({
            name: file.name || '剪贴板图片',
            reason: (err as Error).message === '图片解码失败' ? '解码失败（可能已损坏）' : (err as Error).message,
          });
        }
      }
    }),
  );
  return { items, failures, skipped };
}

/** 从拖放事件里取文件（含文件夹递归，最多 3 层） */
export async function filesFromDataTransfer(dt: DataTransfer): Promise<File[]> {
  const out: File[] = [];
  const entries: FileSystemEntry[] = [];
  for (let i = 0; i < dt.items.length; i++) {
    const item = dt.items[i];
    const entry = item.webkitGetAsEntry?.();
    if (entry) entries.push(entry);
    else {
      const f = item.getAsFile();
      if (f) out.push(f);
    }
  }

  const walk = async (entry: FileSystemEntry, depth: number): Promise<void> => {
    if (depth > 3) return;
    if (entry.isFile) {
      const file = await new Promise<File | null>((resolve) => {
        (entry as FileSystemFileEntry).file(
          (f) => resolve(f),
          () => resolve(null),
        );
      });
      if (file) out.push(file);
      return;
    }
    if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      const readBatch = () =>
        new Promise<FileSystemEntry[]>((resolve) => reader.readEntries(resolve, () => resolve([])));
      for (;;) {
        const batch = await readBatch();
        if (!batch.length) break;
        for (const child of batch) await walk(child, depth + 1);
      }
    }
  };

  for (const e of entries) await walk(e, 0);
  return out;
}

export async function importFromUrl(url: string): Promise<ImageItem> {
  const res = await fetch(url, { mode: 'cors' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  if (!blob.type.startsWith('image/')) throw new Error('目标不是图片');
  const name = decodeURIComponent(url.split('/').pop() || '网络图片').split('?')[0];
  const item = await fileToItem(new File([blob], name || '网络图片', { type: blob.type }));
  await putAsset(item.id, blob);
  return item;
}
