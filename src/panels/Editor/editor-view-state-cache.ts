// 按「编辑器组 + tab」保留编辑器视图状态(VSCode EditorMemento:每个组各自保留每个文件的光标、滚动与折叠;切 tab /
// 重命名 / 切模式不丢)。BDD: src/__tests__/editor-view-state/、src/__tests__/editor-view-state-groups/
//
// 编辑器按 tab 卸载 / 重挂(EditorPanel 的 key),视图状态在卸载时存这里、重挂时取回:
//   - CodeMirror:整个 EditorState(文档 + 选区 + 撤销历史 / 折叠 state field)+ 滚动快照(scrollSnapshot;另记视口顶部
//     视觉行位置与折行布局,重挂时布局变了按视觉行恢复,见 restoredCodeEditorScroll)
//   - Milkdown:只存滚动位置(撤销历史在 ProseMirror 插件 state 里,跨 Crepe 实例重建不复用)
//   - Markdown 切模式锚点:视图卸载时记下顶部可见的源码行与光标所在行(带模式);另一模式的视图挂载时取用一次,
//     滚到同一位置(VSCode:Markdown 预览与源码按行同步)。同模式重挂(切 tab 回来 / 外部修改重载)不取用,
//     仍按上面各自的视图状态恢复。BDD: src/__tests__/markdown-mode-position/
//   - 图片预览:缩放比例与滚动位置(VSCode imagePreview 的 webview state)
//   - 跨重启(VSCode 持久化每个编辑器的视图状态):会话快照经 persistedEditorViewStateOf 取各组各 tab 的可序列化摘要
//     (选区 / 顶部可见行 / 折叠区域 / Markdown 滚动 / 图片缩放);恢复时 seedPersistedEditorViewState 回填 ——
//     Markdown 滚动与图片状态直接进各自的表,CodeMirror 摘要进 codeSeeds,只在该组该 tab 首次挂载(无本会话状态)时
//     取用一次。BDD: src/__tests__/editor-state-restart/
//
// 键 = 组 id + tab id:同一文件在两个组各有一份,互不覆盖。旧快照 / 不分组的条目记在「任意组」键下,作为各组的回退值
//(VSCode loadEditorState 的 fallbackToOtherGroupState 同理);新挂进某组、该组本会话无状态时也回退到别的组最近的状态
//(把 tab 拖到另一组时光标随之过去)。
// 条目随 tab 关闭删除、随重命名迁移、随组关闭删除(editor.store 调用);最多保留 CODE_EDITOR_VIEW_STATE_LIMIT 个(最久未用先淘汰)。
// 关闭时有撤销历史的 CodeMirror 状态另按路径留存,重新打开且内容未变时恢复撤销栈(见下「关闭文件的撤销历史」)。
// 本模块不 import editor.store(store 反向调用这里)。

import { historyField, isolateHistory, redoDepth, undoDepth } from '@codemirror/commands';
import { ensureSyntaxTree, foldable, foldedRanges, foldEffect, foldState } from '@codemirror/language';
import { EditorState, StateEffect, Transaction, type ChangeSet } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { PRIMARY_EDITOR_GROUP_ID } from '../../../electron/shared/editor-group-id';
import { EDITOR_VIEW_FOLDS_MAX } from '../../../electron/shared/explorer-persistence-schema';
import { mixedLineEndingSource, setMixedLineEndingSource } from './codemirror-line-ending';
import { renderedLineTop } from './codemirror-mode-anchor';
import {
  captureStableViewport,
  stableViewportEffect,
  viewportTopHeight,
  type StableViewport,
} from './codemirror-stable-viewport';
import { lineEndingStyle } from './editor-encoding';
import { documentChanges, selectionGrowingAtEdges } from './minimal-change';
import {
  historyCompartment,
  markReloadInUndoHistory,
  withoutHistoryIfReloadTouched,
  withoutUndoHistory,
} from './codemirror-undo-history';

export const CODE_EDITOR_VIEW_STATE_LIMIT = 50;

export interface CodeEditorViewState {
  readonly state: EditorState;
  /** view.scrollSnapshot():按文档位置记录的滚动锚点,新视图创建时经 `scrollTo` 恢复(超出新文档时自动收进范围)。 */
  readonly scroll: StateEffect<unknown>;
  /** 顶部可见行(1 起;跨重启摘要用)。 */
  readonly topLine: number;
  /** 视口顶在顶部可见行里的偏移(px;跨重启摘要用,见 PersistedCodeViewState.topOffset)。 */
  readonly topOffset?: number;
  /**
   * 视口顶部所在视觉行开头的文档位置 + 顶部相对该视觉行行顶的偏移(VSCode saveViewState 的 firstPosition / firstPositionDeltaTop);
   * 滚在最顶时无。与 layout 一起用:重挂时折行布局变了(未挂载期间切了换行 / 改了字体)按它恢复,见 restoredCodeEditorScroll。
   */
  readonly stable?: StableViewport;
  /** 记下滚动位置时的折行布局(noteCodeEditorLayout 给的键;未知时无)。 */
  readonly layout?: string;
  /**
   * 文档对应的内容(按文件换行风格拼接;即视图卸载时 store 的 content):同一文档别的视图的修改据此判断能否原样套进缓存状态
   *(applyChangesToCachedCodeEditorStates)。未知 → 首次用到时按文档比较;null = 已对不上(重挂时按内容处理)。
   */
  readonly synced?: string | null;
}

/** 一个折叠区域(文档偏移,同 foldedRanges)。 */
export interface FoldRange {
  readonly from: number;
  readonly to: number;
}

/** CodeMirror 视图状态的可序列化摘要(会话快照 / 重启恢复)。 */
export interface PersistedCodeViewState {
  readonly anchor: number;
  readonly head: number;
  readonly topLine: number;
  /**
   * 视口顶在 topLine 行里的偏移(px,= scrollTop − 该行行顶,行顶不含内容区上内边距;VSCode 视图状态的 firstPositionDeltaTop)。
   * 缺省(旧快照 / 偏移 0)见 codemirror-mode-anchor 的 restoredTopLineScroll。
   */
  readonly topOffset?: number;
  readonly folds?: readonly FoldRange[];
}

