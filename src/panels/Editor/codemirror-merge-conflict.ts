// 编辑器内的合并冲突(对齐 VSCode 内置 extensions/merge-conflict):冲突块着色 + 标记行上方「接受当前更改 | 接受传入的更改 | 保留双方
// 更改」+ 命令(merge-conflict.accept.* / next / previous)。代码编辑器、纯文本与 Markdown 源码模式生效。
//
// Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
// - 冲突识别:mergeConflictParser.ts scanDocument(经 src/lib/merge-conflict-markers 共用);区间换算(scanItemTolMergeConflictDescriptor:
//   content = 标记行换行之后到下一标记行行首,range = `<<<<<<<` 行首到 `>>>>>>>` 行含换行)
// - 接受:documentMergeConflict.ts applyEdit / replaceRangeWithContent(只剩换行 → 删空)、Both = 当前 + 传入
// - 命令:commandHandler.ts(光标所在冲突 = range 含光标;next / previous 的 findConflictForNavigation;全部接受为一次编辑);
//   next / previous 的 revealRange(range, Default) 按 viewLines.ts _computeScrollTopToRevealRange 的 Simple 分支(conflictReveal)
// - 增量:mergeConflictParser.ts mayHaveAddedConflict + documentTracker 的 conflictFreeVersions(无冲突的文档,单处短编辑不可能
//   引入标记 → 不重扫);另加 Continuo 的快路径:改动前后涉及的行都不是标记行 → 结果不变,只平移位置(有冲突的大文件逐键输入不重扫)
// - 装饰:mergeDecorator.ts(整行底色;标记行 / 分隔线画 merge.border 边框,标记行文字用正文色,后缀「(当前更改)」「(传入的更改)」)
// - CodeLens:codelensProvider.ts(冲突首行上方一组动作)
//
// 装饰只建可视范围内的行(ViewPlugin.visibleRanges);CodeLens 是块级部件(只能由 StateField 提供),每个冲突一个。
// 刻意差异:不做「比较变更」(merge-conflict.compare,需要冲突两侧的 diff 视图)与 merge-conflict.accept.selection;
// 不做 autoNavigateNextConflict / diffViewPosition 设置、概览标尺。CodeLens 动作同 VSCode 不进 Tab 顺序(键盘用命令)。
// BDD: src/__tests__/editor-merge-conflict/

import { isolateHistory } from '@codemirror/commands';
import {
  EditorSelection,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type ChangeSpec,
  type EditorState,
  type Extension,
  type Text,
  type Transaction,
} from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type Command,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view';
import { t } from '@/i18n';
import { notify } from '@/notifications/notify';
import { scanMergeConflicts } from '@/lib/merge-conflict-markers';

const START_MARKER = '<<<<<<<';
const END_MARKER = '>>>>>>>';

/** 一个区段(当前 / 共同祖先 / 传入):header = 标记行,content = 标记行换行之后到下一标记行行首(可能为空)。 */
export interface MergeRegion {
  /** 标记行(不含换行)。 */
  readonly headerFrom: number;
  readonly headerTo: number;
  readonly contentFrom: number;
  readonly contentTo: number;
}

export interface MergeConflict {
  /** `<<<<<<<` 行首到 `>>>>>>>` 行含换行(最后一行无换行则到行尾)。 */
  readonly from: number;
  readonly to: number;
  readonly current: MergeRegion;
  readonly commonAncestors: readonly MergeRegion[];
  /** `=======` 行(不含换行)。 */
  readonly splitterFrom: number;
  readonly splitterTo: number;
  /** 传入区段:header 是 `>>>>>>>` 行,content 在分隔线与它之间。 */
  readonly incoming: MergeRegion;
}

export type MergeCommitType = 'current' | 'incoming' | 'both';

/** 行尾含换行的位置(最后一行 → 行尾)。 */
const lineEndWithBreak = (doc: Text, lineNo: number): number => (lineNo < doc.lines ? doc.line(lineNo + 1).from : doc.line(lineNo).to);

