import { Box, Group, Image as LeaferImage, Leafer, Line, Path as LeaferPath, Rect } from 'leafer-ui';
import { setOrder } from '../app/commands';
import type { Store } from '../app/store';
import { panCrop, resizeCrop } from '../core/crop';
import {
  clamp,
  pointInRect,
  rBottom,
  rCX,
  rCY,
  rRight,
  rect,
  rotatePoint,
  unionRect,
  rotatedBounds,
} from '../core/geometry';
import { dominantAxis, pushApartItems } from '../core/push';
import { snapMove, snapResize, snapResizeDelta, type SnapContext } from '../core/snap';
import { clampRadius, squirclePath } from '../core/squircle';
import { allowsFreeTransform, type Doc, type ImageItem, type Rect as IRect } from '../core/types';

export type HandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export type CursorMode = 'select' | 'crop' | 'hand';

interface Viewport {
  x: number;
  y: number;
  scale: number;
}

type Interaction =
  | { kind: 'none' }
  | { kind: 'pan'; startClient: { x: number; y: number }; startView: Viewport }
  | {
      kind: 'move';
      startWorld: { x: number; y: number };
      frames: Map<string, IRect>;
      /** 交互开始时所有图层的 frame 快照，用于每帧重算「防遮挡」而不产生累积漂移 */
      all: Map<string, IRect>;
    }
  | {
      kind: 'resize';
      handle: HandleId;
      startFrame: IRect;
      rotation: number;
      singleId: string;
      all: Map<string, IRect>;
    }
  | {
      kind: 'resizeGroup';
      handle: HandleId;
      startBounds: IRect;
      frames: Map<string, IRect>;
      all: Map<string, IRect>;
    }
  | {
      kind: 'rotate';
      center: { x: number; y: number };
      startAngle: number;
      frames: Map<string, { frame: IRect; rotation: number }>;
      all: Map<string, IRect>;
    }
  | {
      /** 自动排列模式下拖图 = 换序：位置由布局决定，不跟着指针乱跑 */
      kind: 'reorder';
      id: string;
      /** 手势开始时的图层顺序 */
      order: string[];
      /** 手势开始时的格子位置，用来把指针位置映射成插入序号（冻结后不会来回跳） */
      slots: Map<string, IRect>;
      last: number;
    }
  | { kind: 'cropMove'; startWorld: { x: number; y: number }; startCrop: IRect; startFrame: IRect }
  | {
      kind: 'cropResize';
      handle: HandleId;
      /** 按下时指针的世界坐标：位移必须相对它算，不能相对 frame 左上角 */
      startWorld: { x: number; y: number };
      startFrame: IRect;
      startCrop: IRect;
    }
  | { kind: 'marquee'; startWorld: { x: number; y: number } };

const HANDLE = 9;
const ROTATE_OFFSET = 26;
const MIN_SIZE = 8;

export class Stage {
  readonly leafer: Leafer;
  readonly world: Group;
  private paper: Rect;
  private content: Group;
  private overlay: Group;
  private selectionUI: Group;
  private guidesUI: Group;
  private cropUI: Group;
  private marqueeUI: Rect;

  private nodes = new Map<string, { box: Box; img: LeaferImage; mask: LeaferPath; stroke: LeaferPath }>();
  private pathCache = new Map<string, string>();
  private view: Viewport = { x: 0, y: 0, scale: 1 };
  private interaction: Interaction = { kind: 'none' };
  private cursorMode: CursorMode = 'select';
  private cropId: string | null = null;
  private cropBackup: ImageItem | null = null;
  private spaceDown = false;
  private altDown = false;

  onViewChange?: () => void;
  onHint?: (text: string) => void;

  constructor(
    private host: HTMLElement,
    private store: Store,
  ) {
    // move/zoom 交给自己的指针逻辑处理，这里用配置位关掉内置平移缩放
    const config = {
      view: host,
      width: host.clientWidth || 800,
      height: host.clientHeight || 600,
      pixelRatio: Math.min(2, window.devicePixelRatio || 1),
      move: false,
      zoom: false,
    } as unknown as ConstructorParameters<typeof Leafer>[0];
    this.leafer = new Leafer(config);

    this.world = new Group({ x: 40, y: 40, scaleX: 1, scaleY: 1 });
    this.paper = new Rect({
      x: 0,
      y: 0,
      width: 1080,
      height: 1080,
      fill: undefined,
      stroke: 'rgba(255,255,255,0.16)',
      strokeWidth: 1,
    });
    this.content = new Group();
    this.overlay = new Group();
    this.selectionUI = new Group();
    this.guidesUI = new Group();
    this.cropUI = new Group({ visible: false });
    this.marqueeUI = new Rect({
      visible: false,
      fill: 'rgba(90,160,255,0.12)',
      stroke: '#5aa0ff',
      strokeWidth: 1,
      hittable: false,
    });

    this.world.add(this.paper);
    this.world.add(this.content);
    this.overlay.add(this.marqueeUI);
    this.overlay.add(this.guidesUI);
    this.overlay.add(this.cropUI);
    this.overlay.add(this.selectionUI);
    this.world.add(this.overlay);
    this.leafer.add(this.world);

    this.bindEvents();
    this.store.subscribe(() => this.render());
    this.render();
    this.fitView();
    window.addEventListener('resize', () => this.resize());
  }

  resize(): void {
    this.leafer.resize({ width: this.host.clientWidth, height: this.host.clientHeight });
  }

  // ───────────────────────────── 视图 ─────────────────────────────

  get zoom(): number {
    return this.view.scale;
  }

  private applyView(): void {
    this.world.x = this.view.x;
    this.world.y = this.view.y;
    this.world.scaleX = this.view.scale;
    this.world.scaleY = this.view.scale;
    this.paper.strokeWidth = 1 / this.view.scale;
    this.renderOverlay();
    this.onViewChange?.();
  }

  /** 画布在屏幕上的实际尺寸（自适应同步后的 canvas 宽高，含最小尺寸） */
  private canvasDims(): { w: number; h: number } {
    const c = this.store.doc.canvas;
    return { w: Math.max(1, c.width), h: Math.max(1, c.height) };
  }

