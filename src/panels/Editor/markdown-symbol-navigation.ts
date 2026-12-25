// 「编辑器里的 Markdown 标题符号」的目标解析与定位(转到符号 ⇧⌘O / Quick Open `@` 与侧栏大纲共用):
// - 源码模式(CodeMirror):按源码行 —— 光标所在行 → 当前节;定位见 codemirror-symbol-reveal(选择器预览只滚动居中 + 整节高亮、
//   不移光标;确认跳转光标到标题开头并居中;大纲光标到标题开头 / 双击选中整节,视口外才滚到靠上);
// - 编辑 / 预览(Milkdown):按标题序号(markdown-outline-registry 的视图句柄;滚动方式同上,预览不移光标、无高亮)。
// 导航记录(后退 / 前进):确认跳转时记「原位置 → 标题」(同转到行);预览与取消恢复不记。Milkdown 视图的光标不进导航栈
//(既有行为:导航栈只记 CodeMirror 光标,Markdown 编辑 / 预览只记文件)。
// 本模块在启动路径上(Quick Open / 侧栏):CodeMirror 定位模块动态 import,不静态引入编辑引擎。
// BDD: src/__tests__/markdown-outline/

import type { EditorView } from '@codemirror/view';
import type { EditorSelection, StateEffect } from '@codemirror/state';
import { groupActiveTabIdOf, liveEditorViewOf, useEditorStore, usesMilkdownEngine } from '@/stores/editor.store';
import { activateWindow } from '@/shell/dock/main-window-focus';
import { isEditorGroupCoveredByEditorArea, revealEditorGroupPanel } from './editor-groups-actions';
import { isMarkdownPath } from './editor-path-utils';
import { holdsImageFingerprint } from './editor-image';
import { findEditorFileTabById } from './editor-tab-lookup';
import { navigationSelectionOf, notifyEditorSelection, withoutNavigationRecording } from './navigation-history';
import { markdownOutlineHandleOf, type MarkdownOutlineHandle } from './markdown-outline-registry';
import { symbolOrdinalAtLine, type MarkdownOutline, type MarkdownSymbol } from './markdown-outline-model';
import type { SymbolRevealType, SymbolSelectType } from './reveal-near-top';

type ScrollToLine = typeof import('./scrollToLine').scrollToLine;
type SymbolRevealModule = typeof import('./codemirror-symbol-reveal');

let symbolRevealModule: Promise<SymbolRevealModule> | null = null;
/** 已加载的 CodeMirror 定位模块(同步清高亮用;未加载 → 也就没有高亮)。 */
let loadedSymbolReveal: SymbolRevealModule | null = null;

function loadSymbolReveal(): Promise<SymbolRevealModule> {
  symbolRevealModule ??= import('./codemirror-symbol-reveal').then(
    (m) => {
      loadedSymbolReveal = m;
      return m;
    },
    (err: unknown) => {
      symbolRevealModule = null;
      throw err;
    },
  );
  return symbolRevealModule;
}

/** 视图 → 预览代数:选择器关闭时加一,之后才落地的预览(模块加载中)作废。 */
const previewEpoch = new WeakMap<EditorView, number>();

let scrollToLineModule: Promise<ScrollToLine> | null = null;

/** scrollToLine(依赖 @codemirror/view)按需加载;失败不缓存。 */
export function loadScrollToLine(): Promise<ScrollToLine> {
  scrollToLineModule ??= import('./scrollToLine').then(
    (m) => m.scrollToLine,
    (err: unknown) => {
      scrollToLineModule = null;
      throw err;
    },
  );
  return scrollToLineModule;
}

interface TargetBase {
  readonly groupId: string;
  readonly tabId: string;
  readonly filePath: string;
  /** 源码文本(符号据此解析)。 */
  readonly content: string;
}

/**
 * 符号目标:
 * - none = 没有文本编辑器(无 tab / 图片 / 视图未挂载);
 * - unsupported = 有文本编辑器但不提供符号(非 Markdown;本项目无语言服务);
 * - codemirror / milkdown = 可跳转。
 */
export type SymbolTarget =
  | { readonly kind: 'none' }
  | ({ readonly kind: 'unsupported' } & TargetBase)
  | ({ readonly kind: 'codemirror'; readonly view: EditorView } & TargetBase)
  | ({ readonly kind: 'milkdown'; readonly handle: MarkdownOutlineHandle } & TargetBase);