/** 扫描整篇文档的冲突块(行号来自共用的标记识别,0 起)。 */
export function scanDocConflicts(doc: Text): MergeConflict[] {
  const out: MergeConflict[] = [];
  for (const b of scanMergeConflicts(doc.toString())) {
    const start = doc.line(b.start + 1);
    const splitter = doc.line(b.splitter + 1);
    const end = doc.line(b.end + 1);
    const ancestors = b.commonAncestors.map((n) => doc.line(n + 1));
    const afterCurrent = ancestors[0] ?? splitter;
    const commonAncestors = ancestors.map((line, i) => {
      const next = ancestors[i + 1] ?? splitter;
      return { headerFrom: line.from, headerTo: line.to, contentFrom: lineEndWithBreak(doc, line.number), contentTo: next.from };
    });
    out.push({
      from: start.from,
      to: lineEndWithBreak(doc, end.number),
      current: { headerFrom: start.from, headerTo: start.to, contentFrom: lineEndWithBreak(doc, start.number), contentTo: afterCurrent.from },
      commonAncestors,
      splitterFrom: splitter.from,
      splitterTo: splitter.to,
      incoming: { headerFrom: end.from, headerTo: end.to, contentFrom: lineEndWithBreak(doc, splitter.number), contentTo: end.from },
    });
  }
  return out;
}

/**
 * VSCode mergeConflictParser.mayHaveAddedConflict:单处改动、插入不超过 256 字符且不含换行时,只有新文字(连同改动起点左右各
 * 6 个字符)里出现标记,才可能引入冲突;否则一律当作可能。
 */
export function mayHaveAddedConflict(tr: Transaction): boolean {
  let count = 0;
  let fromB = 0;
  let inserted = '';
  tr.changes.iterChanges((_fa, _ta, fb, _tb, text) => {
    count += 1;
    fromB = fb;
    inserted = text.toString();
  });
  if (count !== 1 || inserted.length > 256 || /[\r\n]/.test(inserted)) return true;
  const line = tr.state.doc.lineAt(fromB);
  const character = fromB - line.from;
  const margin = START_MARKER.length - 1;
  const text = line.text.slice(Math.max(0, character - margin), character + inserted.length + margin);
  return text.includes(START_MARKER) || text.includes(END_MARKER);
}

/** 扫描只看这几种行:行首 `<<<<<<<` / `|||||||` / `>>>>>>>`、整行 `=======`;其余行对结果没有任何影响。 */
const isMarkerLike = (raw: string): boolean => {
  const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  return text.startsWith(START_MARKER) || text.startsWith(END_MARKER) || text.startsWith('|||||||') || text === '=======';
};

/** 增量判定一次最多检查的行数(超过即整篇重扫)。 */
export const MERGE_INCREMENTAL_MAX_LINES = 2000;

/**
 * 改动前后涉及的行都不是标记行(也不像标记行)→ 扫描结果不变,只需按改动平移位置。Continuo 增补(VSCode 每次改动都整篇重扫,
 * 只对无冲突文档有 mayHaveAddedConflict 快路径):有冲突的大文件里逐键输入不再整篇重扫。
 */
export function onlyPlainLinesChanged(tr: Transaction): boolean {
  const before = tr.startState.doc;
  const after = tr.state.doc;
  let budget = MERGE_INCREMENTAL_MAX_LINES;
  let plain = true;
  const check = (doc: Text, from: number, to: number): void => {
    const last = doc.lineAt(to).number;
    for (let n = doc.lineAt(from).number; n <= last && plain; n++) {
      if (--budget < 0 || isMarkerLike(doc.line(n).text)) plain = false;
    }
  };
  tr.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    if (!plain) return;
    check(before, fromA, toA);
    check(after, fromB, toB);
  });
  return plain;
}

function mapConflicts(conflicts: readonly MergeConflict[], tr: Transaction): MergeConflict[] {
  const m = (pos: number): number => tr.changes.mapPos(pos, -1);
  const region = (r: MergeRegion): MergeRegion => ({
    headerFrom: m(r.headerFrom),
    headerTo: m(r.headerTo),
    contentFrom: m(r.contentFrom),
    contentTo: m(r.contentTo),
  });
  return conflicts.map((c) => ({
    from: m(c.from),
    to: m(c.to),
    current: region(c.current),
    commonAncestors: c.commonAncestors.map(region),
    splitterFrom: m(c.splitterFrom),
    splitterTo: m(c.splitterTo),
    incoming: region(c.incoming),
  }));
}

/**
 * 文档里的冲突块。无冲突的文档:单处短编辑不可能引入标记(VSCode documentTracker conflictFreeVersions + mayHaveAddedConflict)
 * 或只动了普通行 → 不重扫;有冲突:只动了普通行 → 平移位置,否则整篇重扫。
 */