  fitView(): void {
    const { w: cw, h: ch } = this.canvasDims();
    const pad = 64;
    const w = Math.max(100, cw + pad * 2);
    const h = Math.max(100, ch + pad * 2);
    const hostW = this.host.clientWidth || 800;
    const hostH = this.host.clientHeight || 600;
    const scale = clamp(Math.min(hostW / w, hostH / h), 0.05, 4);
    this.view = {
      scale,
      x: (hostW - cw * scale) / 2,
      y: (hostH - ch * scale) / 2,
    };
    this.applyView();
  }

  /** 保持当前缩放，把画布重新居中（画布尺寸变化后调用） */
  centerView(): void {
    const { w: cw, h: ch } = this.canvasDims();
    const hostW = this.host.clientWidth || 800;
    const hostH = this.host.clientHeight || 600;
    this.view.x = (hostW - cw * this.view.scale) / 2;
    this.view.y = (hostH - ch * this.view.scale) / 2;
    this.applyView();
  }

  /** 画布尺寸变化后重新取景：装得下就居中，装不下就整体缩放到可见 */
  reframe(): void {
    const { w: cw, h: ch } = this.canvasDims();
    const hostW = this.host.clientWidth || 800;
    const hostH = this.host.clientHeight || 600;
    const fits = cw * this.view.scale <= hostW - 24 && ch * this.view.scale <= hostH - 24;
    if (fits) this.centerView();
    else this.fitView();
  }

  zoomAt(factor: number, clientX: number, clientY: number): void {
    const next = clamp(this.view.scale * factor, 0.05, 12);
    const r = (this.leafer.view as HTMLElement).getBoundingClientRect();
    const cx = clientX - r.left;
    const cy = clientY - r.top;
    const wx = (cx - this.view.x) / this.view.scale;
    const wy = (cy - this.view.y) / this.view.scale;
    this.view.scale = next;
    this.view.x = cx - wx * next;
    this.view.y = cy - wy * next;
    this.applyView();
  }

  setZoom(z: number): void {
    const r = (this.leafer.view as HTMLElement).getBoundingClientRect();
    this.zoomAt(z / this.view.scale, r.left + r.width / 2, r.top + r.height / 2);
  }

  private worldFromEvent(e: { clientX: number; clientY: number }): { x: number; y: number } {
    const r = (this.leafer.view as HTMLElement).getBoundingClientRect();
    return {
      x: (e.clientX - r.left - this.view.x) / this.view.scale,
      y: (e.clientY - r.top - this.view.y) / this.view.scale,
    };
  }

  // ───────────────────────────── 渲染 ─────────────────────────────

  render(): void {
    const doc = this.store.doc;
    if (doc.canvas.background) {
      this.paper.fill = doc.canvas.background;
    } else {
      this.paper.fill = 'rgba(255,255,255,0.03)';
    }
    const { w, h } = this.canvasDims();
    this.paper.width = w;
    this.paper.height = h;

    const alive = new Set<string>();
    for (const item of doc.items) {
      alive.add(item.id);
      let node = this.nodes.get(item.id);
      if (!node) node = this.createNode(item);
      this.updateNode(node, item);
    }
    for (const [id, node] of this.nodes) {
      if (!alive.has(id)) {
        node.box.remove();
        this.nodes.delete(id);
      }
    }
    this.renderOverlay();
  }

  private createNode(item: ImageItem): { box: Box; img: LeaferImage; mask: LeaferPath; stroke: LeaferPath } {
    const img = new LeaferImage({ url: item.url, x: 0, y: 0, width: 100, height: 100 });
    // 连续曲率圆角：一个 path 当遮罩裁剪图片，另一个 path 画描边
    const mask = new LeaferPath({ path: 'M0 0 H100 V100 H0 Z', fill: '#000', hittable: false });
    mask.mask = 'clipping-path' as never;
    const stroke = new LeaferPath({ path: 'M0 0 H100 V100 H0 Z', fill: undefined, hittable: false });
    const box = new Box({
      x: item.frame.x,
      y: item.frame.y,
      width: item.frame.w,
      height: item.frame.h,
      origin: 'center',
      // Leafer 的合法值是 'show' | 'hide' | 'scroll'；写成 'visible' 会被当成默认值，
      // 子节点的投影（描边层的 shadow 画在框外）就被裁掉了——这正是「投影无效」的根因。
      // 图片本身由 mask 裁剪，不需要靠 overflow。
      overflow: 'show',
      hittable: false,
      editable: false,
    });
    // 顺序有讲究：描边层在最下面当边框，遮罩只作用于它之后的节点，图片最后画在上面
    box.add(stroke);
    box.add(mask);
    box.add(img);
    img.on('image.error' as never, () => {
      this.onHint?.('图片解码失败：' + item.name);
    });
    this.content.add(box);
    this.nodes.set(item.id, { box, img, mask, stroke });
    return { box, img, mask, stroke };
  }

