import { setItemFlags, reorderItem, removeItems } from '../app/commands';
import type { Store } from '../app/store';
import type { ImageItem } from '../core/types';
import { h, icon, iconButton } from './kit';

export interface FilmstripActions {
  onAdd: () => void;
  onEnterCrop: (id: string) => void;
}

function thumb(item: ImageItem): HTMLElement {
  const img = h('img', { src: item.url, alt: item.name, draggable: false });
  img.style.position = 'absolute';
  img.style.left = `${(-item.crop.x / Math.max(1, item.crop.w)) * 100}%`;
  img.style.top = `${(-item.crop.y / Math.max(1, item.crop.h)) * 100}%`;
  img.style.width = `${(item.srcW / Math.max(1, item.crop.w)) * 100}%`;
  img.style.height = `${(item.srcH / Math.max(1, item.crop.h)) * 100}%`;
  const box = h('div', { class: 'thumb' }, img);
  if (item.rotation) {
    img.style.transform = `rotate(${item.rotation}deg)`;
    img.style.transformOrigin = 'center';
  }
  return box;
}

export function createFilmstrip(store: Store, actions: FilmstripActions): { el: HTMLElement; refresh: () => void } {
  const list = h('div', { class: 'film-list' });
  const count = h('span', { class: 'panel__count', text: '0' });
  const addBtn = iconButton('plus', '添加图片', () => actions.onAdd());
  const head = h(
    'div',
    { class: 'panel__head' },
    h('div', { class: 'panel__title' }, h('span', { text: '图层' }), count),
    addBtn,
  );

  let dragId: string | null = null;
  const root = h('aside', { class: 'panel panel--left' }, head, list);

  function render(): void {
    const doc = store.doc;
    count.textContent = String(doc.items.length);
    list.replaceChildren();

    if (!doc.items.length) {
      list.append(
        h(
          'div',
          { class: 'empty' },
          icon('image', 26),
          h('p', { class: 'empty__title', text: '还没有图片' }),
          h('p', { class: 'empty__hint', text: '点击 + ，或把图片拖进画布' }),
        ),
      );
      return;
    }

    // 列表自上而下 = 数组顺序，编号 1、2、3… 递增（第 1 行就是第 1 层）。
    doc.items.forEach((item, vi) => {
      const selected = doc.selected.includes(item.id);
      const row = h(
        'div',
        {
          class: `film-row${selected ? ' is-selected' : ''}${item.hidden ? ' is-hidden' : ''}`,
          draggable: 'true',
          dataset: { id: item.id },
        },
        h('span', { class: 'film-row__index', text: String(vi + 1) }),
        thumb(item),
        h(
          'div',
          { class: 'film-row__meta' },
          h('span', { class: 'film-row__name', text: item.name, title: item.name }),
          h('span', {
            class: 'film-row__dim',
            text: `${Math.round(item.frame.w)}×${Math.round(item.frame.h)}${item.rotation ? ` · ${Math.round(item.rotation)}°` : ''}`,
          }),
        ),
        h(
          'div',
          { class: 'film-row__tools' },
          iconButton('eye' + (item.hidden ? 'Off' : ''), item.hidden ? '显示' : '隐藏', (e) => {
            e.stopPropagation();
            setItemFlags(store, [item.id], { hidden: !item.hidden });
          }, { size: 14, active: item.hidden }),
          iconButton(item.locked ? 'lock' : 'unlock', item.locked ? '解锁' : '锁定', (e) => {
            e.stopPropagation();
            setItemFlags(store, [item.id], { locked: !item.locked });
          }, { size: 14, active: item.locked }),
          iconButton('trash', '删除', (e) => {
            e.stopPropagation();
            removeItems(store, [item.id]);
          }, { size: 14, danger: true }),
        ),
      );

      row.addEventListener('pointerdown', (e) => {
        if ((e.target as HTMLElement).closest('.film-row__tools')) return;
        if (e.shiftKey || e.metaKey || e.ctrlKey) store.toggleSelect(item.id);
        else store.select([item.id]);
      });
      row.addEventListener('dblclick', () => actions.onEnterCrop(item.id));
      row.addEventListener('dragstart', (e) => {
        dragId = item.id;
        e.dataTransfer?.setData('text/plain', item.id);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
        row.classList.add('is-dragging');
      });
      row.addEventListener('dragend', () => {
        dragId = null;
        row.classList.remove('is-dragging');
        list.querySelectorAll('.is-drop').forEach((n) => n.classList.remove('is-drop'));
      });
      row.addEventListener('dragover', (e) => {
        if (!dragId) return;
        e.preventDefault();
        const box = row.getBoundingClientRect();
        const below = e.clientY > box.top + box.height / 2;
        row.classList.toggle('is-drop-below', below);
        row.classList.toggle('is-drop-above', !below);
      });
      row.addEventListener('dragleave', () => {
        row.classList.remove('is-drop-above', 'is-drop-below');
      });
      row.addEventListener('drop', (e) => {
        e.preventDefault();
        const below = row.classList.contains('is-drop-below');
        row.classList.remove('is-drop-above', 'is-drop-below');
        const source = dragId ?? e.dataTransfer?.getData('text/plain') ?? null;
        if (!source || source === item.id) return;
        // 列表顺序 = 数组顺序。落在目标上半 → 插到它前面；下半 → 插到它后面。
        const rest = store.doc.items.filter((i) => i.id !== source);
        const anchor = rest.findIndex((i) => i.id === item.id);
        if (anchor < 0) return;
        const to = below ? anchor + 1 : anchor;
        reorderItem(store, source, to);
      });

      list.append(row);
    });
  }

  // 列表空白处（最后一行下方）也能放下：直接移到最底
  list.addEventListener('dragover', (e) => {
    if (!dragId) return;
    e.preventDefault();
  });
  list.addEventListener('drop', (e) => {
    if ((e.target as HTMLElement).closest('.film-row')) return;
    e.preventDefault();
    const source = dragId ?? e.dataTransfer?.getData('text/plain') ?? null;
    if (!source) return;
    // 拖到列表末尾 = 放回数组最后
    reorderItem(store, source, store.doc.items.length - 1);
  });

  store.subscribe(render);
  render();
  return { el: root, refresh: render };
}