/**
 * 文档里连标记都没有(不同时含 `<<<<<<<` 与 `>>>>>>>`,VSCode documentTracker containsConflict 为假)时的扫描结果。只有它能走
 * mayHaveAddedConflict 快路径:有标记但还没成块(分隔线少个 `=`、被嵌套标记打断)的文档,补全分隔线 / 撤销删字都可能让冲突出现,
 * 改动附近却没有起止标记(此前这类文档同样走快路径,冲突不出现)。
 */
const MARKER_FREE: readonly MergeConflict[] = Object.freeze([]);

function scanField(doc: Text): readonly MergeConflict[] {
  const found = scanDocConflicts(doc);
  if (found.length > 0) return found;
  const text = doc.toString();
  return text.includes(START_MARKER) && text.includes(END_MARKER) ? found : MARKER_FREE;
}

export const mergeConflictField = StateField.define<readonly MergeConflict[]>({
  create: (state) => scanField(state.doc),
  update(value, tr) {
    if (!tr.docChanged) return value;
    if (value.length === 0) {
      if (onlyPlainLinesChanged(tr) || (value === MARKER_FREE && !mayHaveAddedConflict(tr))) return value;
      return scanField(tr.state.doc);
    }
    return onlyPlainLinesChanged(tr) ? mapConflicts(value, tr) : scanField(tr.state.doc);
  },
});

export function mergeConflictsOf(state: EditorState): readonly MergeConflict[] {
  return state.field(mergeConflictField, false) ?? [];
}

/** VSCode DocumentMergeConflict.applyEdit:整块替换成选中的一侧(只剩一个换行 → 删空);Both = 当前 + 传入。 */
export function conflictResolution(doc: Text, c: MergeConflict, type: MergeCommitType): ChangeSpec {
  const current = doc.sliceString(c.current.contentFrom, c.current.contentTo);
  const incoming = doc.sliceString(c.incoming.contentFrom, c.incoming.contentTo);
  if (type === 'both') return { from: c.from, to: c.to, insert: current + incoming };
  const content = type === 'current' ? current : incoming;
  return { from: c.from, to: c.to, insert: content === '\n' || content === '\r\n' ? '' : content };
}

/**
 * 接受若干冲突,一次事务 = 一步撤销(不与前后的输入合并成一组)。scrollIntoView:键盘命令(光标在冲突内)把光标带进视野;点 CodeLens
 * 不滚动 —— 光标可能在别处,滚过去会让视图离开刚点的冲突(VSCode commitEdit 只 editor.edit,不 reveal)。
 */
function commit(view: EditorView, conflicts: readonly MergeConflict[], type: MergeCommitType, scrollIntoView = true): void {
  const doc = view.state.doc;
  view.dispatch({
    changes: conflicts.map((c) => conflictResolution(doc, c, type)),
    annotations: isolateHistory.of('full'),
    userEvent: 'input.merge-conflict',
    scrollIntoView,
  });
}

/** 含光标的冲突(VSCode Range.contains:两端都算)。 */
export function conflictAtCursor(state: EditorState): MergeConflict | null {
  const head = state.selection.main.head;
  return mergeConflictsOf(state).find((c) => c.from <= head && head <= c.to) ?? null;
}

/** VSCode findConflictForNavigation:null = 没有冲突;'stay' = 只有一个且光标就在其中。 */
export function conflictForNavigation(state: EditorState, forward: boolean): MergeConflict | 'stay' | null {
  const conflicts = mergeConflictsOf(state);
  if (conflicts.length === 0) return null;
  const head = state.selection.main.head;
  const contains = (c: MergeConflict): boolean => c.from <= head && head <= c.to;
  if (conflicts.length === 1) return contains(conflicts[0]!) ? 'stay' : conflicts[0]!;
  const order = forward ? conflicts : [...conflicts].reverse();
  const hit = order.find((c) => (forward ? head < c.from : head > c.from) && !contains(c));
  return hit ?? (forward ? conflicts[0]! : conflicts[conflicts.length - 1]!);
}

const warn = (key: string): void => notify.warn(t(key));

function acceptAtCursor(type: MergeCommitType): Command {
  return (view) => {
    if (view.state.readOnly) return false;
    const c = conflictAtCursor(view.state);
    if (!c) {
      warn('panels.editor.merge_conflict.not_in_conflict');
      return false;
    }
    commit(view, [c], type);
    return true;
  };
}

