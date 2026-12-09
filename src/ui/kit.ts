export type Child = Node | string | number | null | undefined | false;

export interface HAttrs {
  class?: string;
  text?: string;
  html?: string;
  title?: string;
  style?: string | Partial<CSSStyleDeclaration> & Record<string, string>;
  dataset?: Record<string, string>;
  [key: string]: unknown;
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: HAttrs | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = String(v);
      else if (k === 'text') el.textContent = String(v);
      else if (k === 'html') el.innerHTML = String(v);
      else if (k === 'style') {
        if (typeof v === 'string') el.style.cssText = v;
        else Object.assign(el.style, v);
      } else if (k === 'dataset') {
        for (const [dk, dv] of Object.entries(v as Record<string, string>)) el.dataset[dk] = dv;
      } else if (k.startsWith('on') && typeof v === 'function') {
        el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
      } else if (typeof v === 'boolean') {
        if (v) el.setAttribute(k, '');
      } else {
        el.setAttribute(k, String(v));
      }
    }
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === 'number' ? String(c) : c);
  }
  return el;
}

export function clear(el: HTMLElement): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

/* ───────────────────────────── 图标 ───────────────────────────── */

const ICONS: Record<string, string> = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 16-5-5-6 6-3-3-4 4"/>',
  download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 20h16"/>',
  upload: '<path d="M12 20V8"/><path d="m7 13 5-5 5 5"/><path d="M4 4h16"/>',
  undo: '<path d="M4 10h9a5 5 0 0 1 0 10H8"/><path d="m8 6-4 4 4 4"/>',
  redo: '<path d="M20 10h-9a5 5 0 0 0 0 10h5"/><path d="m16 6 4 4-4 4"/>',
  crop: '<path d="M6 3v13a2 2 0 0 0 2 2h13"/><path d="M18 21V8a2 2 0 0 0-2-2H3"/>',
  rotate: '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18"/><path d="M10.6 6.2A9.7 9.7 0 0 1 12 6c6.4 0 10 6 10 6a17 17 0 0 1-3 3.6"/><path d="M6.3 7.9A16 16 0 0 0 2 12s3.6 6 10 6a9.6 9.6 0 0 0 3.9-.8"/>',
  lock: '<rect x="4.5" y="10" width="15" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="4.5" y="10" width="15" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 7.5-2"/>',
  trash: '<path d="M4 7h16"/><path d="M9 7V5h6v2"/><path d="M6 7l1 13h10l1-13"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M15 5H6a2 2 0 0 0-2 2v9"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  rows: '<rect x="3" y="4" width="18" height="6" rx="1"/><rect x="3" y="14" width="18" height="6" rx="1"/>',
  cols: '<rect x="4" y="3" width="6" height="18" rx="1"/><rect x="14" y="3" width="6" height="18" rx="1"/>',
  masonry: '<rect x="3" y="3" width="8" height="10" rx="1"/><rect x="13" y="3" width="8" height="6" rx="1"/><rect x="3" y="15" width="8" height="6" rx="1"/><rect x="13" y="11" width="8" height="10" rx="1"/>',
  free: '<path d="M4 15l5-8 5 6 6-3"/><circle cx="5" cy="18" r="1.4"/><circle cx="19" cy="9" r="1.4"/>',
  alignLeft: '<path d="M4 4v16"/><rect x="7" y="6" width="12" height="4" rx="1"/><rect x="7" y="14" width="8" height="4" rx="1"/>',
  alignCenterH: '<path d="M12 4v16"/><rect x="4" y="6" width="16" height="4" rx="1"/><rect x="7" y="14" width="10" height="4" rx="1"/>',
  alignRight: '<path d="M20 4v16"/><rect x="5" y="6" width="12" height="4" rx="1"/><rect x="9" y="14" width="8" height="4" rx="1"/>',
  alignTop: '<path d="M4 4h16"/><rect x="6" y="7" width="4" height="12" rx="1"/><rect x="14" y="7" width="4" height="8" rx="1"/>',
  alignCenterV: '<path d="M4 12h16"/><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="7" width="4" height="10" rx="1"/>',
  alignBottom: '<path d="M4 20h16"/><rect x="6" y="5" width="4" height="12" rx="1"/><rect x="14" y="9" width="4" height="8" rx="1"/>',
  distH: '<path d="M4 4v16M20 4v16"/><rect x="9" y="6" width="6" height="12" rx="1"/>',
  distV: '<path d="M4 4h16M4 20h16"/><rect x="6" y="9" width="12" height="6" rx="1"/>',
  fit: '<path d="M4 9V4h5"/><path d="M20 15v5h-5"/><path d="M20 9V4h-5"/><path d="M4 15v5h5"/>',
  zoomIn: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4M11 8v6M8 11h6"/>',
  zoomOut: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4M8 11h6"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z"/><path d="M18.5 16.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8Z"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/>',
  check: '<path d="m5 13 4 4 10-10"/>',
  warning: '<path d="M12 4l9 16H3Z"/><path d="M12 10v4M12 17h.01"/>',
  dot: '<circle cx="12" cy="12" r="4"/>',
  file: '<path d="M6 3h8l4 4v14H6Z"/><path d="M14 3v4h4"/>',
  flipH: '<path d="M12 3v18"/><path d="M8 7 4 12l4 5"/><path d="m16 7 4 5-4 5"/>',
  flipV: '<path d="M3 12h18"/><path d="m7 8 5-4 5 4"/><path d="m7 16 5 4 5-4"/>',
  cropReset: '<path d="M6 3v13a2 2 0 0 0 2 2h13"/><path d="M18 21V8a2 2 0 0 0-2-2H3"/><path d="M9 9h6v6H9z"/>',
  hand: '<path d="M8 12V6.5a1.5 1.5 0 0 1 3 0V11"/><path d="M11 11V5.5a1.5 1.5 0 0 1 3 0V11"/><path d="M14 11V7a1.5 1.5 0 0 1 3 0v7a6 6 0 0 1-6 6h-1a5 5 0 0 1-4-2l-3-4"/><path d="M8 12v3"/>',
  cursor: '<path d="m5 3 6 18 2.5-7.5L21 11Z"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>',
  magnet: '<path d="M6 3v9a6 6 0 0 0 12 0V3"/><path d="M6 7.5h4"/><path d="M14 7.5h4"/>',
  chevronLeft: '<path d="m14 6-6 6 6 6"/>',
  chevronRight: '<path d="m10 6 6 6-6 6"/>',
  // 灯泡：快捷键与说明（原来用的 settings 齿轮带放射线，看着像太阳）
  bulb: '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7V18h8v-3.3A7 7 0 0 0 12 2Z"/>',
};

