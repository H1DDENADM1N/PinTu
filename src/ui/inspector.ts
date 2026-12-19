import {
  alignItems,
  cropAspect,
  duplicateItems,
  removeItems,
  resetItemCrop,
  rotateBy,
  setAspect,
  setAvoidOverlap,
  setCanvas,
  setCols,
  setFit,
  setFrame,
  setMode,
  setRotation,
  setSpacing,
  tidy,
  type AlignKind,
} from '../app/commands';
import type { Store } from '../app/store';
import { DEFAULT_STYLE, MIN_CANVAS_SIZE, type ItemStyle, type LayoutMode } from '../core/types';
import {
  button,
  colorBox,
  h,
  hint,
  icon,
  iconButton,
  numberBox,
  row,
  section,
  segmented,
  slider,
  toggleRow,
} from './kit';

export interface InspectorActions {
  onEnterCrop: (id: string) => void;
  onCommitCrop: () => void;
  onCancelCrop: () => void;
  isCropping: () => boolean;
}

const MODES: Array<{ value: LayoutMode; icon: string; label: string }> = [
  { value: 'grid', icon: 'grid', label: '网格' },
  { value: 'hstrip', icon: 'rows', label: '横拼' },
  { value: 'vstrip', icon: 'cols', label: '竖拼' },
  { value: 'masonry', icon: 'masonry', label: '瀑布流' },
  { value: 'free', icon: 'free', label: '自由' },
];

const ASPECTS: Array<{ label: string; value: number }> = [
  { label: '1:1', value: 1 },
  { label: '4:3', value: 4 / 3 },
  { label: '3:4', value: 3 / 4 },
  { label: '3:2', value: 3 / 2 },
  { label: '16:9', value: 16 / 9 },
  { label: '9:16', value: 9 / 16 },
];

