import type { Store } from '../app/store';
import { computeLayout } from '../core/layout';
import { h, iconButton, segmented } from './kit';
import type { CursorMode, Stage } from '../canvas/stage';

export interface StatusBarActions {
  onFit: () => void;
  onZoom: (z: number) => void;
  onCursorMode: (m: CursorMode) => void;
  getHint: () => string;
  getCursorMode: () => CursorMode;
  getSavedAt: () => number | null;
}

export function createStatusBar(store: Store, stage: Stage, actions: StatusBarActions): { el: HTMLElement; refresh: () => void } {
  const zoomLabel = h('button', { class: 'zoom-label', type: 'button', text: '100%', title: '点击恢复 100%' });
  zoomLabel.addEventListener('click', () => actions.onZoom(1));

  const sizeLabel = h('span', { class: 'status__item' });
  const countLabel = h('span', { class: 'status__item' });
  const hintLabel = h('span', { class: 'status__hint' });
  const saveLabel = h('span', { class: 'status__item status__save' });

  const modeSeg = segmented(
    [
      { value: 'select', icon: 'cursor', title: '选择 V' },
      { value: 'crop', icon: 'crop', title: '裁剪 C' },
      { value: 'hand', icon: 'hand', title: '抓手 H / 空格' },
    ],
    actions.getCursorMode(),
    (v) => actions.onCursorMode(v as CursorMode),
  );

  const root = h(
    'footer',
    { class: 'statusbar' },
    h('div', { class: 'status__left' }, modeSeg, h('span', { class: 'divider' }), hintLabel),
    h('div', { class: 'status__right' }, sizeLabel, h('span', { class: 'sep' }), countLabel, h('span', { class: 'sep' }), saveLabel, h('span', { class: 'divider' }),
      iconButton('zoomOut', '缩小', () => actions.onZoom(stage.zoom / 1.25)),
      zoomLabel,
      iconButton('zoomIn', '放大', () => actions.onZoom(stage.zoom * 1.25)),
      iconButton('fit', '适应窗口 ⇧1', () => actions.onFit()),
    ),
  );

  const refresh = (): void => {
    const doc = store.doc;
    const layout = computeLayout(doc);
    sizeLabel.textContent = `${Math.round(layout.width)} × ${Math.round(layout.height)}`;
    const sel = doc.selected.length;
    countLabel.textContent = sel ? `已选 ${sel} / ${doc.items.length}` : `${doc.items.length} 张`;
    zoomLabel.textContent = `${Math.round(stage.zoom * 100)}%`;
    hintLabel.textContent = actions.getHint();
    modeSeg.setValue(actions.getCursorMode());
    const saved = actions.getSavedAt();
    saveLabel.textContent = saved ? '已自动保存' : '未保存';
    saveLabel.classList.toggle('is-ok', !!saved);
    if (!saved) saveLabel.textContent = '本地草稿';
  };

  store.subscribe(refresh);
  stage.onViewChange = refresh;
  refresh();
  return { el: root, refresh };
}
