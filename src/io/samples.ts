/**
 * 示例图片：全部在本地用 2D canvas 画出来（不发任何网络请求），
 * 让空态可以一键体验布局/裁剪/导出。
 */

const PAL = {
  ink: '#171614',
  paper: '#f2ece0',
  sand: '#e3d6bd',
  clay: '#e2724a',
  clayDeep: '#b8542f',
  ochre: '#c9a15a',
  moss: '#6d7f5f',
};

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function fill(ctx: CanvasRenderingContext2D, w: number, h: number, color: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
}

function stairs(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  fill(ctx, w, h, PAL.paper);
  const n = 7;
  const stepW = w / (n + 2);
  const stepH = h / (n + 2);
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = i % 2 === 0 ? PAL.clay : PAL.clayDeep;
    const rows = n - i;
    for (let j = 0; j < rows; j++) {
      ctx.fillRect(stepW * (i + 1), stepH * (j + 1), stepW * 1.02, stepH * 1.02);
    }
  }
}

function rings(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  fill(ctx, w, h, PAL.ink);
  const cx = w / 2;
  const cy = h / 2;
  const max = Math.hypot(w, h) / 2;
  const colors = [PAL.clay, PAL.ink, PAL.ochre, PAL.ink, PAL.sand, PAL.ink, PAL.moss];
  for (let i = colors.length - 1; i >= 0; i--) {
    ctx.beginPath();
    ctx.arc(cx, cy, (max * (i + 1)) / colors.length, 0, Math.PI * 2);
    ctx.fillStyle = colors[i];
    ctx.fill();
  }
}

function stripes(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  fill(ctx, w, h, PAL.sand);
  const band = w / 9;
  ctx.save();
  ctx.translate(-h, 0);
  ctx.rotate(-0.42);
  for (let i = 0; i < 22; i++) {
    ctx.fillStyle = i % 3 === 0 ? PAL.clay : i % 3 === 1 ? PAL.clayDeep : PAL.ochre;
    ctx.fillRect(i * band, 0, band * 0.55, h * 3);
  }
  ctx.restore();
}

function dots(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  fill(ctx, w, h, PAL.paper);
  const rnd = makeRng(7);
  const cols = 9;
  const rows = Math.max(6, Math.round((cols * h) / w));
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      const t = (c + r) / (cols + rows);
      const rad = (Math.min(w / cols, h / rows) / 2) * (0.22 + 0.62 * (1 - t));
      ctx.beginPath();
      ctx.arc(
        (c + 0.5) * (w / cols),
        (r + 0.5) * (h / rows),
        rad * (0.75 + rnd() * 0.5),
        0,
        Math.PI * 2,
      );
      ctx.fillStyle = r % 3 === 0 ? PAL.clay : c % 2 === 0 ? PAL.ink : PAL.moss;
      ctx.fill();
    }
  }
}

function mountains(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  fill(ctx, w, h, PAL.ochre);
  const layers = [
    { color: PAL.sand, base: 0.72, amp: 0.2 },
    { color: PAL.moss, base: 0.86, amp: 0.14 },
    { color: PAL.clayDeep, base: 1.02, amp: 0.1 },
    { color: PAL.ink, base: 1.16, amp: 0.08 },
  ];
  for (const l of layers) {
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, h * l.base);
    const peaks = 4;
    for (let i = 0; i <= peaks; i++) {
      const x = (w * i) / peaks;
      const y = h * (l.base - (i % 2 === 0 ? l.amp : l.amp * 0.25));
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = l.color;
    ctx.fill();
  }
}

function arches(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  fill(ctx, w, h, PAL.clay);
  const n = 4;
  for (let i = 0; i < n; i++) {
    const pad = (i + 1) * (Math.min(w, h) / (n * 3));
    ctx.beginPath();
    ctx.moveTo(pad, h);
    ctx.lineTo(pad, pad);
    ctx.arc(w / 2, pad, w / 2 - pad, Math.PI, 0);
    ctx.lineTo(w - pad, h);
    ctx.closePath();
    ctx.fillStyle = i % 2 === 0 ? PAL.paper : PAL.ink;
    ctx.fill();
  }
}

interface SampleSpec {
  size: [number, number];
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
}

const SPECS: SampleSpec[] = [
  { size: [1600, 1100], draw: stairs },
  { size: [1200, 1600], draw: rings },
  { size: [1400, 1000], draw: stripes },
  { size: [1200, 1200], draw: dots },
  { size: [1500, 1000], draw: mountains },
  { size: [1200, 1500], draw: arches },
];

function drawToCanvas(spec: SampleSpec, index: number): HTMLCanvasElement {
  const [w, h] = spec.size;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D 画布');
  spec.draw(ctx, w, h);
  // 角标，便于确认顺序与裁剪方向
  ctx.font = `600 ${Math.round(w / 16)}px ui-sans-serif, system-ui, sans-serif`;
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillText(String(index + 1), w * 0.045, h * 0.93);
  return canvas;
}

export function sampleCanvas(index: number): HTMLCanvasElement {
  const spec = SPECS[index % SPECS.length];
  return drawToCanvas(spec, index % SPECS.length);
}

/** 生成示例文件（PNG），可直接走导入流程。 */
export async function sampleFiles(): Promise<File[]> {
  const files: File[] = [];
  for (let i = 0; i < SPECS.length; i++) {
    const canvas = drawToCanvas(SPECS[i], i);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png'),
    );
    if (blob) files.push(new File([blob], `示例-${String(i + 1).padStart(2, '0')}.png`, { type: 'image/png' }));
  }
  return files;
}