function acceptAll(type: MergeCommitType): Command {
  return (view) => {
    if (view.state.readOnly) return false;
    const conflicts = mergeConflictsOf(view.state);
    if (conflicts.length === 0) {
      warn('panels.editor.merge_conflict.none');
      return false;
    }
    commit(view, conflicts, type);
    return true;
  };
}

function navigate(forward: boolean): Command {
  return (view) => {
    const target = conflictForNavigation(view.state, forward);
    if (target === null) {
      warn('panels.editor.merge_conflict.none');
      return false;
    }
    if (target === 'stay') {
      warn('panels.editor.merge_conflict.no_other');
      return false;
    }
    // VSCode commandHandler.navigate:光标到冲突首行,revealRange(冲突范围, Default)
    const top = view.lineBlockAt(target.from).top;
    const bottom = view.lineBlockAt(Math.max(target.from, target.to - 1)).bottom;
    const visTop = view.scrollDOM.getBoundingClientRect().top - view.documentTop;
    const reveal = conflictReveal({ top, bottom }, { top: visTop, bottom: visTop + view.scrollDOM.clientHeight });
    view.dispatch({
      selection: EditorSelection.cursor(target.from),
      effects:
        reveal === 'start'
          ? EditorView.scrollIntoView(target.from, { y: 'start', yMargin: 0 })
          : reveal === 'end'
            ? // VSCode Simple 底部多留一行(paddingBottom += lineHeight)
              EditorView.scrollIntoView(Math.max(target.from, target.to - 1), { y: 'end', yMargin: view.defaultLineHeight })
            : [],
    });
    return true;
  };
}

/**
 * 冲突块(文档内纵向像素范围)相对可视区的滚动方式 —— VSCode revealRange Default(VerticalRevealType.Simple,
 * viewLines._computeScrollTopToRevealRange + _computeMinimumScrolling):整块已可见 → 不滚;块比可视区高 → 顶部对齐;
 * 否则最小滚动:在上方 → 顶部对齐,在下方 → 底部对齐(其下多留一行,同 VSCode)。
 */
export function conflictReveal(
  box: { readonly top: number; readonly bottom: number },
  visible: { readonly top: number; readonly bottom: number },
): 'none' | 'start' | 'end' {
  if (box.top >= visible.top && box.bottom <= visible.bottom) return 'none';
  if (box.bottom - box.top > visible.bottom - visible.top || box.top < visible.top) return 'start';
  return 'end';
}

/** 命令 id(VSCode merge-conflict 扩展同名)→ 实现。 */
export const MERGE_CONFLICT_RUNNERS: Readonly<Record<string, Command>> = {
  'merge-conflict.accept.current': acceptAtCursor('current'),
  'merge-conflict.accept.incoming': acceptAtCursor('incoming'),
  'merge-conflict.accept.both': acceptAtCursor('both'),
  'merge-conflict.accept.all-current': acceptAll('current'),
  'merge-conflict.accept.all-incoming': acceptAll('incoming'),
  'merge-conflict.accept.all-both': acceptAll('both'),
  'merge-conflict.next': navigate(true),
  'merge-conflict.previous': navigate(false),
};

// ── 装饰 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

const line = (cls: string): Decoration => Decoration.line({ class: cls });
const CURRENT_HEADER = line('cm-merge-header cm-merge-current-header');
const CURRENT_CONTENT = line('cm-merge-current-content');
const INCOMING_HEADER = line('cm-merge-header cm-merge-incoming-header');
const INCOMING_CONTENT = line('cm-merge-incoming-content');
const COMMON_HEADER = line('cm-merge-header cm-merge-common-header');
const COMMON_CONTENT = line('cm-merge-common-content');
const SPLITTER = line('cm-merge-header cm-merge-splitter');

/** 标记行尾的说明(VSCode after.contentText「(Current Change)」/「(Incoming Change)」,descriptionForeground)。 */
class HeaderLabel extends WidgetType {
  constructor(private readonly key: string) {
    super();
  }
  override eq(other: HeaderLabel): boolean {
    return other.key === this.key;
  }
  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-merge-header-label';
    span.textContent = ` ${t(this.key)}`;
    return span;
  }
}
const CURRENT_LABEL = Decoration.widget({ widget: new HeaderLabel('panels.editor.merge_conflict.current_label'), side: 1 });
const INCOMING_LABEL = Decoration.widget({ widget: new HeaderLabel('panels.editor.merge_conflict.incoming_label'), side: 1 });