/** 图片预览视图状态('fit' = 适应编辑区)。 */
export interface ImageViewState {
  readonly scale: 'fit' | number;
  readonly scrollLeft: number;
  readonly scrollTop: number;
}

/** 一个 tab 的可序列化视图状态(各部分按视图种类出现)。 */
export interface PersistedEditorViewState {
  readonly selection?: { readonly anchor: number; readonly head: number };
  readonly topLine?: number;
  readonly topOffset?: number;
  readonly folds?: readonly FoldRange[];
  readonly scrollTop?: number;
  readonly image?: ImageViewState;
}

export type MarkdownViewMode = 'edit' | 'source' | 'preview';

export interface MarkdownModeAnchor {
  /** 记下锚点的视图模式。 */
  readonly mode: MarkdownViewMode;
  /** 顶部可见的源码行(1 起)。 */
  readonly topLine: number;
  /** 光标所在源码行(1 起;只读预览无光标)。 */
  readonly cursorLine?: number;
  /** 视口顶边在 topLine 位置之下多少像素(Milkdown 同模式重挂按它守住阅读位置;换模式不用)。 */
  readonly topOffset?: number;
}

const codeStates = new Map<string, CodeEditorViewState>();
const markdownScrolls = new Map<string, number>();
const modeAnchors = new Map<string, MarkdownModeAnchor>();
// 图片状态另记写入序号:Map 顺序 = 最近使用(淘汰用,同值挂载回写也刷新,同 VSCode LRUCache 读取即刷新);「别的组最近」回退按
// 写入序号取(同值回写不算新写入,不打乱回退)。
interface ImageEntry {
  readonly view: ImageViewState;
  readonly written: number;
}
const imageStates = new Map<string, ImageEntry>();
let imageWriteSeq = 0;
const codeSeeds = new Map<string, PersistedCodeViewState>();
// 认语言用的第一行(按 tab,不分组):tab 首次挂载时内容的第一行;切 tab 重挂载 / 另一组里的视图沿用(VSCode 模型的语言在创建时
// 定下,切 tab 不重认)。tab 关掉即丢;改名 / 另存为也丢(按新文件名与此刻内容重认)。
const languageFirstLines = new Map<string, string>();
/** 认语言实际所用的文件名 + 第一行(改名沿用语言用,见 renamedLanguageSourceOf)。 */
export interface LanguageSource {
  readonly fileName: string;
  readonly firstLine: string;
  /** 这次换名是另存为(VSCode doSaveAsTextFile 不看扩展名,另存成 `.txt` 照样沿用;改名的 `.txt` 例外只属于 move)。 */
  readonly saveAs?: true;
  /** 再往前一次改名前的来源(改名时 tab 没挂载过、不知道这一名字认成了什么 → 连同更早的一起留着,由使用方逐个试)。 */
  readonly before?: LanguageSource;
}
const languageSources = new Map<string, LanguageSource>();
/** 改名前认语言所用的来源(按新 id 记):新名字认成纯文本时沿用。 */
const renamedLanguageSources = new Map<string, LanguageSource>();
const ALL_MAPS: readonly Map<string, unknown>[] = [
  codeStates,
  markdownScrolls,
  modeAnchors,
  imageStates,
  codeSeeds,
  languageFirstLines,
  languageSources,
  renamedLanguageSources,
];

// 「任意组」:旧快照 / 单组时写的不分组条目,各组都可取用。组 id 形如 `editor` / `editor:2`,不会是空串。
const ANY_GROUP = '';
const SEP = '\u0000';

function keyOf(groupId: string, tabId: string): string {
  return `${groupId}${SEP}${tabId}`;
}

function tabOfKey(key: string): string {
  return key.slice(key.indexOf(SEP) + 1);
}

function groupOfKey(key: string): string {
  return key.slice(0, key.indexOf(SEP));
}

/** 别的组里该 tab 最近存入的值(插入序即最近使用序;不取出)。 */
function latestInOtherGroup<V>(map: Map<string, V>, tabId: string, groupId: string): V | undefined {
  let found: V | undefined;
  for (const [key, value] of map) {
    const g = groupOfKey(key);
    if (g !== groupId && g !== ANY_GROUP && tabOfKey(key) === tabId) found = value;
  }
  return found;
}

// 视图状态代际:任一视图状态可能变了(写入缓存 / 活动 CodeMirror 的选区或滚动变化)就递增。会话持久化据此判断关窗 /
// 退出时是否需要重取快照(光标 / 滚动太频繁,不调度防抖写)。
let viewStateGeneration = 0;

/** 活动编辑器的视图状态变了(选区 / 滚动)。 */
export function markEditorViewStateChanged(): void {
  viewStateGeneration += 1;
}

export function editorViewStateGeneration(): number {
  return viewStateGeneration;
}

