import { Stage } from '../canvas/stage';
import {
  addItems,
  duplicateItems,
  moveLayer,
  nudge,
  removeItems,
  rotateBy,
  selectAll,
  setFit,
} from './commands';
import { filesFromDataTransfer, importFiles } from '../io/import';
import { sampleFiles } from '../io/samples';
import { docToJSON, jsonToDoc, putAsset, saveAuto } from '../io/project';
import { computeLayout } from '../core/layout';
import { saveBlob } from '../io/export';
import type { Doc } from '../core/types';
import { createFilmstrip } from '../ui/filmstrip';
import { createInspector } from '../ui/inspector';
import { createStatusBar } from '../ui/statusbar';
import { createToolbar } from '../ui/toolbar';
import { openExportDialog } from '../ui/exportDialog';
import { button, h, icon, iconButton, openModal, toast } from '../ui/kit';
import { Store } from './store';
import type { CursorMode } from '../canvas/stage';

export interface AppInstance {
  store: Store;
  stage: Stage;
}

export function createApp(root: HTMLElement, initialDoc: Doc): AppInstance {
  const store = new Store(initialDoc);
  root.replaceChildren();
  root.classList.add('app');

  /* ── 结构 ───────────────────────────────────────────── */
  const stageHost = h('div', { class: 'stage-host' });
  const emptyOverlay = h(
    'div',
    { class: 'stage-empty' },
    h(
      'div',
      { class: 'stage-empty__inner' },
      icon('image', 30),
      h('h2', { text: '把图片拖进来开始拼图' }),
      h('p', { text: '支持拖入文件或整个文件夹 · ⌘V 粘贴 · 也可点右上角「导入图片」' }),
      button('载入示例图片', {
        variant: 'ghost',
        icon: 'sparkle',
        onClick: () => {
          void sampleFiles().then((files) => handleFiles(files));
        },
      }),
    ),
  );
  const dropOverlay = h('div', { class: 'drop-overlay' }, icon('upload', 30), h('p', { text: '松手导入' }));
  const stageWrap = h('div', { class: 'stage-wrap' }, stageHost, emptyOverlay, dropOverlay);

  /* ── 核心 ───────────────────────────────────────────── */
  const stage = new Stage(stageHost, store);
  let hintText = '';
  let savedAt: number | null = null;
  let cursorMode: CursorMode = 'select';
  let statusRef: { refresh: () => void } | null = null;
  stage.onHint = (t) => {
    hintText = t;
    statusRef?.refresh();
    if (t) toast(t, 'info', 2400);
  };

  /* ── 文件输入 ───────────────────────────────────────── */
  const imageInput = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'hidden-input' });
  const projectInput = h('input', { type: 'file', accept: '.json,application/json', class: 'hidden-input' });
  document.body.append(imageInput, projectInput);

  imageInput.addEventListener('change', () => {
    const files = Array.from(imageInput.files ?? []);
    imageInput.value = '';
    void handleFiles(files);
  });

  projectInput.addEventListener('change', () => {
    const file = projectInput.files?.[0];
    projectInput.value = '';
    if (file) void openProjectFile(file);
  });

  async function handleFiles(files: File[]): Promise<void> {
    if (!files.length) return;
    try {
      const res = await importFiles(files);
      for (const f of res.failures.slice(0, 3)) toast(`${f.name}：${f.reason}`, 'warn', 4000);
      if (!res.items.length) return;
      const wasEmpty = store.doc.items.length === 0;
      addItems(store, res.items);
      if (wasEmpty) stage.fitView();
      toast(`已导入 ${res.items.length} 张图片`, 'ok');
    } catch (err) {
      toast((err as Error).message || '导入失败', 'error');
    }
  }

  async function openProjectFile(file: File): Promise<void> {
    try {
      const text = await file.text();
      const { doc, dropped } = await jsonToDoc(text);
      if (!doc.items.length) {
        toast('工程里没有可用的图片', 'warn');
        return;
      }
      // dataURL 转 blob，便于自动保存与内存回收
      for (const item of doc.items) {
        if (item.url.startsWith('data:')) {
          try {
            const blob = await (await fetch(item.url)).blob();
            await putAsset(item.id, blob);
            item.url = URL.createObjectURL(blob);
          } catch {
            /* 保留原 dataURL */
          }
        }
      }
      store.replace(doc, 'init');
      stage.fitView();
      toast(dropped ? `已打开工程，跳过 ${dropped} 张损坏图片` : `已打开「${doc.name}」`, dropped ? 'warn' : 'ok');
    } catch (err) {
      toast((err as Error).message || '打开失败', 'error', 4000);
    }
  }

  async function saveProject(): Promise<void> {
    try {
      toast('正在打包工程…', 'info', 1200);
      const { text, bytes } = await docToJSON(store.doc);
      const name = `${(store.doc.name || 'pintu').replace(/[\\/:*?"<>|\s]+/g, '-')}.pintu.json`;
      await saveBlob(new Blob([text], { type: 'application/json' }), name);
      toast(`工程已保存（${(bytes / 1024 / 1024).toFixed(1)} MB）`, 'ok', 3000);
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      toast((err as Error).message || '保存失败', 'error');
    }
  }

  function openHelp(): void {
    const modal = openModal({ title: '操作与快捷键', subtitle: '全部在本地完成，图片不会离开这台电脑', width: 560 });
    const rows: Array<[string, string]> = [
      ['拖入 / ⌘V', '导入图片（支持文件夹）'],
      ['点选 / Shift 点选 / 拖框', '选择图层，拖框为多选'],
      ['拖动图内', '移动图层；Shift 锁轴'],
      ['角点 / 边中点', '缩放；Shift 保持比例，Alt 从中心'],
      ['圆点', '旋转；Shift 吸附 15°'],
      ['双击图层', '进入手动裁剪'],
      ['C', '裁剪模式（选中图层后直接进裁剪）'],
      ['H / 空格拖动', '抓手平移画布'],
      ['滚轮 / ⌘滚轮', '滚动 / 缩放画布'],
      ['↑↓←→（Shift ×10）', '微移图层'],
      ['⌘Z / ⇧⌘Z', '撤销 / 重做'],
      ['⌘D / ⌫', '复制图层 / 删除图层'],
      ['⌘] / ⌘[', '上移一层 / 下移一层'],
      ['⌘S / ⌘O / ⌘E', '保存工程 / 打开工程 / 导出图片'],
      ['Shift+1 / Shift+0', '适应窗口 / 100%'],
      ['Esc / Enter', '取消 / 确认（裁剪中）'],
    ];
    modal.body.append(
      h(
        'table',
        { class: 'keys' },
        h('tbody', {}, ...rows.map(([k, v]) => h('tr', {}, h('td', { class: 'keys__k' }, h('kbd', { text: k })), h('td', { class: 'keys__v', text: v })))),
      ),
    );
    modal.footer.append(button('知道了', { variant: 'primary', onClick: () => modal.close() }));
  }

  /* ── 面板 ───────────────────────────────────────────── */
  const toolbar = createToolbar(store, {
    onImport: () => imageInput.click(),
    onOpenProject: () => projectInput.click(),
    onSaveProject: () => void saveProject(),
    onExport: () => openExportDialog(store.doc),
    onHelp: openHelp,
  });

  const filmstrip = createFilmstrip(store, {
    onAdd: () => imageInput.click(),
    onEnterCrop: (id) => {
      store.select([id]);
      stage.enterCrop(id);
      inspector.refresh();
    },
  });

  const inspector = createInspector(store, {
    onEnterCrop: (id) => {
      stage.enterCrop(id);
      inspector.refresh();
    },
    onCommitCrop: () => {
      stage.commitCrop();
      inspector.refresh();
    },
    onCancelCrop: () => {
      stage.cancelCrop();
      inspector.refresh();
    },
    isCropping: () => stage.isCropping,
  });

  const statusbar = createStatusBar(store, stage, {
    onFit: () => stage.fitView(),
    onZoom: (z) => stage.setZoom(z),
    onCursorMode: (m: CursorMode) => {
      cursorMode = m;
      stage.setCursorMode(m);
      if (m === 'crop') {
        const one = store.selectedItems[0];
        if (one) {
          stage.enterCrop(one.id);
          inspector.refresh();
        }
      }
      statusbar.refresh();
    },
    getHint: () => hintText || '滚轮缩放 · 空格拖动 · 拖角点缩放（等比，Shift 自由拉伸） · 圆点旋转',
    getCursorMode: () => cursorMode,
    getSavedAt: () => savedAt,
  });
  statusRef = statusbar;

  const workspace = h('main', { class: 'workspace' }, filmstrip.el, stageWrap, inspector.el);
  root.append(toolbar.el, workspace, statusbar.el);

  /* ── 侧栏折叠 ───────────────────────────────────────── */
  const PANEL_KEY = 'pintu.panels.v1';
  const collapsed = { left: false, right: false };
  try {
    const saved = JSON.parse(localStorage.getItem(PANEL_KEY) ?? '{}') as Partial<typeof collapsed>;
    collapsed.left = saved.left === true;
    collapsed.right = saved.right === true;
  } catch {
    /* 记住与否不影响使用 */
  }

  const revealLeft = iconButton('chevronRight', '展开图层栏', () => setPanel('left', false));
  const revealRight = iconButton('chevronLeft', '展开属性栏', () => setPanel('right', false));
  stageWrap.append(
    h('div', { class: 'panel-reveal panel-reveal--left' }, revealLeft),
    h('div', { class: 'panel-reveal panel-reveal--right' }, revealRight),
  );

  const collapseLeft = iconButton('chevronLeft', '收起图层栏，腾出画布', () => setPanel('left', true));
  const collapseRight = iconButton('chevronRight', '收起属性栏，腾出画布', () => setPanel('right', true));
  collapseLeft.classList.add('panel__collapse');
  collapseRight.classList.add('panel__collapse');
  filmstrip.el.querySelector('.panel__head')?.append(collapseLeft);
  inspector.el.querySelector('.panel__head')?.append(collapseRight);

  function setPanel(side: 'left' | 'right', value: boolean): void {
    collapsed[side] = value;
    const panel = side === 'left' ? filmstrip.el : inspector.el;
    panel.classList.toggle('is-collapsed', value);
    (side === 'left' ? revealLeft : revealRight).classList.toggle('is-on', value);
    workspace.classList.toggle('is-left-collapsed', collapsed.left);
    workspace.classList.toggle('is-right-collapsed', collapsed.right);
    try {
      localStorage.setItem(PANEL_KEY, JSON.stringify(collapsed));
    } catch {
      /* 忽略写入失败 */
    }
    stage.resize();
  }
  if (collapsed.left) setPanel('left', true);
  if (collapsed.right) setPanel('right', true);

  /* ── 空态 ───────────────────────────────────────────── */
  const syncEmpty = (): void => {
    emptyOverlay.classList.toggle('is-on', store.doc.items.length === 0);
  };
  store.subscribe(syncEmpty);
  syncEmpty();

  /* 画布尺寸随排列方式变化时保持居中，避免内容"飘"到一角 */
  let lastDims = { w: 0, h: 0 };
  const syncView = (): void => {
    const dims = computeLayout(store.doc);
    if (Math.abs(dims.width - lastDims.w) < 0.5 && Math.abs(dims.height - lastDims.h) < 0.5) return;
    const first = lastDims.w === 0;
    lastDims = { w: dims.width, h: dims.height };
    if (first) stage.fitView();
    else stage.reframe();
  };
  store.subscribe(syncView);
  syncView();

  /* ── 拖放 ───────────────────────────────────────────── */
  let dragDepth = 0;
  stageWrap.addEventListener('dragenter', (e) => {
    if (!Array.from(e.dataTransfer?.types ?? []).includes('Files')) return;
    e.preventDefault();
    dragDepth += 1;
    dropOverlay.classList.add('is-on');
  });
  stageWrap.addEventListener('dragover', (e) => {
    if (!Array.from(e.dataTransfer?.types ?? []).includes('Files')) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });
  stageWrap.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) dropOverlay.classList.remove('is-on');
  });
  stageWrap.addEventListener('drop', (e) => {
    if (!e.dataTransfer) return;
    e.preventDefault();
    dragDepth = 0;
    dropOverlay.classList.remove('is-on');
    void filesFromDataTransfer(e.dataTransfer).then((files) => handleFiles(files));
  });

  document.addEventListener('dragover', (e) => {
    if (Array.from(e.dataTransfer?.types ?? []).includes('Files')) e.preventDefault();
  });
  document.addEventListener('drop', (e) => {
    if (Array.from(e.dataTransfer?.types ?? []).includes('Files')) e.preventDefault();
  });

  /* ── 粘贴 ───────────────────────────────────────────── */
  document.addEventListener('paste', (e) => {
    const target = e.target as HTMLElement | null;
    if (target && (target.closest('input, textarea, [contenteditable="true"]'))) return;
    const files: File[] = [];
    for (const item of Array.from(e.clipboardData?.items ?? [])) {
      if (item.kind !== 'file') continue;
      const file = item.getAsFile();
      if (file) files.push(file);
    }
    if (files.length) {
      e.preventDefault();
      void handleFiles(files);
    }
  });

  /* ── 键盘 ───────────────────────────────────────────── */
  const setMode = (m: CursorMode): void => {
    cursorMode = m;
    stage.setCursorMode(m);
    statusRef?.refresh();
  };

  const isTyping = (t: EventTarget | null): boolean => {
    const el = t as HTMLElement | null;
    if (!el) return false;
    return !!el.closest('input, textarea, select, [contenteditable="true"]');
  };

  document.addEventListener('keydown', (e) => {
    if (isTyping(e.target)) return;
    if (document.querySelector('.modal')) {
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    const ids = store.selectedItems.map((i) => i.id);

    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) store.redo();
      else store.undo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      selectAll(store);
      return;
    }
    if (mod && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      if (ids.length) duplicateItems(store, ids);
      return;
    }
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void saveProject();
      return;
    }
    if (mod && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      projectInput.click();
      return;
    }
    if (mod && e.key.toLowerCase() === 'e') {
      e.preventDefault();
      openExportDialog(store.doc);
      return;
    }
    if (mod && e.key === ']') {
      e.preventDefault();
      moveLayer(store, ids, 'up');
      return;
    }
    if (mod && e.key === '[') {
      e.preventDefault();
      moveLayer(store, ids, 'down');
      return;
    }
    if (mod && e.key.toLowerCase() === 'c' && ids.length) {
      return;
    }

    switch (e.key) {
      case 'Delete':
      case 'Backspace':
        if (ids.length) {
          e.preventDefault();
          removeItems(store, ids);
        }
        return;
      case 'Escape':
        if (stage.isCropping) {
          stage.cancelCrop();
          inspector.refresh();
        } else {
          store.clearSelection();
        }
        return;
      case 'Enter':
        if (stage.isCropping) {
          stage.commitCrop();
          inspector.refresh();
        }
        return;
      case 'v':
      case 'V':
        setMode('select');
        return;
      case 'h':
      case 'H':
        setMode('hand');
        return;
      case 'c':
      case 'C': {
        const one = store.selectedItems[0];
        if (one) {
          stage.enterCrop(one.id);
          inspector.refresh();
        } else {
          setMode('crop');
        }
        return;
      }
      case 'ArrowLeft':
      case 'ArrowRight':
      case 'ArrowUp':
      case 'ArrowDown': {
        if (!ids.length) return;
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        nudge(store, ids, dx, dy);
        return;
      }
      case '1':
        if (e.shiftKey) {
          stage.fitView();
          return;
        }
        break;
      case '0':
        if (e.shiftKey) {
          stage.setZoom(1);
          return;
        }
        break;
      default:
        break;
    }

    if (!mod && e.key.toLowerCase() === 'r') {
      if (ids.length) rotateBy(store, ids, e.shiftKey ? -90 : 90);
    }
    if (!mod && e.key.toLowerCase() === 'f') {
      if (ids.length) setFit(store, ids, store.selectedItems[0].fit === 'cover' ? 'contain' : 'cover');
    }
  });

  /* ── 自动保存 ───────────────────────────────────────── */
  let saveTimer = 0;
  let saving = false;
  store.subscribe(() => {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void flushSave(), 900);
  });

  async function flushSave(): Promise<void> {
    if (saving) return;
    saving = true;
    try {
      // 未注册到 assets 的图（如 dataURL 打开）先补登记
      for (const item of store.doc.items) {
        if (item.url.startsWith('data:')) {
          const blob = await (await fetch(item.url)).blob();
          await putAsset(item.id, blob);
        }
      }
      await saveAuto(store.doc);
      savedAt = Date.now();
      statusbar.refresh();
    } catch {
      /* 空间不足等失败不打断编辑 */
    } finally {
      saving = false;
    }
  }

  window.addEventListener('beforeunload', () => {
    if (store.doc.items.length) void saveAuto(store.doc);
  });

  /* ── 启动 ───────────────────────────────────────────── */
  requestAnimationFrame(() => {
    stage.fitView();
    stage.resize();
  });

  if (store.doc.items.length) {
    toast(`已恢复上次的 ${store.doc.items.length} 张图片`, 'ok');
  }

  // 本地调试入口：控制台里可直接读写文档
  (window as unknown as { __pintu?: AppInstance }).__pintu = { store, stage };

  return { store, stage };
}