/** 可视范围内的冲突行装饰(行装饰与行尾说明按位置排序加入)。 */
export function conflictLineDecorations(view: EditorView, conflicts: readonly MergeConflict[]): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const doc = view.state.doc;
  for (const { from: vFrom, to: vTo } of view.visibleRanges) {
    for (const c of conflicts) {
      if (c.to < vFrom || c.from > vTo) continue;
      const lo = Math.max(c.from, vFrom);
      const hi = Math.min(c.to, vTo);
      for (let pos = doc.lineAt(lo).from; pos <= hi; ) {
        const l = doc.lineAt(pos);
        if (l.from >= c.to && l.from !== c.from) break;
        const deco = lineDecoration(c, l.from);
        if (deco) {
          builder.add(l.from, l.from, deco);
          if (l.from === c.current.headerFrom) builder.add(l.to, l.to, CURRENT_LABEL);
          else if (l.from === c.incoming.headerFrom) builder.add(l.to, l.to, INCOMING_LABEL);
        }
        if (l.to >= doc.length) break;
        pos = l.to + 1;
      }
    }
  }
  return builder.finish();
}

function lineDecoration(c: MergeConflict, lineFrom: number): Decoration | null {
  if (lineFrom === c.current.headerFrom) return CURRENT_HEADER;
  if (lineFrom === c.incoming.headerFrom) return INCOMING_HEADER;
  if (lineFrom === c.splitterFrom) return SPLITTER;
  for (const a of c.commonAncestors) if (lineFrom === a.headerFrom) return COMMON_HEADER;
  if (lineFrom >= c.current.contentFrom && lineFrom < c.current.contentTo) return CURRENT_CONTENT;
  if (lineFrom >= c.incoming.contentFrom && lineFrom < c.incoming.contentTo) return INCOMING_CONTENT;
  for (const a of c.commonAncestors) if (lineFrom >= a.contentFrom && lineFrom < a.contentTo) return COMMON_CONTENT;
  return null;
}

// ── CodeLens(冲突首行上方的动作)─────────────────────────────────────────────────────────────────────────────────────

const LENS_ACTIONS: readonly (readonly [MergeCommitType, string])[] = [
  ['current', 'panels.editor.merge_conflict.lens.accept_current'],
  ['incoming', 'panels.editor.merge_conflict.lens.accept_incoming'],
  ['both', 'panels.editor.merge_conflict.lens.accept_both'],
];

class ConflictLens extends WidgetType {
  override eq(): boolean {
    return true;
  }
  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'cm-merge-lens';
    LENS_ACTIONS.forEach(([type, key], i) => {
      if (i > 0) {
        const sep = document.createElement('span');
        sep.className = 'cm-merge-lens-separator';
        sep.textContent = ' | ';
        sep.setAttribute('aria-hidden', 'true');
        wrap.append(sep);
      }
      // 非 <button> / design 组件:这是 CodeMirror 部件里的原生 DOM(React 组件进不来),对应 VSCode CodeLens 的 <a>(不进 Tab 顺序,
      // 键盘用命令 merge-conflict.accept.*)。role=button 让读屏识别为动作;颜色走语义 token(见 mergeConflictTheme)。
      const action = document.createElement('span');
      action.className = 'cm-merge-lens-action';
      action.setAttribute('role', 'button');
      action.dataset['mergeAction'] = type;
      action.textContent = t(key);
      // 不移动光标(mousedown 默认会把光标放到部件旁);点击时编辑器获焦(VSCode mouseHandler:点 CodeLens 部件 focusTextArea),
      // 之后的 ⌘Z 撤销的是这次接受,而不是焦点原处(如资源管理器)的操作
      action.addEventListener('mousedown', (e) => e.preventDefault());
      action.addEventListener('click', (e) => {
        e.preventDefault();
        view.focus();
        const pos = view.posAtDOM(wrap);
        const conflict = mergeConflictsOf(view.state).find((c) => c.from === pos);
        if (conflict && !view.state.readOnly) commit(view, [conflict], type, false);
      });
      wrap.append(action);
    });
    return wrap;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}
const LENS = Decoration.widget({ widget: new ConflictLens(), block: true, side: -1 });

// ── 扩展 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface MergeConflictOptions {
  /** merge-conflict.decorators.enabled(每次重算时读取) */
  readonly decorators: () => boolean;
  /** merge-conflict.codeLens.enabled */
  readonly codeLens: () => boolean;
  /** 任一设置变化时回调(返回取消订阅) */
  readonly subscribe?: (onChange: () => void) => () => void;
}