/** 实心图标：品牌 logo 这类靠填充表达、描边画不出来 */
const SOLID_ICONS: Record<string, string> = {
  // GitHub 官方 mark（24×24，实心）
  github:
    '<path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12Z"/>',
};

export function icon(name: string, size = 16): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.6');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const solid = SOLID_ICONS[name];
  if (solid) {
    svg.setAttribute('fill', 'currentColor');
    svg.removeAttribute('stroke');
    svg.innerHTML = solid;
  } else {
    svg.innerHTML = ICONS[name] ?? ICONS.dot;
  }
  return svg;
}

/* ───────────────────────────── 提示 ───────────────────────────── */

let toastHost: HTMLElement | null = null;

export function toast(message: string, kind: 'info' | 'warn' | 'error' | 'ok' = 'info', ms = 2600): void {
  if (!toastHost) {
    toastHost = h('div', { class: 'toast-host' });
    document.body.append(toastHost);
  }
  const node = h(
    'div',
    { class: `toast toast--${kind}` },
    icon(kind === 'error' || kind === 'warn' ? 'warning' : kind === 'ok' ? 'check' : 'dot', 14),
    h('span', { text: message }),
  );
  toastHost.append(node);
  requestAnimationFrame(() => node.classList.add('is-in'));
  window.setTimeout(() => {
    node.classList.remove('is-in');
    window.setTimeout(() => node.remove(), 240);
  }, ms);
}

