import {
  DEFAULT_MIN_HEIGHT,
  DEFAULT_MIN_WIDTH,
  MIN_CANVAS_SIZE,
  isLayoutMode,
  type Doc,
  type ImageItem,
} from '../core/types';
import { repairTinyCanvas } from '../core/layout';
import { urlToDataUrl } from './imageCache';

/** 旧版本把默认 1080×600 写进了下限基线，载入时改成最小安全值，允许自适应继续收缩 */
function migrateLegacyFloors(doc: Doc): void {
  const c = doc.canvas;
  if (c.minWidthFloor === undefined || c.minWidthFloor === DEFAULT_MIN_WIDTH) c.minWidthFloor = MIN_CANVAS_SIZE;
  if (c.minHeightFloor === undefined || c.minHeightFloor === DEFAULT_MIN_HEIGHT) c.minHeightFloor = MIN_CANVAS_SIZE;
  if (typeof c.minWidthFloor !== 'number' || !Number.isFinite(c.minWidthFloor) || c.minWidthFloor < MIN_CANVAS_SIZE) {
    c.minWidthFloor = MIN_CANVAS_SIZE;
  }
  if (
    typeof c.minHeightFloor !== 'number' ||
    !Number.isFinite(c.minHeightFloor) ||
    c.minHeightFloor < MIN_CANVAS_SIZE
  ) {
    c.minHeightFloor = MIN_CANVAS_SIZE;
  }
}

const DB_NAME = 'pintu';
const DB_VERSION = 1;
const KV = 'kv';
const ASSETS = 'assets';
const AUTO_KEY = 'autosave';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(KV)) db.createObjectStore(KV);
      if (!db.objectStoreNames.contains(ASSETS)) db.createObjectStore(ASSETS);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB 打开失败'));
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB 操作失败'));
      }),
  );
}

export async function putAsset(id: string, blob: Blob): Promise<void> {
  await tx(ASSETS, 'readwrite', (s) => s.put(blob, id));
}

export async function getAsset(id: string): Promise<Blob | undefined> {
  return (await tx<Blob | undefined>(ASSETS, 'readonly', (s) => s.get(id) as IDBRequest<Blob | undefined>)) ?? undefined;
}

export async function deleteAsset(id: string): Promise<void> {
  await tx(ASSETS, 'readwrite', (s) => s.delete(id));
}

/** 自动保存：图片本体在 assets 里，doc 里只留 id，避免重复存储 */
export async function saveAuto(doc: Doc): Promise<void> {
  const slim: Doc = {
    ...doc,
    items: doc.items.map((i) => ({ ...i, url: '' })),
    selected: [],
  };
  await tx(KV, 'readwrite', (s) => s.put({ doc: slim, updatedAt: Date.now() }, AUTO_KEY));
}

export interface AutoSnap {
  doc: Doc;
  updatedAt: number;
  missing: number;
}

/** 恢复上次会话：把 assets 里的 Blob 重新挂成 objectURL */
export async function loadAuto(): Promise<AutoSnap | null> {
  const raw = await tx<{ doc: Doc; updatedAt: number } | undefined>(
    KV,
    'readonly',
    (s) => s.get(AUTO_KEY) as IDBRequest<{ doc: Doc; updatedAt: number } | undefined>,
  );
  if (!raw?.doc?.items) return null;
  let missing = 0;
  const items: ImageItem[] = [];
  for (const item of raw.doc.items) {
    const blob = await getAsset(item.id);
    if (!blob) {
      missing += 1;
      continue;
    }
    items.push({ ...item, url: URL.createObjectURL(blob) });
  }
  const doc: Doc = {
    ...raw.doc,
    canvas: {
      ...raw.doc.canvas,
      autoWidth: raw.doc.canvas?.autoWidth ?? true,
      minWidth: raw.doc.canvas?.minWidth ?? 1080,
      minHeight: raw.doc.canvas?.minHeight ?? 600,
      autoHeight: raw.doc.canvas?.autoHeight ?? true,
    },
    items,
    selected: [],
    avoidOverlap: raw.doc.avoidOverlap !== false,
  };
  migrateLegacyFloors(doc);
  repairTinyCanvas(doc);
  return { doc, updatedAt: raw.updatedAt, missing };
}