export function createInspector(store: Store, actions: InspectorActions): { el: HTMLElement; refresh: () => void } {
  const body = h('div', { class: 'panel__body' });
  const root = h(
    'aside',
    { class: 'panel panel--right' },
    h('div', { class: 'panel__head' }, h('div', { class: 'panel__title' }, h('span', { text: '属性' }))),
    body,
  );

  let signature = '';
  let updaters: Array<() => void> = [];

  const sig = (): string => {
    const doc = store.doc;
    const sel = doc.selected.join(',');
    const first = store.selectedItems[0];
    return [
      doc.mode,
      sel,
      doc.canvas.autoHeight ? 'ah' : 'fh',
      doc.canvas.autoWidth ? 'aw' : 'fw',
      first?.style.shadow ? 'sh' : 'nosh',
      doc.items.length,
      // 适配方式会决定「间距提示」出现与否，必须进签名才会重建
      doc.items.filter((i) => i.fit === 'contain' && !i.hidden).length,
      actions.isCropping() ? 'crop' : '',
    ].join('|');
  };

  function track<T>(ctrl: { setValue: (v: T) => void }, get: () => T): void {
    updaters.push(() => ctrl.setValue(get()));
  }

  function buildLayout(): HTMLElement[] {
    const doc = store.doc;
    const out: HTMLElement[] = [];

    // 头号动作：整理对齐（挪到右栏最上方，整宽大按钮）
    const cta = button('整理对齐', {
      icon: 'sparkle',
      variant: 'primary',
      full: true,
      onClick: () => tidy(store),
    });
    cta.classList.add('panel-cta');
    cta.disabled = doc.items.length === 0;
    cta.title = '按当前顺序收进画布：保留每张图的尺寸，行内折行排列';
    out.push(cta);

    const modeSeg = segmented(
      MODES.map((m) => ({ value: m.value, icon: m.icon, label: m.label })),
      doc.mode,
      (v) => setMode(store, v),
    );
    modeSeg.classList.add('seg--fill');
    track(modeSeg, () => store.doc.mode);
    out.push(section('排列', modeSeg));

    if (doc.mode === 'grid' || doc.mode === 'masonry') {
      const cols = doc.mode === 'masonry' ? doc.masonry.cols : doc.grid.cols;
      const colsBox = numberBox({
        label: '列数',
        value: cols,
        min: 1,
        max: 12,
        onChange: (v) => setCols(store, Math.round(v)),
      });
      track(colsBox, () => (store.doc.mode === 'masonry' ? store.doc.masonry.cols : store.doc.grid.cols));
      out.push(section('网格', row(colsBox)));
    }

    if (doc.mode === 'grid') {
      const aspect = slider({
        label: '单元比例',
        min: 0.5,
        max: 2,
        step: 0.01,
        value: doc.grid.aspect,
        format: (v) => `${v.toFixed(2)}:1`,
        onCommit: (v) => setAspect(store, v),
      });
      track(aspect, () => store.doc.grid.aspect);
      const presets = h(
        'div',
        { class: 'chips' },
        ...ASPECTS.map((a) =>
          h('button', {
            class: 'chip',
            type: 'button',
            text: a.label,
            onClick: () => setAspect(store, a.value),
          }),
        ),
      );
      out.push(section('比例', aspect, presets));
    }

    const gap = slider({
      label: '间距',
      min: 0,
      max: 80,
      value: doc.canvas.gap,
      onCommit: (v) => setSpacing(store, { gap: v }),
    });
    const padding = slider({
      label: '外边距',
      min: 0,
      max: 160,
      value: doc.canvas.padding,
      onCommit: (v) => setSpacing(store, { padding: v }),
    });
    track(gap, () => store.doc.canvas.gap);
    track(padding, () => store.doc.canvas.padding);
    out.push(
      section(
        '留白',
        gap,
        padding,
        toggleRow('防止遮挡（自动推开被压住的图）', doc.avoidOverlap, (v) => setAvoidOverlap(store, v)),
      ),
    );
    // 间距为 0 却还有大块留白，几乎都是「完整显示」在格子里留的空
    const stayGap =
      doc.mode === 'grid' || doc.mode === 'masonry'
        ? doc.items.filter((i) => !i.hidden && i.fit === 'contain').length
        : 0;
    if (stayGap) {
      out.push(
        section(
          '',
          h(
            'div',
            { class: 'hint' },
            `间距只管格子之间的缝；格子里若有留白，是这 ${stayGap} 张「完整显示」留下的（选中后按 F 可改为裁剪填满）。`,
          ),
          row(
            button(`全改为裁剪填满（${stayGap} 张）`, {
              onClick: () => setFit(store, doc.items.filter((i) => i.fit === 'contain').map((i) => i.id), 'cover'),
            }),
          ),
        ),
      );
    }
    return out;
  }

  function buildCanvas(): HTMLElement {
    const doc = store.doc;
    const children: Array<HTMLElement | null> = [];
    const isFree = doc.mode === 'free';
    const width = numberBox({
      label: doc.canvas.autoWidth ? '最小宽度' : '画布宽',
      value: doc.canvas.autoWidth ? doc.canvas.minWidth : doc.canvas.width,
      min: MIN_CANVAS_SIZE,
      max: 20000,
      step: 10,
      onChange: (v) => setCanvas(store, doc.canvas.autoWidth ? { minWidth: v } : { width: v }),
    });
    track(width, () => (store.doc.canvas.autoWidth ? store.doc.canvas.minWidth : store.doc.canvas.width));
    const height = numberBox({
      label: doc.canvas.autoHeight ? '最小高度' : '画布高',
      value: doc.canvas.autoHeight ? doc.canvas.minHeight : doc.canvas.height,
      min: MIN_CANVAS_SIZE,
      max: 20000,
      step: 10,
      onChange: (v) => setCanvas(store, doc.canvas.autoHeight ? { minHeight: v } : { height: v }),
    });
    track(height, () => (store.doc.canvas.autoHeight ? store.doc.canvas.minHeight : store.doc.canvas.height));
    children.push(row(width, height));
    // 自适应只在自由模式可关闭；其他模式强制跟随内容，开关都不显示
    if (isFree) {
      children.push(
        toggleRow('宽度自适应内容', doc.canvas.autoWidth, (v) => setCanvas(store, { autoWidth: v })),
        toggleRow('高度自适应内容', doc.canvas.autoHeight, (v) => setCanvas(store, { autoHeight: v })),
      );
    }

    const bgValue = doc.canvas.background ?? '#ffffff';
    const swatches = h(
      'div',
      { class: 'swatches' },
      h('button', {
        class: `swatch swatch--none${doc.canvas.background === null ? ' is-active' : ''}`,
        title: '透明',
        type: 'button',
        onClick: () => setCanvas(store, { background: null }),
      }),
      ...['#ffffff', '#0e0e10', '#f4efe6', '#e9eef2'].map((c) =>
        h('button', {
          class: `swatch${doc.canvas.background === c ? ' is-active' : ''}`,
          title: c,
          type: 'button',
          style: { background: c },
          onClick: () => setCanvas(store, { background: c }),
        }),
      ),
      colorBox(bgValue, (v) => setCanvas(store, { background: v })),
    );

    return section('画布', ...children.filter(Boolean), swatches, hint('导出 JPEG 时透明区域会填白底。'));
  }

  function buildItem(): HTMLElement[] {
    const items = store.selectedItems;
    const first = items[0];
    const out: HTMLElement[] = [];
    if (!first) {
      out.push(
        h(
          'div',
          { class: 'empty empty--right' },
          icon('cursor', 22),
          h('p', { class: 'empty__title', text: '未选择图层' }),
          h('p', { class: 'empty__hint', text: '在画布或左侧列表点选图片，拖动角点缩放、圆点旋转、框内拖动移动。' }),
        ),
      );
      return out;
    }

    if (actions.isCropping()) {
      out.push(
        h(
          'div',
          { class: 'crop-banner' },
          h('div', { class: 'crop-banner__title' }, icon('crop', 14), h('span', { text: '裁剪中' })),
          h('p', { class: 'crop-banner__hint', text: '框内拖动图片 · 拖边角改裁剪范围 · Shift 锁定比例' }),
          row(
            button('确认', { variant: 'primary', icon: 'check', onClick: () => actions.onCommitCrop() }),
            button('取消', { variant: 'ghost', onClick: () => actions.onCancelCrop() }),
          ),
        ),
      );
    }

    const x = numberBox({ label: 'X', value: first.frame.x, onChange: (v) => setFrame(store, ids(), { x: v }) });
    const y = numberBox({ label: 'Y', value: first.frame.y, onChange: (v) => setFrame(store, ids(), { y: v }) });
    const w = numberBox({
      label: '宽',
      value: first.frame.w,
      min: 8,
      onChange: (v) => setFrame(store, ids(), { w: v }),
    });
    const hh = numberBox({
      label: '高',
      value: first.frame.h,
      min: 8,
      onChange: (v) => setFrame(store, ids(), { h: v }),
    });
    track(x, () => store.selectedItems[0]?.frame.x ?? 0);
    track(y, () => store.selectedItems[0]?.frame.y ?? 0);
    track(w, () => store.selectedItems[0]?.frame.w ?? 0);
    track(hh, () => store.selectedItems[0]?.frame.h ?? 0);

    const rotation = slider({
      label: '旋转',
      min: 0,
      max: 359,
      value: first.rotation,
      format: (v) => `${Math.round(v)}°`,
      onInput: (v) => {
        // 拖动中实时预览，不入历史
        const set = new Set(ids());
        store.apply((doc) => {
          for (const it of doc.items) if (set.has(it.id)) it.rotation = v;
        });
      },
      onCommit: (v) => setRotation(store, ids(), v),
    });
    track(rotation, () => Math.round(store.selectedItems[0]?.rotation ?? 0));

    out.push(
      section(
        '位置与尺寸',
        row(w, hh),
        row(x, y),
        row(
          iconButton('rotate', '逆时针 90°', () => rotateBy(store, ids(), -90)),
          iconButton('rotate', '顺时针 90°', () => rotateBy(store, ids(), 90)),
          iconButton('flipH', '逆时针 1°', () => rotateBy(store, ids(), -1)),
          iconButton('flipV', '顺时针 1°', () => rotateBy(store, ids(), 1)),
          h('span', { class: 'spacer' }),
          iconButton('copy', '复制图层', () => duplicateItems(store, ids())),
          iconButton('trash', '删除图层', () => removeItems(store, ids()), { danger: true }),
        ),
        rotation,
        row(
          button('水平翻转', {
            icon: 'flipH',
            onClick: () => patchStyle({ flipX: !first.style.flipX }),
          }),
          button('垂直翻转', {
            icon: 'flipV',
            onClick: () => patchStyle({ flipY: !first.style.flipY }),
          }),
        ),
      ),
    );

    const fitSeg = segmented(
      [
        { value: 'cover', label: '裁剪填满' },
        { value: 'contain', label: '完整显示' },
      ],
      first.fit,
      (v) => setFit(store, ids(), v),
    );
    track(fitSeg, () => store.selectedItems[0]?.fit ?? 'cover');

    out.push(
      section(
        '裁剪',
        fitSeg,
        row(
          button(actions.isCropping() ? '裁剪中…' : '手动裁剪', {
            icon: 'crop',
            variant: 'primary',
            onClick: () => actions.onEnterCrop(first.id),
          }),
          button('恢复原图', { icon: 'cropReset', onClick: () => resetItemCrop(store, ids()) }),
        ),
        h(
          'div',
          { class: 'chips' },
          h('button', { class: 'chip', type: 'button', text: '自由', onClick: () => cropAspect(store, first.id, null) }),
          ...ASPECTS.map((a) =>
            h('button', {
              class: 'chip',
              type: 'button',
              text: a.label,
              onClick: () => cropAspect(store, first.id, a.value),
            }),
          ),
        ),
      ),
    );

    const radius = slider({
      label: '圆角（连续曲率）',
      min: 0,
      max: 120,
      value: first.style.radius,
      onInput: (v) => {
        const set = new Set(ids());
        store.apply((doc) => {
          for (const it of doc.items) if (set.has(it.id)) it.style.radius = v;
        });
      },
      onCommit: (v) => patchStyle({ radius: v }),
    });
    track(radius, () => store.selectedItems[0]?.style.radius ?? 0);

    const strokeW = slider({
      label: '描边',
      min: 0,
      max: 24,
      value: first.style.strokeWidth,
      onInput: (v) => {
        const set = new Set(ids());
        store.apply((doc) => {
          for (const it of doc.items) if (set.has(it.id)) it.style.strokeWidth = v;
        });
      },
      onCommit: (v) => patchStyle({ strokeWidth: v }),
    });
    track(strokeW, () => store.selectedItems[0]?.style.strokeWidth ?? 0);

    const strokeColor = colorBox(first.style.strokeColor, (v) => patchStyle({ strokeColor: v }));

    const opacity = slider({
      label: '不透明度',
      min: 0.05,
      max: 1,
      step: 0.01,
      value: first.style.opacity,
      format: (v) => `${Math.round(v * 100)}%`,
      onInput: (v) => {
        const set = new Set(ids());
        store.apply((doc) => {
          for (const it of doc.items) if (set.has(it.id)) it.style.opacity = v;
        });
      },
      onCommit: (v) => patchStyle({ opacity: v }),
    });
    track(opacity, () => store.selectedItems[0]?.style.opacity ?? 1);

    const styleChildren: Array<HTMLElement> = [radius, opacity, row(strokeW, strokeColor)];
    styleChildren.push(
      toggleRow('投影', first.style.shadow, (v) => {
        patchStyle({ shadow: v });
        rebuild();
      }),
    );
    if (first.style.shadow) {
      const blur = slider({
        label: '模糊',
        min: 0,
        max: 60,
        value: first.style.shadowBlur,
        onCommit: (v) => patchStyle({ shadowBlur: v }),
      });
      track(blur, () => store.selectedItems[0]?.style.shadowBlur ?? 0);
      styleChildren.push(blur);
    }
    out.push(section('外观', ...styleChildren));

    return out;
  }

  function buildAlign(): HTMLElement | null {
    if (store.selectedItems.length < 2) return null;
    const grid = h(
      'div',
      { class: 'align-grid' },
      ...[
        ['alignLeft', '左对齐', 'left'],
        ['alignCenterH', '水平居中', 'centerH'],
        ['alignRight', '右对齐', 'right'],
        ['alignTop', '顶对齐', 'top'],
        ['alignCenterV', '垂直居中', 'centerV'],
        ['alignBottom', '底对齐', 'bottom'],
        ['distH', '水平等距', 'distH'],
        ['distV', '垂直等距', 'distV'],
      ].map(([ic, title, kind]) =>
        iconButton(ic, title, () => alignItems(store, ids(), kind as AlignKind)),
      ),
    );
    return section('对齐与分布', grid);
  }

  const ids = (): string[] => store.selectedItems.map((i) => i.id);

  function patchStyle(patch: Partial<ItemStyle>): void {
    const set = new Set(ids());
    store.commit((doc) => {
      for (const item of doc.items) {
        if (!set.has(item.id)) continue;
        item.style = { ...DEFAULT_STYLE, ...item.style, ...patch };
      }
    }, 'style');
  }

  function rebuild(): void {
    updaters = [];
    body.replaceChildren();
    for (const el of buildLayout()) body.append(el);
    body.append(buildCanvas());
    const align = buildAlign();
    if (align) body.append(align);
    for (const el of buildItem()) body.append(el);
  }

  function refresh(): void {
    const next = sig();
    if (next !== signature) {
      signature = next;
      rebuild();
      return;
    }
    for (const fn of updaters) fn();
  }

  store.subscribe(refresh);
  signature = sig();
  rebuild();
  return { el: root, refresh };
}
