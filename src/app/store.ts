import { createDoc, type Doc, type ImageItem } from '../core/types';
import { syncAutoSize } from '../core/layout';

export type ChangeReason =
  | 'init'
  | 'items'
  | 'layout'
  | 'transform'
  | 'selection'
  | 'canvas'
  | 'style'
  | 'mode'
  | 'history';

type Listener = (doc: Doc, reason: ChangeReason) => void;

const MAX_HISTORY = 100;

/**
 * 单向数据流：Doc 是唯一真相源，任何修改都通过这里，渲染层只读。
 * 撤销采用快照栈（Doc 是纯 JSON，克隆成本极低），交互期间用 begin/end 合并成一步。
 */
export class Store {
  doc: Doc;
  private listeners = new Set<Listener>();
  private past: string[] = [];
  private future: string[] = [];
  private txBefore: string | null = null;

  constructor(doc: Doc = createDoc()) {
    this.doc = doc;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(reason: ChangeReason): void {
    for (const fn of this.listeners) fn(this.doc, reason);
  }

  get items(): ImageItem[] {
    return this.doc.items;
  }

  get selectedItems(): ImageItem[] {
    const set = new Set(this.doc.selected);
    return this.doc.items.filter((i) => set.has(i.id));
  }

  byId(id: string): ImageItem | undefined {
    return this.doc.items.find((i) => i.id === id);
  }

  // ---------- 撤销 / 重做 ----------

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  private snapshot(): string {
    return JSON.stringify(this.doc);
  }

  /** 交互开始：记录当前状态（不立即入栈） */
  /** 是否处在一次手势事务里（事务内的连续修改合成一步撤销） */
  get inTx(): boolean {
    return this.txBefore !== null;
  }

  beginTx(): void {
    if (this.txBefore === null) this.txBefore = this.snapshot();
  }

  /** 交互结束：有变化才入栈 */
  endTx(reason: ChangeReason = 'transform'): void {
    if (this.txBefore === null) return;
    const before = this.txBefore;
    this.txBefore = null;
    if (before === JSON.stringify(this.doc)) return;
    this.past.push(before);
    if (this.past.length > MAX_HISTORY) this.past.shift();
    this.future.length = 0;
    this.emit(reason);
  }

  /** 无历史记录的即时修改（拖动过程中调用） */
  apply(fn: (doc: Doc) => void): void {
    fn(this.doc);
    syncAutoSize(this.doc);
    this.emit('transform');
  }

  /** 一次性事务：入栈 + 变更通知 */
  commit(fn: (doc: Doc) => void, reason: ChangeReason = 'items'): void {
    const before = this.txBefore ?? this.snapshot();
    fn(this.doc);
    syncAutoSize(this.doc);
    const after = this.snapshot();
    if (before !== after) {
      this.past.push(before);
      if (this.past.length > MAX_HISTORY) this.past.shift();
      this.future.length = 0;
    }
    if (this.txBefore !== null) this.txBefore = after;
    this.emit(reason);
  }

  undo(): void {
    const prev = this.past.pop();
    if (!prev) return;
    this.future.push(this.snapshot());
    this.doc = JSON.parse(prev) as Doc;
    this.emit('history');
  }

  redo(): void {
    const next = this.future.pop();
    if (!next) return;
    this.past.push(this.snapshot());
    this.doc = JSON.parse(next) as Doc;
    this.emit('history');
  }

  /** 载入新工程（清空历史） */
  replace(doc: Doc, reason: ChangeReason = 'init'): void {
    this.doc = doc;
    this.past = [];
    this.future = [];
    this.txBefore = null;
    this.emit(reason);
  }

  // ---------- 选择 ----------

  select(ids: string[], reason: ChangeReason = 'selection'): void {
    const next = ids.filter((id) => !!this.byId(id));
    if (
      next.length === this.doc.selected.length &&
      next.every((id, i) => this.doc.selected[i] === id)
    ) {
      return;
    }
    this.doc.selected = next;
    this.emit(reason);
  }

  toggleSelect(id: string): void {
    const set = new Set(this.doc.selected);
    if (set.has(id)) set.delete(id);
    else set.add(id);
    this.select([...set]);
  }

  selectAll(): void {
    this.select(this.doc.items.filter((i) => !i.locked && !i.hidden).map((i) => i.id));
  }

  clearSelection(): void {
    this.select([]);
  }
}