/* ───────────────────────────── 通用控件 ───────────────────────────── */

export interface ModalHandle {
  root: HTMLElement;
  body: HTMLElement;
  footer: HTMLElement;
  close: () => void;
}

export function openModal(opts: {
  title: string;
  subtitle?: string;
  width?: number;
  onClose?: () => void;
}): ModalHandle {
  const body = h('div', { class: 'modal__body' });
  const footer = h('div', { class: 'modal__footer' });
  const closeBtn = h('button', { class: 'icon-btn', title: '关闭' }, icon('close', 16));
  const panel = h(
    'div',
    { class: 'modal__panel', style: { width: `${opts.width ?? 520}px` } },
    h(
      'header',
      { class: 'modal__head' },
      h('div', {}, h('h2', { class: 'modal__title', text: opts.title }), opts.subtitle ? h('p', { class: 'modal__sub', text: opts.subtitle }) : null),
      closeBtn,
    ),
    body,
    footer,
  );
  const root = h('div', { class: 'modal' }, panel);
  const close = (): void => {
    root.classList.remove('is-open');
    window.setTimeout(() => root.remove(), 180);
    document.removeEventListener('keydown', onKey);
    opts.onClose?.();
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  };
  closeBtn.addEventListener('click', close);
  root.addEventListener('pointerdown', (e) => {
    if (e.target === root) close();
  });
  document.addEventListener('keydown', onKey);
  document.body.append(root);
  requestAnimationFrame(() => root.classList.add('is-open'));
  return { root, body, footer, close };
}

export function confirmDialog(title: string, message: string, okText = '确定'): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: boolean): void => {
      if (done) return;
      done = true;
      resolve(v);
      modal.close();
    };
    const modal = openModal({ title, width: 400, onClose: () => finish(false) });
    modal.body.append(h('p', { class: 'confirm-text', text: message }));
    modal.footer.append(
      button('取消', { variant: 'ghost', onClick: () => finish(false) }),
      button(okText, { variant: 'danger', onClick: () => finish(true) }),
    );
  });
}

export function button(
  label: string,
  opts: {
    variant?: 'primary' | 'ghost' | 'danger' | 'soft';
    icon?: string;
    onClick?: (e: MouseEvent) => void;
    title?: string;
    disabled?: boolean;
    full?: boolean;
  } = {},
): HTMLButtonElement {
  const el = h(
    'button',
    {
      class: `btn btn--${opts.variant ?? 'soft'}${opts.full ? ' btn--full' : ''}`,
      title: opts.title ?? label,
      type: 'button',
    },
    opts.icon ? icon(opts.icon, 15) : null,
    h('span', { text: label }),
  );
  if (opts.disabled) el.disabled = true;
  if (opts.onClick) el.addEventListener('click', opts.onClick);
  return el;
}

export function iconButton(
  name: string,
  title: string,
  onClick: (e: MouseEvent) => void,
  opts: { active?: boolean; danger?: boolean; size?: number } = {},
): HTMLButtonElement {
  const el = h(
    'button',
    { class: `icon-btn${opts.active ? ' is-active' : ''}${opts.danger ? ' is-danger' : ''}`, title, type: 'button' },
    icon(name, opts.size ?? 16),
  );
  el.addEventListener('click', onClick);
  return el;
}