/** Map 的插入序即最近使用序:写入时移到末尾,超上限淘汰最久未用的。 */
function touch<V>(map: Map<string, V>, key: string, value: V): void {
  viewStateGeneration += 1;
  map.delete(key);
  map.set(key, value);
  if (map.size > CODE_EDITOR_VIEW_STATE_LIMIT) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

// ── 滚动快照 ─────────────────────────────────────────────

type ScrollMemo = Pick<CodeEditorViewState, 'scroll' | 'topLine' | 'topOffset' | 'stable' | 'layout'>;

// 每个 CodeMirror 视图当前的折行布局键(换行开关 / 字体 / 字号 / 行高,CodeEditor 挂载与变化时给)。
const layouts = new WeakMap<EditorView, string>();

/** 视图的折行布局(影响长行折成几个视觉行的参数)变了 / 初次确定:之后记下的滚动位置带上它。 */
export function noteCodeEditorLayout(view: EditorView, layout: string): void {
  layouts.set(view, layout);
}

/**
 * 重挂时的滚动恢复效果。折行布局与记下时相同 → 像素快照(scrollSnapshot,行为同前);不同(tab 未挂载期间切了换行 / 改了字体,
 * 长行折成的视觉行数变了,「逻辑行行顶 + 像素偏移」会落到别处)→ 把记下时顶部那一视觉行放回顶部(VSCode restoreViewState 按
 * firstPosition + firstPositionDeltaTop,与 codemirror-stable-viewport 同一套恢复)。BDD: src/__tests__/editor-word-wrap-viewport/
 */
export function restoredCodeEditorScroll(saved: ScrollMemo, layout: string): StateEffect<unknown> {
  return saved.stable && saved.layout !== undefined && saved.layout !== layout ? stableViewportEffect(saved.stable) : saved.scroll;
}

// 每个 CodeMirror 视图最近一次「已布局」时的滚动位置。视图未布局(所在面板隐藏 / 尚未显示,scrollDOM 高 0)时
// scrollTop 读作 0、创建时给的 scrollTo 也还没应用(CodeMirror 等到有高度才滚),此时按 scrollSnapshot() 会记成
// 「滚在文件顶部」而光标在原处 —— 重启 / 重挂后光标在视口外。未布局时改用这里记下的位置。
const lastLaidOutScroll = new WeakMap<EditorView, ScrollMemo>();

function liveScroll(view: EditorView): ScrollMemo {
  const { doc } = view.state;
  // 顶部可见行:滚过的内容高度(scrollTop 扣掉内容区上内边距)处的行;按已有高度信息算
  const { scrollTop } = view.scrollDOM;
  const height = Math.max(0, viewportTopHeight(view));
  const line = doc.lineAt(Math.min(Math.max(0, view.lineBlockAtHeight(height).from), doc.length));
  // 视口顶在该行里的偏移(scrollTop − 行顶;该行已渲染时按 DOM 实际位置;恢复见 restoredTopLineScroll)。0 不记
  const topOffset = scrollTop - renderedLineTop(view, line.from);
  const stable = captureStableViewport(view);
  const layout = layouts.get(view);
  return {
    scroll: view.scrollSnapshot(),
    topLine: line.number,
    ...(topOffset > 0 ? { topOffset } : null),
    ...(stable ? { stable } : null),
    ...(layout === undefined ? null : { layout }),
  };
}

function isLaidOut(view: EditorView): boolean {
  return view.scrollDOM.clientHeight > 0;
}

/**
 * 视图创建时带了初始滚动(恢复的位置):在它真正应用(视图有高度)之前,快照按它记。memo.scroll 记原像素快照(不是按布局选出的
 * 恢复效果),连同 stable / layout:再次重挂时仍按那时的布局重新选。
 */
export function rememberInitialCodeEditorScroll(view: EditorView, memo: ScrollMemo): void {
  lastLaidOutScroll.set(view, memo);
}

/** 视图滚动了(scroll 事件):已布局时记下位置,供之后视图被隐藏时的快照使用。 */
export function noteCodeEditorScroll(view: EditorView): void {
  if (isLaidOut(view)) lastLaidOutScroll.set(view, liveScroll(view));
}

export function snapshotCodeEditorView(view: EditorView): CodeEditorViewState {
  if (isLaidOut(view)) {
    const memo = liveScroll(view);
    lastLaidOutScroll.set(view, memo);
    return { state: view.state, ...memo };
  }
  return { state: view.state, ...(lastLaidOutScroll.get(view) ?? liveScroll(view)) };
}

// ── 折叠 ─────────────────────────────────────────────────

/** 当前折叠区域(按位置,至多 EDITOR_VIEW_FOLDS_MAX 个);无 → undefined。 */
function foldsOf(state: EditorState): FoldRange[] | undefined {
  const out: FoldRange[] = [];
  const iter = foldedRanges(state).iter();
  for (; iter.value !== null && out.length < EDITOR_VIEW_FOLDS_MAX; iter.next()) out.push({ from: iter.from, to: iter.to });
  return out.length > 0 ? out : undefined;
}

/**
 * 上次会话的折叠区域 → 能在当前文档上原样折叠的那些的 foldEffect。区间须在文档范围内,且起点所在行此刻仍可折叠出同一区间
 *(文件在外部改过 / 语言尚未加载 → 丢弃该项,不抛)。按需推进语法解析到最后一个区间(至多 50ms)。
 */
export function restorableFoldEffects(state: EditorState, folds: readonly FoldRange[] | undefined): StateEffect<unknown>[] {
  if (!folds || folds.length === 0) return [];
  const len = state.doc.length;
  const valid = folds.filter((f) => Number.isInteger(f.from) && Number.isInteger(f.to) && f.from >= 0 && f.from < f.to && f.to <= len);
  if (valid.length === 0) return [];
  // 解析推进写在共享的解析上下文里;空事务让新 state 的语法树带上它(同 forceParsing)
  ensureSyntaxTree(state, valid.reduce((max, f) => Math.max(max, f.to), 0), 50);
  const parsed = state.update({}).state;
  const effects: StateEffect<unknown>[] = [];
  const seen = new Set<number>();
  for (const f of valid) {
    const line = parsed.doc.lineAt(f.from);
    const range = foldable(parsed, line.from, line.to);
    // 起点可以在区域起点之后(同一行):在 `{` 后的折叠起点上打过字,新文字留在占位符前
    // 同一区域只恢复一个:旧版本在折叠起点打字后再折叠,会在同一区域存下起点不同的两条
    if (range && f.from >= range.from && range.to === f.to && !seen.has(range.from)) {
      seen.add(range.from);
      effects.push(foldEffect.of({ from: f.from, to: f.to }));
    }
  }
  return effects;
}

// ── 会话内缓存(按组 + tab)────────────────────────────────

export function saveCodeEditorViewState(tabId: string, entry: CodeEditorViewState, groupId = PRIMARY_EDITOR_GROUP_ID): void {
  touch(codeStates, keyOf(groupId, tabId), entry);
}

/** 取出并移除本组的(视图卸载时会再存回最新状态)。 */
export function takeCodeEditorViewState(tabId: string, groupId = PRIMARY_EDITOR_GROUP_ID): CodeEditorViewState | undefined {
  const key = keyOf(groupId, tabId);
  const entry = codeStates.get(key);
  codeStates.delete(key);
  return entry;
}

/**
 * tab 从组 fromGroupId 移到组 toGroupId(移动编辑器 / 合并组 / 关组时移过去;目标组原先没有它):源组的视图状态 —— 挂着的视图的当前
 * 状态(live)或缓存着的 —— 连同撤销历史整体转到目标组名下(VSCode moveEditor 带视图状态,撤销栈属于 model 不受影响),Markdown 滚动
 * 位置 / 缓存着的锚点与图片缩放 / 滚动一并转过去,目标组名下原有的(此前在该组关掉后残留的等)先清掉。源组随之不再有该文件(视图
 * 卸载时不再存回),同一步不会留在两个组的栈里。
 * BDD: src/__tests__/editor-groups/、src/__tests__/editor-view-state-groups/
 */
export function handOverEditorViewState(tabId: string, fromGroupId: string, toGroupId: string, live: EditorView | undefined): void {
  // 目标组名下该文件的旧状态一律作废,只留源编辑器转交来的(VSCode moveEditor 以被移动编辑器的视图状态打开,不用目标组的旧记录):
  // 源组 Milkdown 正挂着时锚点已在挂载时取走、不会转交,目标组残留的旧锚点会在像素恢复后把视口守回旧位置
  for (const map of ALL_MAPS) map.delete(keyOf(toGroupId, tabId));
  const entry = live ? snapshotCodeEditorView(live) : takeCodeEditorViewState(tabId, fromGroupId);
  if (entry) saveCodeEditorViewState(tabId, entry, toGroupId);
  const scrollTop = markdownScrollTopOf(tabId, fromGroupId);
  if (scrollTop !== undefined) saveMarkdownScrollTop(tabId, scrollTop, toGroupId);
  // 缓存着的切模式 / 守位锚点(该 tab 在源组未挂着时)与像素滚动同时记下,一并移过去;源组不留 —— 否则之后再进源组,像素按转交来的
  // 值恢复后又被这份旧锚点守回旧位置
  const anchor = takeMarkdownAnchor(tabId, fromGroupId);
  if (anchor !== undefined) saveMarkdownModeAnchor(tabId, anchor, toGroupId);
  // 图片视图的状态随缩放 / 滚动即时写入,缓存即当前状态
  const imageKey = keyOf(fromGroupId, tabId);
  const image = imageStates.get(imageKey);
  if (image !== undefined) {
    imageStates.delete(imageKey);
    saveImageViewState(tabId, image.view, toGroupId);
  }
}

/**
 * 把组 fromGroupId 的 tab 拆分到新组 toGroupId:新组的视图状态取自源组 —— 挂着的视图的当前状态(live)或缓存着的,不带撤销历史
 *(同「别的组」回退口径);源组保留自己的。图片缩放 / 滚动同样取源组的;源组没有而别的组有(说明是图片)→ 新组记「适应」,不回退到
 * 不相干组的旧缩放。VSCode splitEditor → copyEditor → fillActiveEditorViewState(源组)。BDD: src/__tests__/editor-view-state-groups/
 */
export function copyEditorViewStateForSplit(tabId: string, fromGroupId: string, toGroupId: string, live: EditorView | undefined): void {
  const entry = live ? snapshotCodeEditorView(live) : codeStates.get(keyOf(fromGroupId, tabId));
  if (entry) saveCodeEditorViewState(tabId, { ...entry, state: withoutUndoHistory(entry.state) }, toGroupId);
  const image =
    ownImageViewStateOf(tabId, fromGroupId) ??
    (latestImageInOtherGroup(tabId, toGroupId) ? { scale: 'fit' as const, scrollLeft: 0, scrollTop: 0 } : undefined);
  if (image) saveImageViewState(tabId, image, toGroupId);
}

/** 别的组里该 tab 最近的会话内状态(该文件新挂进本组、本组没有任何状态时的回退;不取出)。 */
export function otherGroupCodeEditorViewState(tabId: string, groupId = PRIMARY_EDITOR_GROUP_ID): CodeEditorViewState | undefined {
  return latestInOtherGroup(codeStates, tabId, groupId);
}

export function hasCodeEditorViewState(tabId: string, groupId = PRIMARY_EDITOR_GROUP_ID): boolean {
  return codeStates.has(keyOf(groupId, tabId));
}

/**
 * 状态的文档是否就是 value 的各行(文档里换行不分 LF / CRLF)。单一行尾的 value 按它拼接比较;混合换行(含只含 CR)按行比较 —— 任何
 * 单一行尾都拼不回混合原文,此前恒不等:撤销回混合原文后切走再切回,缓存的状态(连同撤销 / 重做历史)被丢弃。
 */
export function stateDocIs(state: EditorState, value: string): boolean {
  const style = lineEndingStyle(value);
  if (style.mixed) return state.doc.eq(state.toText(value));
  return state.doc.sliceString(0, state.doc.length, style.eol) === value;
}

/**
 * 同一文档挂着的某个视图(组 fromGroupId)把内容 prev 改成 next,changes 是它的原始修改:别的组缓存着的状态(该组此刻没挂这个文档的
 * 视图,如切到了别的 tab)原样套用这份修改 —— 不进它的撤销栈,它已有的撤销历史 / 选区按原始修改精确映射,重挂时文档已一致、整份状态
 * 复用(VSCode:同一 model 的所有编辑器都看到同一次编辑)。缓存的文档不是 prev(版本对不上)→ 记为对不上,重挂时按内容处理。
 * BDD: src/__tests__/editor-groups/
 */
export function applyChangesToCachedCodeEditorStates(
  tabId: string,
  fromGroupId: string,
  prev: string,
  next: string,
  changes: ChangeSet,
): void {
  for (const [key, entry] of codeStates) {
    if (tabOfKey(key) !== tabId || groupOfKey(key) === fromGroupId || entry.synced === null) continue;
    const s = entry.state;
    const aligned =
      changes.length === s.doc.length && (entry.synced !== undefined ? entry.synced === prev : stateDocIs(s, prev));
    if (!aligned) {
      codeStates.set(key, { ...entry, synced: null });
      continue;
    }
    const state = s.update({
      changes,
      selection: selectionGrowingAtEdges(s.selection, changes),
      annotations: Transaction.addToHistory.of(false),
    }).state;
    // 滚动快照不随之映射:它可能记的是更早(更长)的文档上的位置(未布局时沿用的初始滚动),创建视图时自动收进范围。
    // 碰到栈里重载改动的区段 → 清空(重载落点有歧义,见 codemirror-undo-history 的 reloadRanges)
    codeStates.set(key, { ...entry, state: withoutHistoryIfReloadTouched(s, changes, state), synced: next });
  }
}

/**
 * 磁盘重载 / 还原把文档换成 next:各组缓存着的状态(该组此刻没挂这个文档的视图,如文件在后台 tab)就地以细粒度差异套用,不重建 ——
 * recordGroupId 组的那份进撤销栈、自成一组并记下栈里有重载(切回后 ⌘Z 找回重载前的内容,更早的撤销历史保留;VSCode 后台编辑器的
 * model 同样就地 updateModel,撤销栈不丢),其余组的不进撤销栈并清空撤销历史(与挂着的视图同口径:一次重载只进一个组的撤销栈,
 * 见 editor-groups)。混合换行原文记录随之清掉(同挂着的视图:撤销重载回到的是统一行尾的旧行,不是加载时的原文,VSCode 重载是
 * 一步编辑;重挂时 value 若是混合原文再按它重新记下)。skip 里的组的不动(另存为覆盖目标文件时的发起组)。
 * BDD: src/__tests__/editor-groups/、src/__tests__/editor-crlf-line-endings/
 */
export function reloadCachedCodeEditorStates(
  tabId: string,
  next: string,
  recordGroupId: string | null,
  skip: readonly string[] = [],
): void {
  for (const [key, entry] of codeStates) {
    if (tabOfKey(key) !== tabId || skip.includes(groupOfKey(key))) continue;
    const record = groupOfKey(key) === recordGroupId;
    let s = entry.state;
    const cur = s.doc.toString();
    const target = s.toText(next).toString();
    if (cur !== target) {
      const changes = s.changes(documentChanges(cur, target));
      s = s.update({
        changes,
        selection: selectionGrowingAtEdges(s.selection, changes, s.doc),
        annotations: record ? isolateHistory.of('full') : Transaction.addToHistory.of(false),
        ...(record ? { effects: markReloadInUndoHistory(changes) } : null),
      }).state;
    }
    if (s.field(mixedLineEndingSource, false)) s = s.update({ effects: setMixedLineEndingSource.of(null) }).state;
    codeStates.set(key, { ...entry, state: record ? s : withoutUndoHistory(s), synced: next });
  }
}

export function saveMarkdownScrollTop(tabId: string, scrollTop: number, groupId = PRIMARY_EDITOR_GROUP_ID): void {
  touch(markdownScrolls, keyOf(groupId, tabId), scrollTop);
}

export function markdownScrollTopOf(tabId: string, groupId = PRIMARY_EDITOR_GROUP_ID): number | undefined {
  return markdownScrolls.get(keyOf(groupId, tabId)) ?? markdownScrolls.get(keyOf(ANY_GROUP, tabId));
}

export function saveMarkdownModeAnchor(tabId: string, anchor: MarkdownModeAnchor, groupId = PRIMARY_EDITOR_GROUP_ID): void {
  touch(modeAnchors, keyOf(groupId, tabId), anchor);
}

/**
 * 取出并移除本组该 tab 的锚点(不论模式)。Milkdown 用:另一模式留下的 → 按源码行交接;同模式留下的(切 tab 回来)→ 先按
 * 像素 scrollTop 恢复,再按它守住阅读位置(图片等异步撑开高度时,见 markdown-scroll-hold)。
 */
export function takeMarkdownAnchor(tabId: string, groupId = PRIMARY_EDITOR_GROUP_ID): MarkdownModeAnchor | undefined {
  const key = keyOf(groupId, tabId);
  const anchor = modeAnchors.get(key);
  modeAnchors.delete(key);
  return anchor;
}

/** 取出并移除;锚点来自另一模式才返回(同模式重挂按该视图自己的状态恢复)。 */
export function takeMarkdownModeAnchor(
  tabId: string,
  mode: MarkdownViewMode,
  groupId = PRIMARY_EDITOR_GROUP_ID,
): MarkdownModeAnchor | undefined {
  const anchor = takeMarkdownAnchor(tabId, groupId);
  return anchor !== undefined && anchor.mode !== mode ? anchor : undefined;
}

/**
 * 与本组现有条目相同 → 只刷新最近使用(不被优先淘汰),不算新写入(挂载时回写取到的状态不打乱「别的组最近」的回退顺序)。
 */
export function saveImageViewState(tabId: string, entry: ImageViewState, groupId = PRIMARY_EDITOR_GROUP_ID): void {
  const key = keyOf(groupId, tabId);
  const cur = imageStates.get(key);
  const same =
    cur !== undefined &&
    cur.view.scale === entry.scale &&
    cur.view.scrollLeft === entry.scrollLeft &&
    cur.view.scrollTop === entry.scrollTop;
  touch(imageStates, key, same ? cur : { view: entry, written: ++imageWriteSeq });
}

/** 别的组里该 tab 最近写入的图片状态(不含不分组的回退值)。 */
function latestImageInOtherGroup(tabId: string, groupId: string): ImageViewState | undefined {
  let found: ImageEntry | undefined;
  for (const [key, value] of imageStates) {
    const g = groupOfKey(key);
    if (g !== groupId && g !== ANY_GROUP && tabOfKey(key) === tabId && (!found || value.written > found.written)) found = value;
  }
  return found?.view;
}

/** 本组的(含上次会话留给本组的),其次不分组的回退值(会话快照按组写,不取别的组的)。 */
function ownImageViewStateOf(tabId: string, groupId: string): ImageViewState | undefined {
  return (imageStates.get(keyOf(groupId, tabId)) ?? imageStates.get(keyOf(ANY_GROUP, tabId)))?.view;
}

/**
 * 图片视图挂载时取用:本组的(拆分时已取源组的记成本组的,见 copyEditorViewStateForSplit)→ 别的组最近的(新挂进本组,同
 * otherGroupCodeEditorViewState 的回退)→ 不分组的回退值。
 */
export function imageViewStateOf(tabId: string, groupId = PRIMARY_EDITOR_GROUP_ID): ImageViewState | undefined {
  return (
    imageStates.get(keyOf(groupId, tabId))?.view ??
    latestImageInOtherGroup(tabId, groupId) ??
    imageStates.get(keyOf(ANY_GROUP, tabId))?.view
  );
}

/** 取出并移除上次会话留给本组的 CodeMirror 摘要(只在该组该 tab 首次挂载、本会话无状态时调用)。 */
export function takeCodeEditorSeed(tabId: string, groupId = PRIMARY_EDITOR_GROUP_ID): PersistedCodeViewState | undefined {
  const key = keyOf(groupId, tabId);
  const seed = codeSeeds.get(key);
  codeSeeds.delete(key);
  return seed;
}

/** 上次会话不分组的 CodeMirror 摘要(旧数据 / 单组;各组的回退值,不取出)。 */
export function fallbackCodeEditorSeed(tabId: string): PersistedCodeViewState | undefined {
  return codeSeeds.get(keyOf(ANY_GROUP, tabId));
}

/** 会话恢复:把快照里该 tab 的视图状态回填到组 groupId(缺省 = 不分组:各组的回退值)。 */
export function seedPersistedEditorViewState(tabId: string, entry: PersistedEditorViewState, groupId: string = ANY_GROUP): void {
  const key = keyOf(groupId, tabId);
  if (entry.selection !== undefined) {
    codeSeeds.set(key, {
      ...entry.selection,
      topLine: entry.topLine ?? 1,
      ...(entry.topOffset === undefined ? null : { topOffset: entry.topOffset }),
      ...(entry.folds === undefined ? null : { folds: entry.folds }),
    });
  }
  if (entry.scrollTop !== undefined) touch(markdownScrolls, key, entry.scrollTop);
  if (entry.image !== undefined) touch(imageStates, key, { view: entry.image, written: ++imageWriteSeq });
}

/**
 * 会话快照用:组 groupId 里该 tab 当前的可序列化视图状态。CodeMirror 优先取该组仍挂着的视图(liveView),其次本组的
 * 会话缓存,再次上次会话留下且尚未挂载过的摘要(本组的,或不分组的回退值)。无任何状态 → undefined。
 */
export function persistedEditorViewStateOf(
  tabId: string,
  liveView: EditorView | undefined,
  groupId = PRIMARY_EDITOR_GROUP_ID,
): PersistedEditorViewState | undefined {
  const key = keyOf(groupId, tabId);
  const cached = liveView ? snapshotCodeEditorView(liveView) : codeStates.get(key);
  let code: PersistedCodeViewState | undefined = codeSeeds.get(key) ?? codeSeeds.get(keyOf(ANY_GROUP, tabId));
  if (cached) {
    const { anchor, head } = cached.state.selection.main;
    const folds = foldsOf(cached.state);
    code = {
      anchor,
      head,
      topLine: cached.topLine,
      ...(cached.topOffset === undefined ? null : { topOffset: cached.topOffset }),
      ...(folds ? { folds } : null),
    };
  }
  const scrollTop = markdownScrollTopOf(tabId, groupId);
  const image = ownImageViewStateOf(tabId, groupId);
  if (code === undefined && scrollTop === undefined && image === undefined) return undefined;
  return {
    ...(code
      ? {
          selection: { anchor: code.anchor, head: code.head },
          topLine: code.topLine,
          ...(code.topOffset === undefined ? null : { topOffset: code.topOffset }),
          ...(code.folds && code.folds.length > 0 ? { folds: code.folds } : null),
        }
      : null),
    ...(scrollTop === undefined ? null : { scrollTop }),
    ...(image === undefined ? null : { image }),
  };
}

/**
 * tab 换 id(重命名 / 移动)时迁移视图状态(各组的都迁)。旧 id 的 CodeMirror 视图还挂着(重命名的提交还没渲染)时,
 * 直接按它的当前状态存到新 id 的同一组 —— 随后它以旧 id 卸载时 tab 已不存在、不再存入。
 * inGroup 给出时只迁这些组的(另存为只换发起组的 tab;「任意组」条目留给原 tab)。
 */
export function renameEditorViewStates(
  pairs: ReadonlyArray<readonly [oldId: string, newId: string]>,
  liveViews: (oldId: string) => ReadonlyArray<{ readonly groupId: string; readonly view: EditorView }>,
  inGroup?: (groupId: string) => boolean,
  saveAs = false,
): void {
  const mark = (source: LanguageSource): LanguageSource => (saveAs ? { ...source, saveAs: true } : source);
  for (const [oldId, newId] of pairs) {
    for (const map of ALL_MAPS as readonly Map<string, unknown>[]) {
      for (const [key, value] of [...map]) {
        if (tabOfKey(key) !== oldId) continue;
        // 另存为(只换发起组):「任意组」条目留给原 tab,认语言的来源另抄一份给新 id(VSCode doSaveAsTextFile 同样沿用源的语言)
        if (inGroup !== undefined && groupOfKey(key) === ANY_GROUP && map === languageSources) {
          renamedLanguageSources.set(keyOf(ANY_GROUP, newId), mark(value as LanguageSource));
          continue;
        }
        if (inGroup !== undefined && (groupOfKey(key) === ANY_GROUP || !inGroup(groupOfKey(key)))) continue;
        map.delete(key);
        // 认语言的首行不迁:改名 / 另存为按新文件名与此刻内容重认(VSCode 按新资源新建模型)
        if (map === languageFirstLines) continue;
        const next = keyOf(groupOfKey(key), newId);
        // 认语言的来源记到新 id 的「改名前来源」:新名字认成纯文本时沿用旧语言(VSCode textFileEditorModelManager 的 move:
        // 目标认成 plaintext、源不是 → 沿用源的语言)。挂载过的(languageSources)优先于更早一次改名留下的
        if (map === languageSources) {
          renamedLanguageSources.set(next, mark(value as LanguageSource));
          continue;
        }
        if (map === renamedLanguageSources) {
          // 改名前没挂载过:不知道旧名字认成了什么 → 旧名字(配上同一首行)在前,更早的来源在后
          const earlier = value as LanguageSource;
          if (!renamedLanguageSources.has(next)) {
            renamedLanguageSources.set(next, mark({ fileName: oldId, firstLine: earlier.firstLine, before: earlier }));
          }
          continue;
        }
        if (map === codeSeeds) map.set(next, value);
        else touch(map, next, value);
      }
    }
    for (const { groupId, view } of liveViews(oldId)) touch(codeStates, keyOf(groupId, newId), snapshotCodeEditorView(view));
  }
}

/** tab 认语言用的第一行:已记过 → 记下的;否则记下 firstLine 并返回它。 */
export function languageFirstLineOf(tabId: string, firstLine: string): string {
  const key = keyOf(ANY_GROUP, tabId);
  const known = languageFirstLines.get(key);
  if (known !== undefined) return known;
  languageFirstLines.set(key, firstLine);
  return firstLine;
}

/** 改名前认语言所用的来源(没改过名 / 改名前没挂载过 → undefined)。 */
export function renamedLanguageSourceOf(tabId: string): LanguageSource | undefined {
  return renamedLanguageSources.get(keyOf(ANY_GROUP, tabId));
}

/** 记下 tab 认语言实际所用的来源(改名时转成新 id 的「改名前来源」)。 */
export function setLanguageSource(tabId: string, source: LanguageSource): void {
  languageSources.set(keyOf(ANY_GROUP, tabId), source);
}

/** 改名 / 换语言后按此刻的第一行重认:记下新的。 */
export function setLanguageFirstLine(tabId: string, firstLine: string): void {
  languageFirstLines.set(keyOf(ANY_GROUP, tabId), firstLine);
}

/** 只保留仍打开的 tab 的视图状态(tab 关闭 / 移除后调用)。groupId:条目所在的组,「任意组」条目为 undefined。 */
export function retainEditorViewStates(isOpen: (tabId: string, groupId: string | undefined) => boolean): void {
  for (const map of ALL_MAPS) {
    for (const key of [...map.keys()]) {
      const g = groupOfKey(key);
      if (!isOpen(tabOfKey(key), g === ANY_GROUP ? undefined : g)) map.delete(key);
    }
  }
}

/** 按编辑器组记下的查找部件状态(组 id → 状态;codemirror-find 的 groupFindSync / restoreGroupFind 读写)。 */
export interface GroupFindState {
  readonly open: boolean;
  readonly search: string;
  readonly replace: string;
}
export const groupFindStates = new Map<string, GroupFindState>();

/**
 * 丢弃已关闭的编辑器组的视图状态与查找部件状态(VSCode:组移除时清掉该组的 editor memento,该组的代码编辑器控件连同查找状态
 * 一起销毁;组 id 按最小空号复用,不清则新组凭空弹出旧查找面板)。
 */
export function dropEditorViewStatesOfGroups(isGone: (groupId: string) => boolean): void {
  for (const map of ALL_MAPS) {
    for (const key of [...map.keys()]) {
      const g = groupOfKey(key);
      if (g !== ANY_GROUP && isGone(g)) map.delete(key);
    }
  }
  for (const g of [...groupFindStates.keys()]) if (isGone(g)) groupFindStates.delete(g);
}

/**
 * 组换了 id(会话里的组搬到 dock 里空闲的编辑器面板,见 editor-groups-dock-sync):按组记的视图状态与查找部件状态随之迁到新 id
 *(否则旧 id 一消失就被 dropEditorViewStatesOfGroups 丢掉,该组的光标 / 滚动 / 折叠回到默认)。
 */
export function renameEditorViewStateGroups(rename: ReadonlyMap<string, string>): void {
  if (rename.size === 0) return;
  for (const map of ALL_MAPS as readonly Map<string, unknown>[]) {
    for (const [key, value] of [...map]) {
      const to = rename.get(groupOfKey(key));
      if (to === undefined) continue;
      map.delete(key);
      map.set(keyOf(to, tabOfKey(key)), value);
    }
  }
  for (const [from, to] of rename) {
    const find = groupFindStates.get(from);
    if (find === undefined) continue;
    groupFindStates.delete(from);
    groupFindStates.set(to, find);
  }
}

// ── 关闭文件的撤销历史(VSCode files.restoreUndoStack,默认开)──────────
// VSCode ModelService:模型销毁(文件的最后一个编辑器关闭)时有撤销 / 重做元素就按 URI 留下(连同内容 SHA1),重新打开时内容
// SHA1 相同 → 恢复撤销栈,不同 → 丢弃;留存总量上限 MAX_MEMORY_FOR_CLOSED_FILES_UNDO_STACK = 20MB(超出淘汰最早关闭的),
// 超过 10MB 的模型不算 SHA1、不留。这里留 CodeMirror EditorState(只带文档 + 撤销历史 + 选区 / 折叠),重新打开时
// 「磁盘内容 = 留存的文档」才复用(CodeEditor restoreState 的同一比较),否则丢弃。按 tab id(= 路径)记;文件被删除 / 移走、
// 切换工作区根时作废(editor.store 调用)。Markdown 编辑视图(Milkdown)的撤销历史跨实例不复用,不在此列。
// BDD: src/__tests__/editor-reopen-closed/

/** 关闭文件撤销历史的留存总量上限(按 UTF-16 文档字节估算;VSCode 20MB)。 */
export const CLOSED_UNDO_MEMORY_MAX = 20 * 1024 * 1024;
/** 超过此长度(UTF-16 code unit)的文档不留(VSCode DefaultModelSHA1Computer.MAX_MODEL_SIZE = 10MB)。 */
export const CLOSED_UNDO_DOC_MAX_CHARS = 10 * 1024 * 1024;

const closedStates = new Map<string, { readonly state: EditorState; readonly cost: number }>();
let closedCost = 0;

function dropClosed(tabId: string): void {
  const e = closedStates.get(tabId);
  if (!e) return;
  closedCost -= e.cost;
  closedStates.delete(tabId);
}

/** 文件的最后一个编辑器关闭:有撤销 / 重做历史就留下它的 EditorState(超限淘汰最早关闭的;过大的文档不留)。 */
export function stashClosedCodeEditorState(tabId: string, state: EditorState): void {
  dropClosed(tabId);
  if (undoDepth(state) === 0 && redoDepth(state) === 0) return;
  if (state.doc.length > CLOSED_UNDO_DOC_MAX_CHARS) return;
  const cost = state.doc.length * 2;
  for (const key of closedStates.keys()) {
    if (closedCost + cost <= CLOSED_UNDO_MEMORY_MAX) break;
    dropClosed(key);
  }
  if (closedCost + cost > CLOSED_UNDO_MEMORY_MAX) return;
  closedStates.set(tabId, { state: withoutEditorExtensions(state), cost });
  closedCost += cost;
}

/**
 * 只留文档、选区、折叠与撤销历史(historyCompartment 里的 history() 与重载区段):关闭时编辑器的其余扩展(更新监听等)闭包
 * 留着组件作用域 —— 挂载时的整篇文本、tab 的内容、最近上抛的文本,留存若带着它们实际占用是按文档估算的数倍。重开时
 * CodeEditor 换上新视图的扩展(reconfigure 保留两边都有的状态字段)。allowMultipleSelections 照原样留:那次 reconfigure 事务
 * 按起始状态(即留存)的这项决定是否把选区收成单个(@codemirror/state applyTransaction),不留则多光标重开只剩主光标。
 * 起始状态的其余 facet 在只带 reconfigure 的事务里不起作用(lineSeparator 只管 changes,过滤器 / 扩展器不改选区与文档)。
 */
function withoutEditorExtensions(state: EditorState): EditorState {
  const kept = historyCompartment.get(state) ?? historyField;
  const multi = EditorState.allowMultipleSelections.of(state.facet(EditorState.allowMultipleSelections));
  return state.update({ effects: StateEffect.reconfigure.of([historyCompartment.of(kept), foldState, multi]) }).state;
}

/**
 * 「不保存」关闭脏文件时留存的状态:把未保存内容 unsaved 以最小差异的一步换回已保存内容 saved(单独成组、进撤销栈),重新打开
 *(磁盘仍是 saved)时状态与磁盘一致而被复用,⌘Z 一步找回丢弃的修改(VSCode「不保存」= editor.revert → ModelService.updateModel:
 * 前后 pushStackElement、最小差异套进模型,再按 files.restoreUndoStack 留存撤销栈)。state 不是这份未保存内容(如 Markdown 编辑
 * 模式里改的,留下的是更早的源码模式状态)/ 与已保存内容相同 → 原样返回。
 */
export function revertedForDiscard(state: EditorState, unsaved: string, saved: string): EditorState {
  if (!stateDocIs(state, unsaved)) return state;
  const cur = state.doc.toString();
  const next = state.toText(saved).toString();
  if (cur === next) return state;
  // 与重载同:按内容差异算出的一步,记下它改动的区段(见 codemirror-undo-history 的 reloadRanges)
  const changes = state.changes(documentChanges(cur, next));
  return state.update({
    changes,
    annotations: [isolateHistory.of('full'), Transaction.addToHistory.of(true), Transaction.userEvent.of('revert')],
    effects: markReloadInUndoHistory(changes),
  }).state;
}

/** 重新打开时取出(并移除)关闭时留下的 EditorState;调用方比对内容,不同则丢弃。 */
export function takeClosedCodeEditorState(tabId: string): EditorState | undefined {
  const e = closedStates.get(tabId);
  dropClosed(tabId);
  return e?.state;
}

/** 作废 isGone(tabId) 为真的留存(文件删除 / 移走 / 切换工作区根)。 */
export function dropClosedCodeEditorStates(isGone: (tabId: string) => boolean): void {
  for (const key of [...closedStates.keys()]) if (isGone(key)) dropClosed(key);
}

/** 本会话该组该 tab 缓存的 CodeMirror 状态(不取出;tab 关闭时留存撤销历史用)。 */
export function cachedCodeEditorState(tabId: string, groupId = PRIMARY_EDITOR_GROUP_ID): EditorState | undefined {
  return codeStates.get(keyOf(groupId, tabId))?.state;
}

/** 测试用:清空。 */
export function clearEditorViewStates(): void {
  for (const map of ALL_MAPS) map.clear();
  closedStates.clear();
  closedCost = 0;
}