const NONE: SymbolTarget = { kind: 'none' };

/**
 * 编辑器组 groupId 的活动 tab 作为符号目标(groupId 缺省 → none)。组被设置页 / 欢迎页 / 冲突比较差异 tab 挡住 → none(VSCode
 * 里它们才是活动编辑器,不提供符号);被终端 / 输出挡住 → 照常(视图 DOM 摘下也算,定位时先露出组,见 revealSymbol)。
 */
export function resolveSymbolTarget(groupId: string | undefined): SymbolTarget {
  if (groupId === undefined || isEditorGroupCoveredByEditorArea(groupId)) return NONE;
  const state = useEditorStore.getState();
  const tabId = groupActiveTabIdOf(state, groupId);
  if (tabId === null) return NONE;
  const tab = findEditorFileTabById(state.tabs, tabId);
  if (!tab || holdsImageFingerprint(tab)) return NONE;
  const base: TargetBase = { groupId, tabId, filePath: tab.filePath, content: tab.content };
  if (!isMarkdownPath(tab.filePath)) return { kind: 'unsupported', ...base };
  if (usesMilkdownEngine(tab.filePath, tab)) {
    const handle = markdownOutlineHandleOf(tabId, groupId);
    return handle ? { kind: 'milkdown', handle, ...base } : NONE;
  }
  const view = liveEditorViewOf(tabId, groupId);
  return view ? { kind: 'codemirror', view, ...base } : NONE;
}

/**
 * Milkdown 视图的标题与源码标题一一对应(级别序列相同)才按序号定位 / 读当前节。对不上(源码与 Milkdown 解析仍有分歧,如编辑模式
 * 下的 frontmatter;或视图与源码文本暂未同步)→ 宁可不跳 / 不标当前节,也不跳到别的标题。
 */
function milkdownHeadingsMatch(handle: MarkdownOutlineHandle, outline: MarkdownOutline): boolean {
  const levels = handle.headingLevels();
  return levels !== null && levels.length === outline.flat.length && levels.every((l, i) => l === outline.flat[i]!.level);
}

/** 光标(源码 / 编辑)或视口顶部(预览)所在的节:符号序号;第一个标题之前 / 未就绪 / 标题对不上 → -1。 */
export function currentSymbolOrdinal(target: SymbolTarget, outline: MarkdownOutline): number {
  if (target.kind === 'codemirror') {
    const { state } = target.view;
    const head = Math.min(state.selection.main.head, state.doc.length);
    return symbolOrdinalAtLine(outline, state.doc.lineAt(head).number);
  }
  if (target.kind === 'milkdown') {
    if (!milkdownHeadingsMatch(target.handle, outline)) return -1;
    const ordinal = target.handle.currentHeading();
    return ordinal === null ? -1 : Math.min(ordinal, outline.flat.length - 1);
  }
  return -1;
}

/** 光标位置(大纲「跟随光标」据此在光标移动后跟随,同节内移动也算);预览 / 无光标 → null。 */
export function symbolCursorOf(target: SymbolTarget): number | null {
  if (target.kind === 'codemirror') return target.view.state.selection.main.head;
  if (target.kind === 'milkdown') return target.handle.cursor();
  return null;
}

/** 进入选择器时记下的视图状态(取消时恢复)。 */
export interface SymbolTargetSnapshot {
  readonly restore: () => void;
  /** CodeMirror:原光标(确认跳转时先记进导航历史)。 */
  readonly selection?: EditorSelection;
}

/** 取视图的滚动快照。Quick Open 传会话级的(`@` / `:` 共用打开前的那一份,见 QuickOpenBody)。 */
export type ScrollSnapshotOf = (view: EditorView) => StateEffect<unknown>;

const takeScrollSnapshot: ScrollSnapshotOf = (view) => view.scrollSnapshot();

export function snapshotSymbolTarget(target: SymbolTarget, scrollOf: ScrollSnapshotOf = takeScrollSnapshot): SymbolTargetSnapshot {
  if (target.kind === 'milkdown') return { restore: target.handle.snapshot() };
  if (target.kind !== 'codemirror') return { restore: () => {} };
  const { view } = target;
  const selection = view.state.selection;
  const scroll = scrollOf(view);
  return {
    selection,
    restore: () => {
      if (!view.dom.isConnected) return;
      try {
        withoutNavigationRecording(() => view.dispatch({ selection, effects: scroll }));
      } catch {
        // 期间文档被替换得比原选区短(外部同步)→ 不恢复
      }
    },
  };
}