export async function clearAuto(): Promise<void> {
  await tx(KV, 'readwrite', (s) => s.delete(AUTO_KEY));
}

/** 工程文件：图片内联为 dataURL，文件自包含、可换机器打开 */
export async function docToJSON(doc: Doc): Promise<{ text: string; bytes: number }> {
  const items: ImageItem[] = [];
  for (const item of doc.items) {
    try {
      const url = await urlToDataUrl(item.url);
      items.push({ ...item, url });
    } catch {
      items.push({ ...item, url: '' });
    }
  }
  const out: Doc = { ...doc, items };
  const text = JSON.stringify({ app: 'pintu', exportedAt: new Date().toISOString(), doc: out });
  return { text, bytes: new Blob([text]).size };
}

function isRectish(v: unknown): boolean {
  const r = v as { x?: unknown; y?: unknown; w?: unknown; h?: unknown } | null;
  return !!r && [r.x, r.y, r.w, r.h].every((n) => typeof n === 'number' && Number.isFinite(n));
}

/** 解析工程文件，逐项容错：坏条目丢弃而不是整体失败 */
export async function jsonToDoc(text: string): Promise<{ doc: Doc; dropped: number }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('不是合法的 JSON 文件');
  }
  const root = parsed as { doc?: unknown; app?: string };
  const raw = (root.doc ?? parsed) as Partial<Doc>;
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) {
    throw new Error('文件里没有可识别的图层数据');
  }
  let dropped = 0;
  const items: ImageItem[] = [];
  for (const candidate of raw.items as ImageItem[]) {
    if (!candidate || !isRectish(candidate.frame) || !isRectish(candidate.crop)) {
      dropped += 1;
      continue;
    }
    if (!candidate.url) {
      dropped += 1;
      continue;
    }
    const blobUrl = candidate.url.startsWith('blob:') ? '' : candidate.url;
    items.push({
      ...candidate,
      id: candidate.id || Math.random().toString(36).slice(2, 10),
      url: blobUrl,
      style: { ...(candidate.style ?? {}) },
    } as ImageItem);
  }
  const doc: Doc = {
    version: 1,
    name: typeof raw.name === 'string' && raw.name ? raw.name : '拼图',
    canvas: {
      width: raw.canvas?.width ?? 1200,
      autoWidth: raw.canvas?.autoWidth ?? true,
      minWidth: raw.canvas?.minWidth ?? 1080,
      minWidthFloor:
        typeof raw.canvas?.minWidthFloor === 'number' ? raw.canvas.minWidthFloor : MIN_CANVAS_SIZE,
      minHeight: raw.canvas?.minHeight ?? 600,
      minHeightFloor:
        typeof raw.canvas?.minHeightFloor === 'number' ? raw.canvas.minHeightFloor : MIN_CANVAS_SIZE,
      autoHeight: raw.canvas?.autoHeight ?? true,
      height: raw.canvas?.height ?? 1200,
      background: raw.canvas?.background ?? null,
      padding: raw.canvas?.padding ?? 16,
      gap: raw.canvas?.gap ?? 8,
    },
    mode: raw.mode && isLayoutMode(raw.mode) ? raw.mode : 'free',
    avoidOverlap: typeof raw.avoidOverlap === 'boolean' ? raw.avoidOverlap : true,
    grid: { cols: raw.grid?.cols ?? 3, aspect: raw.grid?.aspect ?? 1 },
    masonry: { cols: raw.masonry?.cols ?? 3 },
    items,
    selected: [],
  };
  // dataURL 只校验一次可解码性，坏图直接丢
  const checked: ImageItem[] = [];
  for (const item of items) {
    try {
      await new Promise<void>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('bad'));
        img.src = item.url;
      });
      checked.push(item);
    } catch {
      dropped += 1;
    }
  }
  doc.items = checked;
  migrateLegacyFloors(doc);
  repairTinyCanvas(doc);
  return { doc, dropped };
}