const refreshMerge = StateEffect.define<null>();

export function mergeConflicts(opts: MergeConflictOptions): Extension {
  const lenses = StateField.define<DecorationSet>({
    create: (state) => buildLenses(state, opts),
    update(value, tr) {
      const changed =
        // 起始状态可能没有该 field(关闭时留存的撤销历史只带文档 / 选区 / 折叠 / 历史,重开时 reconfigure 加回来)
        tr.state.field(mergeConflictField) !== tr.startState.field(mergeConflictField, false) ||
        tr.startState.readOnly !== tr.state.readOnly ||
        tr.effects.some((e) => e.is(refreshMerge));
      return changed ? buildLenses(tr.state, opts) : value.map(tr.changes);
    },
    provide: (f) => EditorView.decorations.from(f),
  });
  const lines = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      private readonly unsubscribe: () => void;
      constructor(view: EditorView) {
        this.decorations = this.build(view);
        this.unsubscribe = opts.subscribe?.(() => view.dispatch({ effects: refreshMerge.of(null) })) ?? (() => {});
      }
      update(u: ViewUpdate): void {
        if (
          u.docChanged ||
          u.viewportChanged ||
          u.startState.field(mergeConflictField) !== u.state.field(mergeConflictField) ||
          u.transactions.some((tr) => tr.effects.some((e) => e.is(refreshMerge)))
        ) {
          this.decorations = this.build(u.view);
        }
      }
      build(view: EditorView): DecorationSet {
        const conflicts = view.state.field(mergeConflictField);
        return conflicts.length > 0 && opts.decorators() ? conflictLineDecorations(view, conflicts) : Decoration.none;
      }
      destroy(): void {
        this.unsubscribe();
      }
    },
    { decorations: (v) => v.decorations },
  );
  return [mergeConflictField, lenses, lines, mergeConflictTheme];
}

function buildLenses(state: EditorState, opts: MergeConflictOptions): DecorationSet {
  const conflicts = state.field(mergeConflictField);
  if (conflicts.length === 0 || state.readOnly || !opts.codeLens()) return Decoration.none;
  return Decoration.set(conflicts.map((c) => LENS.range(c.from)));
}

/**
 * 颜色:--md-merge-*(theme.css,四套主题都给值;VSCode merge.* 默认,亮 / 暗按对比度调低内容行透明度,高对比度不铺底只画
 * merge.border)。标记行文字用正文色(VSCode color: editor.foreground),行尾说明用次要文字色(descriptionForeground)。
 */
// 冲突底色是整行装饰的「基底」层(background-color);当前行与「在选区中查找」的范围是覆盖层(background-image,
// 见 code-editor-theme),叠在冲突色之上,两层都可见(VSCode 各画一层)。选择器带 .cm-line 抬高优先级(同调试执行行):
// 编辑器主题盖 CodeMirror 默认当前行色的 `.cm-activeLine { background-color: transparent }` 不刷掉光标行的冲突色
//(baseTheme 排在主题之前,同优先级时主题赢)。
const mergeConflictTheme = EditorView.baseTheme({
  '.cm-line.cm-merge-current-header': { backgroundColor: 'var(--md-merge-current-header)' },
  '.cm-line.cm-merge-current-content': { backgroundColor: 'var(--md-merge-current-content)' },
  '.cm-line.cm-merge-incoming-header': { backgroundColor: 'var(--md-merge-incoming-header)' },
  '.cm-line.cm-merge-incoming-content': { backgroundColor: 'var(--md-merge-incoming-content)' },
  '.cm-line.cm-merge-common-header': { backgroundColor: 'var(--md-merge-common-header)' },
  '.cm-line.cm-merge-common-content': { backgroundColor: 'var(--md-merge-common-content)' },
  '.cm-merge-header': { outline: '1px solid var(--md-merge-border)', outlineOffset: '-1px' },
  '.cm-merge-header, .cm-merge-header *': { color: 'var(--md-on-surface)' },
  '.cm-merge-header .cm-merge-header-label': { color: 'var(--md-on-surface-variant)' },
  '.cm-merge-lens': {
    fontSize: '90%',
    lineHeight: '1.6',
    color: 'var(--md-on-surface-variant)',
    paddingLeft: '2px',
    userSelect: 'none',
  },
  '.cm-merge-lens-action': { cursor: 'pointer' },
  '.cm-merge-lens-action:hover': { color: 'var(--md-primary)', textDecoration: 'underline' },
});