export interface RevealSymbolOptions {
  /** 把焦点交给编辑器。 */
  readonly focus: boolean;
  /**
   * 记进导航历史(确认跳转):CodeMirror 先记此刻的光标(预览不移光标,它就是原位置)再记标题位置;false = 预览,不记。
   */
  readonly record: boolean;
  /** none = 选择器预览(光标不动;源码模式标题居中 + 整节高亮,选择器关闭时 clearSymbolPreview 清掉)。 */
  readonly select: SymbolSelectType;
  readonly reveal: SymbolRevealType;
  /** symbol 所属的符号表(Milkdown 视图据此核对标题一一对应,见 milkdownHeadingsMatch)。 */
  readonly outline: MarkdownOutline;
}

/** 选择器关闭:清掉源码模式的预览高亮,作废还没落地的预览。 */
export function clearSymbolPreview(target: SymbolTarget): void {
  if (target.kind === 'codemirror') clearEditorPreview(target.view);
}

/** 清掉 CodeMirror 视图上的选择器预览高亮(`@` / `:`),作废还没落地的预览。 */
export function clearEditorPreview(view: EditorView): void {
  previewEpoch.set(view, (previewEpoch.get(view) ?? 0) + 1);
  if (loadedSymbolReveal && view.dom.isConnected) loadedSymbolReveal.clearSymbolHighlight(view);
}

/**
 * 转到行预览(Quick Open `:`):第 line 行第 column 列居中、该行整行高亮,光标不动(见 codemirror-symbol-reveal
 * previewLinePosition);期间 clearEditorPreview 过(选择器关闭 / 输入变无效)→ 不落地。
 */
export async function previewEditorLine(view: EditorView, line: number, column: number | undefined): Promise<void> {
  const epoch = previewEpoch.get(view) ?? 0;
  const mod = await loadSymbolReveal().catch(() => null);
  if (!mod || !view.dom.isConnected || (previewEpoch.get(view) ?? 0) !== epoch || line > view.state.doc.lines) return;
  mod.previewLinePosition(view, line, column);
}

/** 定位到符号(异步:CodeMirror 的定位模块按需加载)。返回是否已定位。 */
export async function revealSymbol(target: SymbolTarget, symbol: MarkdownSymbol, opts: RevealSymbolOptions): Promise<boolean> {
  const { select, reveal } = opts;
  // 确认跳转(非选择器预览):组被终端 / 输出挡住 → 先露出(不移焦点),定位才看得见、摘下的 CodeMirror 视图才接回 DOM
  if (select !== 'none' && (target.kind === 'milkdown' || target.kind === 'codemirror')) revealEditorGroupPanel(target.groupId);
  if (target.kind === 'milkdown') {
    if (!milkdownHeadingsMatch(target.handle, opts.outline)) return false;
    return target.handle.revealHeading(symbol.ordinal, { focus: opts.focus, select, reveal });
  }
  if (target.kind !== 'codemirror') return false;
  const { view } = target;
  const epoch = previewEpoch.get(view) ?? 0;
  let mod: SymbolRevealModule;
  try {
    mod = await loadSymbolReveal();
  } catch {
    return false;
  }
  if (!view.dom.isConnected) return false;
  if (select === 'none') {
    if (symbol.line > view.state.doc.lines) return false;
    if ((previewEpoch.get(view) ?? 0) !== epoch) return false; // 选择器已关闭
    mod.previewSymbolSection(view, symbol.line, symbol.endLine);
    return true;
  }
  // 符号列表过时(选择器 / 大纲取符号之后文档变短)→ 夹到此刻文档的末行,不静默原地不动(同「转到行」、VSCode)
  const line = Math.min(symbol.line, view.state.doc.lines);
  const apply = () => mod.revealSymbolSection(view, line, Math.max(line, symbol.endLine), { select, reveal });
  if (opts.record) {
    notifyEditorSelection(target.groupId, target.tabId, navigationSelectionOf(view.state.doc, view.state.selection));
    apply();
  } else {
    withoutNavigationRecording(apply);
  }
  if (opts.focus) {
    view.focus();
    // 编辑器在另一窗口(大纲在主窗、编辑器在 popout 子窗)→ 激活那个窗口,接着的按键才进编辑器(见 main-window-focus)
    activateWindow(view.dom.ownerDocument.defaultView);
  }
  return true;
}