  private updateNode(
    node: { box: Box; img: LeaferImage; mask: LeaferPath; stroke: LeaferPath },
    item: ImageItem,
  ): void {
    const f = item.frame;
    const kx = f.w / Math.max(1e-6, item.crop.w);
    const ky = f.h / Math.max(1e-6, item.crop.h);
    const box = node.box;
    box.x = f.x;
    box.y = f.y;
    box.width = Math.max(1, f.w);
    box.height = Math.max(1, f.h);
    box.rotation = item.rotation;
    box.visible = !item.hidden;
    box.opacity = item.style.opacity;
    // 阴影必须挂在一个「有形状」的节点上：box 自己什么都不画，挂上去等于没有。
    // 描边层正好是一整块 squircle 实心，挂在它身上最稳（图片在它上面，不受影响）。
    node.stroke.shadow = item.style.shadow
      ? {
          x: item.style.shadowX,
          y: item.style.shadowY,
          blur: item.style.shadowBlur,
          color: item.style.shadowColor,
        }
      : undefined;

    // 连续曲率圆角（苹果同款）；半径 0 时是直角，描边依然要画出来
    const w = Math.max(1, f.w);
    const h = Math.max(1, f.h);
    const radius = clampRadius(w, h, item.style.radius);
    const sw = Math.max(0, item.style.strokeWidth);
    // 量化到 2px 一档：拖动时只有跨档才重建路径，避免每帧拼几百个点
    const key = `${Math.round(w / 2) * 2}x${Math.round(h / 2) * 2}r${Math.round(radius / 2) * 2}s${Math.round(sw)}`;
    if (this.pathCache.get(item.id) !== key) {
      // 描边层：整个外轮廓的实心填充，它自己就是边框
      node.stroke.path = squirclePath(w, h, radius);
      // 遮罩：图片被裁到内缩 sw 的轮廓，于是描边色正好露出 sw 宽的一圈
      node.mask.path = squirclePath(
        Math.max(1, w - sw * 2),
        Math.max(1, h - sw * 2),
        Math.max(0, radius - sw),
      );
      node.mask.x = sw;
      node.mask.y = sw;
      this.pathCache.set(item.id, key);
    }
    // 描边层始终存在：sw>0 时它就是边框；sw=0 时它被图片完全盖住，
    // 只用来投阴影（所以给一个近乎透明的填充，保证有形状可投影）。
    node.stroke.fill = sw > 0 ? item.style.strokeColor : 'rgba(0,0,0,0.004)';
    node.stroke.visible = true;

    const img = node.img;
    img.url = item.url;
    img.width = Math.max(1, item.srcW * kx);
    img.height = Math.max(1, item.srcH * ky);
    img.x = -item.crop.x * kx;
    img.y = -item.crop.y * ky;
    // 翻转：绕「框中心」镜像（origin 是节点自身中心，所以位置要一起镜像过去）
    // 缩放（翻转）要以自身中心为原点，否则 scaleX=-1 会以左上角为轴把图甩到框外
    img.origin = 'center';
    const flipX = Boolean(item.style.flipX);
    const flipY = Boolean(item.style.flipY);
    img.scaleX = flipX ? -1 : 1;
    img.scaleY = flipY ? -1 : 1;
    if (flipX) img.x = w - img.x - img.width;
    if (flipY) img.y = h - img.y - img.height;
    img.visible = true;
  }

  // ───────────────────────────── 叠加层 ─────────────────────────────

  private scaleComp(): number {
    return 1 / this.view.scale;
  }

  private handlePoints(b: IRect, rotation: number) {
    const k = this.scaleComp();
    const hs = HANDLE * k;
    const pts: Array<{ id: HandleId; x: number; y: number }> = [
      { id: 'nw', x: b.x, y: b.y },
      { id: 'n', x: b.x + b.w / 2, y: b.y },
      { id: 'ne', x: b.x + b.w, y: b.y },
      { id: 'e', x: b.x + b.w, y: b.y + b.h / 2 },
      { id: 'se', x: b.x + b.w, y: b.y + b.h },
      { id: 's', x: b.x + b.w / 2, y: b.y + b.h },
      { id: 'sw', x: b.x, y: b.y + b.h },
      { id: 'w', x: b.x, y: b.y + b.h / 2 },
    ];
    const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    const out = pts.map((p) => ({ ...rotatePoint({ x: p.x, y: p.y }, c, rotation), id: p.id }));
    const rot = rotatePoint({ x: c.x, y: b.y - ROTATE_OFFSET * k }, c, rotation);
    return { handles: out, rotate: rot, size: hs, center: c };
  }

  private renderOverlay(): void {
    this.selectionUI.removeAll();
    // 拖拽（含裁剪、吸附）过程中不要清参考线：吸附线由指针流程自己管，
    // 否则拖动中任何一次重绘（如自动保存提交）都会把参考线抹掉
    if (this.interaction.kind === 'none') this.guidesUI.removeAll();
    const doc = this.store.doc;
    this.cropUI.visible = !!this.cropId;
    if (this.cropId) this.drawCrop(doc);

    const sel = this.store.selectedItems.filter((i) => !i.hidden);
    if (!sel.length || this.cropId) {
      this.selectionUI.visible = false;
      return;
    }
    this.selectionUI.visible = true;

    const single = sel.length === 1;
    const b = single ? sel[0].frame : unionRect(sel.map((i) => rotatedBounds(i.frame, i.rotation)));
    const rotation = single ? sel[0].rotation : 0;
    const { handles, rotate } = this.handlePoints(b, rotation);
    const k = this.scaleComp();

    const outline = new Rect({
      x: b.x,
      y: b.y,
      width: b.w,
      height: b.h,
      origin: 'center',
      rotation,
      fill: undefined,
      stroke: '#4c9aff',
      strokeWidth: 1.5 * k,
      hittable: false,
    });
    this.selectionUI.add(outline);

    // 自动排列模式下尺寸和角度由布局决定，不画变换把手（关闭「防止遮挡」后允许自由摆放）
    const transformable = allowsFreeTransform(doc);
    for (const h of transformable ? handles : []) {
      this.selectionUI.add(
        new Rect({
          x: h.x - (HANDLE * k) / 2,
          y: h.y - (HANDLE * k) / 2,
          width: HANDLE * k,
          height: HANDLE * k,
          fill: '#ffffff',
          stroke: '#4c9aff',
          strokeWidth: 1 * k,
          cornerRadius: 2 * k,
          hittable: false,
        }),
      );
    }

    if (single && transformable) {
      const topCenter = rotatePoint(
        { x: b.x + b.w / 2, y: b.y },
        { x: b.x + b.w / 2, y: b.y + b.h / 2 },
        rotation,
      );
      this.selectionUI.add(
        new Line({
          points: [rotate.x, rotate.y, topCenter.x, topCenter.y],
          stroke: '#4c9aff',
          strokeWidth: 1 * k,
          hittable: false,
        }),
      );
      this.selectionUI.add(
        new Rect({
          x: rotate.x - (11 * k) / 2,
          y: rotate.y - (11 * k) / 2,
          width: 11 * k,
          height: 11 * k,
          fill: '#4c9aff',
          cornerRadius: 11 * k,
          hittable: false,
        }),
      );
    }
  }

