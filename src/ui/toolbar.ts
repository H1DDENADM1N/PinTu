import type { Store } from '../app/store';
import { button, h, icon, iconButton } from './kit';

export interface ToolbarActions {
  onImport: () => void;
  onOpenProject: () => void;
  onSaveProject: () => void;
  onExport: () => void;
  onHelp: () => void;
}

const GITHUB_URL = 'https://github.com/H1DDENADM1N/PinTu';

export function createToolbar(store: Store, actions: ToolbarActions): { el: HTMLElement; refresh: () => void } {
  const nameInput = h('input', {
    class: 'doc-name',
    value: store.doc.name,
    spellcheck: 'false',
    title: '工程名称',
  });
  nameInput.addEventListener('change', () => {
    const v = nameInput.value.trim() || '拼图';
    store.commit((doc) => {
      doc.name = v;
    }, 'canvas');
  });

  const undoBtn = iconButton('undo', '撤销 ⌘Z', () => store.undo());
  const redoBtn = iconButton('redo', '重做 ⇧⌘Z', () => store.redo());

  const root = h(
    'header',
    { class: 'topbar' },
    h(
      'div',
      { class: 'topbar__brand' },
      h('span', { class: 'logo', html: logoMark() }),
      h('div', { class: 'brand-text' }, h('strong', { text: '拼图' }), h('span', { class: 'brand-sub', text: 'Pintu · 本地拼图台' })),
    ),
    h('div', { class: 'topbar__doc' }, icon('file', 14), nameInput),
    h('div', { class: 'topbar__mid' }, undoBtn, redoBtn),
    h(
      'div',
      { class: 'topbar__right' },
      iconButton('bulb', '快捷键与说明', () => actions.onHelp()),
      githubLink(),
      h('span', { class: 'divider' }),
      button('导入图片', { icon: 'image', onClick: () => actions.onImport() }),
      button('打开', { icon: 'upload', onClick: () => actions.onOpenProject(), title: '打开 .pintu.json 工程' }),
      button('保存', { icon: 'download', onClick: () => actions.onSaveProject(), title: '导出 .pintu.json 工程' }),
      button('导出图片', { icon: 'download', variant: 'primary', onClick: () => actions.onExport() }),
    ),
  );

  const refresh = (): void => {
    undoBtn.disabled = !store.canUndo;
    redoBtn.disabled = !store.canRedo;
    if (document.activeElement !== nameInput && nameInput.value !== store.doc.name) nameInput.value = store.doc.name;
  };

  store.subscribe(refresh);
  refresh();
  return { el: root, refresh };
}

function githubLink(): HTMLAnchorElement {
  return h(
    'a',
    {
      class: 'icon-btn icon-btn--link',
      href: GITHUB_URL,
      target: '_blank',
      rel: 'noopener noreferrer',
      title: 'GitHub 仓库：H1DDENADM1N/PinTu',
      'aria-label': '在 GitHub 上打开 Pintu 项目源码',
    },
    icon('github', 16),
  );
}

function logoMark(): string {
  return `<svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true">
    <rect x="2" y="2" width="12" height="12" rx="3" fill="currentColor" opacity="0.95"/>
    <rect x="17" y="2" width="13" height="12" rx="3" fill="currentColor" opacity="0.5"/>
    <rect x="2" y="17" width="28" height="13" rx="3" fill="currentColor" opacity="0.72"/>
  </svg>`;
}
