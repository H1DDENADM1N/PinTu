import { computeExportBounds } from '../core/exportPlan';
import type { Doc } from '../core/types';
import {
  canvasToBlob,
  renderDoc,
  saveBlob,
  suggestedName,
  type ExportFormat,
  type ExportOptions,
} from '../io/export';
import { button, fmtBytes, h, hint, openModal, row, section, segmented, slider, toast } from './kit';

type BgChoice = 'canvas' | 'white' | 'transparent';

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
      schedule();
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
      schedule();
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
    schedule();
  });

  const quality = slider({
    label: '质量',
    min: 0.4,
    max: 1,
    step: 0.01,
    value: state.quality,
    format: (v) => `${Math.round(v * 100)}%`,
    onCommit: (v) => {
      state.quality = v;
      schedule();
    },
  });
  const qualityRow = h('div', { class: 'field' }, quality);

  const bgSeg = segmented(
    [
      { value: 'canvas', label: '按画布' },
      { value: 'white', label: '白底' },
      { value: 'transparent', label: '透明' },
    ],
    state.bg,
    (v) => {
      state.bg = v as BgChoice;
      schedule();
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

  let token = 0;
  let timer = 0;

  function schedule(): void {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      void renderPreview();
    }, 160);
  }

  function options(): ExportOptions {
    return { format: state.format, scale: state.scale, quality: state.quality };
  }

  function bgOverride(): string | null {
    if (state.bg === 'transparent') return null;
    if (state.bg === 'white') return '#ffffff';
    return doc.canvas.background;
  }

  async function renderPreview(): Promise<void> {
    const my = ++token;
    try {
      const probe = await renderDoc(doc, { ...options(), scale: 1 }, bgOverride());
      const w = Math.round(bounds.w * state.scale);
      const hh = Math.round(bounds.h * state.scale);
      sizeLine.textContent = `输出像素 ${w} × ${hh}（画布 ${Math.round(bounds.w)} × ${Math.round(bounds.h)}）`;
      if (my !== token) return;

      const fitScale = Math.min(1, 520 / Math.max(1, probe.width));
      const preview = probe.canvas;
      const host = h('canvas', { class: 'preview__bitmap' });
      host.width = Math.max(1, Math.round(preview.width * fitScale));
      host.height = Math.max(1, Math.round(preview.height * fitScale));
      const ctx = host.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(preview, 0, 0, host.width, host.height);
      }
      previewCanvasHost.replaceChildren(host);
      previewMeta.textContent = `预览按 ${Math.round(fitScale * 100)}% 缩放，仅示意构图`;

      const blob = await canvasToBlob(host, state.format, state.quality);
      if (my !== token) return;
      const ratio = (1 / (fitScale * fitScale)) ** 0.85 * (state.scale * state.scale);
      estimate.textContent = `≈ ${fmtBytes(Math.round(blob.size * Math.max(0.02, ratio)))}`;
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
      const blob = await canvasToBlob(canvas, state.format, state.quality);
      if (mode === 'copy') {
        const item = new ClipboardItem({ [blob.type]: blob });
        await navigator.clipboard.write([item]);
        toast('已复制到剪贴板', 'ok');
        return;
      }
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

  void renderPreview();
}

function ext(format: ExportFormat): string {
  return format === 'jpeg' ? 'jpg' : format;
}

function swapExt(name: string, format: ExportFormat): string {
  const base = name.replace(/\.[^.]+$/, '');
  return `${base}.${ext(format)}`;
}