  private drawGuides(gx: number[], gy: number[], marks: Array<[number, number, number, number]>): void {
    this.guidesUI.removeAll();
    const k = this.scaleComp();
    const { w: cw, h: ch } = this.canvasDims();
    for (const x of gx) {
      this.guidesUI.add(
        new Line({
          points: [x, -ch, x, ch * 2],
          stroke: '#ffd166',
          strokeWidth: 1 * k,
          hittable: false,
        }),
      );
    }
    for (const y of gy) {
      this.guidesUI.add(
        new Line({
          points: [-cw, y, cw * 2, y],
          stroke: '#ffd166',
          strokeWidth: 1 * k,
          hittable: false,
        }),
      );
    }
    for (const m of marks) {
      this.guidesUI.add(
        new Line({
          points: [m[0], m[1], m[2], m[3]],
          stroke: '#ff8fab',
          strokeWidth: 1.5 * k,
          dashPattern: [4 * k, 3 * k],
          hittable: false,
        }),
      );
    }
  }

  private drawCrop(doc: Doc): void {
    const item = doc.items.find((i) => i.id === this.cropId);
    this.cropUI.removeAll();
    if (!item) return;
    const f = item.frame;
    const k = this.scaleComp();
    const { w: cw, h: ch } = this.canvasDims();
    // 变淡一些：裁剪时还要能看到/对齐旁边的图片
    const dim = { fill: 'rgba(8,10,14,0.34)', hittable: false, origin: 'center' as const };
    // 四块遮罩
    const rects: IRect[] = [
      rect(-cw, -ch, cw * 3, f.y + ch),
      rect(-cw, f.y + f.h, cw * 3, ch * 2),
      rect(-cw, f.y, f.x + cw, f.h),
      rect(f.x + f.w, f.y, cw * 2, f.h),
    ];
    for (const r of rects) {
      this.cropUI.add(new Rect({ ...dim, x: r.x, y: r.y, width: r.w, height: r.h }));
    }
    this.cropUI.add(
      new Rect({
        x: f.x,
        y: f.y,
        width: f.w,
        height: f.h,
        origin: 'center',
        fill: undefined,
        stroke: '#ffffff',
        strokeWidth: 1.5 * k,
        hittable: false,
      }),
    );
    // 九宫格
    for (let i = 1; i <= 2; i++) {
      this.cropUI.add(
        new Line({
          points: [f.x + (f.w * i) / 3, f.y, f.x + (f.w * i) / 3, f.y + f.h],
          stroke: 'rgba(255,255,255,0.35)',
          strokeWidth: 1 * k,
          hittable: false,
        }),
      );
      this.cropUI.add(
        new Line({
          points: [f.x, f.y + (f.h * i) / 3, f.x + f.w, f.y + (f.h * i) / 3],
          stroke: 'rgba(255,255,255,0.35)',
          strokeWidth: 1 * k,
          hittable: false,
        }),
      );
    }
    const { handles } = this.handlePoints(f, 0);
    for (const h of handles) {
      this.cropUI.add(
        new Rect({
          x: h.x - (10 * k) / 2,
          y: h.y - (10 * k) / 2,
          width: 10 * k,
          height: 10 * k,
          fill: '#ffffff',
          cornerRadius: 1.5 * k,
          hittable: false,
        }),
      );
    }
  }

  // ───────────────────────────── 命中测试 ─────────────────────────────

  private hitItem(world: { x: number; y: number }): ImageItem | null {
    const doc = this.store.doc;
    for (let i = doc.items.length - 1; i >= 0; i--) {
      const it = doc.items[i];
      if (it.hidden || it.locked) continue;
      const local = rotatePoint(world, { x: rCX(it.frame), y: rCY(it.frame) }, -it.rotation);
      if (pointInRect(local, it.frame)) return it;
    }
    return null;
  }

  /** 裁剪模式下的把手命中：直接用条目 frame 的 8 个把手（此时 hitHandle 会因 cropId 早退） */
  private hitCropHandle(world: { x: number; y: number }, b: IRect, rotation: number): HandleId | null {
    const { handles } = this.handlePoints(b, rotation);
    const thr = (HANDLE * 0.85) / this.view.scale;
    for (const h of handles) {
      if (Math.hypot(world.x - h.x, world.y - h.y) <= thr) return h.id;
    }
    return null;
  }

  private hitHandle(world: { x: number; y: number }): HandleId | 'rotate' | null {
    if (!allowsFreeTransform(this.store.doc)) return null;
    const sel = this.store.selectedItems.filter((i) => !i.hidden);
    if (!sel.length || this.cropId) return null;
    const single = sel.length === 1;
    const b = single ? sel[0].frame : unionRect(sel.map((i) => rotatedBounds(i.frame, i.rotation)));
    const rotation = single ? sel[0].rotation : 0;
    const { handles, rotate } = this.handlePoints(b, rotation);
    const thr = (HANDLE * 0.85) / this.view.scale;
    if (single && Math.hypot(world.x - rotate.x, world.y - rotate.y) <= thr) return 'rotate';
    for (const h of handles) {
      if (Math.hypot(world.x - h.x, world.y - h.y) <= thr) return h.id;
    }
    return null;
  }

  /**
   * 拖拽期间冻结的吸附上下文。
   *
   * 不能每次 pointermove 都重算：避让会挪动邻居、画布宽高又随内容自适应，
   * 吸附目标会跟着位移漂移，形成「挪一点 → 目标变 → 再挪回来」的反馈环，
   * 表现就是拖动到边角时旁边的图片来回抖。整个手势只取一次快照。
   */
  private frozenCtx: SnapContext | null = null;

  private ctxFor(exclude: Set<string>): SnapContext {
    if (!this.frozenCtx) this.frozenCtx = this.snapContext(exclude);
    return this.frozenCtx;
  }

  private snapContext(exclude: Set<string>): SnapContext {
    const doc = this.store.doc;
    const { w, h } = this.canvasDims();
    const others = doc.items
      .filter((i) => !i.hidden && !exclude.has(i.id))
      .map((i) => rotatedBounds(i.frame, i.rotation));
    return {
      others,
      // 用实际画布尺寸（关闭防遮挡后内容可自由移动，画布会随内容自适应伸缩）
      canvas: rect(0, 0, w, h),
      threshold: 8 / this.view.scale,
      thirds: true,
      spacing: true,
      padding: Math.max(0, doc.canvas.padding || 0),
      gap: Math.max(0, doc.canvas.gap || 0),
    };
  }

  // ───────────────────────────── 事件 ─────────────────────────────