export function segmented<T extends string>(
  options: Array<{ value: T; label?: string; icon?: string; title?: string }>,
  value: T,
  onChange: (v: T) => void,
): HTMLElement & { setValue: (v: T) => void } {
  const root = h('div', { class: 'seg' });
  const buttons = new Map<T, HTMLButtonElement>();
  const setActive = (v: T): void => {
    for (const [k, b] of buttons) b.classList.toggle('is-active', k === v);
  };
  for (const opt of options) {
    const b = h(
      'button',
      {
        class: `seg__btn${opt.value === value ? ' is-active' : ''}`,
        title: opt.title ?? opt.label ?? opt.value,
        type: 'button',
      },
      opt.icon ? icon(opt.icon, 15) : null,
      opt.label ? h('span', { text: opt.label }) : null,
    );
    b.addEventListener('click', () => {
      if (b.classList.contains('is-active')) return;
      // 点击即落选中态：不能指望外部再调 setValue，对话框里没有 updater
      setActive(opt.value);
      onChange(opt.value);
    });
    buttons.set(opt.value, b);
    root.append(b);
  }
  return Object.assign(root, { setValue: setActive });
}

export function slider(opts: {
  label: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  format?: (v: number) => string;
  onInput?: (v: number) => void;
  onCommit?: (v: number) => void;
}): HTMLElement & { setValue: (v: number) => void } {
  const fmt = opts.format ?? ((v: number) => String(v));
  const output = h('span', { class: 'slider__value', text: fmt(opts.value) });
  const input = h('input', {
    class: 'slider__input',
    type: 'range',
    min: String(opts.min),
    max: String(opts.max),
    step: String(opts.step ?? 1),
    value: String(opts.value),
  });
  input.addEventListener('input', () => {
    const v = Number(input.value);
    output.textContent = fmt(v);
    opts.onInput?.(v);
  });
  input.addEventListener('change', () => opts.onCommit?.(Number(input.value)));
  const root = h(
    'div',
    { class: 'slider' },
    h('div', { class: 'slider__head' }, h('span', { class: 'slider__label', text: opts.label }), output),
    input,
  );
  return Object.assign(root, {
    setValue(v: number) {
      input.value = String(v);
      output.textContent = fmt(v);
    },
  });
}

export function numberBox(opts: {
  label?: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  onChange: (v: number) => void;
}): HTMLElement & { setValue: (v: number) => void } {
  const input = h('input', {
    class: 'numbox__input',
    type: 'number',
    value: String(Math.round(opts.value * 100) / 100),
    min: opts.min !== undefined ? String(opts.min) : undefined,
    max: opts.max !== undefined ? String(opts.max) : undefined,
    step: String(opts.step ?? 1),
  });
  const commit = (): void => {
    let v = Number(input.value);
    if (!Number.isFinite(v)) v = opts.value;
    if (opts.min !== undefined) v = Math.max(opts.min, v);
    if (opts.max !== undefined) v = Math.min(opts.max, v);
    input.value = String(v);
    opts.onChange(v);
  };
  input.addEventListener('change', commit);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      commit();
      input.blur();
    }
  });
  const root = h(
    'label',
    { class: 'numbox' },
    opts.label ? h('span', { class: 'numbox__label', text: opts.label }) : null,
    input,
    opts.suffix ? h('span', { class: 'numbox__suffix', text: opts.suffix }) : null,
  );
  return Object.assign(root, {
    setValue(v: number) {
      if (document.activeElement !== input) input.value = String(Math.round(v * 100) / 100);
    },
  });
}

export function toggleRow(label: string, checked: boolean, onChange: (v: boolean) => void): HTMLElement {
  const input = h('input', { type: 'checkbox', class: 'switch', checked });
  input.addEventListener('change', () => onChange(input.checked));
  return h('label', { class: 'switch-row' }, h('span', { text: label }), input);
}

export function colorBox(value: string, onChange: (v: string) => void): HTMLElement {
  const input = h('input', { class: 'colorbox', type: 'color', value: value.startsWith('#') ? value : '#ffffff' });
  input.addEventListener('input', () => onChange(input.value));
  return input;
}

export function section(title: string, ...children: Child[]): HTMLElement {
  return h('section', { class: 'panel-section' }, h('h3', { class: 'panel-section__title', text: title }), ...children);
}

export function row(...children: Child[]): HTMLElement {
  return h('div', { class: 'row' }, ...children);
}

export function hint(text: string): HTMLElement {
  return h('p', { class: 'hint', text });
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
