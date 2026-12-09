import { computeExportBounds } from '../core/exportPlan';
import type { Doc } from '../core/types';
import {
  canvasToBlob,
  copyCanvasToClipboard,
  renderDoc,
  saveBlob,
  suggestedName,
  type ExportFormat,
  type ExportOptions,
} from '../io/export';
import { button, fmtBytes, h, hint, openModal, row, section, segmented, slider, toast } from './kit';

type BgChoice = 'canvas' | 'white' | 'transparent';

/** 预览与预估共用的中间渲染上限：太小估不准，太慢拖滑条会卡 */
const PROBE_MAX = 1040;
/** 预览显示宽度上限 */
const PREVIEW_WIDTH = 520;


export function openExportDialog(doc: Doc): void {
  const modal = openModal({
    title: '导出图片',
    subtitle: '按原始像素重新渲染，可放心放大倍率输出高清图',
    width: 660,
  });

  const state = {
    format: 'png' as ExportFormat,
    scale: 1,
    quality: 0.92,
    bg: 'canvas' as BgChoice,
    name: '',
    busy: false,
  };

  const bounds = computeExportBounds(doc);
  state.name = suggestedName(doc, state.format, Math.round(bounds.w), Math.round(bounds.h));

  /* 预览 */
  const previewBox = h('div', { class: 'preview' });
  const previewCanvasHost = h('div', { class: 'preview__canvas' });
  const previewMeta = h('div', { class: 'preview__meta' });
  previewBox.append(previewCanvasHost, previewMeta);

  const nameInput = h('input', { class: 'text-input', value: state.name, spellcheck: 'false' });
  nameInput.addEventListener('input', () => {
    state.name = nameInput.value.trim();
  });

  const sizeLine = h('p', { class: 'hint hint--tight' });
  const estimate = h('span', { class: 'preview__estimate', text: '—' });

  const formatSeg = segmented(
    [
      { value: 'png', label: 'PNG' },
      { value: 'jpeg', label: 'JPG' },
      { value: 'webp', label: 'WebP' },
    ],
    state.format,
    (v) => {
      state.format = v as ExportFormat;
      state.name = swapExt(state.name, v);
      nameInput.value = state.name;
      qualityRow.style.display = v === 'png' ? 'none' : '';
      requestEstimate();
    },
  );

  const scaleSeg = segmented(
    [
      { value: '1', label: '1×' },
      { value: '2', label: '2×' },
      { value: '3', label: '3×' },
      { value: '4', label: '4×' },
    ],
    '1',
    (v) => {
      state.scale = Number(v);
      requestEstimate();
    },
  );

  const customScale = h('input', {
    class: 'numbox__input',
    type: 'number',
    min: '0.1',
    max: '6',
    step: '0.1',
    value: '1',
    title: '自定义倍率',
  });
  customScale.addEventListener('change', () => {
    const v = Math.max(0.1, Math.min(6, Number(customScale.value) || 1));
    state.scale = v;
    scaleSeg.setValue('' as never);
    requestEstimate();
  });

  const quality = slider({
    label: '质量',
    min: 0.4,
    max: 1,
    step: 0.01,
    value: state.quality,
    format: (v) => `${Math.round(v * 100)}%`,
    // 拖动过程中就要跟着变，不能等松手（change）才算
    onInput: (v) => {
      state.quality = v;
      requestEstimate();
    },
    onCommit: (v) => {
      state.quality = v;
      requestEstimate();
    },
  });
  const qualityRow = h('div', { class: 'field' }, quality);
  // PNG 无损，质量对它没有意义（开着滑条会让人以为「拖了没反应」）
  qualityRow.style.display = state.format === 'png' ? 'none' : '';

  const bgSeg = segmented(
    [
      { value: 'canvas', label: '按画布' },
      { value: 'white', label: '白底' },
      { value: 'transparent', label: '透明' },
    ],
    state.bg,
    (v) => {
      state.bg = v as BgChoice;
      requestRender();
    },
  );

  modal.body.append(
    previewBox,
    section(
      '格式',
      formatSeg,
      qualityRow,
    ),
    section('尺寸', row(
      h('div', { class: 'field field--grow' }, scaleSeg),
      h('div', { class: 'field field--narrow' },
        h('label', { class: 'numbox' }, customScale, h('span', { class: 'numbox__suffix', text: '×' })),
      ),
    ), sizeLine, hint('倍率按画布逻辑尺寸等比放大；超过浏览器上限会自动拒绝并提示。')),
    section('背景', bgSeg),
    section('文件名', nameInput),
  );
  modal.body.append(h('div', { class: 'preview__estimate-row' }, h('span', { class: 'hint', text: '预计文件大小' }), estimate));

  modal.footer.append(button('取消', { variant: 'ghost', onClick: () => modal.close() }));

  const copyBtn = button('复制到剪贴板', {
    icon: 'copy',
    onClick: async () => {
      await doExport('copy');
    },
  });
  const exportBtn = button('导出', { icon: 'download', variant: 'primary', onClick: async () => {
    await doExport('file');
  } });
  modal.footer.append(copyBtn, exportBtn);

  /** 每次状态变更自增，用来丢弃过期结果 */
  let token = 0;
  let renderTimer = 0;
  let encodeTimer = 0;
  /** 上一次渲染出的中间图：格式/质量/倍率变了只需要重编码，不必重画 */
  let probe: { canvas: HTMLCanvasElement; scale: number } | null = null;
  let pixelsDirty = true;

  /** 背景变了才需要真正重画像素 */
  function requestRender(): void {
    pixelsDirty = true;
    updateSizeLine();
    window.clearTimeout(renderTimer);
    renderTimer = window.setTimeout(() => {
      void renderPreview();
    }, 140);
  }

  /** 只动格式 / 质量 / 倍率：像素没变，复用中间图重编码，拖动滑条也能实时跟手 */
  function requestEstimate(): void {
    updateSizeLine();
    if (pixelsDirty || !probe) {
      requestRender();
      return;
    }
    const my = ++token;
    window.clearTimeout(encodeTimer);
    encodeTimer = window.setTimeout(() => {
      void encodeEstimate(my);
    }, 40);
  }

  function options(): ExportOptions {
    return { format: state.format, scale: state.scale, quality: state.quality };
  }

  function bgOverride(): string | null {
    if (state.bg === 'transparent') return null;
    if (state.bg === 'white') return '#ffffff';
    return doc.canvas.background;
  }

  /** 输出像素只跟倍率有关，同步刷新，不必等渲染 */
  function updateSizeLine(): void {
    const w = Math.round(bounds.w * state.scale);
    const hh = Math.round(bounds.h * state.scale);
    sizeLine.textContent = `输出像素 ${w} × ${hh}（画布 ${Math.round(bounds.w)} × ${Math.round(bounds.h)}）`;
  }

  /** 中间图按当前格式/质量编码，再按像素数折算到目标倍率 */
  function estimateText(size: number, probeScale: number): string {
    return `≈ ${fmtBytes(Math.round(size * (state.scale / probeScale) ** 2))}`;
  }

  async function encodeEstimate(my: number): Promise<void> {
    const p = probe;
    if (!p || my !== token) return;
    try {
      const blob = await canvasToBlob(p.canvas, state.format, state.quality);
      if (my !== token) return;
      estimate.textContent = estimateText(blob.size, p.scale);
    } catch {
      if (my !== token) return;
      estimate.textContent = '—';
    }
  }

  async function renderPreview(): Promise<void> {
    const my = ++token;
    try {
      // 中间图按固定上限渲染：既够看清构图，编码一次也不会卡住滑条
      const probeScale = Math.min(1, PROBE_MAX / Math.max(bounds.w, bounds.h, 1));
      const rendered = await renderDoc(doc, { ...options(), scale: probeScale }, bgOverride());
      if (my !== token) return;
      pixelsDirty = false;

      const fitScale = Math.min(1, PREVIEW_WIDTH / Math.max(1, rendered.width));
      const host = h('canvas', { class: 'preview__bitmap' });
      host.width = Math.max(1, Math.round(rendered.width * fitScale));
      host.height = Math.max(1, Math.round(rendered.height * fitScale));
      const ctx = host.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(rendered.canvas, 0, 0, host.width, host.height);
      }
      previewCanvasHost.replaceChildren(host);
      previewMeta.textContent = `预览按 ${Math.round(fitScale * 100)}% 缩放，仅示意构图`;
      updateSizeLine();

      const blob = await canvasToBlob(rendered.canvas, state.format, state.quality);
      if (my !== token) return;
      probe = { canvas: rendered.canvas, scale: probeScale };
      estimate.textContent = estimateText(blob.size, probeScale);
    } catch (err) {
      if (my !== token) return;
      sizeLine.textContent = (err as Error).message;
      estimate.textContent = '—';
    }
  }

  async function doExport(mode: 'file' | 'copy'): Promise<void> {
    if (state.busy) return;
    state.busy = true;
    exportBtn.disabled = true;
    copyBtn.disabled = true;
    try {
      const { canvas } = await renderDoc(doc, options(), bgOverride());
      if (mode === 'copy') {
        // 剪贴板只认 PNG，JPG/WebP 的 mime 会被浏览器拒绝（Type not supported for write）
        await copyCanvasToClipboard(canvas);
        toast(state.format === 'png' ? '已复制 PNG 到剪贴板' : '已复制到剪贴板（剪贴板仅支持 PNG）', 'ok', 3000);
        return;
      }
      const blob = await canvasToBlob(canvas, state.format, state.quality);
      const filename = state.name || suggestedName(doc, state.format, canvas.width, canvas.height);
      const result = await saveBlob(blob, filename.endsWith(`.${ext(state.format)}`) ? filename : `${filename}.${ext(state.format)}`);
      toast(result === 'saved' ? `已保存 ${filename}` : `已开始下载 ${filename}`, 'ok', 3200);
      modal.close();
    } catch (err) {
      const e = err as Error;
      if (e.name === 'AbortError') return;
      toast(e.message || '导出失败', 'error', 4000);
    } finally {
      state.busy = false;
      exportBtn.disabled = false;
      copyBtn.disabled = false;
    }
  }

  updateSizeLine();
  void renderPreview();
}

function ext(format: ExportFormat): string {
  return format === 'jpeg' ? 'jpg' : format;
}

function swapExt(name: string, format: ExportFormat): string {
  const base = name.replace(/\.[^.]+$/, '');
  return `${base}.${ext(format)}`;
}
