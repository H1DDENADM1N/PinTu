const cache = new Map<string, Promise<HTMLImageElement>>();

/** 复用解码结果：编辑态与导出态都从这里取图，避免重复解码。 */
export function loadImage(url: string): Promise<HTMLImageElement> {
  let p = cache.get(url);
  if (p) return p;
  p = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => {
      cache.delete(url);
      reject(new Error('图片解码失败'));
    };
    img.src = url;
  });
  cache.set(url, p);
  return p;
}

/** 预热一张图（导入时调用，避免导出时才发现坏图） */
export async function warm(url: string): Promise<{ w: number; h: number }> {
  const img = await loadImage(url);
  return { w: img.naturalWidth, h: img.naturalHeight };
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(new Error('读取失败'));
    fr.readAsDataURL(blob);
  });
}

export async function urlToDataUrl(url: string): Promise<string> {
  if (url.startsWith('data:')) return url;
  const res = await fetch(url);
  const blob = await res.blob();
  return blobToDataUrl(blob);
}

export function revoke(url: string): void {
  if (url.startsWith('blob:')) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* noop */
    }
  }
  cache.delete(url);
}