  private bindEvents(): void {
    const el = this.host;
    el.style.touchAction = 'none';
    el.addEventListener('pointerdown', this.onPointerDown, true);
    el.addEventListener('pointermove', this.onPointerMove, true);
    el.addEventListener('pointerup', this.onPointerUp, true);
    el.addEventListener('pointercancel', this.onPointerUp, true);
    el.addEventListener('wheel', this.onWheel, { capture: true, passive: false });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space') this.spaceDown = true;
      this.altDown = e.altKey;
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') this.spaceDown = false;
      this.altDown = e.altKey;
    });
    el.addEventListener('dblclick', (e) => {
      const w = this.worldFromEvent(e);
      const it = this.hitItem(w);
      if (it) this.enterCrop(it.id);
    });
  }

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    if (e.ctrlKey || e.metaKey) {
      const sel = this.store.selectedItems;
      if (sel.length) {
        const factor = e.deltaY < 0 ? 1.06 : 1 / 1.06;
        this.store.beginTx();
        this.store.apply((doc) => {
          for (const id of doc.selected) {
            const it = doc.items.find((i) => i.id === id);
            if (!it) continue;
            const cx = rCX(it.frame);
            const cy = rCY(it.frame);
            const w = clamp(it.frame.w * factor, 8, 20000);
            const h = clamp(it.frame.h * factor, 8, 20000);
            it.frame = rect(cx - w / 2, cy - h / 2, w, h);
          }
        });
        this.store.endTx();
        return;
      }
    }
    this.zoomAt(e.deltaY < 0 ? 1.08 : 1 / 1.08, e.clientX, e.clientY);
  };

  /** 当前所有图层的 frame 快照（拖动开始时取一次） */
  private frameSnapshot(): Map<string, IRect> {
    return new Map(this.store.doc.items.map((i) => [i.id, { ...i.frame }] as const));
  }

  /** 恢复到快照位置：防遮挡的每一帧都从起点重算，避免推开效果累积漂移 */
  /**
   * 把「正在拖动/缩放的那几张」恢复到手势起点。
   *
   * 只恢复选中集：被推开的邻居必须保留已经被推到的位置，否则每一帧它们都会从原位
   * 重新贴着拖动图计算一次，看起来就是被拖动图「一路拖着走」。
   */
  private restoreFrames(doc: Doc, all: Map<string, IRect>, only?: Iterable<string>): void {
    const keep = only ? new Set(only) : null;
    for (const item of doc.items) {
      if (keep && !keep.has(item.id)) continue;
      const f = all.get(item.id);
      if (f) item.frame = rect(f.x, f.y, f.w, f.h);
    }
  }

  /** 防遮挡：把被 moving 这一组压住的图层推开 */
  /**
   * 把指针位置映射成插入序号（在“去掉自己之后”的顺序里）。
   * 用冻结的格子算，格子随换序移动也不会让序号来回跳。
   */
  private reorderTarget(
    it: { id: string; order: string[]; slots: Map<string, IRect> },
    w: { x: number; y: number },
  ): number {
    const rest = it.order.filter((id) => id !== it.id);
    if (!rest.length) return 0;
    let best = 0;
    let bestD = Infinity;
    rest.forEach((id, i) => {
      const r = it.slots.get(id);
      if (!r) return;
      const d = Math.hypot(w.x - (r.x + r.w / 2), w.y - (r.y + r.h / 2));
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    const r = it.slots.get(rest[best]);
    if (!r) return best;
    const dx = (w.x - (r.x + r.w / 2)) / Math.max(1, r.w);
    const dy = (w.y - (r.y + r.h / 2)) / Math.max(1, r.h);
    const after = Math.abs(dx) > Math.abs(dy) ? dx > 0 : dy > 0;
    return after ? best + 1 : best;
  }

  private pushAside(doc: Doc, moving: Iterable<string>, axis?: 'x' | 'y'): void {
    if (!doc.avoidOverlap) return;
    const pad = Math.max(0, doc.canvas.padding || 0);
    const gap = Math.max(0, doc.canvas.gap || 0);
    pushApartItems(doc.items, moving, axis ? { axis, gap, minX: pad, minY: pad } : { gap, minX: pad, minY: pad });
  }

  /** 当前拖拽的主导轴向，斜向移动时保持，避免推开方向来回翻 */
  private pushAxis: 'x' | 'y' = 'x';

  /** 拖动/缩放时沿哪个轴推开；方向由 core 按「离对方最近的一侧」决定 */
  private pushDirection(dx: number, dy: number, handle?: HandleId): 'x' | 'y' | undefined {
    if (handle) {
      if (handle.includes('e') || handle.includes('w')) return 'x';
      if (handle.includes('n') || handle.includes('s')) return 'y';
      return undefined;
    }
    this.pushAxis = dominantAxis(dx, dy, this.pushAxis);
    const v = this.pushAxis === 'x' ? dx : dy;
    if (Math.abs(v) < 0.001) return undefined;
    return this.pushAxis;
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 && e.button !== 1) return;
    // 每个手势重新取吸附快照与推开轴向
    this.frozenCtx = null;
    this.pushAxis = 'x';
    const el = this.host;
    // 合成事件、或指针已被别处捕获时这里会抛 NotFoundError；一旦抛出后面
    // 所有分支（拖动/裁剪/缩放）都不会执行，表现为「点画布没反应」。
    try {
      el.setPointerCapture?.(e.pointerId);
    } catch {
      /* 拿不到捕获也不影响后续逻辑 */
    }
    e.stopPropagation();
    e.preventDefault();
    const w = this.worldFromEvent(e);

    if (e.button === 1 || this.spaceDown || this.cursorMode === 'hand') {
      this.interaction = {
        kind: 'pan',
        startClient: { x: e.clientX, y: e.clientY },
        startView: { ...this.view },
      };
      el.style.cursor = 'grabbing';
      return;
    }

    if (this.cropId) {
      const item = this.store.doc.items.find((i) => i.id === this.cropId);
      if (!item) return;
      const h = this.hitCropHandle(w, item.frame, item.rotation);
      if (h) {
        this.interaction = {
          kind: 'cropResize',
          handle: h,
          startWorld: { x: w.x, y: w.y },
          startFrame: { ...item.frame },
          startCrop: { ...item.crop },
        };
        return;
      }
      this.interaction = {
        kind: 'cropMove',
        startWorld: w,
        startCrop: { ...item.crop },
        startFrame: { ...item.frame },
      };
      return;
    }

    // 自由模式（或自动排列下关闭「防止遮挡」）才提供变换把手；否则只允许换序
    const handle = this.hitHandle(w);
    if (handle) {
      const sel = this.store.selectedItems.filter((i) => !i.hidden);
      if (handle === 'rotate' && sel.length >= 1) {
        const b =
          sel.length === 1
            ? sel[0].frame
            : unionRect(sel.map((i) => rotatedBounds(i.frame, i.rotation)));
        const c = { x: rCX(b), y: rCY(b) };
        this.interaction = {
          kind: 'rotate',
          center: c,
          startAngle: Math.atan2(w.y - c.y, w.x - c.x),
          frames: new Map(
            sel.map((i) => [i.id, { frame: { ...i.frame }, rotation: i.rotation }] as const),
          ),
          all: this.frameSnapshot(),
        };
        this.store.beginTx();
        return;
      }
      if (sel.length === 1) {
        this.interaction = {
          kind: 'resize',
          handle: handle as HandleId,
          startFrame: { ...sel[0].frame },
          rotation: sel[0].rotation,
          singleId: sel[0].id,
          all: this.frameSnapshot(),
        };
        this.store.beginTx();
        return;
      }
      const b = unionRect(sel.map((i) => rotatedBounds(i.frame, i.rotation)));
      this.interaction = {
        kind: 'resizeGroup',
        handle: handle as HandleId,
        startBounds: b,
        frames: new Map(sel.map((i) => [i.id, { ...i.frame }] as const)),
        all: this.frameSnapshot(),
      };
      this.store.beginTx();
      return;
    }

    const item = this.hitItem(w);
    if (item) {
      if (e.shiftKey) {
        this.store.toggleSelect(item.id);
      } else if (!this.store.doc.selected.includes(item.id)) {
        this.store.select([item.id]);
      }
      // 自动排列且开启「防止遮挡」时：拖图 = 换序（位置由布局决定，不会叠在一起）。
      // 关闭「防止遮挡」后改为自由拖动，允许叠放。
      if (!allowsFreeTransform(this.store.doc)) {
        const order = this.store.doc.items.map((i) => i.id);
        const slots = new Map(this.store.doc.items.map((i) => [i.id, { ...i.frame }] as const));
        this.interaction = { kind: 'reorder', id: item.id, order, slots, last: order.indexOf(item.id) };
        // 一次拖拽可能连续换好几次序，合成一步撤销
        this.store.beginTx();
        return;
      }
      if (this.store.doc.selected.includes(item.id)) {
        const frames = new Map(
          this.store.selectedItems.map((i) => [i.id, { ...i.frame }] as const),
        );
        this.interaction = { kind: 'move', startWorld: w, frames, all: this.frameSnapshot() };
        this.store.beginTx();
      }
      return;
    }

    if (!e.shiftKey) this.store.clearSelection();
    this.interaction = { kind: 'marquee', startWorld: w };
    this.marqueeUI.visible = true;
    this.marqueeUI.x = w.x;
    this.marqueeUI.y = w.y;
    this.marqueeUI.width = 1;
    this.marqueeUI.height = 1;
  };

  private onPointerMove = (e: PointerEvent): void => {
    const w = this.worldFromEvent(e);
    const it = this.interaction;

    if (it.kind === 'none') {
      this.updateCursor(w);
      return;
    }
    e.stopPropagation();
    e.preventDefault();

    if (it.kind === 'pan') {
      this.view.x = it.startView.x + (e.clientX - it.startClient.x);
      this.view.y = it.startView.y + (e.clientY - it.startClient.y);
      this.applyView();
      return;
    }

    if (it.kind === 'reorder') {
      const target = this.reorderTarget(it, w);
      if (target !== it.last) {
        it.last = target;
        const rest = it.order.filter((id) => id !== it.id);
        rest.splice(Math.max(0, Math.min(rest.length, target)), 0, it.id);
        setOrder(this.store, rest);
      }
      return;
    }

    if (it.kind === 'move') {
      let dx = w.x - it.startWorld.x;
      let dy = w.y - it.startWorld.y;
      const sel = this.store.selectedItems;
      const b = unionRect(
        sel.map((s) => {
          const f = it.frames.get(s.id) ?? s.frame;
          return rotatedBounds(f, s.rotation);
        }),
      );
      const moved = rect(b.x + dx, b.y + dy, b.w, b.h);
      let snap: ReturnType<typeof snapMove> | null = null;
      if (!this.altDown) {
        const ex = new Set(sel.map((s) => s.id));
        snap = snapMove(moved, this.ctxFor(ex));
        dx += snap.dx;
        dy += snap.dy;
      }
      if (allowsFreeTransform(this.store.doc)) {
        // 不许越过外边距：位移停在「包围盒贴住外边框」处（右下交给自适应长画布）
        const pad = Math.max(0, this.store.doc.canvas.padding || 0);
        dx = Math.max(dx, Math.min(0, pad - b.x));
        dy = Math.max(dy, Math.min(0, pad - b.y));
      }
      const pref = this.pushDirection(dx, dy);
      this.store.apply((doc) => {
        this.restoreFrames(doc, it.all, it.frames.keys());
        const moving = new Set<string>();
        for (const s of doc.items) {
          const f0 = it.frames.get(s.id);
          if (!f0) continue;
          moving.add(s.id);
          s.frame = rect(f0.x + dx, f0.y + dy, f0.w, f0.h);
        }
        this.pushAside(doc, moving, pref);
      });
      // 参考线必须画在 apply 之后：renderOverlay() 会清空 guidesUI
      if (snap) this.drawGuides(snap.guidesX, snap.guidesY, snap.spacingMarks);
      else this.guidesUI.removeAll();
      return;
    }

    if (it.kind === 'resize') {
      const item = this.store.doc.items.find((i) => i.id === it.singleId);
      if (!item) return;
      const corner = it.handle.length === 2;
      const ar = item.crop.w / Math.max(1, item.crop.h);
      const r = this.resizeRect(it.startFrame, it.handle, w, it.rotation, corner ? !e.shiftKey : e.shiftKey, ar);
      let next = r;
      let snap: ReturnType<typeof snapResize> | null = null;
      if (it.rotation === 0 && !this.altDown) {
        const edges = {
          left: it.handle.includes('w'),
          right: it.handle.includes('e'),
          top: it.handle.includes('n'),
          bottom: it.handle.includes('s'),
        };
        const ctx = this.ctxFor(new Set([item.id]));
        snap = snapResize(r, edges, ctx);
        next = snap.rect;
      }
      this.store.apply((doc) => {
        const target = doc.items.find((i) => i.id === item.id);
        if (!target) return;
        this.restoreFrames(doc, it.all, [target.id]);
        target.frame = next;
        this.pushAside(doc, [target.id], this.pushDirection(0, 0, it.handle));
      });
      if (snap) this.drawGuides(snap.guidesX, snap.guidesY, []);
      else this.guidesUI.removeAll();
      return;
    }

    if (it.kind === 'resizeGroup') {
      const b0 = it.startBounds;
      const handle = it.handle;
      let nx = b0.x;
      let ny = b0.y;
      let nw = b0.w;
      let nh = b0.h;
      if (handle.includes('w')) {
        nx = Math.min(w.x, b0.x + b0.w - MIN_SIZE);
        nw = b0.x + b0.w - nx;
      }
      if (handle.includes('e')) nw = Math.max(MIN_SIZE, w.x - b0.x);
      if (handle.includes('n')) {
        ny = Math.min(w.y, b0.y + b0.h - MIN_SIZE);
        nh = b0.y + b0.h - ny;
      }
      if (handle.includes('s')) nh = Math.max(MIN_SIZE, w.y - b0.y);
      if (e.shiftKey || handle.length === 2) {
        const k = Math.max(nw / b0.w, nh / b0.h);
        nw = b0.w * k;
        nh = b0.h * k;
        if (handle.includes('w')) nx = b0.x + b0.w - nw;
        if (handle.includes('n')) ny = b0.y + b0.h - nh;
      }
      const sx = nw / Math.max(1e-6, b0.w);
      const sy = nh / Math.max(1e-6, b0.h);
      this.guidesUI.removeAll();
      this.store.apply((doc) => {
        this.restoreFrames(doc, it.all, it.frames.keys());
        const moving = new Set<string>();
        for (const s of doc.items) {
          const f0 = it.frames.get(s.id);
          if (!f0) continue;
          moving.add(s.id);
          s.frame = rect(
            nx + (f0.x - b0.x) * sx,
            ny + (f0.y - b0.y) * sy,
            Math.max(2, f0.w * sx),
            Math.max(2, f0.h * sy),
          );
        }
        this.pushAside(doc, moving, this.pushDirection(0, 0, handle));
      });
      return;
    }

    if (it.kind === 'rotate') {
      const angle = Math.atan2(w.y - it.center.y, w.x - it.center.x);
      let delta = ((angle - it.startAngle) * 180) / Math.PI;
      this.guidesUI.removeAll();
      this.store.apply((doc) => {
        const ids = [...it.frames.keys()];
        this.restoreFrames(doc, it.all, ids);
        if (ids.length === 1) {
          const item = doc.items.find((i) => i.id === ids[0]);
          const base = it.frames.get(ids[0])!;
          if (!item) return;
          let next = base.rotation + delta;
          if (e.shiftKey) next = Math.round(next / 15) * 15;
          item.rotation = ((next % 360) + 360) % 360;
        } else {
          const rad = (delta * Math.PI) / 180;
          const cos = Math.cos(rad);
          const sin = Math.sin(rad);
          for (const [id, base] of it.frames) {
            const item = doc.items.find((i) => i.id === id);
            if (!item) continue;
            const cx = rCX(base.frame);
            const cy = rCY(base.frame);
            const dx = cx - it.center.x;
            const dy = cy - it.center.y;
            const ncx = it.center.x + dx * cos - dy * sin;
            const ncy = it.center.y + dx * sin + dy * cos;
            item.frame = rect(ncx - base.frame.w / 2, ncy - base.frame.h / 2, base.frame.w, base.frame.h);
            let next = base.rotation + delta;
            if (e.shiftKey) next = Math.round(next / 15) * 15;
            item.rotation = ((next % 360) + 360) % 360;
          }
        }
        this.pushAside(doc, ids);
      });
      void delta;
      return;
    }

    if (it.kind === 'cropMove') {
      const item = this.store.doc.items.find((i) => i.id === this.cropId);
      if (!item) return;
      const dx = w.x - it.startWorld.x;
      const dy = w.y - it.startWorld.y;
      this.store.apply((doc) => {
        const target = doc.items.find((i) => i.id === this.cropId);
        if (!target) return;
        target.crop = { ...it.startCrop };
        target.frame = { ...it.startFrame };
        panCrop(target, dx, dy);
      });
      void item;
      return;
    }

    if (it.kind === 'cropResize') {
      let dx = w.x - it.startWorld.x;
      let dy = w.y - it.startWorld.y;
      const edges = {
        left: it.handle.includes('w'),
        right: it.handle.includes('e'),
        top: it.handle.includes('n'),
        bottom: it.handle.includes('s'),
      };
      // 裁剪时也吸附：被拖的边对齐画布与其它图片，方便和别的图对齐排版
      let gx: number[] = [];
      let gy: number[] = [];
      if (!this.altDown && !e.altKey) {
        const target = this.store.doc.items.find((i) => i.id === this.cropId);
        if (target && target.rotation === 0) {
          const snapped = snapResizeDelta(it.startFrame, edges, dx, dy, this.ctxFor(new Set([target.id])));
          dx = snapped.dx;
          dy = snapped.dy;
          gx = snapped.guidesX;
          gy = snapped.guidesY;
        }
      }
      this.store.apply((doc) => {
        const target = doc.items.find((i) => i.id === this.cropId);
        if (!target) return;
        target.crop = { ...it.startCrop };
        target.frame = { ...it.startFrame };
        resizeCrop(target, edges, dx, dy, e.shiftKey);
      });
      // renderOverlay 会清掉参考线，所以必须等这批改动渲染完再画
      this.drawGuides(gx, gy, []);
      return;
    }

    if (it.kind === 'marquee') {
      const x = Math.min(w.x, it.startWorld.x);
      const y = Math.min(w.y, it.startWorld.y);
      const wd = Math.abs(w.x - it.startWorld.x);
      const ht = Math.abs(w.y - it.startWorld.y);
      this.marqueeUI.x = x;
      this.marqueeUI.y = y;
      this.marqueeUI.width = wd;
      this.marqueeUI.height = ht;
      const hit = this.store.doc.items.filter(
        (i) =>
          !i.hidden &&
          !i.locked &&
          rRight(i.frame) >= x &&
          i.frame.x <= x + wd &&
          rBottom(i.frame) >= y &&
          i.frame.y <= y + ht,
      );
      this.store.select(hit.map((i) => i.id));
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    // 指针已被浏览器释放时 releasePointerCapture 会抛 NotFoundError，
    // 不能让它打断后面的收尾（否则 interaction 卡在 move、参考线留在画面上）
    try {
      this.host.releasePointerCapture?.(e.pointerId);
    } catch {
      /* 没有捕获就没什么可释放的 */
    }
    const it = this.interaction;
    this.interaction = { kind: 'none' };
    this.frozenCtx = null;
    this.host.style.cursor = this.cursorMode === 'hand' ? 'grab' : 'default';
    if (it.kind === 'move' || it.kind === 'resize' || it.kind === 'resizeGroup' || it.kind === 'rotate') {
      this.store.endTx('transform');
      this.guidesUI.removeAll();
    }
    // 裁剪拖边松手后也清掉参考线：它只是拖动时的对齐提示
    if (it.kind === 'cropResize') this.guidesUI.removeAll();
    if (it.kind === 'reorder') this.store.endTx('layout');
    if (it.kind === 'marquee') {
      this.marqueeUI.visible = false;
    }
  };

  /** 计算带旋转的缩放结果（保持对角锚点不动） */
  private resizeRect(
    f0: IRect,
    handle: HandleId,
    world: { x: number; y: number },
    rotation: number,
    lockRatio: boolean,
    ratioLock?: number,
  ): IRect {
    const c0 = { x: rCX(f0), y: rCY(f0) };
    const local = rotatePoint(world, c0, -rotation);
    let w = f0.w;
    let h = f0.h;
    if (handle.includes('w')) w = f0.x + f0.w - local.x;
    if (handle.includes('e')) w = local.x - f0.x;
    if (handle.includes('n')) h = f0.y + f0.h - local.y;
    if (handle.includes('s')) h = local.y - f0.y;
    w = Math.max(MIN_SIZE, w);
    h = Math.max(MIN_SIZE, h);

    if (lockRatio) {
      const ratio = ratioLock && ratioLock > 0 ? ratioLock : f0.w / Math.max(1e-6, f0.h);
      if (handle === 'n' || handle === 's') w = h * ratio;
      else if (handle === 'e' || handle === 'w') h = w / ratio;
      else if (Math.abs(w - f0.w) >= Math.abs(h - f0.h)) h = w / ratio;
      else w = h * ratio;
    }

    const signX = handle.includes('w') ? 1 : handle.includes('e') ? -1 : 0;
    const signY = handle.includes('n') ? 1 : handle.includes('s') ? -1 : 0;
    const s0 = { x: (signX * f0.w) / 2, y: (signY * f0.h) / 2 };
    const sN = { x: (signX * w) / 2, y: (signY * h) / 2 };
    const anchorWorld = rotatePoint({ x: c0.x + s0.x, y: c0.y + s0.y }, c0, rotation);
    const rz = rotatePoint(sN, { x: 0, y: 0 }, rotation);
    const nc = { x: anchorWorld.x - rz.x, y: anchorWorld.y - rz.y };
    return rect(nc.x - w / 2, nc.y - h / 2, w, h);
  }

  private updateCursor(w: { x: number; y: number }): void {
    if (this.cursorMode === 'hand' || this.spaceDown) {
      this.host.style.cursor = 'grab';
      return;
    }
    const h = this.hitHandle(w);
    if (h) {
      const map: Record<string, string> = {
        nw: 'nwse-resize',
        se: 'nwse-resize',
        ne: 'nesw-resize',
        sw: 'nesw-resize',
        n: 'ns-resize',
        s: 'ns-resize',
        e: 'ew-resize',
        w: 'ew-resize',
        rotate: 'grab',
      };
      this.host.style.cursor = map[h] ?? 'default';
      return;
    }
    if (this.cropId) {
      this.host.style.cursor = 'move';
      return;
    }
    this.host.style.cursor = this.hitItem(w) ? 'move' : 'default';
  }

  // ───────────────────────────── 裁剪态 ─────────────────────────────

  enterCrop(id: string): void {
    const item = this.store.byId(id);
    if (!item) return;
    this.store.select([id]);
    this.cropId = id;
    this.cropBackup = JSON.parse(JSON.stringify(item)) as ImageItem;
    this.store.beginTx();
    this.cursorMode = 'crop';
    this.render();
    this.onHint?.('裁剪：拖动框内移动图片 · 拖边角改裁剪 · Shift 锁比例 · Enter 确认 · Esc 取消');
  }

  commitCrop(): void {
    if (!this.cropId) return;
    this.cropId = null;
    this.cropBackup = null;
    this.store.endTx('transform');
    this.cursorMode = 'select';
    this.render();
    this.onHint?.('');
  }

  cancelCrop(): void {
    if (!this.cropId || !this.cropBackup) return;
    const backup = this.cropBackup;
    const id = this.cropId;
    this.cropId = null;
    this.cropBackup = null;
    this.store.apply((doc) => {
      const idx = doc.items.findIndex((i) => i.id === id);
      if (idx >= 0) doc.items[idx] = backup;
    });
    this.store.endTx('transform');
    this.cursorMode = 'select';
    this.render();
    this.onHint?.('');
  }

  get isCropping(): boolean {
    return !!this.cropId;
  }

  setCursorMode(m: CursorMode): void {
    this.cursorMode = m;
    this.host.style.cursor = m === 'hand' ? 'grab' : 'default';
  }
}
