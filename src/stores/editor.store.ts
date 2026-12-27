// M-Editor Step E1:编辑器全局 store。
// 由早期项目的 Jotai 实现改写为 Zustand(`zustand` 的 create)。
//
// 打开的文件 tab 随 explorer.json 的窗口段持久化与恢复(见 lib/persist/explorer-persist 的
// collectEditorSnapshot / hydrateEditorTabs);内容本身不持久化,恢复时重新读盘。

import { create, type StateCreator } from 'zustand';
import type { EditorView } from '@codemirror/view';
import {
  hasIrregularGfmTable,
  isMilkdownUnsafe,
  milkdownUnsafeReasons,
  peekIrregularGfmTable,
  quickMilkdownUnsafe,
} from '@/panels/Editor/milkdown-roundtrip-safety';
import { hasMergeConflict } from '@/lib/merge-conflict-markers';
import { isMarkdownPath } from '@/panels/Editor/editor-path-utils';
import { holdsImageFingerprint, isImagePreviewPath } from '@/panels/Editor/editor-image';
import {
  containmentFold,
  containmentKey,
  isLinuxRuntime,
  isSameOrInsidePath,
  someContainmentCandidate,
} from '@/lib/path-cross';
import { lowerIfNeeded } from '../../electron/shared/lower-if-needed';
import {
  PATH_ARRAY_MAX,
  PATH_STR_MAX,
} from '../../electron/shared/explorer-persistence-schema';
import { flushEditorWriteBacks } from '@/panels/Editor/editor-writeback-registry';
import {
  cachedCodeEditorState,
  copyEditorViewStateForSplit,
  dropClosedCodeEditorStates,
  dropEditorViewStatesOfGroups,
  handOverEditorViewState,
  hasCodeEditorViewState,
  persistedEditorViewStateOf,
  reloadCachedCodeEditorStates,
  renameEditorViewStates,
  retainEditorViewStates,
  revertedForDiscard,
  stashClosedCodeEditorState,
} from '@/panels/Editor/editor-view-state-cache';
import {
  dropRecentlyClosedEditors,
  forgetRecentlyClosedGroups,
  pushRecentlyClosedEditor,
  rewriteRecentlyClosedEditors,
} from '@/panels/Editor/recently-closed-editors';
import { EDITOR_GROUPS_MAX, PRIMARY_EDITOR_GROUP_ID } from '../../electron/shared/editor-group-id';
import type { TextEncodingId } from '../../electron/shared/text-encoding';
import { hasLineBreak, lineEndingOf, type LineEnding } from '@/panels/Editor/editor-encoding';
import { isUntitledPath, searchEditorUntitledNumberOf } from '../../electron/shared/untitled';
import { searchEditorQueryOf } from '@/panels/SearchEditor/search-editor-serialization';

// ── 路径变更通知 ─────────────────────────────────────────────
// removePaths / renamePath / markPathsDeleted 是「文件已删除 / 已移走」的入口(资源管理器删除 / 改名 / 移动 / 撤销;
// 外部删除确认 / 工作区根消失走 markPathsDeleted,只标记不关闭)。
// 持有路径的其它视图(在文件中查找结果、Quick Open 最近打开)在此订阅,同步移除 / 改写旧路径。

export type EditorPathChange =
  | { readonly kind: 'moved'; readonly oldPath: string; readonly newPath: string }
  | { readonly kind: 'removed'; readonly paths: readonly string[] };

const pathChangeListeners = new Set<(change: EditorPathChange) => void>();

/** 订阅路径删除 / 移动;返回取消订阅。 */
export function onEditorPathChange(listener: (change: EditorPathChange) => void): () => void {
  pathChangeListeners.add(listener);
  return () => pathChangeListeners.delete(listener);
}

function emitPathChange(change: EditorPathChange): void {
  for (const l of pathChangeListeners) {
    try {
      l(change);
    } catch (err) {
      console.warn('[editor.store] path change listener threw', err);
    }
  }
}

// ── 类型 ─────────────────────────────────────────────────────

export type EditorMode = 'edit' | 'source' | 'preview';

export interface EditorTab {
  /** = filePath(打开时的路径拼写). */
  readonly id: string;
  readonly filePath: string;
  /** 当前内容(编辑器实时同步). */
  readonly content: string;
  /** 上次磁盘内容(dirty 比对依据). */
  readonly originalContent: string;
  /** = content !== originalContent || unsavedEdits. */
  readonly dirty: boolean;
  /**
   * 编辑器里有没能写进 content 的改动(Markdown 编辑模式:被改动的表格怎么写都会拆断表格行,序列化写回了该表原文 —— 见
   * milkdown-source-blocks 的 lossy)。为 true 时 tab 保持脏(content 与磁盘相同也不算已保存,保存后仍脏)。只由 setUnsavedEdits
   * 置位;外部重载 / 还原(丢弃改动)清除。runtime only。BDD: src/__tests__/milkdown-table-editing/
   */
  readonly unsavedEdits?: boolean;
  /**
   * 外部重载计数:仅 reloadFromDisk(外部进程改文件后同步)递增。用户输入 / 保存
   * **不**动它。Milkdown 视图 defaultValue 只在 mount 时读、靠 key remount 刷新,
   * 把本计数并入 key 才能在外部修改时 remount 拿到新内容(否则编辑会覆盖外部改动)。
   * optional:不破坏既有 tab 字面构造,缺省按 0。
   */
  readonly reloadEpoch?: number;
  /**
   * 本次 reloadEpoch 递增来自另存为覆盖了别的组里开着的这个文件(retargetTab):这些组(发起组,视图已是新内容、撤销历史是原文件的)
   * 不记这一步,改由显示 / 缓存着它的别的组记下(reloadUndoGroupOf 的 skip)。reloadFromDisk 清除。runtime only。
   */
  readonly reloadUndoSkipGroups?: readonly string[];
  /**
   * 性能 P4:派生缓存 = `isMarkdownPath(filePath) && isMilkdownUnsafe(content)`。
   * 仅在 content / filePath 变更时(createTab / updateContent / reloadFromDisk /
   * 改名)算一次,避免 getEffectiveMode 在每次渲染 / Header selector 里对
   * 全文重复跑未锚定的 wiki-link 正则(长 Markdown 输入时 ~3 次 O(file)/按键)。
   * optional:缺省时 getEffectiveMode 回退到现场计算(行为等价,不破坏旧构造)。
   * milkdownUnsafePending 为 true 时它是上一版内容的结论(见 withMilkdownUnsafe)。
   */
  readonly milkdownUnsafe?: boolean;
  /**
   * milkdownUnsafe 待确认:快判只差候选表格的 GFM 全文解析,解析延后到停止输入之后的空闲时刻(大文档整篇解析是数百毫秒的
   * 长任务,不能每键做)。只读权威结论的入口(isTabMilkdownUnsafe)遇到它当场解析。runtime only。
   */
  readonly milkdownUnsafePending?: true;
  /**
   * 变脏代际:取自模块级全局单调计数器(进程内唯一、永不复用),在 clean→dirty 跃迁、以及 markSaved 推进了
   * 已落盘基线但 tab 仍脏(保存期间继续输入)时赋新值;持续输入不变。关窗脏确认按 `${id}#${dirtyGen}` 上报身份
   * —— 「不保存」后保存再编辑、关闭重开同一路径再编辑、保存期间的新增量都是新改动,不在已接受范围内(复审)。
   * optional:缺省按 0。
   */
  readonly dirtyGen?: number;
  /**
   * 用户已对本 tab 确认「仍然切换」:milkdownUnsafe 的内容也允许进 Milkdown Edit —— 合并冲突除外(冲突标记必须原样保留,总是源码)。
   * 只由 acceptUnsafeEdit 置 true;外部重读后出现了新的不安全原因(milkdownUnsafeReasons)即清除、退回源码。按 tab 记,不影响其它
   * unsafe tab。runtime only。
   */
  readonly unsafeEditAccepted?: boolean;
  /**
   * 派生缓存:Markdown 内容含完整的合并冲突块(与 milkdownUnsafe 同时算)。缺省 → 现场计算。合并冲突不受 unsafeEditAccepted 豁免。
   */
  readonly milkdownConflict?: boolean;
  /**
   * 因内容不安全被留在源码模式后,用户已在源码里操作(输入 / 接受冲突等改动;或结论变化时编辑器有焦点):本会话内保持源码,
   * 不随内容变安全自动换成 Milkdown(换引擎会让焦点掉到 body、之后的按键丢失、撤销栈断开),直到用户主动选编辑
   *(unlockUnsafeSource / acceptUnsafeEdit)。值为锁定时的原因(横幅文案)。runtime only。
   */
  readonly unsafeSourceLock?: 'conflict' | 'unsafe';
  /**
   * 派生缓存:Markdown 内容超过 MILKDOWN_LARGE_DOC_CHARS(打开 / 外部重新读盘 / 改名时算;编辑中不重算,免得输入跨过阈值时
   * 编辑器突然换引擎)。为 true 且未 milkdownLargeAccepted → 编辑 / 预览实际落到源码。BDD: src/__tests__/markdown-large-file/
   */
  readonly milkdownTooLarge?: boolean;
  /** 用户对本 tab 手动选了编辑 / 预览:较大的 Markdown 也按所选模式渲染。只由 acceptLargeMilkdown 置 true;runtime only。 */
  readonly milkdownLargeAccepted?: boolean;
  /**
   * filePath 为符号链接时其真实目标(main readFile 解析,见 shared FsReadFileData)。外部同步据此按目标
   * 目录 / 文件名匹配 dir-changed(FSEvents/inotify 报的是被实际修改的目录项名)。打开 / 会话恢复 /
   * reloadFromDisk 时随读盘结果更新;runtime only,不持久化(collectEditorSnapshot 只取 filePath)。
   */
  readonly realPath?: string;
  /**
   * 保存代际(性能:保存回声识别,见 panels/Editor/saved-disk-stat):markSaved 时写入本次保存记录的代际,
   * 外部同步只在 tab.savedGen 与记录代际一致时才信任该记录(tab 当前基线 = 那次写盘内容)。
   * 外部 reload 换了内容 → 清除;关闭重开的新 tab 无此值。runtime only,不持久化。
   */
  readonly savedGen?: number;
  /**
   * 安全:插件经 editor.openFile 打开的标签(openFileWithContent 建标签时设置)= 主进程为它记下的 canonical 路径。
   * 主进程对这类路径的宿主读 / 写先确认路径没被换入链接,但那份记录只在内存里:这类标签**不进会话快照**
   *(collectEditorSnapshot 跳过),否则重启后按路径恢复时不再受保护。标签关闭时释放主进程的记录
   *(见 plugin-opened-tabs)。之后用户自己再打开同一路径只是切换到这个标签,标记一直保留到标签关闭。runtime only。
   */
  readonly pluginOpenedPath?: string;
  /**
   * 文件已被删除而 tab 保留(VSCode orphaned:tab 显示「(已删除)」+ 删除线):Explorer 删除时只有脏 tab 保留;
   * 外部删除确认后仍不存在 / 工作区根消失时干净 tab 也保留(VSCode closeOnFileDelete: false,见 markPathsDeleted)。
   * 置位后自动保存跳过(否则删除后几秒文件被写回);手动保存照常按路径重建并清除,
   * 重命名 / 移动、文件重新出现、还原也清除。runtime only,不持久化。
   */
  readonly orphaned?: boolean;
  /**
   * 磁盘编码(上次读盘 / 保存所用,见 shared/text-encoding;content 不含 BOM):保存按它写回(含 BOM)。缺省 = utf8。
   * 读盘结果带来(createTab / reloadFromDisk),「通过编码保存」成功后改(setEncoding)。runtime only。
   * BDD: src/__tests__/editor-text-encoding/
   */
  readonly encoding?: TextEncodingId;
  /**
   * 编码是用户经「通过编码重新打开 / 保存」选定的(VSCode preferredEncoding):之后的读盘(外部同步 / 还原 / 保存前比对 /
   * 冲突比较)都按 encoding 解码;缺省 = 每次读盘自动识别(BOM / UTF-8)。会话内记住,runtime only。
   */
  readonly encodingPinned?: boolean;
  /**
   * 「通过编码保存」选了编码但还没写成(写保护 / 磁盘已被外部修改,等覆盖确认):之后的保存(覆盖、⌘S、自动保存、另存为)按它写,
   * 写成后成为 encoding(选定)。VSCode setEncodingInternal(Encode) 先 updatePreferredEncoding 并置脏再保存。读盘(保存前比对等)仍按
   * encoding。还原 / 重新打开时丢弃。runtime only。BDD: src/__tests__/editor-text-encoding/
   */
  readonly pendingEncoding?: TextEncodingId;
  /**
   * 文档行尾属性(VSCode TextModel EOL),只在内容没有换行时起作用(有换行按内容判定,见 editor-encoding documentLineEnding):
   * 用户更改行尾序列时设(setLineEnding),内容的换行被删光时记下删光前的行尾(updateContent);外部重载清除(按新内容 / 缺省 LF)。
   * 缺省 = LF。runtime only。BDD: src/__tests__/editor-crlf-line-endings/
   */
  readonly eol?: LineEnding;
  /** 上次保存时的 eol(无换行的文档只改了行尾 → 与它不同即脏,见 isTabDirty)。缺省 = LF。runtime only。 */
  readonly savedEol?: LineEnding;
  /**
   * svg 磁盘内容变了的计数(外部修改 / 获焦复查发现,脏 tab 也算):预览按 key 重新读图(VSCode imagePreviewEditor 监视文件、
   * 与文本脏状态无关)。干净 tab 的外部修改走 reloadEpoch。runtime only。BDD: src/__tests__/svg-preview/
   */
  readonly imageEpoch?: number;
  /**
   * 内容类别与路径不符(改名 / 移动 / 另存为换了扩展名):'image' = content 仍是图片 stat 指纹(新路径不是位图),'text' = content
   * 是文本(新路径是位图)。与按路径判定的类别相同时不设。读盘 / 保存 / 显示都按它(holdsImageFingerprint)。干净 tab 改名后按新路径
   * 重新读盘并清除(useExternalFileSync;VSCode 按新资源重新解析编辑器);脏的文本 tab 留在文本编辑器、保存写文本(VSCode:脏的
   * 文本模型不被替换)。runtime only。BDD: src/__tests__/editor-image-preview/
   */
  readonly contentKind?: 'image' | 'text';
}

/** tab 换到 newPath 后的内容类别标记(见 EditorTab.contentKind):内容不变,与新路径按扩展名判定的类别不同才标。 */
function withContentKindAt(tab: EditorTab, newPath: string): EditorTab {
  const image = holdsImageFingerprint(tab);
  const rest = withoutContentKind(tab);
  return image === isImagePreviewPath(newPath) ? rest : { ...rest, contentKind: image ? 'image' : 'text' };
}

/** 去掉内容类别标记(无则原样返回)。 */
function withoutContentKind(tab: EditorTab): EditorTab {
  if (tab.contentKind === undefined) return tab;
  const { contentKind: _k, ...rest } = tab;
  return rest;
}

/** 去掉「通过编码保存」待写的编码(无则原样返回)。 */
function withoutPendingEncoding(tab: EditorTab): EditorTab {
  if (tab.pendingEncoding === undefined) return tab;
  const { pendingEncoding: _p, ...rest } = tab;
  return rest;
}

/** 读盘结果里的编码写进 tab(utf8 = 缺省,不留字段);pinned 缺省保留原值。未变则原样返回(保持对象 identity)。 */
export function withEncoding(tab: EditorTab, encoding: TextEncodingId, pinned: boolean = tab.encodingPinned === true): EditorTab {
  if ((tab.encoding ?? 'utf8') === encoding && (tab.encodingPinned === true) === pinned) return tab;
  const { encoding: _e, encodingPinned: _p, ...rest } = tab;
  return {
    ...rest,
    ...(encoding === 'utf8' ? null : { encoding }),
    ...(pinned ? { encodingPinned: true } : null),
  };
}

/**
 * 编辑器组(多实例编辑器 dock 面板;VSCode editor group):自己的 tab 顺序与活动 tab。文档本身(内容 / 脏态)在
 * `tabs` 里只有一份,所有组共享。**只有一个组时**,组的列表 / 活动 tab 就是 `tabs` / `activeTabId`(这里的
 * tabIds / activeTabId 不使用);多个组时由这里决定,`activeTabId` 镜像活动组的活动 tab。
 * BDD: src/__tests__/editor-groups/
 */
export interface EditorGroup {
  /** = dock 面板 id(`editor`、`editor:2`…)。 */
  readonly id: string;
  readonly tabIds: readonly string[];
  readonly activeTabId: string | null;
}

/** restoreGroups 的输入(会话恢复)。 */
export interface EditorGroupLayout {
  readonly id: string;
  readonly tabIds: readonly string[];
  readonly activeTabId: string | null;
  /** 组内 tab 最近使用顺序;缺省 = 默认顺序(见 defaultTabMru)。 */
  readonly mru?: readonly string[] | undefined;
  /** 组内的预览 tab(缺省 = 无,全部常驻)。BDD: src/__tests__/editor-preview-tab/ */
  readonly preview?: string | undefined;
  /** 组内固定的 tab(缺省 = 无)。BDD: src/__tests__/editor-tab-management/ */
  readonly sticky?: readonly string[] | undefined;
}

/** 组 id → 该组 tab 的最近使用顺序(首项 = 活动 tab)。BDD: src/__tests__/editor-close-mru/ */
export type EditorTabMru = ReadonlyMap<string, readonly string[]>;

/**
 * 组 id → 该组固定(pin / sticky)的 tab,按组内顺序;恒为该组 tab 列表的前缀(VSCode EditorGroupModel 的 sticky 区:固定的
 * 编辑器总在最左)。不在表里的组没有固定 tab。BDD: src/__tests__/editor-tab-management/
 */
export type EditorStickyTabs = ReadonlyMap<string, readonly string[]>;

/**
 * 组 id → 该组里按源文本显示的 svg(用户「以源文本重新打开」;VSCode reopenActiveEditorWith 只替换当前组的编辑器):不在表里 =
 * 显示图片预览。拆分出的组继承原组当前的视图(VSCode copyEditor 复制同一种编辑器),tab 移到别的组 / 合并组时随之带过去;
 * 关闭(组里不再有它)即清除,重新打开回到预览。runtime only。BDD: src/__tests__/svg-preview/
 */
export type EditorSvgTextTabs = ReadonlyMap<string, readonly string[]>;

/**
 * 组 id → 该组的预览 tab(VSCode preview editor:每组至多一个,标题斜体,以预览方式再打开别的文件时替换它(它是活动 tab 时原位,否则新 tab 按新 tab 放))。
 * 不在表里的 tab 都是常驻(pinned)。脏 tab 一定常驻(withTabMru 随状态变更剔除)。BDD: src/__tests__/editor-preview-tab/
 */
export type EditorPreviewTabs = ReadonlyMap<string, string>;

// 变脏代际的全局单调计数器:按 tab 实例计数会在关闭重开同一路径后从 1 重算,与已接受的旧身份撞号(复审)。
let dirtyGenCounter = 0;

/**
 * 需要新身份时赋新变脏代际(见 EditorTab.dirtyGen):clean→dirty 跃迁,或已落盘基线推进后仍脏;否则不改。
 */
function withDirtyGen(cur: EditorTab, next: EditorTab): EditorTab {
  const fresh =
    next.dirty && (!cur.dirty || next.originalContent !== cur.originalContent);
  return fresh ? { ...next, dirtyGen: ++dirtyGenCounter } : next;
}

/**
 * 内容 / 未写进内容的改动 / 行尾属性与上次保存不同。无换行的文档只改了行尾(VSCode pushEOL 改模型版本 → 脏):与保存时的行尾
 * 不同才算(与内容比对同口径:改回 / 撤销回保存时的行尾不脏)。有换行时行尾变化已体现在内容里。
 */
function isTabDirty(t: EditorTab): boolean {
  return (
    t.content !== t.originalContent ||
    t.unsavedEdits === true ||
    ((t.eol ?? 'LF') !== (t.savedEol ?? 'LF') && !hasLineBreak(t.content))
  );
}

/** 去掉行尾属性(外部重载:按新内容 / 缺省 LF)。 */
function withoutEol(tab: EditorTab): EditorTab {
  if (tab.eol === undefined && tab.savedEol === undefined) return tab;
  const { eol: _e, savedEol: _s, ...rest } = tab;
  return rest;
}

const EMPTY_EDITOR_TABS: EditorTab[] = [];

// ── 纯函数 helpers(便于单测) ────────────────────────────────

export function createTab(
  filePath: string,
  content: string,
  realPath?: string,
  encoding?: TextEncodingId,
): EditorTab {
  const tab: EditorTab = {
    id: filePath,
    filePath,
    content,
    originalContent: content,
    dirty: false,
    milkdownTooLarge: computeMilkdownTooLarge(filePath, content),
  };
  const linked = withMilkdownUnsafe(realPath === undefined ? tab : { ...tab, realPath }, false); // perf P4
  return encoding === undefined ? linked : withEncoding(linked, encoding);
}

/** 按最新读盘结果设置 / 移除 realPath(未变则原样返回,保持对象 identity). */
function withRealPath(tab: EditorTab, realPath: string | undefined): EditorTab {
  if (tab.realPath === realPath) return tab;
  if (realPath !== undefined) return { ...tab, realPath };
  const { realPath: _drop, ...rest } = tab;
  return rest;
}

export function replaceTabAt(
  tabs: readonly EditorTab[],
  index: number,
  nextTab: EditorTab,
): EditorTab[] {
  if (tabs[index] === nextTab) return tabs as EditorTab[];
  const next = new Array<EditorTab>(tabs.length);
  for (let i = 0; i < tabs.length; i++) {
    next[i] = i === index ? nextTab : tabs[i]!;
  }
  return next;
}

export function appendEditorTab(
  tabs: readonly EditorTab[],
  tab: EditorTab,
): EditorTab[] {
  const next = new Array<EditorTab>(tabs.length + 1);
  for (let i = 0; i < tabs.length; i++) next[i] = tabs[i]!;
  next[tabs.length] = tab;
  return next;
}

export function findEditorTabIndexById(
  tabs: readonly EditorTab[],
  id: string,
): number {
  for (let i = 0; i < tabs.length; i++) {
    if (tabs[i]!.id === id) return i;
  }
  return -1;
}

export interface CloseTabResult {
  tabs: EditorTab[];
  activeTabId: string | null;
}

/**
 * 关闭活动 tab 后接替它的 tab(VSCode focusRecentEditorAfterClose):MRU 里第一个仍在组里的(除被关的);
 * MRU 无可用项 → 后一个,否则前一个。ids = 关闭前组内 tab 顺序。BDD: src/__tests__/editor-close-mru/
 */
export function successorAfterClose(
  ids: readonly string[],
  closingIndex: number,
  mru: readonly string[] | undefined,
): string | null {
  const closing = ids[closingIndex];
  if (mru && mru.length > 1) {
    const inGroup = new Set(ids);
    for (const id of mru) if (id !== closing && inGroup.has(id)) return id;
  }
  return ids[closingIndex + 1] ?? ids[closingIndex - 1] ?? null;
}

/**
 * 关闭 tab 后的新状态:
 * - 关不存在的 id → 状态不变
 * - 关非活跃 → tabs 减,active 不变
 * - 关活跃 → 切到 MRU 里最近使用的(见 successorAfterClose;无 MRU 时后一个,否则前一个)
 * - 关最后一个 → active null
 */
export function getStateAfterClosingTab(
  tabs: EditorTab[],
  activeTabId: string | null,
  closingTabId: string,
  mru?: readonly string[],
): CloseTabResult {
  const closingIndex = findEditorTabIndexById(tabs, closingTabId);
  if (closingIndex < 0) return { tabs, activeTabId };

  const remaining = new Array<EditorTab>(tabs.length - 1);
  for (let i = 0; i < closingIndex; i++) remaining[i] = tabs[i]!;
  for (let i = closingIndex + 1; i < tabs.length; i++) {
    remaining[i - 1] = tabs[i]!;
  }

  if (remaining.length === 0) {
    return { tabs: EMPTY_EDITOR_TABS, activeTabId: null };
  }
  if (closingTabId !== activeTabId) {
    return { tabs: remaining, activeTabId };
  }
  return {
    tabs: remaining,
    activeTabId: successorAfterClose(idsOf(tabs), closingIndex, mru),
  };
}

/**
 * 只回写某个 tab 变更(关闭 / 换 id)会影响到的 tab:按 pre-flush 的 tabs 跑一遍纯函数 `change`,
 * 结果里不再出现的旧 id 即受影响者。无受影响 tab 时不调用回写。
 */
function flushWriteBacksForAffectedTabs(
  tabs: EditorTab[],
  change: (tabs: EditorTab[], activeTabId: string | null) => CloseTabResult,
): void {
  const next = change(tabs, null).tabs;
  if (next === tabs) return;
  const kept = new Set<string>();
  for (const t of next) kept.add(t.id);
  const affected: string[] = [];
  for (const t of tabs) if (!kept.has(t.id)) affected.push(t.id);
  if (affected.length > 0) flushEditorWriteBacks(affected);
}

/** oldPath 移到 newPath 后 path 的新路径(path 即 oldPath 或在其下);不受影响 → null。 */
export function rewriteMovedPath(path: string, oldPath: string, newPath: string): string | null {
  return isSameOrInsidePath(oldPath, path) ? newPath + path.slice(oldPath.length) : null;
}

/**
 * 文件 / 目录被重命名 / 移动后的 tab 状态:
 * - 精确匹配 filePath === oldPath → 改 id+filePath 为 newPath
 * - 子文件(`oldPath/` 或 `oldPath\\` 前缀)→ 前缀 rewrite
 * - dirty / content / originalContent 全部保留
 * - activeTabId 跟随目标 tab id 改变
 * - 新路径上已有别的 tab(如目标文件已删除但 tab 留着;大小写不敏感的文件系统上大小写不同也算,见 tabsReplacedByMove)→ 那个
 *   tab 去掉,移过去的接替它(VSCode WorkingCopyFileService.doMoveOrCopy 先 soft revert 目标上的工作副本):tab id 不重复。
 *   它有未保存修改时由调用方先确认(见 unsavedTabsReplacedByMoves)。tabs 是某个组的 tab(多组逐组调用)、组里没有接替它的
 *   移入者时它留在该组,id 换成接替者的(同一文件)。replaced 缺省按 tabs 自己算;逐组调用时传整份 tab 算出的。
 *   BDD: src/__tests__/explorer-move-over-unsaved/
 */
export function getStateAfterRenamingPath(
  tabs: EditorTab[],
  activeTabId: string | null,
  oldPath: string,
  newPath: string,
  replaced: ReadonlyMap<string, string> = tabsReplacedByMove(tabs, oldPath, newPath),
): CloseTabResult {
  // 跨平台(复查 P2,同 remove/close 族,单一来源 path-cross.isSameOrInsidePath):
  // 匹配平台感知大小写(Windows 运行时 `C:\Repo\dir` 匹配 tab `c:\repo\dir\a.md`,否则 tab
  // 指向失效旧路径)。后缀切片用**原** filePath + oldPath.length —— 大小写折叠不改长度,
  // oldPath 无尾分隔符故 slice 点正确;精确匹配时 slice 得 '' → newPath。
  const rewrite = (filePath: string): string | null => rewriteMovedPath(filePath, oldPath, newPath);

  let newTabs: EditorTab[] | null = null;
  let nextActive = activeTabId;
  const movedIds = new Set<string>();

  for (let i = 0; i < tabs.length; i++) {
    const t = tabs[i]!;
    const np = rewrite(t.filePath);
    let nextTab = t;

    if (np !== null) {
      if (newTabs === null) {
        newTabs = new Array<EditorTab>(tabs.length);
        for (let j = 0; j < i; j++) newTabs[j] = tabs[j]!;
      }
      // perf P4:filePath 变(可能改变 markdown 判定)→ 重算派生缓存(content 不变)。
      // 改名 / 移动的就是这个文件 = 它在新位置存在 → 清除已删除标记;文件夹下的子孙只是跟着改前缀,已删除的仍不在 → 保留标记
      // realPath(只在文件本身是符号链接时有)原样保留:改名 / 移动链接不动目标。目标也在被移动的目录里时这里分不清相对 / 绝对
      // 链接(相对的跟着走、绝对的断链),不猜,下次读盘按磁盘修正
      const moved = withContentKindAt(t, np);
      const { orphaned: _gone, ...rest } = moved;
      const base = t.filePath.length === oldPath.length ? rest : moved;
      nextTab = withMilkdownUnsafe({ ...base, id: np, filePath: np, milkdownTooLarge: computeMilkdownTooLarge(np, t.content) }, false);
      if (t.id === activeTabId) nextActive = nextTab.id;
      // 被顶掉的移入者(与别的移入者移到同一文件,见 tabsReplacedByMove)不算本组的接替者
      if (!replaced.has(t.id)) movedIds.add(np);
    }

    if (newTabs !== null) newTabs[i] = nextTab;
  }

  if (replaced.size === 0) return newTabs === null ? { tabs, activeTabId } : { tabs: newTabs, activeTabId: nextActive };
  // 被顶掉的 tab:活动的是它 → 接替它的移入者成为活动 tab;本组有该移入者 → 去掉,没有 → 留下(同一文件),id 换成接替者的
  const base = newTabs ?? tabs;
  let changed = newTabs !== null;
  // 本组没有接替者时,被同一个移入者顶掉的几个 tab(大小写不同)只留一个:已是这个 id 的优先,否则第一个
  const keeperOf = (by: string): number => {
    let first = -1;
    for (let j = 0; j < tabs.length; j++) {
      if (replaced.get(tabs[j]!.id) !== by) continue;
      if (base[j]!.id === by) return j;
      if (first < 0) first = j;
    }
    return first;
  };
  const kept = base.flatMap((x, i): EditorTab[] => {
    const by = replaced.get(tabs[i]!.id);
    if (by === undefined) return [x];
    if (tabs[i]!.id === activeTabId) nextActive = by;
    if (!movedIds.has(by) && keeperOf(by) === i) {
      if (x.id === by) return [x];
      changed = true;
      return [{ ...x, id: by, filePath: by }];
    }
    changed = true;
    return [];
  });
  return changed ? { tabs: kept, activeTabId: nextActive } : { tabs, activeTabId };
}

const NO_REPLACED_TABS: ReadonlyMap<string, string> = new Map();

/**
 * 把 from 移到 to 会被移入者顶掉的 tab:与某个移入者的新路径是同一文件 —— 大小写不敏感的文件系统
 *(macOS / Windows;VSCode extUri ignorePathCasing,同 isCaseSensitiveFsRuntime 只认 Linux 敏感)上不计大小写。
 * 自己没被移动的这样的 tab 被顶掉;几个移入者的新路径是同一文件(同一文件以不同大小写开着两个 tab,Windows 上改名的路径匹配
 * 不计大小写,两个一起被移过去)时只有一个接替 —— 第一个有未保存修改的,都没有则第一个 —— 其余同样算被顶掉(VSCode 打开时
 * 就按 asCanonicalUri 合成同一个编辑器,不会有两个)。返回 被顶掉的 id → 接替它的移入者的新 id。
 * BDD: src/__tests__/explorer-move-over-unsaved/
 */
export function tabsReplacedByMove(tabs: readonly EditorTab[], from: string, to: string): ReadonlyMap<string, string> {
  const fold = isLinuxRuntime() ? (s: string): string => s : lowerIfNeeded;
  let movedTo: Map<string, { readonly tab: EditorTab; readonly np: string }> | null = null;
  for (const t of tabs) {
    const np = rewriteMovedPath(t.filePath, from, to);
    if (np === null) continue;
    const key = fold(np);
    const cur = (movedTo ??= new Map()).get(key);
    if (cur === undefined || (!cur.tab.dirty && t.dirty)) movedTo.set(key, { tab: t, np });
  }
  if (movedTo === null) return NO_REPLACED_TABS;
  const out = new Map<string, string>();
  for (const t of tabs) {
    const np = rewriteMovedPath(t.filePath, from, to);
    const by = movedTo.get(fold(np ?? t.id));
    if (by !== undefined && by.tab !== t) out.set(t.id, by.np);
  }
  return out;
}

/**
 * 依次执行这些移动(from → to)会被移入者顶掉的、有未保存修改的 tab(见 getStateAfterRenamingPath):资源管理器改名 / 移动 / 撤销移动
 * 前据此确认,不静默丢弃。BDD: src/__tests__/explorer-move-over-unsaved/
 */
export function unsavedTabsReplacedByMoves(
  tabs: EditorTab[],
  moves: readonly { readonly from: string; readonly to: string }[],
): EditorTab[] {
  const out: EditorTab[] = [];
  let cur = tabs;
  for (const { from, to } of moves) {
    const replaced = tabsReplacedByMove(cur, from, to);
    for (const t of cur) if (t.dirty && replaced.has(t.id)) out.push(t);
    cur = getStateAfterRenamingPath(cur, null, from, to, replaced).tabs;
  }
  return out;
}

/**
 * 另存为后的 tab 状态(VSCode 另存为替换原编辑器,不留两个;BDD: src/__tests__/editor-save-as/):tab `oldId` 换成新路径
 *(id = filePath = newPath,内容 / 脏态保留,已删除标记与符号链接目标清除,派生缓存按新路径重算);已打开着的另一个
 * newPath tab 关闭(用户已在系统对话框确认覆盖该文件,它的内容由这次写入取代)。活动 tab 跟随;被关的是活动 tab → 换成本 tab。
 * keep 给出时(图片另存为复制到有未保存修改的已开目标,见 save-as):原 tab 的位置换成 keep 这个目标 tab 本身(内容 / 脏态不变),
 * 目标原来的位置去掉。oldId 不存在 → 不变。
 */
export function getStateAfterRetargetingTab(
  tabs: EditorTab[],
  activeTabId: string | null,
  oldId: string,
  newPath: string,
  keep?: EditorTab,
): CloseTabResult {
  const idx = findEditorTabIndexById(tabs, oldId);
  if (idx < 0 || oldId === newPath) return { tabs, activeTabId };
  const t = tabs[idx]!;
  const { orphaned: _o, realPath: _r, pluginOpenedPath: _p, savedGen: _s, reloadUndoSkipGroups: _k, ...rest } = withContentKindAt(t, newPath);
  const moved =
    keep ??
    withMilkdownUnsafe(
      { ...rest, id: newPath, filePath: newPath, milkdownTooLarge: computeMilkdownTooLarge(newPath, t.content) },
      false,
    );
  const next: EditorTab[] = [];
  for (const x of tabs) {
    if (x === t) next.push(moved);
    else if (x.id !== newPath) next.push(x);
  }
  const active = activeTabId === oldId || activeTabId === newPath ? newPath : activeTabId;
  return { tabs: next, activeTabId: active };
}

interface TabFilterResult {
  /** 保留下来的 tab(原序);`changed=false` 时为空数组,调用方应直接沿用原 tabs。 */
  readonly remaining: EditorTab[];
  /** 是否有 tab 被移除。 */
  readonly changed: boolean;
  /** activeTabId 对应的 tab 在 tabs 里。 */
  readonly activeFound: boolean;
  /** active tab 被保留。 */
  readonly activeKept: boolean;
  /** active 被移除时的接替者:原序后向第一个保留项,否则前向最近的保留项,都没有则 null。 */
  readonly neighbor: EditorTab | null;
}

const NO_TABS_REMOVED: TabFilterResult = {
  remaining: [],
  changed: false,
  activeFound: false,
  activeKept: false,
  neighbor: null,
};

/**
 * 按 keep 过滤 tabs 的单趟核心(切 root 关 tab / 删除路径关 tab 共用):同时追踪 active tab 的
 * 去留与其相邻保留项,供调用方各自决定新的 activeTabId。无 tab 被移除时不分配数组(返回共享的
 * NO_TABS_REMOVED);首次遇到被移除项才惰性拷贝前缀。
 */
function filterTabsTrackingActive(
  tabs: readonly EditorTab[],
  activeTabId: string | null,
  keep: (tab: EditorTab) => boolean,
): TabFilterResult {
  let remaining: EditorTab[] | null = null;
  let count = 0;
  let activeFound = false;
  let activeKept = false;
  let seenActive = activeTabId === null;
  let lastKeptBeforeActive: EditorTab | null = null;
  let firstKeptAfterActive: EditorTab | null = null;

  for (let i = 0; i < tabs.length; i++) {
    const tab = tabs[i]!;
    const isActive = tab.id === activeTabId;
    if (isActive) {
      activeFound = true;
      seenActive = true;
    }
    if (!keep(tab)) {
      if (remaining === null) {
        remaining = new Array<EditorTab>(tabs.length - 1);
        for (let j = 0; j < count; j++) remaining[j] = tabs[j]!;
      }
      continue;
    }
    if (remaining !== null) remaining[count] = tab;
    count += 1;
    if (isActive) {
      activeKept = true;
    } else if (!seenActive) {
      lastKeptBeforeActive = tab;
    } else if (firstKeptAfterActive === null) {
      firstKeptAfterActive = tab;
    }
  }

  if (remaining === null) return NO_TABS_REMOVED;
  remaining.length = count;
  return {
    remaining,
    changed: true,
    activeFound,
    activeKept,
    neighbor: firstKeptAfterActive ?? lastKeptBeforeActive,
  };
}

/**
 * 工作区 root 切换后的 tab 状态:
 * - **dirty(未保存编辑)tab 始终保留** —— 切 root 不得静默丢弃用户改动(审计):
 *   旧实现只按 filePath 位置判定,root 外的脏真实文件 tab 被直接关闭、编辑丢失
 * - filePath 等于 root 或位于其下(见 isSameOrInsidePath:跨平台分隔符 + 大小写)→ 保留
 * - 其余(包括 root=null 时所有 clean file tab)→ 关闭
 * - active tab 被关时 → 取剩余第一个(优先剩余中原序更靠后的相邻);全清则 null
 */
export function getStateAfterClosingTabsOutsideRoot(
  tabs: EditorTab[],
  activeTabId: string | null,
  root: string | null,
  mru?: readonly string[],
): CloseTabResult {
  return closeCleanFileTabsUnless(
    tabs,
    activeTabId,
    (filePath) => root !== null && isSameOrInsidePath(root, filePath),
    mru,
  );
}

/**
 * 文件 / 目录被删除后的 tab 状态(单条参照实现;store 走批量版 getStateAfterRemovingPaths,测试用它做对照):
 * - 精确匹配 filePath === removedPath
 * - 或位于该目录下(`removedPath/` 或 `removedPath\\` 前缀)
 * - 同前缀但非子(如 `/x/foo` 删 vs `/x/foobar.md`)不误关
 * - active 被关 → 取原序后向第一个 remaining,否则前一个,否则 null
 */
export function getStateAfterRemovingPath(
  tabs: EditorTab[],
  activeTabId: string | null,
  removedPath: string,
): CloseTabResult {
  // 跨平台(复查 P2):删除匹配走 isSameOrInsidePath —— Windows case-fold(`C:\Repo\dir`
  // 匹配 `c:\repo\dir\a.md`),否则 clean tab 不随删除/trash 关闭 → 用户基于已删旧路径保存
  // 复活文件;POSIX 保持大小写敏感。同前缀但非子(`/x/foo` 删 vs `/x/foobar.md`)仍不误匹配。
  return removeMatchingCleanTabs(tabs, activeTabId, (filePath) =>
    isSameOrInsidePath(removedPath, filePath),
  );
}

/**
 * 批量版 getStateAfterRemovingPath(perf:逐条删除是 O(R·T) 比较 + R 次 set)。
 * 删除集合建祖先索引(containmentFold/Key 与 isSameOrInsidePath 精确等价),每个 tab 只查 O(depth)
 * 个候选键;最终 tabs / activeTabId 与按任意顺序逐条 getStateAfterRemovingPath 完全一致(active 被
 * 关时都落到「原序后向第一个保留项,否则前向最后一个」)。
 */
export function getStateAfterRemovingPaths(
  tabs: EditorTab[],
  activeTabId: string | null,
  removedPaths: readonly string[],
  mru?: readonly string[],
): CloseTabResult {
  if (removedPaths.length === 0) return { tabs, activeTabId };
  const fold = containmentFold();
  const removedKeys = new Set<string>();
  for (const removedPath of removedPaths) removedKeys.add(containmentKey(removedPath, fold));
  if (removedKeys.has('')) {
    return removeMatchingCleanTabs(tabs, activeTabId, () => true, mru); // 纯分隔符根覆盖一切
  }
  const isRemovedKey = (key: string): boolean => removedKeys.has(key);
  return removeMatchingCleanTabs(
    tabs,
    activeTabId,
    (filePath) => someContainmentCandidate(fold(filePath), isRemovedKey),
    mru,
  );
}

/** 删除这些路径(目录含其下全部)会涉及的有未保存修改的 tab 数(Explorer 删除确认据此追加警告)。 */
export function countDirtyTabsUnder(tabs: readonly EditorTab[], paths: readonly string[]): number {
  let n = 0;
  for (const tab of tabs) {
    if (tab.dirty && paths.some((p) => isSameOrInsidePath(p, tab.filePath))) n++;
  }
  return n;
}

/** 路径命中 isRemoved 且尚未标记的 tab 置 orphaned(见 EditorTab.orphaned);无变化返回原数组。 */
function markOrphanedTabs(tabs: EditorTab[], isRemoved: (filePath: string) => boolean): EditorTab[] {
  let out: EditorTab[] | null = null;
  for (let i = 0; i < tabs.length; i++) {
    const t = tabs[i]!;
    if (t.orphaned || !isRemoved(t.filePath)) continue;
    out ??= tabs.slice();
    out[i] = { ...t, orphaned: true };
  }
  return out ?? tabs;
}

function removeMatchingCleanTabs(
  tabs: EditorTab[],
  activeTabId: string | null,
  isRemoved: (filePath: string) => boolean,
  mru?: readonly string[],
): CloseTabResult {
  const r = closeCleanFileTabsUnless(tabs, activeTabId, (filePath) => !isRemoved(filePath), mru);
  // 留下来的被删路径 tab 都是脏的(未保存修改不丢):标记 orphaned
  const out = markOrphanedTabs(r.tabs, isRemoved);
  return out === r.tabs ? r : { tabs: out, activeTabId: r.activeTabId };
}

/**
 * 按条件关闭 **clean 的文件 tab**(切 root / 删除共用,此前两份逐段同构、活动 tab 回退规则不一):
 * - dirty(未保存编辑)tab 始终保留 —— 否则绕过 dirty 关闭确认、静默丢失内存增量
 *  (参考 VSCode:删除 / 切走有未保存改动的文件保留其编辑器)
 * - 其余 clean 文件 tab 由 keepCleanFile 决定
 * - 活动 tab 被关 → 组内 MRU 里第一个保留项(给了 mru 时;同 ⌘W,VSCode focusRecentEditorAfterClose),否则原序后向第一个
 *   保留项,否则前向;活动 tab 本就不在列表里(null / 已失效)而仍有保留项 → 首个
 */
function closeCleanFileTabsUnless(
  tabs: EditorTab[],
  activeTabId: string | null,
  keepCleanFile: (filePath: string) => boolean,
  mru?: readonly string[],
): CloseTabResult {
  const r = filterTabsTrackingActive(
    tabs,
    activeTabId,
    (tab) => tab.dirty || keepCleanFile(tab.filePath),
  );
  if (!r.changed) return { tabs, activeTabId };
  if (r.remaining.length === 0) {
    return { tabs: EMPTY_EDITOR_TABS, activeTabId: null };
  }
  if (r.activeKept) return { tabs: r.remaining, activeTabId };
  if (r.activeFound) {
    if (mru) {
      const kept = new Set(idsOf(r.remaining));
      for (const id of mru) if (id !== activeTabId && kept.has(id)) return { tabs: r.remaining, activeTabId: id };
    }
    return { tabs: r.remaining, activeTabId: r.neighbor?.id ?? null };
  }
  return { tabs: r.remaining, activeTabId: r.remaining[0]!.id };
}

// ── Zustand store ────────────────────────────────────────────

/**
 * openTab / switchTab 选项。`requestFocus: false` = 不是「请求 editor 在 dock 内激活」
 * (持久化会话恢复 hydrateEditorTabs):不递增 editorFocusPulse,DockShell 不据此抢走
 * Dock 恢复出的活动面板。缺省 true(用户打开 / 切换文件,#22 语义不变)。
 */
export interface EditorFocusOpts {
  readonly requestFocus?: boolean;
  /**
   * 目标编辑器组(缺省 = 活动组)。显式指定且 requestFocus 非 false → 该组成为活动组(在某组的 tab 栏点击)。
   * 只有一个组时忽略。BDD: src/__tests__/editor-groups/
   */
  readonly groupId?: string;
  /**
   * 仅 openTab:`false` = 只插入不激活(当前已有活动 tab 时保持 activeTabId 不变;无活动 tab 时仍激活新 tab)。
   * 供迟到的会话恢复在用户已打开/切换 tab 后补入恢复 tab 而不抢回活动 tab。缺省 true。
   */
  readonly activate?: boolean;
  /**
   * 仅 openTab:tab 新加入目标组时插入的位置(越界收进范围;缺省 = 末尾)。已在组里的不移动。
   * 供重新打开已关闭的编辑器插回原位置(BDD: src/__tests__/editor-reopen-closed/)。
   */
  readonly index?: number;
  /**
   * 预览(VSCode pinned 的反面;BDD: src/__tests__/editor-preview-tab/):
   * - `true`:tab 新加入目标组时作为该组的预览 tab —— 组里已有别的预览 tab 则替换它(它是活动 tab 时原位,否则新 tab 按新 tab 放)(被替换的文档不在别的组就关闭,
   *   不进最近关闭栈);组里已有的 tab 不改常驻 / 预览状态。
   * - `false`:常驻;目标组里它若是预览 tab → 转为常驻(资源管理器双击 / Enter、⌘P)。
   * - 缺省:新加入的 tab 常驻,已在组里的不变(tab 栏点击、会话恢复、后退 / 前进等)。
   */
  readonly preview?: boolean;
}

function nextFocusPulse(pulse: number, opts: EditorFocusOpts | undefined): number {
  return opts?.requestFocus === false ? pulse : pulse + 1;
}

/**
 * 用户激活代际:每次「用户选择要激活哪个 tab」递增 —— switchTab(tab 栏点击 / 打开已开文件,requestFocus
 * 非 false)与 openFileByPath 发起读盘时(beginUserActivation)。openFileByPath 读盘前记下代际、读完比较,
 * 已被更晚的用户选择超越 → 只后台加入,不抢激活/焦点。不计入:会话恢复(requestFocus:false)、openTab 本身
 * (唯一的用户入口 openFileByPath 已在发起读盘时计入)、closeTab(关 tab 后相邻 tab 接替不是对某个文件的
 * 选择,用户刚点的文件读完仍应激活)。runtime only,不进 state(不触发订阅者)。
 */
let userActivationGen = 0;

export function getUserActivationGen(): number {
  return userActivationGen;
}

export function beginUserActivation(): number {
  return ++userActivationGen;
}

type EditorState = {
  tabs: EditorTab[];
  /** 活动组的活动 tab(只有一个组时即该组的活动 tab)。 */
  activeTabId: string | null;
  /** 编辑器组(至少一个);见 EditorGroup。 */
  groups: EditorGroup[];
  /** 各组 tab 的最近使用顺序(由 withTabMru 随每次状态变更维护;关闭活动 tab 时据此选接替者)。 */
  tabMru: EditorTabMru;
  /** 各组的预览 tab(见 EditorPreviewTabs;变化时 bump chromeVersion)。 */
  previewTabs: EditorPreviewTabs;
  /** 各组的固定 tab(见 EditorStickyTabs;变化时 bump chromeVersion)。 */
  stickyTabs: EditorStickyTabs;
  /** 各组按源文本显示的 svg(见 EditorSvgTextTabs;变化时 bump chromeVersion)。 */
  svgTextTabs: EditorSvgTextTabs;
  /** 最近活动的编辑器组:打开文件落在这里。 */
  activeGroupId: string;
  /**
   * 编辑器组的最近使用顺序(首项 = 活动组;由 withTabMru 随 activeGroupId / 组增删维护)。活动组被关闭后落到其中下一个
   *(VSCode editorPart mostRecentActiveGroups)。BDD: src/__tests__/editor-tab-management/
   */
  groupMru: readonly string[];
  mode: EditorMode;
  /**
   * 递增 token:每次"请求 editor 在 dock 内激活"时 +1。即便 activeTabId 不变
   * (如同一文件被资源管理器再次单击),pulse 也会变,DockShell useEffect 据此
   * 重新调 setActive('editor'),保证从其它 panel(terminal 等)切回 editor。
   * 见 issue #22。
   */
  editorFocusPulse: number;
  /**
   * 性能 P12/P14:EditorHeader / TitleBar 派生状态的版本号 —— 覆盖每个 tab 的
   * id/filePath/dirty(chrome 条)+ **milkdownUnsafe**(影响 action 区 effectiveMode)
   * + 增删/改名。仅在这些真变化时递增(open/close/rename / markSaved-dirty /
   * updateContent·reloadFromDisk 的 **dirty 或 milkdownUnsafe 翻转**)。EditorHeader
   * (chrome + activeAction)与 TitleBar 订阅本 number(O(1) 比较)替代每按键
   * `tabs.find/map + JSON.stringify`(O(tab 数) 分配+序列化)。content 变但这些都不变时
   * 不递增 → 三处 selector 均命中、O(1) 跳过。runtime only,不持久化。
   */
  chromeVersion: number;
  /** runtime only, not persisted - CodeMirror EditorView refs per tab */
  viewRefs: Map<string, EditorView>;

  /** 已存在则切换 active,新加则推入. `requestFocus: false`(持久化会话恢复)不递增 editorFocusPulse. */
  openTab: (tab: EditorTab, opts?: EditorFocusOpts) => void;
  /** 关闭组 `groupId`(缺省活动组)里的 tab;文档不在其它组时一并移除。组因此变空且不是唯一的组 → 关闭该组。 */
  /** opts.remember=false:不记入最近关闭(被替换而非用户关闭,如另存为取代同一文件的旧 tab;VSCode 替换编辑器不进 ⇧⌘T 历史)。 */
  closeTab: (id: string, groupId?: string, opts?: { readonly remember?: boolean }) => void;
  /** 该组成为活动组(dock 面板激活 / 编辑区获焦)。不存在 → no-op。 */
  setActiveGroup: (groupId: string) => void;
  /** 确保组存在(恢复出的组面板挂载时;新组为空,不改活动组)。 */
  ensureGroup: (groupId: string) => void;
  /**
   * 拆分:在 sourceGroupId 之后新建组 newGroupId,打开源组的活动文件(或指定的 tabId;null = 新建空组),新组成为活动组。
   * 源组不存在 / 无可拆分的文件 / newGroupId 已存在 / 组数已达上限 → false。
   */
  splitGroup: (sourceGroupId: string, newGroupId: string, tabId?: string | null) => boolean;
  /**
   * 移除组(其 dock 面板被关掉):只在该组的文档 —— keep 'all' 全部移到最近使用的组;'dirty' 只移脏的、干净的关闭;'none' 全部关闭
   *(已确认过保存 / 不保存)。唯一的组不移除。
   */
  removeGroup: (groupId: string, keep: 'dirty' | 'all' | 'none') => void;
  /** 会话恢复:按布局分配已打开的文档(未分配的进活动组;不存在的文档与空组丢弃)。 */
  /** groupMru:保存的组 MRU(活动组恢复后为空被丢弃时按它选落点,而不是恢复前运行时的占位 MRU)。 */
  restoreGroups: (layout: readonly EditorGroupLayout[], activeGroupId: string, groupMru?: readonly string[]) => void;
  /** 会话恢复:设置组 groupId 的 tab MRU(缺省 = 默认顺序);活动 tab 始终居首,不在组里的 id 丢弃。 */
  restoreTabMru: (groupId: string, mru?: readonly string[]) => void;
  /** 会话恢复:组的最近使用顺序(活动组仍居首,不存在的组丢弃)。 */
  restoreGroupMru: (ids: readonly string[] | undefined) => void;
  /** 会话恢复:组 groupId 里固定的 tab(按给定顺序移到最左;不在组里的丢弃)。 */
  restoreStickyTabs: (groupId: string, ids: readonly string[] | undefined) => void;
  /**
   * 会话恢复:组 groupId 里记录中的 tab 按记录顺序排列(不在组里的 id 丢弃),排在组里不在记录中的 tab 之后(后者保持相对顺序 ——
   * 它们是恢复前就开着的:别的文件夹保留下来的未保存 tab、读盘期间用户打开的,原本就在恢复出的 tab 之前);已固定的 tab 仍在最左。
   * 切走时保留下来、又在记录里的未保存 tab 由此回到记录中的位置(openTab 遇已打开的不挪位置)。
   */
  restoreTabOrder: (groupId: string, ids: readonly string[]) => void;
  /** 预览 tab 转为常驻(双击 tab / workbench.action.keepEditor);groupId 缺省 = 所有组。不是预览 tab → no-op。 */
  keepTab: (id: string, groupId?: string) => void;
  /**
   * 固定 tab(workbench.action.pinEditor):移到组内固定区末尾,预览 tab 同时转常驻。groupId 缺省 = 活动组。已固定 / 不在组里 → no-op。
   * BDD: src/__tests__/editor-tab-management/
   */
  pinEditor: (id: string, groupId?: string) => void;
  /** 取消固定(workbench.action.unpinEditor):移到第一个非固定位置。未固定 → no-op。 */
  unpinEditor: (id: string, groupId?: string) => void;
  /**
   * 移动编辑器(VSCode moveEditor):同组 → 移到 index(越界收进范围;越过固定区边界时随之固定 / 取消固定);跨组 → 从 fromGroupId
   * 移除、加入 toGroupId(缺省末尾;固定的仍固定、排在目标组固定区末尾;预览转常驻),目标组已有该文件 → 用目标组的那个。
   * 目标组成为活动组、该 tab 在其中激活;源组因此变空 → 关闭。不进最近关闭栈。返回是否移动了。
   */
  moveTab: (tabId: string, fromGroupId: string, toGroupId: string, index?: number) => boolean;
  /** 会话恢复:tabId 成为组 groupId 的预览 tab(组里已有预览 tab / tab 不在组里 / 脏 → no-op)。 */
  restorePreviewTab: (groupId: string, tabId: string | undefined) => void;
  /** 文件/目录被删除后调用:精确匹配或前缀匹配的 clean tab 统一关闭,只 set 一次(chromeVersion 至多 bump 一次). */
  removePaths: (paths: readonly string[]) => void;
  /**
   * 外部删除确认后仍不存在 / 工作区根消失时调用(对齐 VSCode workbench.editor.closeOnFileDelete: false):精确或前缀匹配的
   * tab(干净 / 脏)都不关闭,只标记 orphaned;有 tab 新被标记时发「已删除」路径通知;最近关闭条目总是移除(同 removePaths)。
   */
  markPathsDeleted: (paths: readonly string[]) => void;
  /** 文件/目录被重命名 / 移动时调用:精确或前缀匹配的 tab 同步路径. */
  renamePath: (oldPath: string, newPath: string) => void;
  /**
   * 另存为写盘成功后调用:tab oldId 换到 newPath(各组同位置;组内 MRU / 视图状态随之迁移;同组已开着的 newPath tab 并入,
   * 见 getStateAfterRetargetingTab;不含 oldId 的组里的 newPath tab 留下,显示新内容)。不发路径变更通知 —— 原文件仍在原处(搜索结果 / 最近打开不改写)。
   * opts.keepDirtyTarget:已开着的 newPath tab 有未保存修改时不关它,而是由它替换原 tab(图片另存为只复制磁盘文件,VSCode 不替换
   * 目标的脏文本模型);视图状态不迁移(目标保留自己的)。
   * opts.groupId:只换该组的 tab(VSCode editorService.save 对非无标题文件 targetGroups = [groupId]):原文件还在别的组打开 →
   * 那些组保留原 tab(内容不动,由调用方还原),发起组的组内 MRU / 固定 / 视图状态迁到新 tab;newPath 只在发起组并入,
   * 别的组已开着的 newPath tab 留下(显示新内容)。
   */
  retargetTab: (
    oldId: string,
    newPath: string,
    opts?: { readonly keepDirtyTarget?: boolean; readonly groupId?: string },
  ) => void;
  /**
   * 外部修改时调用:非 dirty tab 同步 content+originalContent;dirty 跳过。realPath = 本次读盘
   * 结果的符号链接真实目标(缺省 = 非链接,移除旧值)。
   * `discardChanges`:还原文件(workbench.action.files.revert / 冲突时「放弃更改并重新加载」)——
   * dirty tab 也换成磁盘内容,未保存的修改丢弃。
   */
  reloadFromDisk: (
    tabId: string,
    content: string,
    realPath?: string,
    opts?: {
      readonly discardChanges?: boolean;
      /** 本次读盘所用编码(缺省 = 不改);随内容一起生效(脏 tab 不重载时也不改)。 */
      readonly encoding?: TextEncodingId;
      /** 编码是用户「通过编码重新打开」选定的:记为 encodingPinned(缺省保留原值)。 */
      readonly pinEncoding?: boolean;
      /** content 是按路径判定的类别读的(改名 / 另存为后按新路径重新读盘):清除 contentKind。 */
      readonly resetContentKind?: boolean;
    },
  ) => void;
  /** 「通过编码保存」成功后:tab 的磁盘编码改为 encoding 并记为用户选定(encodingPinned);清掉 pendingEncoding。 */
  setEncoding: (tabId: string, encoding: TextEncodingId) => void;
  /** 「通过编码保存」没能写成(等覆盖确认):记下 pendingEncoding 并置脏(VSCode updatePreferredEncoding + setDirty(true))。 */
  setPendingEncoding: (tabId: string, encoding: TextEncodingId) => void;
  /** 待写编码写不成(表示不了内容 FS_UNENCODABLE / 编码后超过写入上限 FS_FILE_TOO_LARGE):丢弃它,编码回到磁盘编码,脏态按内容重算(撤掉 setPendingEncoding 的置脏)。 */
  dropPendingEncoding: (tabId: string) => void;
  /** 文档行尾属性改为 eol(更改行尾序列 / 撤销重做它;见 EditorTab.eol);无换行的文档据此变脏 / 不脏。 */
  setLineEnding: (tabId: string, eol: LineEnding) => void;
  /**
   * 存在性结果:文件重新出现 → false;true 只标记脏 tab(自动保存读盘发现已不存在;外部删除确认走 markPathsDeleted)。
   * 值不变为 no-op。
   */
  setOrphaned: (tabId: string, orphaned: boolean) => void;
  /** 工作区切换时调用:关闭 root 外的 clean file tabs(dirty 保留). */
  closeTabsOutsideRoot: (root: string | null) => void;
  switchTab: (id: string, opts?: EditorFocusOpts) => void;
  /** 编辑器 onChange 时调用;dirty 自动比对. */
  updateContent: (id: string, content: string) => void;
  /** 编辑器报告有 / 没有没能写进内容的改动(见 EditorTab.unsavedEdits);dirty 随之重算。 */
  setUnsavedEdits: (id: string, on: boolean) => void;
  /**
   * 保存成功后调用。`savedContent` 是实际写盘的内容快照:
   *   - 期间无并发编辑(cur.content === savedContent)→ originalContent ← savedContent,
   *     dirty=false(正常路径)。
   *   - 写盘 await 期间用户继续键入(cur.content !== savedContent)→ originalContent
   *     推进到 savedContent 但**保留 dirty=true**,使这段增量不被静默吞掉、后续
   *     autosave 会再写。省略 savedContent 时退化为旧语义(originalContent ← content)。
   * `savedGen`:本次保存记录的代际(见 EditorTab.savedGen);缺省 = 无记录,清除旧代际。
   */
  markSaved: (id: string, savedContent?: string, savedGen?: number) => void;
  setMode: (mode: EditorMode) => void;
  /** unsafe markdown 的「仍然切换」确认:允许该 tab 在 Edit 模式下用 Milkdown(合并冲突除外);同时解除 unsafeSourceLock。 */
  acceptUnsafeEdit: (id: string) => void;
  /** 用户主动选编辑:解除该 tab 的 unsafeSourceLock(内容已安全 → 换成 Milkdown)。 */
  unlockUnsafeSource: (id: string) => void;
  /** tab 当前内容是否 milkdown-unsafe(权威结论);待确认的当场解析并写回。tab 不存在 → false。 */
  confirmMilkdownUnsafe: (id: string) => boolean;
  /** 较大的 Markdown 用户手动选了编辑 / 预览:该 tab 按所选模式渲染(见 EditorTab.milkdownLargeAccepted)。 */
  acceptLargeMilkdown: (id: string) => void;
  /** 组 groupId 里的 svg 在源文本 / 图片预览之间切换(见 EditorSvgTextTabs)。 */
  setSvgAsText: (id: string, asText: boolean, groupId: string) => void;
  /** svg 的磁盘内容变了(外部修改,含脏 tab):递增 imageEpoch,预览重新读图。 */
  noteImageChanged: (id: string) => void;
  /** 登记 tab 在组 groupId(缺省第一个组)里挂着的 CodeMirror 视图。 */
  registerView: (tabId: string, view: EditorView, groupId?: string) => void;
  unregisterView: (tabId: string, expectedView: EditorView) => void;
  waitForViewRef: (
    tabId: string,
    timeoutMs: number,
  ) => Promise<EditorView | null>;
};

// 每个文档仍挂着的 CodeMirror 视图及其所在编辑器组(按登记顺序;同一文档在多个编辑器组各有一个)。viewRefs 指向最近
// 登记的那个;按组取视图(视图状态按组 + 文件保存,BDD: src/__tests__/editor-view-state-groups/)用 liveEditorViewOf。
interface LiveView {
  readonly view: EditorView;
  readonly groupId: string;
}
const liveViews = new Map<string, LiveView[]>();

/** tab 在组 groupId 里挂着的 CodeMirror 视图(同组多个时取最近登记的)。 */
export function liveEditorViewOf(tabId: string, groupId: string): EditorView | undefined {
  const stack = liveViews.get(tabId);
  if (!stack) return undefined;
  for (let i = stack.length - 1; i >= 0; i--) if (stack[i]!.groupId === groupId) return stack[i]!.view;
  return undefined;
}

/** tab 在各组挂着的 CodeMirror 视图(按登记顺序)。 */
export function liveEditorViewsOf(tabId: string): readonly LiveView[] {
  return liveViews.get(tabId) ?? [];
}

// perf P12:getStateAfter* 返回的新状态——tabs 引用变化(增删/改名)即 chrome 变,
// bump chromeVersion;tabs 与 active 都未变时返回原 state,避免 no-op action 通知订阅者。
function applyTabStateChange(
  prev: {
    tabs: EditorTab[];
    activeTabId: string | null;
    chromeVersion: number;
  },
  next: CloseTabResult,
): typeof prev | (CloseTabResult & { chromeVersion?: number }) {
  if (next.tabs === prev.tabs && next.activeTabId === prev.activeTabId) {
    return prev;
  }
  return next.tabs !== prev.tabs
    ? { ...next, chromeVersion: prev.chromeVersion + 1 }
    : next;
}

/**
 * chromeVersion 覆盖的单 tab 字段(EditorHeader chrome / action 区的 effectiveMode、TitleBar、关窗脏确认上报的
 * 变脏代际;用户选定的编码随会话快照持久化,会话持久化订阅 chromeVersion)。新增影响这些 UI 的 tab 字段只需加在这里(此前每个 action 各写一套「是否 bump」判定,markSaved
 * 曾漏判 dirtyGen)。`!!` 归一化 undefined / false。
 */
function tabChromeChanged(prev: EditorTab, next: EditorTab): boolean {
  return (
    prev.id !== next.id ||
    prev.filePath !== next.filePath ||
    prev.dirty !== next.dirty ||
    prev.dirtyGen !== next.dirtyGen ||
    !!prev.milkdownUnsafe !== !!next.milkdownUnsafe ||
    !!prev.milkdownUnsafePending !== !!next.milkdownUnsafePending ||
    !!prev.unsafeEditAccepted !== !!next.unsafeEditAccepted ||
    !!prev.milkdownConflict !== !!next.milkdownConflict ||
    prev.unsafeSourceLock !== next.unsafeSourceLock ||
    !!prev.milkdownTooLarge !== !!next.milkdownTooLarge ||
    !!prev.milkdownLargeAccepted !== !!next.milkdownLargeAccepted ||
    !!prev.orphaned !== !!next.orphaned ||
    prev.encoding !== next.encoding ||
    !!prev.encodingPinned !== !!next.encodingPinned ||
    prev.pendingEncoding !== next.pendingEncoding ||
    // 未保存的搜索编辑器:tab 标题随内容里的查询变(「搜索: 查询词」,见 editorTabTitle)
    (prev.content !== next.content &&
      searchEditorUntitledNumberOf(next.filePath) !== null &&
      searchEditorQueryOf(prev.content) !== searchEditorQueryOf(next.content))
  );
}

/** 替换第 idx 个 tab;chrome 字段变了才 bump chromeVersion(内容变而 chrome 不变时 selector O(1) 跳过)。 */
function replaceTabBumpingChrome(
  s: Pick<EditorState, 'tabs' | 'chromeVersion'>,
  idx: number,
  next: EditorTab,
): Pick<EditorState, 'tabs'> & Partial<Pick<EditorState, 'chromeVersion'>> {
  const tabs = replaceTabAt(s.tabs, idx, next);
  return tabChromeChanged(s.tabs[idx]!, next) ? { tabs, chromeVersion: s.chromeVersion + 1 } : { tabs };
}

/**
 * 关闭 / 换 id 类的 tab 变更:先只回写受影响的 tab(按 pre-flush 状态算),再按同一纯函数应用到最新状态。
 */
function changeTabsWithWriteBack(
  get: () => EditorState,
  set: (fn: (s: EditorState) => EditorState | Partial<EditorState>) => void,
  change: (tabs: EditorTab[], activeTabId: string | null, mru?: readonly string[]) => CloseTabResult,
): void {
  flushWriteBacksForAffectedTabs(get().tabs, change);
  set((s) =>
    isMultiGroup(s)
      ? applyDocChangeToGroups(s, change)
      : applyTabStateChange(s, change(s.tabs, s.activeTabId, groupTabMruOf(s, s.groups[0]?.id ?? ''))),
  );
}

// ── 编辑器组(BDD: src/__tests__/editor-groups/) ──────────────

type GroupedState = Pick<
  EditorState,
  'tabs' | 'activeTabId' | 'groups' | 'activeGroupId' | 'chromeVersion'
> &
  Partial<Pick<EditorState, 'groupMru' | 'tabMru'>>;

const EMPTY_IDS: readonly string[] = [];

function singleGroup(id: string): EditorGroup[] {
  return [{ id, tabIds: EMPTY_IDS, activeTabId: null }];
}

function isMultiGroup(s: Pick<EditorState, 'groups'>): boolean {
  return s.groups.length > 1;
}

function idsOf(tabs: readonly { readonly id: string }[]): string[] {
  const out = new Array<string>(tabs.length);
  for (let i = 0; i < tabs.length; i++) out[i] = tabs[i]!.id;
  return out;
}

/** 组的实际内容:单组模式按 tabs / activeTabId 物化(该组记录的 tabIds 不使用)。 */
function materializedGroups(s: Pick<EditorState, 'tabs' | 'activeTabId' | 'groups'>): readonly EditorGroup[] {
  if (isMultiGroup(s)) return s.groups;
  const only = s.groups[0];
  const active = s.activeTabId !== null && findEditorTabIndexById(s.tabs, s.activeTabId) >= 0 ? s.activeTabId : null;
  return [{ id: only?.id ?? PRIMARY_EDITOR_GROUP_ID, tabIds: idsOf(s.tabs), activeTabId: active }];
}

/** 各组的实际内容(按组顺序;单组模式按 tabs / activeTabId 物化)。 */
export function editorGroupsOf(s: Pick<EditorState, 'tabs' | 'activeTabId' | 'groups'>): readonly EditorGroup[] {
  return materializedGroups(s);
}

/** 组的 id 列表(按组顺序)。 */
export function editorGroupIdsOf(s: Pick<EditorState, 'groups'>): string[] {
  return idsOf(s.groups.length > 0 ? s.groups : singleGroup(PRIMARY_EDITOR_GROUP_ID));
}

function findGroup(s: Pick<EditorState, 'groups'>, groupId: string): EditorGroup | undefined {
  for (const g of s.groups) if (g.id === groupId) return g;
  return undefined;
}

/**
 * 组 groupId 的 tab(按该组顺序);单组模式 = tabs。不存在的组 → 空(如刚被关闭、还在退出动画里的组面板,不显示别组内容)。
 */
export function groupTabsOf(s: Pick<EditorState, 'tabs' | 'groups'>, groupId: string): EditorTab[] {
  if (!isMultiGroup(s)) return s.groups[0]?.id === groupId ? s.tabs : EMPTY_EDITOR_TABS;
  const g = findGroup(s, groupId);
  if (!g || g.tabIds.length === 0) return EMPTY_EDITOR_TABS;
  const byId = new Map<string, EditorTab>();
  for (const t of s.tabs) byId.set(t.id, t);
  const out: EditorTab[] = [];
  for (const id of g.tabIds) {
    const t = byId.get(id);
    if (t) out.push(t);
  }
  return out;
}

/** 组 groupId 的活动 tab id;单组模式 = activeTabId;不存在的组 → null。 */
export function groupActiveTabIdOf(
  s: Pick<EditorState, 'activeTabId' | 'groups'>,
  groupId: string,
): string | null {
  if (!isMultiGroup(s)) return s.groups[0]?.id === groupId ? s.activeTabId : null;
  return findGroup(s, groupId)?.activeTabId ?? null;
}

/**
 * 磁盘重载 / 还原(reloadEpoch 递增)记入哪个组的撤销栈:正显示着 tabId 的组里最近使用的那个(活动组优先;还原由活动组发起)。
 * 只记一处:同一次重载若进了两组的撤销栈,一组撤掉后另一组栈里的那一步被映射成「再插入一遍原文」,两组各 ⌘Z 文本重复。
 * 没有组显示它 → null。skip 里的组不算(另存为覆盖别的组里开着的目标文件时的发起组,见 EditorTab.reloadUndoSkipGroups)。
 * BDD: src/__tests__/editor-groups/
 */
export function reloadUndoGroupOf(
  s: Pick<EditorState, 'activeTabId' | 'groups' | 'activeGroupId'> & Partial<Pick<EditorState, 'groupMru'>>,
  tabId: string,
  skip: readonly string[] = EMPTY_IDS,
): string | null {
  for (const id of [s.activeGroupId, ...(s.groupMru ?? EMPTY_IDS), ...editorGroupIdsOf(s)]) {
    if (!skip.includes(id) && groupActiveTabIdOf(s, id) === tabId) return id;
  }
  return null;
}

/**
 * 磁盘重载 / 还原把 tabId 换成 content 后,各组缓存着的 CodeMirror 状态(文件在后台 tab)就地套用:有组正显示它 → 那个组的视图记下
 * (reloadUndoGroupOf),缓存的都不记;都在后台 → 最近使用的组的那份记下(切回后 ⌘Z 找回重载前的内容)。skip 里的组不记、其缓存状态
 * 不动(同 reloadUndoGroupOf)。BDD: src/__tests__/editor-groups/
 */
function reloadCachedEditorStates(s: EditorState, tabId: string, content: string, skip: readonly string[] = EMPTY_IDS): void {
  let record: string | null = null;
  if (reloadUndoGroupOf(s, tabId, skip) === null) {
    for (const id of [s.activeGroupId, ...(s.groupMru ?? EMPTY_IDS), ...editorGroupIdsOf(s)]) {
      if (!skip.includes(id) && hasCodeEditorViewState(tabId, id)) {
        record = id;
        break;
      }
    }
  }
  reloadCachedCodeEditorStates(tabId, content, record, skip);
}

/** 文档 tabId 是否还在 groupId 之外的组里打开(关闭 / 组内批量关闭的脏确认据此跳过:文档仍在别处)。 */
export function isTabOpenInOtherGroup(
  s: Pick<EditorState, 'groups'>,
  tabId: string,
  groupId: string,
): boolean {
  if (!isMultiGroup(s)) return false;
  return s.groups.some((g) => g.id !== groupId && g.tabIds.includes(tabId));
}

function replaceGroup(groups: readonly EditorGroup[], next: EditorGroup): EditorGroup[] {
  return groups.map((g) => (g.id === next.id ? next : g));
}

/**
 * 组变更的统一提交:关闭「本次变空」的组(closeEmptyGroups;本就为空的恢复占位组不动)、至少保留一个组、活动组被关
 * 落到相邻组;只剩一个组 → 单组模式(tabs 按该组顺序)。activeTabId 镜像活动组;有变化才 bump chromeVersion。
 */
function commitGroups(
  s: GroupedState,
  tabs: EditorTab[],
  groups: readonly EditorGroup[],
  activeGroupId: string,
  prevGroups: readonly EditorGroup[] = materializedGroups(s),
): Partial<EditorState> {
  const wasNonEmpty = new Set<string>();
  for (const g of prevGroups) if (g.tabIds.length > 0) wasNonEmpty.add(g.id);
  let kept = groups.filter((g) => g.tabIds.length > 0 || !wasNonEmpty.has(g.id));
  if (kept.length === 0) {
    const keep = groups.find((g) => g.id === activeGroupId) ?? groups[0];
    kept = keep ? [{ id: keep.id, tabIds: EMPTY_IDS, activeTabId: null }] : singleGroup(PRIMARY_EDITOR_GROUP_ID);
  }
  let active = kept.find((g) => g.id === activeGroupId);
  // 活动组被关:落到最近使用的保留组(VSCode doRemoveGroup 激活 mostRecentActiveGroups 里的下一个)
  for (const id of active ? EMPTY_IDS : (s.groupMru ?? EMPTY_IDS)) {
    active = kept.find((g) => g.id === id);
    if (active) break;
  }
  if (!active) {
    // 无 MRU 记录:落到原顺序里它前面最近的保留组,否则第一个
    const order = idsOf(groups.length > 0 ? groups : prevGroups);
    const idx = order.indexOf(activeGroupId);
    for (let i = idx - 1; i >= 0 && !active; i--) active = kept.find((g) => g.id === order[i]);
    active ??= kept[0]!;
  }
  if (kept.length === 1) {
    const only = kept[0]!;
    const byId = new Map<string, EditorTab>();
    for (const t of tabs) byId.set(t.id, t);
    const ordered: EditorTab[] = [];
    for (const id of only.tabIds) {
      const t = byId.get(id);
      if (t && byId.delete(id)) ordered.push(t);
    }
    for (const t of byId.values()) ordered.push(t); // 防御:不该有游离文档
    const sameOrder = ordered.length === s.tabs.length && ordered.every((t, i) => t === s.tabs[i]);
    return {
      tabs: sameOrder ? s.tabs : ordered.length === 0 ? EMPTY_EDITOR_TABS : ordered,
      activeTabId: only.activeTabId,
      groups: singleGroup(only.id),
      activeGroupId: only.id,
      chromeVersion: s.chromeVersion + 1,
    };
  }
  return {
    tabs,
    activeTabId: active.activeTabId,
    groups: kept,
    activeGroupId: active.id,
    chromeVersion: s.chromeVersion + 1,
  };
}

/** 文档级变更(删除路径 / 改名 / 切 root):全局按 change 重算文档列表,每组按同一规则重算其列表与活动 tab。 */
function applyDocChangeToGroups(
  s: GroupedState,
  change: (tabs: EditorTab[], activeTabId: string | null, mru?: readonly string[]) => CloseTabResult,
): GroupedState | Partial<EditorState> {
  const nextTabs = change(s.tabs, null).tabs;
  if (nextTabs === s.tabs) return s;
  const byId = new Map<string, EditorTab>();
  for (const t of s.tabs) byId.set(t.id, t);
  const groups = s.groups.map((g): EditorGroup => {
    const own: EditorTab[] = [];
    for (const id of g.tabIds) {
      const t = byId.get(id);
      if (t) own.push(t);
    }
    const r = change(own, g.activeTabId, groupTabMruOf(s, g.id));
    return { id: g.id, tabIds: idsOf(r.tabs), activeTabId: r.activeTabId };
  });
  return commitGroups(s, nextTabs, groups, s.activeGroupId, s.groups);
}

/** 从 id 列表移除 closing,活动项被关时落到组内最近使用的(同 getStateAfterClosingTab)。 */
function closeIdInGroup(g: EditorGroup, closing: string, mru: readonly string[] | undefined): EditorGroup {
  const idx = g.tabIds.indexOf(closing);
  if (idx < 0) return g;
  const tabIds = g.tabIds.filter((id) => id !== closing);
  const activeTabId = g.activeTabId !== closing ? g.activeTabId : successorAfterClose(g.tabIds, idx, mru);
  return { id: g.id, tabIds, activeTabId };
}

/** removeGroup 时移到相邻组(而不是关闭)的 tab:只在本组打开的文档里,keep='all' 全部、'dirty' 仅脏的。 */
function groupRemovalMoves(s: Pick<EditorState, 'tabs' | 'groups'>, g: EditorGroup, keep: 'dirty' | 'all' | 'none'): string[] {
  if (keep === 'none') return [];
  const exclusive = g.tabIds.filter((id) => !s.groups.some((o) => o.id !== g.id && o.tabIds.includes(id)));
  if (keep === 'all') return exclusive;
  const dirty = new Set<string>();
  for (const t of s.tabs) if (t.dirty) dirty.add(t.id);
  return exclusive.filter((id) => dirty.has(id));
}

/**
 * 用户关闭组 groupId 里的 tab(按关闭顺序)→ 各入最近关闭栈:路径、组、关闭时在组内的位置(按逐个关闭推算)、视图状态摘要。
 * 插件经 SDK 打开的 tab 不记(同会话快照:路径受主进程内存记录保护,不按路径重新读)。BDD: src/__tests__/editor-reopen-closed/
 */
function recordClosedEditors(
  s: Pick<EditorState, 'tabs' | 'groups'> & Partial<Pick<EditorState, 'stickyTabs'>>,
  groupId: string,
  closing: readonly string[],
): void {
  const order = groupTabsOf(s, groupId).map((t) => t.id);
  for (const id of closing) {
    const index = order.indexOf(id);
    if (index < 0) continue;
    order.splice(index, 1);
    const tab = s.tabs.find((t) => t.id === id);
    // 无标题文件没有可重新打开的路径(VSCode 关闭无标题编辑器同样不进最近关闭)
    if (!tab || tab.pluginOpenedPath !== undefined || isUntitledPath(tab.filePath)) continue;
    pushRecentlyClosedEditor({
      path: tab.filePath,
      groupId,
      index,
      ...(isTabSticky(s, groupId, id) && { sticky: true }),
      viewState: persistedEditorViewStateOf(id, liveEditorViewOf(id, groupId), groupId),
      ...(tab.encodingPinned === true && { encoding: tab.encoding ?? 'utf8' }),
    });
    // 文件的最后一个编辑器关闭 → 留下撤销历史,重新打开且内容未变时恢复(VSCode files.restoreUndoStack;BDD: src/__tests__/editor-reopen-closed/)
    if (!isTabOpenInOtherGroup(s, id, groupId)) {
      const state = liveEditorViewOf(id, groupId)?.state ?? cachedCodeEditorState(id, groupId);
      // 关闭时仍脏 = 选了「不保存」(保存的在关闭前已不脏):丢弃的修改作为可撤销的一步留在历史里,重开后 ⌘Z 找回
      if (state) stashClosedCodeEditorState(id, tab.dirty ? revertedForDiscard(state, tab.content, tab.originalContent) : state);
    }
  }
}

/** 已删除 / 已移走 / 切换工作区根后不再有效的路径:最近关闭条目与关闭文件的撤销历史一并作废。 */
function dropClosedEditorRecords(isGone: (path: string) => boolean): void {
  dropRecentlyClosedEditors(isGone);
  dropClosedCodeEditorStates(isGone);
}

// ── 组内 tab MRU(BDD: src/__tests__/editor-close-mru/)──────────

const EMPTY_TAB_MRU: EditorTabMru = new Map();

/** 默认 MRU(无记录时 / 会话恢复旧数据):活动 tab 在前,其余按组内顺序倒序 —— 即按顺序打开这些文件自然得到的 MRU。 */
export function defaultTabMru(tabIds: readonly string[], activeTabId: string | null): string[] {
  const out: string[] = activeTabId !== null && tabIds.includes(activeTabId) ? [activeTabId] : [];
  for (let i = tabIds.length - 1; i >= 0; i--) if (tabIds[i] !== activeTabId) out.push(tabIds[i]!);
  return out;
}

/**
 * 会话恢复的活动 tab(单组 / 多组同一口径,同 workspace-snapshot 剔除活动文件):记录的活动仍在 → 它;否则(读盘失败 = 已删除)
 * MRU 中下一个仍在的;没有 MRU 记录 → 最后一个(默认 MRU 顺序);一个不剩 → null。VSCode 恢复失败的编辑器同样激活 MRU 下一个。
 */
export function restoredActiveTabId(
  tabIds: readonly string[],
  wanted: string | null,
  mru: readonly string[] | undefined,
): string | null {
  if (wanted !== null && tabIds.includes(wanted)) return wanted;
  return mru?.find((id) => tabIds.includes(id)) ?? tabIds.at(-1) ?? null;
}

/**
 * 组 g 的 MRU 规范化:活动 tab 居首,其余保持 prev 里的相对顺序,不在组里的剔除。从未激活过的 tab 不在 MRU 里
 *(关闭活动 tab 时 MRU 没有可用项 → 按位置取相邻,与此前一致)。
 */
function normalizeGroupMru(prev: readonly string[] | undefined, g: EditorGroup): readonly string[] {
  const inGroup = new Set(g.tabIds);
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (id: string): void => {
    if (inGroup.has(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  };
  if (g.activeTabId !== null) push(g.activeTabId);
  if (prev) for (const id of prev) push(id);
  return prev !== undefined && prev.length === out.length && out.every((id, i) => id === prev[i]) ? prev : out;
}

function syncTabMru(s: Pick<EditorState, 'tabs' | 'activeTabId' | 'groups' | 'tabMru'>): EditorTabMru {
  const prev = s.tabMru ?? EMPTY_TAB_MRU;
  const groups = materializedGroups(s);
  let changed = prev.size !== groups.length;
  const next = new Map<string, readonly string[]>();
  for (const g of groups) {
    const old = prev.get(g.id);
    const m = normalizeGroupMru(old, g);
    if (m !== old) changed = true;
    next.set(g.id, m);
  }
  return changed ? next : prev;
}

/** 组 groupId 的 tab MRU(单组模式 = 唯一的组)。 */
export function groupTabMruOf(s: Partial<Pick<EditorState, 'tabMru'>>, groupId: string): readonly string[] | undefined {
  return s.tabMru?.get(groupId);
}

// ── 组 MRU / 固定 tab(BDD: src/__tests__/editor-tab-management/)──────────

/** candidates 里最近使用的组(跳过 excluding;无记录 → undefined)。 */
function mruGroupOf(
  s: Partial<Pick<EditorState, 'groupMru'>>,
  candidates: readonly EditorGroup[],
  excluding: string,
): EditorGroup | undefined {
  for (const id of s.groupMru ?? EMPTY_IDS) {
    if (id === excluding) continue;
    const g = candidates.find((x) => x.id === id);
    if (g) return g;
  }
  return undefined;
}

/** 关闭组 groupId 时其 tab 移到 / 落到的组:最近使用的组(VSCode doRemoveGroupWithEditors 并入 mostRecentActiveGroups 里的组);无记录 → 左邻。 */
function groupRemovalTarget(s: Pick<EditorState, 'groups' | 'groupMru'>, groupId: string): EditorGroup | undefined {
  const idx = s.groups.findIndex((g) => g.id === groupId);
  const others = s.groups.filter((x) => x.id !== groupId);
  return mruGroupOf(s, others, groupId) ?? others[Math.max(0, idx - 1)];
}

/** 组 MRU 规范化:活动组居首,其余保持原相对顺序,已不在的组剔除、新出现的组按组顺序补在末尾。无变化返回原数组。 */
function syncGroupMru(s: Pick<EditorState, 'groups' | 'activeGroupId' | 'groupMru'>): readonly string[] {
  const prev = s.groupMru ?? EMPTY_IDS;
  const ids = editorGroupIdsOf(s);
  const out: string[] = [];
  const push = (id: string): void => {
    if (ids.includes(id) && !out.includes(id)) out.push(id);
  };
  push(s.activeGroupId);
  for (const id of prev) push(id);
  for (const id of ids) push(id);
  return out.length === prev.length && out.every((id, i) => id === prev[i]) ? prev : out;
}

const EMPTY_STICKY_TABS: EditorStickyTabs = new Map();

/** 组 groupId 里固定的 tab(按组内顺序;无 → 空)。 */
export function groupStickyTabsOf(s: Partial<Pick<EditorState, 'stickyTabs'>>, groupId: string): readonly string[] {
  return s.stickyTabs?.get(groupId) ?? EMPTY_IDS;
}

/** tab 在组 groupId 里是否固定。 */
export function isTabSticky(s: Partial<Pick<EditorState, 'stickyTabs'>>, groupId: string, tabId: string): boolean {
  return groupStickyTabsOf(s, groupId).includes(tabId);
}

function withStickyEntry(m: EditorStickyTabs, groupId: string, ids: readonly string[]): EditorStickyTabs {
  const next = new Map(m);
  if (ids.length === 0) next.delete(groupId);
  else next.set(groupId, ids);
  return next;
}

/** 固定表规范化:剔除组已不在 / tab 已不在该组的条目(固定区仍是前缀:关闭 / 移走不改变其余 tab 的相对顺序)。 */
function syncStickyTabs(s: Pick<EditorState, 'tabs' | 'activeTabId' | 'groups' | 'stickyTabs'>): EditorStickyTabs {
  return pruneGroupTabIds(s, s.stickyTabs ?? EMPTY_STICKY_TABS);
}

/** 组 id → tab id 表(固定表 / svg 源文本表)的规范化:剔除组已不在 / tab 已不在该组的条目。无变化返回原表。 */
function pruneGroupTabIds(
  s: Pick<EditorState, 'tabs' | 'activeTabId' | 'groups'>,
  prev: ReadonlyMap<string, readonly string[]>,
): ReadonlyMap<string, readonly string[]> {
  if (prev.size === 0) return prev;
  const groups = materializedGroups(s);
  let next: Map<string, readonly string[]> | null = null;
  for (const [gid, ids] of prev) {
    const g = groups.find((x) => x.id === gid);
    const kept = g ? ids.filter((id) => g.tabIds.includes(id)) : EMPTY_IDS;
    if (kept.length === ids.length) continue;
    next ??= new Map(prev);
    if (kept.length === 0) next.delete(gid);
    else next.set(gid, kept);
  }
  return next ?? prev;
}

/** 组内 svg 是否按源文本显示(见 EditorSvgTextTabs)。 */
export function isSvgShownAsText(
  s: Partial<Pick<EditorState, 'svgTextTabs'>>,
  groupId: string,
  tabId: string | null | undefined,
): boolean {
  return tabId != null && (s.svgTextTabs?.get(groupId)?.includes(tabId) ?? false);
}

/** svg 源文本表里组 groupId 加入 / 去掉 tabId。无变化返回原表。 */
function withSvgText(m: EditorSvgTextTabs | undefined, groupId: string, tabId: string, asText: boolean): EditorSvgTextTabs {
  const prev = m ?? EMPTY_SVG_TEXT_TABS;
  const ids = prev.get(groupId) ?? EMPTY_IDS;
  if (ids.includes(tabId) === asText) return prev;
  return withStickyEntry(prev, groupId, asText ? [...ids, tabId] : ids.filter((id) => id !== tabId));
}

const EMPTY_SVG_TEXT_TABS: EditorSvgTextTabs = new Map();

/** 组 groupId 里的 tab id 在改名后的去向:新 id,或 null = 作废。 */
type MovedTabIdMap = (groupId: string, id: string) => string | null;

/**
 * 改名 / 移动(renamed:移入者 旧 id → 新 id;replaced:被顶掉的 id → 接替者 id,见 tabsReplacedByMove)后各组按 tab id 记的
 * 状态的去向:移入者带着自己的;被顶掉的 tab 在有接替它的移入者的组里作废(VSCode handleMovedFile 用源编辑器的 pinned /
 * sticky 替换),在没有的组里留下(该组的编辑器没被替换),id 换成接替者的。s 为改名前的状态。
 */
function movedTabIdMap(
  s: Pick<EditorState, 'tabs' | 'activeTabId' | 'groups'>,
  renamed: ReadonlyMap<string, string>,
  replaced: ReadonlyMap<string, string>,
): MovedTabIdMap {
  const moversIn = new Map<string, Set<string>>();
  for (const g of materializedGroups(s)) {
    const ids = new Set<string>();
    for (const id of g.tabIds) {
      const n = renamed.get(id);
      if (n !== undefined) ids.add(n);
    }
    moversIn.set(g.id, ids);
  }
  return (gid, id) => {
    const by = replaced.get(id);
    if (by === undefined) return renamed.get(id) ?? id;
    return moversIn.get(gid)?.has(by) === true ? null : by;
  };
}

/** 按组的 tab id 列表表(固定 / svg 源文本 / 组内最近使用)经 map 改写(作废的去掉,去重)。无变化返回原表。 */
function remapGroupIdLists<M extends ReadonlyMap<string, readonly string[]>>(m: M, map: MovedTabIdMap): M {
  let next: Map<string, readonly string[]> | null = null;
  for (const [gid, ids] of m) {
    const out: string[] = [];
    for (const id of ids) {
      const n = map(gid, id);
      if (n !== null && !out.includes(n)) out.push(n);
    }
    if (out.length === ids.length && out.every((id, i) => id === ids[i])) continue;
    next ??= new Map(m);
    next.set(gid, out);
  }
  return (next ?? m) as M;
}

/** 预览表经 map 改写(作废的去掉)。无变化返回原表。 */
function remapPreviewIds(m: EditorPreviewTabs, map: MovedTabIdMap): EditorPreviewTabs {
  let next = m;
  for (const [gid, id] of m) {
    const n = map(gid, id);
    if (n !== id) next = withPreviewEntry(next, gid, n);
  }
  return next;
}

/** 组 g 改成 tabIds 顺序后的状态片段:多组改该组;单组模式按新顺序重排 tabs。 */
function withGroupOrder(
  s: Pick<EditorState, 'tabs' | 'groups' | 'activeTabId'>,
  g: EditorGroup,
  tabIds: readonly string[],
): Pick<EditorState, 'tabs'> | Pick<EditorState, 'groups'> {
  if (isMultiGroup(s)) return { groups: replaceGroup(s.groups, { ...g, tabIds }) };
  const byId = new Map<string, EditorTab>();
  for (const t of s.tabs) byId.set(t.id, t);
  return { tabs: tabIds.flatMap((id) => byId.get(id) ?? []) };
}

/** 在 index 处插入(越界收进 [0, 长度])。 */
function moveIdTo(ids: readonly string[], id: string, index: number): string[] {
  const rest = ids.filter((x) => x !== id);
  const at = Math.min(Math.max(0, index), rest.length);
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

/** 新加入组的 tab 的插入位置:不进固定区(VSCode:非固定编辑器打开在固定区之后)。 */
function clampOutOfSticky(s: Partial<Pick<EditorState, 'stickyTabs'>>, groupId: string, index: number | undefined): number | undefined {
  const n = groupStickyTabsOf(s, groupId).length;
  return index === undefined || n === 0 ? index : Math.max(index, n);
}

// ── 预览 tab(BDD: src/__tests__/editor-preview-tab/)──────────────

const EMPTY_PREVIEW_TABS: EditorPreviewTabs = new Map();

/** 组 groupId 的预览 tab id(无 → undefined)。 */
export function groupPreviewTabIdOf(s: Pick<EditorState, 'previewTabs'>, groupId: string): string | undefined {
  return s.previewTabs?.get(groupId);
}

function withPreviewEntry(m: EditorPreviewTabs, groupId: string, tabId: string | null): EditorPreviewTabs {
  if (tabId === null ? !m.has(groupId) : m.get(groupId) === tabId) return m;
  const next = new Map(m);
  if (tabId === null) next.delete(groupId);
  else next.set(groupId, tabId);
  return next;
}

/** 预览表规范化:剔除组已不在、tab 已不在该组、或 tab 已变脏(编辑即常驻,VSCode 同)的条目。无变化返回原表。 */
function syncPreviewTabs(
  s: Pick<EditorState, 'tabs' | 'activeTabId' | 'groups' | 'previewTabs'> & Partial<Pick<EditorState, 'stickyTabs'>>,
): EditorPreviewTabs {
  const prev = s.previewTabs ?? EMPTY_PREVIEW_TABS;
  if (prev.size === 0) return prev;
  const groups = materializedGroups(s);
  let next: Map<string, string> | null = null;
  for (const [gid, id] of prev) {
    const inGroup = groups.find((g) => g.id === gid)?.tabIds.includes(id) === true;
    // 固定的 tab 一定常驻(VSCode doStick 先 pin)
    if (inGroup && s.tabs.some((t) => t.id === id && !t.dirty) && !isTabSticky(s, gid, id)) continue;
    next ??= new Map(prev);
    next.delete(gid);
  }
  return next ?? prev;
}

/**
 * tabId 以预览方式新加入组(组内 tab tabIds、活动 tab active)时被它替换的预览 tab:组里现有的、不是它自己、不脏的预览 tab;
 * 后台加入(不激活)时不替换正在显示的那个。返回 undefined = 组里没有可用的预览 tab;null = 有但不能替换(新 tab 常驻)。
 */
function replaceablePreviewOf(
  s: Pick<EditorState, 'tabs' | 'previewTabs'>,
  groupId: string,
  tabIds: readonly string[],
  active: string | null,
  tabId: string,
  activating: boolean,
): string | null | undefined {
  const p = groupPreviewTabIdOf(s, groupId);
  if (p === undefined || p === tabId || !tabIds.includes(p)) return undefined;
  if (s.tabs.some((t) => t.id === p && t.dirty) || (!activating && p === active)) return null;
  return p;
}

/** 已在组里的 tab 按 opts.preview 更新预览表:false 且它是该组预览 tab → 转为常驻;其余不变。 */
function previewTabsAfterReopen(s: Pick<EditorState, 'previewTabs'>, groupId: string, tabId: string, preview: boolean | undefined): EditorPreviewTabs {
  const m = s.previewTabs ?? EMPTY_PREVIEW_TABS;
  return preview === false && m.get(groupId) === tabId ? withPreviewEntry(m, groupId, null) : m;
}

/**
 * tabId 新加入组 g(不在组里):opts.preview 为 true → 替换组里的预览 tab(见 replaceablePreviewOf)或成为预览 tab;
 * 否则同 activateInGroup。返回新组、被替换的 tab 与新预览表。
 */
function placeNewTabInGroup(
  s: Pick<EditorState, 'tabs' | 'previewTabs'> & Partial<Pick<EditorState, 'stickyTabs'>>,
  g: EditorGroup,
  tabId: string,
  keepActive: boolean,
  opts: EditorFocusOpts | undefined,
): { group: EditorGroup; replaced: string | null; inPlace?: boolean; previewTabs: EditorPreviewTabs } {
  const m = s.previewTabs ?? EMPTY_PREVIEW_TABS;
  const activating = !(keepActive && g.activeTabId !== null);
  // 新加入的文档本身未保存(已在别的组打开并改过)→ 按常驻打开,不替换本组的预览 tab(VSCode doOpenEditor:
  // pinned = … || editor.isDirty());此前先替换掉干净的预览 tab,它随后又因为脏转常驻
  const asPreview = opts?.preview === true && !s.tabs.some((t) => t.id === tabId && t.dirty);
  const replaced = asPreview ? replaceablePreviewOf(s, g.id, g.tabIds, g.activeTabId, tabId, activating) : null;
  if (replaced === null || replaced === undefined) {
    const group = activateInGroup(g, tabId, keepActive, clampOutOfSticky(s, g.id, opts?.index));
    return { group, replaced: null, previewTabs: replaced === undefined ? withPreviewEntry(m, g.id, tabId) : m };
  }
  // 新编辑器放在新 tab 该去的位置(VSCode editorGroupModel.openEditor:先按打开位置算插入点,再 replaceEditor(preview, …, targetIndex)):
  // 旧预览就是活动 tab 且没指定位置 → 原位(插入点即其右侧,减去被关的它);否则先关旧预览,再按新 tab 放(末尾 / 指定位置)。
  // 此前一律原位,旧预览不是活动 tab 时新文件落在离活动 tab 很远的旧位置。
  const inPlace = replaced === g.activeTabId && opts?.index === undefined;
  const group: EditorGroup = inPlace
    ? { id: g.id, tabIds: g.tabIds.map((id) => (id === replaced ? tabId : id)), activeTabId: activating ? tabId : g.activeTabId }
    : activateInGroup(
        { id: g.id, tabIds: g.tabIds.filter((id) => id !== replaced), activeTabId: g.activeTabId === replaced ? null : g.activeTabId },
        tabId,
        keepActive && g.activeTabId !== replaced,
        clampOutOfSticky(s, g.id, opts?.index),
      );
  return { group, replaced, inPlace, previewTabs: withPreviewEntry(m, g.id, tabId) };
}

/**
 * 每次状态变更(含外部 setState)同一次提交里维护 tabMru、预览表、固定表与组 MRU(不多发通知):活动 tab / 活动组 / 组 / tab 增删改名·
 * 变脏(chromeVersion)/ 这几张表本身变了才重算(正文输入不触发)。预览表 / 固定表因此变化(如预览 tab 变脏转常驻、固定的 tab 被关)
 * 而 chromeVersion 未变 → bump。
 */
function withTabMru(creator: StateCreator<EditorState>): StateCreator<EditorState> {
  type Patch = EditorState | Partial<EditorState>;
  return (set, get, api) => {
    const tracked = ((partial: Patch | ((s: EditorState) => Patch), replace?: boolean) => {
      const apply = (s: EditorState): Patch => {
        const patch = typeof partial === 'function' ? partial(s) : partial;
        if (patch === s || patch == null) return patch;
        const cur = (replace ? patch : { ...s, ...patch }) as EditorState;
        if (
          cur.groups === s.groups &&
          cur.activeTabId === s.activeTabId &&
          cur.chromeVersion === s.chromeVersion &&
          cur.tabs?.length === s.tabs.length &&
          cur.tabMru === s.tabMru &&
          cur.previewTabs === s.previewTabs &&
          cur.stickyTabs === s.stickyTabs &&
          cur.svgTextTabs === s.svgTextTabs &&
          cur.activeGroupId === s.activeGroupId &&
          cur.groupMru === s.groupMru
        ) {
          return patch;
        }
        const tabMru = syncTabMru(cur);
        const previewTabs = syncPreviewTabs(cur);
        const stickyTabs = syncStickyTabs(cur);
        const svgTextTabs = pruneGroupTabIds(cur, cur.svgTextTabs ?? EMPTY_SVG_TEXT_TABS);
        const groupMru = syncGroupMru(cur);
        if (
          tabMru === cur.tabMru &&
          previewTabs === cur.previewTabs &&
          stickyTabs === cur.stickyTabs &&
          svgTextTabs === cur.svgTextTabs &&
          groupMru === cur.groupMru
        ) {
          return patch;
        }
        return {
          ...patch,
          ...(tabMru === cur.tabMru ? null : { tabMru }),
          ...(groupMru === cur.groupMru ? null : { groupMru }),
          ...(stickyTabs === cur.stickyTabs
            ? null
            : { stickyTabs, ...(cur.chromeVersion === s.chromeVersion ? { chromeVersion: s.chromeVersion + 1 } : null) }),
          ...(previewTabs === cur.previewTabs
            ? null
            : { previewTabs, ...(cur.chromeVersion === s.chromeVersion ? { chromeVersion: s.chromeVersion + 1 } : null) }),
          ...(svgTextTabs === cur.svgTextTabs
            ? null
            : { svgTextTabs, ...(cur.chromeVersion === s.chromeVersion ? { chromeVersion: s.chromeVersion + 1 } : null) }),
        };
      };
      (set as (p: (s: EditorState) => Patch, r?: boolean) => void)(apply, replace);
    }) as typeof set;
    api.setState = tracked;
    return creator(tracked, get, api);
  };
}

/** 在 index(越界收进范围;缺省末尾)处插入 item 的新数组。 */
function insertAt<T>(items: readonly T[], item: T, index: number | undefined): T[] {
  const at = index === undefined ? items.length : Math.min(Math.max(0, Math.trunc(index) || 0), items.length);
  return [...items.slice(0, at), item, ...items.slice(at)];
}

/** 组 g 里激活 tabId(不在组里则插到 index,缺省追加);keepActive:组已有活动 tab 时只加入不激活。 */
function activateInGroup(g: EditorGroup, tabId: string, keepActive: boolean, index?: number): EditorGroup {
  const has = g.tabIds.includes(tabId);
  const activeTabId = keepActive && g.activeTabId !== null ? g.activeTabId : tabId;
  if (has && activeTabId === g.activeTabId) return g;
  return { id: g.id, tabIds: has ? g.tabIds : insertAt(g.tabIds, tabId, index), activeTabId };
}

function targetGroupId(s: Pick<EditorState, 'groups' | 'activeGroupId'>, opts?: EditorFocusOpts): string {
  const id = opts?.groupId;
  return id !== undefined && findGroup(s, id) ? id : s.activeGroupId;
}

/** 显式指定组且是用户意图 → 该组成为活动组。 */
function nextActiveGroupId(s: Pick<EditorState, 'activeGroupId'>, gid: string, opts?: EditorFocusOpts): string {
  return opts?.groupId !== undefined && opts.requestFocus !== false ? gid : s.activeGroupId;
}

export const useEditorStore = create<EditorState>()(withTabMru((set, get, api) => ({
  tabs: [],
  activeTabId: null,
  groups: singleGroup(PRIMARY_EDITOR_GROUP_ID),
  tabMru: EMPTY_TAB_MRU,
  previewTabs: EMPTY_PREVIEW_TABS,
  stickyTabs: EMPTY_STICKY_TABS,
  svgTextTabs: EMPTY_SVG_TEXT_TABS,
  activeGroupId: PRIMARY_EDITOR_GROUP_ID,
  groupMru: [PRIMARY_EDITOR_GROUP_ID],
  mode: 'source',
  editorFocusPulse: 0,
  chromeVersion: 0,
  viewRefs: new Map(),

  openTab: (tab, opts) => {
    // 以预览方式打开会替换组里的预览 tab:先把它未上抛的输入回写进 store —— 回写后变脏即常驻,不被替换
    if (opts?.preview === true) {
      const p = groupPreviewTabIdOf(get(), targetGroupId(get(), opts));
      if (p !== undefined && p !== tab.id) flushEditorWriteBacks([p]);
    }
    set((s) => {
      const pulse = nextFocusPulse(s.editorFocusPulse, opts);
      if (isMultiGroup(s)) {
        const gid = targetGroupId(s, opts);
        const g = findGroup(s, gid)!;
        const exists = findEditorTabIndexById(s.tabs, tab.id) >= 0;
        if (!exists && (s.tabs.length >= PATH_ARRAY_MAX || tab.filePath.length > PATH_STR_MAX)) return s;
        const keepActive = opts?.activate === false;
        const placed = g.tabIds.includes(tab.id)
          ? { group: activateInGroup(g, tab.id, keepActive), replaced: null, previewTabs: previewTabsAfterReopen(s, gid, tab.id, opts?.preview) }
          : placeNewTabInGroup(s, g, tab.id, keepActive, opts);
        const nextG = placed.group;
        const activeGroupId = nextActiveGroupId(s, gid, opts);
        const previewChanged = placed.previewTabs !== s.previewTabs;
        if (exists && nextG === g && activeGroupId === s.activeGroupId) {
          const base = opts?.activate === false && g.activeTabId !== null ? null : { editorFocusPulse: pulse };
          if (!previewChanged) return base ?? s;
          return { ...base, previewTabs: placed.previewTabs, chromeVersion: s.chromeVersion + 1 };
        }
        const groups = replaceGroup(s.groups, nextG);
        const active = groups.find((x) => x.id === activeGroupId)!;
        let tabs = exists ? s.tabs : appendEditorTab(s.tabs, tab);
        // 被替换的预览文档不在别的组 → 关闭(干净,无需确认)
        const r = placed.replaced;
        if (r !== null && !groups.some((x) => x.tabIds.includes(r))) tabs = tabs.filter((t) => t.id !== r);
        return {
          tabs,
          groups,
          activeGroupId,
          activeTabId: active.activeTabId,
          editorFocusPulse: pulse,
          chromeVersion: s.chromeVersion + 1,
          ...(previewChanged ? { previewTabs: placed.previewTabs } : null),
        };
      }
      const keepActive = opts?.activate === false && s.activeTabId !== null;
      const gid = s.groups[0]?.id ?? PRIMARY_EDITOR_GROUP_ID;
      const existingIndex = findEditorTabIndexById(s.tabs, tab.id);
      if (existingIndex >= 0) {
        const previewTabs = previewTabsAfterReopen(s, gid, tab.id, opts?.preview);
        const pin = previewTabs === s.previewTabs ? null : { previewTabs, chromeVersion: s.chromeVersion + 1 };
        if (keepActive) return pin ?? s;
        return { activeTabId: tab.id, editorFocusPulse: pulse, ...pin };
      }
      // 边界(E278,E276/E277 同族 / 运行时状态守持久化契约):file tab 经 snapshotFromStores 序列化成
      // editor.openFilePaths(持久化 PATH_ARRAY_MAX=100000 cap + 单条 PATH_STR_MAX)。插件经 SDK openFile
      // 循环开海量文件 → tabs 超量 → openFilePaths 超上限 → explorer:write 拒整份 → 全 explorer 持久化失败。
      // 总 tab 数 ≥ PATH_ARRAY_MAX 或 filePath 超 PATH_STR_MAX → 拒开(no-op)。
      if (s.tabs.length >= PATH_ARRAY_MAX || tab.filePath.length > PATH_STR_MAX) {
        return s;
      }
      const placed = placeNewTabInGroup(
        s,
        { id: gid, tabIds: idsOf(s.tabs), activeTabId: s.activeTabId },
        tab.id,
        keepActive,
        opts,
      );
      const replacedIndex = placed.replaced === null ? -1 : findEditorTabIndexById(s.tabs, placed.replaced);
      const rest = replacedIndex >= 0 && placed.inPlace !== true ? s.tabs.filter((t) => t.id !== placed.replaced) : s.tabs;
      return {
        tabs:
          replacedIndex >= 0 && placed.inPlace === true
            ? replaceTabAt(s.tabs, replacedIndex, tab)
            : opts?.index === undefined
              ? appendEditorTab(rest, tab)
              : insertAt(rest, tab, clampOutOfSticky(s, gid, opts.index)),
        activeTabId: keepActive ? s.activeTabId : tab.id,
        editorFocusPulse: pulse,
        chromeVersion: s.chromeVersion + 1, // perf P12:新增 tab → chrome 变
        ...(placed.previewTabs === s.previewTabs ? null : { previewTabs: placed.previewTabs }),
      };
    });
  },

  // perf P12:getStateAfter* 在无变化时返回原 tabs 引用,变化时返回新数组;据此
  // 决定是否 bump chromeVersion(增删/改名都改 chrome)。
  closeTab: (id, groupId, opts) => {
    const pre = get();
    const gid = isMultiGroup(pre) ? (groupId ?? pre.activeGroupId) : (pre.groups[0]?.id ?? PRIMARY_EDITOR_GROUP_ID);
    if (opts?.remember !== false) recordClosedEditors(pre, gid, [id]);
    set((s) => {
      if (!isMultiGroup(s)) {
        const mru = groupTabMruOf(s, s.groups[0]?.id ?? PRIMARY_EDITOR_GROUP_ID);
        return applyTabStateChange(s, getStateAfterClosingTab(s.tabs, s.activeTabId, id, mru));
      }
      const g = findGroup(s, groupId ?? s.activeGroupId);
      if (!g || !g.tabIds.includes(id)) return s;
      const openElsewhere = isTabOpenInOtherGroup(s, id, g.id);
      const tabs = openElsewhere ? s.tabs : getStateAfterClosingTab(s.tabs, null, id).tabs;
      const nextG = closeIdInGroup(g, id, groupTabMruOf(s, g.id));
      return commitGroups(s, tabs, replaceGroup(s.groups, nextG), s.activeGroupId);
    });
  },

  setActiveGroup: (groupId) =>
    set((s) => {
      if (!isMultiGroup(s) || s.activeGroupId === groupId) return s;
      const g = findGroup(s, groupId);
      return g ? { activeGroupId: g.id, activeTabId: g.activeTabId } : s;
    }),

  ensureGroup: (groupId) =>
    set((s) => {
      const groups = materializedGroups(s);
      if (groups.some((g) => g.id === groupId) || groups.length >= EDITOR_GROUPS_MAX) return s;
      return commitGroups(s, s.tabs, [...groups, { id: groupId, tabIds: EMPTY_IDS, activeTabId: null }], s.activeGroupId);
    }),

  splitGroup: (sourceGroupId, newGroupId, tabId) => {
    const s = get();
    const groups = materializedGroups(s);
    const idx = groups.findIndex((g) => g.id === sourceGroupId);
    const source = groups[idx];
    const docId = tabId === undefined ? (source?.activeTabId ?? null) : tabId;
    if (
      !source ||
      (docId === null ? tabId !== null : findEditorTabIndexById(s.tabs, docId) < 0) ||
      groups.some((g) => g.id === newGroupId) ||
      groups.length >= EDITOR_GROUPS_MAX
    ) {
      return false;
    }
    const next = [...groups];
    next.splice(idx + 1, 0, { id: newGroupId, tabIds: docId === null ? EMPTY_IDS : [docId], activeTabId: docId });
    // 新组的视图状态取自被拆分的源组(不回退到别的组最近的;VSCode copyEditor → fillActiveEditorViewState)
    if (docId !== null) copyEditorViewStateForSplit(docId, source.id, newGroupId, liveEditorViewOf(docId, source.id));
    set((cur) => ({
      ...commitGroups(cur, cur.tabs, next, newGroupId),
      // 新组继承原组当前的视图(VSCode splitEditor → copyEditor 复制同一种编辑器:svg 源文本拆出来还是源文本)
      ...(docId !== null && isSvgShownAsText(cur, source.id, docId)
        ? { svgTextTabs: withSvgText(cur.svgTextTabs, newGroupId, docId, true) }
        : null),
      editorFocusPulse: cur.editorFocusPulse + 1,
    }));
    return true;
  },

  removeGroup: (groupId, keep) => {
    const pre = get();
    if (!isMultiGroup(pre) || !findGroup(pre, groupId)) return;
    flushEditorWriteBacks(findGroup(pre, groupId)!.tabIds);
    {
      // 组里随之关掉的 tab(不含移到相邻组的)入最近关闭栈
      const s = get();
      const move = groupRemovalMoves(s, findGroup(s, groupId)!, keep);
      recordClosedEditors(s, groupId, findGroup(s, groupId)!.tabIds.filter((id) => !move.includes(id)));
      // 移过去的 tab 的视图状态(含撤销历史)交给目标组(同 moveTab;移过去的都只开在本组,目标组原先没有)
      const target = groupRemovalTarget(s, groupId);
      if (target) for (const id of move) handOverEditorViewState(id, groupId, target.id, liveEditorViewOf(id, groupId));
    }
    set((s) => {
      const idx = s.groups.findIndex((g) => g.id === groupId);
      if (!isMultiGroup(s) || idx < 0) return s;
      const g = s.groups[idx]!;
      const others = s.groups.filter((x) => x.id !== groupId);
      const target = groupRemovalTarget(s, groupId)!;
      const exclusive = g.tabIds.filter((id) => !others.some((o) => o.tabIds.includes(id)));
      const move = groupRemovalMoves(s, g, keep);
      const closed = new Set(exclusive.filter((id) => !move.includes(id)));
      const nextTarget: EditorGroup = {
        id: target.id,
        tabIds: [...target.tabIds, ...move],
        activeTabId: target.activeTabId ?? move[0] ?? null,
      };
      const tabs = closed.size === 0 ? s.tabs : s.tabs.filter((t) => !closed.has(t.id));
      const activeGroupId = s.activeGroupId === groupId ? target.id : s.activeGroupId;
      // 移过去的 svg 带上本组的视图(源文本 / 预览)
      let svgTextTabs = s.svgTextTabs;
      for (const id of move) if (isSvgShownAsText(s, groupId, id)) svgTextTabs = withSvgText(svgTextTabs, target.id, id, true);
      return { ...commitGroups(s, tabs, replaceGroup(others, nextTarget), activeGroupId, others), svgTextTabs };
    });
  },

  restoreGroups: (layout, activeGroupId, groupMru) =>
    set((s) => {
      if (s.tabs.length === 0) return s;
      const open = new Set(idsOf(s.tabs));
      const assigned = new Set<string>();
      const seenGroups = new Set<string>();
      const draft: { id: string; tabIds: string[]; inLayout: number; active: string | null }[] = [];
      for (const l of layout) {
        if (seenGroups.has(l.id) || draft.length >= EDITOR_GROUPS_MAX) continue;
        seenGroups.add(l.id);
        // 同一文档可在多个组;组内去重
        const tabIds = [...new Set(l.tabIds)].filter((id) => open.has(id));
        for (const id of tabIds) assigned.add(id);
        // 活动只在本组布局内的 tab 里算(MRU 缺省 = 布局顺序),下面追加的布局外 tab 不参与
        draft.push({ id: l.id, tabIds, inLayout: tabIds.length, active: restoredActiveTabId(tabIds, l.activeTabId, l.mru) });
      }
      let ai = draft.findIndex((g) => g.id === activeGroupId);
      if (ai < 0) ai = draft.findIndex((g) => g.tabIds.length > 0);
      if (ai < 0) return s;
      for (const t of s.tabs) if (!assigned.has(t.id)) draft[ai]!.tabIds.push(t.id);
      const groups: EditorGroup[] = draft.map((d) => ({
        id: d.id,
        tabIds: d.tabIds,
        activeTabId: d.active ?? d.tabIds.at(-1) ?? null,
      }));
      // 恢复布局里没有文档的组(读盘失败)丢弃;此前为恢复出的面板占位的空组同样不保留(见下 kept)
      // 组内 MRU / 预览 tab 按布局(MRU 缺省 = 默认顺序);规范化(活动居首、剔除不在组里的 / 脏的)由 withTabMru 做
      const tabMru = new Map<string, readonly string[]>();
      const previewTabs = new Map<string, string>();
      const stickyTabs = new Map<string, readonly string[]>();
      for (let i = 0; i < groups.length; i++) {
        const g = groups[i]!;
        if (g.tabIds.length === 0) continue;
        const l = layout.find((x) => x.id === g.id);
        // 默认 MRU 只按布局内的 tab;追加的布局外 tab 排在末尾(同单组:保留的 tab 先于恢复的打开,默认 MRU 里在后)
        const n = draft[i]!.inLayout;
        tabMru.set(g.id, l?.mru ?? [...defaultTabMru(g.tabIds.slice(0, n), g.activeTabId), ...defaultTabMru(g.tabIds.slice(n), null)]);
        if (l?.preview !== undefined) previewTabs.set(g.id, l.preview);
        // 固定的 tab 移到组的最左(按记录顺序);恢复读盘期间用户已固定的 tab 仍固定,排在记录的固定项之后。固定按组(VSCode
        // EditorGroupModel):只算用户在本组的固定;用户固定所在的组恢复后不存在 → 随 tab 落到的组
        const userSticky = [...(s.stickyTabs ?? EMPTY_STICKY_TABS)].flatMap(([gid, ids]) => {
          // 用户的组恢复后还含这个 tab → 固定留在那个组;否则(组不在了 / 作为空组丢弃 / tab 被布局移到别的组:VSCode 编辑器跨组
          // 移动保留固定)只固定一个编辑器 —— 含它的活动组,否则第一个含它的组
          return ids.filter((id) => {
            if (groups.some((x) => x.id === gid && x.tabIds.includes(id))) return gid === g.id;
            return (groups[ai]!.tabIds.includes(id) ? ai : groups.findIndex((x) => x.tabIds.includes(id))) === i;
          });
        });
        const sticky = [...new Set([...(l?.sticky ?? EMPTY_IDS), ...userSticky])].filter((id) => g.tabIds.includes(id));
        if (sticky.length > 0) {
          stickyTabs.set(g.id, sticky);
          groups[i] = { ...g, tabIds: [...sticky, ...g.tabIds.filter((id) => !sticky.includes(id))] };
        }
      }
      const kept = groups.filter((g) => g.tabIds.length > 0);
      // 活动组的文档全读盘失败(被丢弃)→ 落到保存的组 MRU 里还在的最近一个(同单组恢复失败激活 MRU 下一个)
      const base = groupMru === undefined || groupMru.length === 0 ? s : { ...s, groupMru };
      return { ...commitGroups(base, s.tabs, kept, groups[ai]!.id, kept), tabMru, previewTabs, stickyTabs };
    }),

  restoreTabMru: (groupId, mru) =>
    set((s) => {
      const g = materializedGroups(s).find((x) => x.id === groupId);
      if (!g) return s;
      const tabMru = new Map(s.tabMru);
      tabMru.set(groupId, mru ?? defaultTabMru(g.tabIds, g.activeTabId));
      return { tabMru };
    }),

  // 先按 pre-flush 状态算出受影响(将被关闭 / 换 id)的 tab,只回写它们 —— 回写会把正在编辑的大文档
  // 整篇序列化并提前上抛,不相关的删除 / 改名 / 切 root 不应打断输入。回写只改 content / dirty,
  // 不改 id 与路径匹配;回写后变脏的 tab 按既有规则保留。
  removePaths: (paths) => {
    // 已删除的文件 / 目录:其下的最近关闭条目失效(VSCode 文件删除时同样移除)
    dropClosedEditorRecords((p) => paths.some((removed) => isSameOrInsidePath(removed, p)));
    changeTabsWithWriteBack(get, set, (tabs, active, mru) =>
      getStateAfterRemovingPaths(tabs, active, paths, mru),
    );
    emitPathChange({ kind: 'removed', paths });
  },

  markPathsDeleted: (paths) => {
    let marked = false;
    set((s) => {
      const tabs = markOrphanedTabs(s.tabs, (fp) => paths.some((removed) => isSameOrInsidePath(removed, fp)));
      if (tabs === s.tabs) return s;
      marked = true;
      return { tabs, chromeVersion: s.chromeVersion + 1 };
    });
    // 最近关闭条目 / 关闭文件的撤销历史:没有 tab 被标记(文件没开着)也作废(VSCode onDidFilesChange gotDeleted 同样移除)
    dropClosedEditorRecords((p) => paths.some((removed) => isSameOrInsidePath(removed, p)));
    if (marked) emitPathChange({ kind: 'removed', paths });
  },

  // 换 tab id 前按旧 id 回写:卸载回写的闭包仍持旧 id,换完就找不到 tab 而丢弃。
  // 编辑器视图状态(撤销历史 / 光标 / 滚动)随 tab 迁到新 id(BDD: src/__tests__/editor-view-state/)。
  renamePath: (oldPath, newPath) => {
    // 换 id 的 tab:旧 id → 新 id(新路径上原有的 tab 被顶掉,见 getStateAfterRenamingPath,不按下标对齐)
    const pre = get();
    // 被顶掉的 tab(见 getStateAfterRenamingPath;逐组调用时按整份 tab 算,组里没有移入者也能认出它)
    const replaced = tabsReplacedByMove(pre.tabs, oldPath, newPath);
    // 移入者 旧 id → 新 id;被顶掉的移入者(与别的移入者移到同一文件)按被顶掉处理,不在此列
    const renamedIdsOf = (tabs: readonly EditorTab[]): Map<string, string> => {
      const m = new Map<string, string>();
      for (const t of tabs) {
        const np = rewriteMovedPath(t.filePath, oldPath, newPath);
        if (np !== null && np !== t.id && !replaced.has(t.id)) m.set(t.id, np);
      }
      return m;
    };
    const preRenamed = renamedIdsOf(pre.tabs);
    if (replaced.size > 0) {
      // 被顶掉的 tab 在有移入者的组里的视图状态作废(移入者没有也不继承它的光标 / 撤销历史);没有移入者的组里随 id 换过去
      const map = movedTabIdMap(pre, preRenamed, replaced);
      retainEditorViewStates((id, gid) => !replaced.has(id) || (gid !== undefined && map(gid, id) !== null));
      const kept = [...replaced].filter(([from, to]) => from !== to);
      if (kept.length > 0) {
        renameEditorViewStates(kept, (id) => liveEditorViewsOf(id).filter((v) => map(v.groupId, id) !== null));
      }
    }
    if (preRenamed.size > 0) renameEditorViewStates([...preRenamed], liveEditorViewsOf);
    // 最近关闭栈里的旧路径同前缀改写(⇧⌘T 打开新位置)
    rewriteRecentlyClosedEditors((p) => rewriteMovedPath(p, oldPath, newPath));
    // 关闭文件的撤销历史不随移动(旧路径作废;VSCode 同:移走的是另一个 URI)
    dropClosedCodeEditorStates((p) => rewriteMovedPath(p, oldPath, newPath) !== null);
    // 固定 / svg 源文本 / 预览 / 组内最近使用随文件走(VSCode handleMovedFile 按源编辑器的 pinned / sticky 替换):与换 id
    // 同一次提交(否则规范化先把不在组里的旧 id 剔除);被顶掉的 tab 的不转给移入者(见 movedTabIdMap)。
    const withSticky = (fn: (st: EditorState) => EditorState | Partial<EditorState>): void =>
      set((s) => {
        const r = fn(s);
        if (r === s) return s;
        const map = movedTabIdMap(s, renamedIdsOf(s.tabs), replaced);
        const stickyTabs = remapGroupIdLists(s.stickyTabs ?? EMPTY_STICKY_TABS, map);
        const svgTextTabs = remapGroupIdLists(s.svgTextTabs ?? EMPTY_SVG_TEXT_TABS, map);
        const tabMru = remapGroupIdLists(s.tabMru ?? EMPTY_TAB_MRU, map);
        const previewTabs = remapPreviewIds(s.previewTabs ?? EMPTY_PREVIEW_TABS, map);
        return { ...r, stickyTabs, svgTextTabs, tabMru, previewTabs };
      });
    changeTabsWithWriteBack(get, withSticky, (cur, active) =>
      getStateAfterRenamingPath(cur, active, oldPath, newPath, replaced),
    );
    emitPathChange({ kind: 'moved', oldPath, newPath });
  },

  retargetTab: (oldId, newPath, opts) => {
    const pre = get();
    if (oldId === newPath || findEditorTabIndexById(pre.tabs, oldId) < 0) return;
    flushEditorWriteBacks(opts?.keepDirtyTarget === true ? [oldId, newPath] : [oldId]);
    const target = opts?.keepDirtyTarget === true ? get().tabs.find((t) => t.id === newPath) : undefined;
    const keep = target?.dirty === true ? target : undefined;
    // 只换发起组(opts.groupId)且原文件还在别的组打开:别的组留着原 tab
    const gid = opts?.groupId;
    const cur = get();
    const only =
      keep === undefined && gid !== undefined && findGroup(cur, gid)?.tabIds.includes(oldId) === true && isTabOpenInOtherGroup(cur, oldId, gid)
        ? gid
        : undefined;
    // 别的组(不换的组)里开着的目标文件 tab 留下、显示新内容:覆盖作为独立一步进那些组的撤销栈(VSCode doSaveAsTextFile 目标模型已加载
    // → modelService.updateModel:pushStackElement + 整篇替换),同磁盘重载口径 —— 递增 reloadEpoch(挂着的视图随之可撤销地套用),
    // 缓存着的状态就地套用;换掉的组(视图已是新内容、撤销历史是原文件的)不记(reloadUndoSkipGroups)。BDD: src/__tests__/editor-groups/
    const overwritten = keep === undefined ? cur.tabs.find((t) => t.id === newPath) : undefined;
    const skip = materializedGroups(cur)
      .filter((g) => (only !== undefined ? g.id === only : g.tabIds.includes(oldId)))
      .map((g) => g.id);
    const overwritesOthers =
      overwritten !== undefined && materializedGroups(cur).some((g) => !skip.includes(g.id) && g.tabIds.includes(newPath));
    const recordOverwrite = (): void => {
      if (!overwritesOthers) return;
      const epoch = Math.max(overwritten.reloadEpoch ?? 0, cur.tabs.find((t) => t.id === oldId)?.reloadEpoch ?? 0) + 1;
      set((s) => {
        const idx = findEditorTabIndexById(s.tabs, newPath);
        return idx < 0 ? s : { tabs: replaceTabAt(s.tabs, idx, { ...s.tabs[idx]!, reloadEpoch: epoch, reloadUndoSkipGroups: skip }) };
      });
      const next = get().tabs.find((t) => t.id === newPath);
      if (next) reloadCachedEditorStates(get(), newPath, next.content, skip);
    };
    if (only !== undefined) {
      renameEditorViewStates([[oldId, newPath]], (id) => liveEditorViewsOf(id).filter((v) => v.groupId === only), (g) => g === only, true);
      // 发起组:原 tab 换成新 tab(组内已开着的 newPath 并入);别的组已开着的 newPath 留下,显示新内容(VSCode doSaveAsTextFile
      // 目标模型已加载时 updateModel 改其内容,save 只在发起组 replaceEditors)
      const retarget: MovedTabIdMap = (g, id) => (g !== only ? id : id === newPath ? null : id === oldId ? newPath : id);
      set((s) => {
        const src = s.tabs[findEditorTabIndexById(s.tabs, oldId)]!;
        const moved = getStateAfterRetargetingTab(s.tabs, null, oldId, newPath).tabs;
        const at = findEditorTabIndexById(moved, newPath);
        const tabs = [...moved.slice(0, at), src, ...moved.slice(at)];
        const groups = s.groups.map((g): EditorGroup => {
          if (g.id !== only) return g;
          const r = getStateAfterRetargetingTab(groupTabsOf(s, g.id), g.activeTabId, oldId, newPath);
          return { id: g.id, tabIds: idsOf(r.tabs), activeTabId: r.activeTabId };
        });
        return {
          ...commitGroups(s, tabs, groups, s.activeGroupId, s.groups),
          tabMru: remapGroupIdLists(s.tabMru ?? EMPTY_TAB_MRU, retarget),
          stickyTabs: remapGroupIdLists(s.stickyTabs ?? EMPTY_STICKY_TABS, retarget),
          svgTextTabs: remapGroupIdLists(s.svgTextTabs ?? EMPTY_SVG_TEXT_TABS, retarget),
          // 另存为的结果在发起组是常驻的(VSCode replaceEditors pinned: true;同下方整体换的分支)
          previewTabs: remapPreviewIds(s.previewTabs ?? EMPTY_PREVIEW_TABS, (g, id) =>
            g === only && (id === oldId || id === newPath) ? null : retarget(g, id),
          ),
        };
      });
      recordOverwrite();
      return;
    }
    if (keep === undefined) renameEditorViewStates([[oldId, newPath]], liveEditorViewsOf, undefined, true);
    const change = (tabs: EditorTab[], active: string | null): CloseTabResult =>
      getStateAfterRetargetingTab(tabs, active, oldId, newPath, keep);
    set((s) => {
      const base = isMultiGroup(s) ? applyDocChangeToGroups(s, change) : applyTabStateChange(s, change(s.tabs, s.activeTabId));
      // 另存为的结果在原 tab 所在组是常驻的(VSCode replaceEditors pinned: true):这些组里原 tab / 被顶掉的目标的预览记录作废
      //(此前组里目标原是预览 tab 时,记录落到换过来的 tab 上,下次单击别的文件就被替换掉)
      const oldGroups = new Set(materializedGroups(s).filter((g) => g.tabIds.includes(oldId)).map((g) => g.id));
      const previewTabs = remapPreviewIds(s.previewTabs ?? EMPTY_PREVIEW_TABS, (gid, id) =>
        oldGroups.has(gid) && (id === oldId || id === newPath) ? null : id,
      );
      // 组内最近使用顺序里的旧 id 换成新 id(原有的 newPath 条目去掉),关闭活动 tab 后的接替顺序不变。保留目标 tab 时只改图片
      // tab 所在的组(VSCode replaceEditors 只替换源编辑器所在组),目标在其它组的顺序不动。
      const tabMru = new Map<string, readonly string[]>();
      for (const [gid, ids] of s.tabMru ?? EMPTY_TAB_MRU) {
        // 不含原 tab 的组不动(其中已开着的 newPath tab 留下,显示新内容)
        if (!ids.includes(oldId)) tabMru.set(gid, ids);
        else tabMru.set(gid, ids.filter((id) => id !== newPath).map((id) => (id === oldId ? newPath : id)));
      }
      if (keep !== undefined) {
        // 目标 tab 本身留下:只去掉图片 tab 的按源文本显示记录,目标在各组的记录不动(不当作被顶掉)
        const dropOld: MovedTabIdMap = (_gid, id) => (id === oldId ? null : id);
        // 固定:图片 tab 所在组里目标占图片 tab 的位置并继承它的固定状态,目标原位置的固定记录去掉(移出固定区即解除),
        // 固定区仍是前缀;其它组不动(同 VSCode editorGroupView.replaceEditors 在原 index 打开替换者:editorGroupModel.openEditor
        // makeSticky = isSticky(options.index),已打开的编辑器 moveEditor 移出固定区即 sticky--)。
        const imageGroups = new Set(materializedGroups(s).filter((g) => g.tabIds.includes(oldId)).map((g) => g.id));
        const inherit: MovedTabIdMap = (gid, id) => {
          if (!imageGroups.has(gid)) return id === oldId ? null : id;
          return id === oldId ? newPath : id === newPath ? null : id;
        };
        return {
          ...base,
          tabMru,
          previewTabs,
          stickyTabs: remapGroupIdLists(s.stickyTabs ?? EMPTY_STICKY_TABS, inherit),
          svgTextTabs: remapGroupIdLists(s.svgTextTabs ?? EMPTY_SVG_TEXT_TABS, dropOld),
        };
      }
      // 固定 / 按源文本显示:原 tab 所在组里随原 tab 换成新 id(组里原有的 newPath 被顶掉,记录作废);不含原 tab 的组不动(其中
      // 已开着的 newPath tab 留下、只换内容,固定状态照旧 —— 同上 tabMru / previewTabs,VSCode replaceEditors 只作用于发起组)
      const moved: MovedTabIdMap = (gid, id) => {
        if (!oldGroups.has(gid)) return id;
        return id === oldId ? newPath : id === newPath ? null : id;
      };
      return {
        ...base,
        tabMru,
        previewTabs,
        stickyTabs: remapGroupIdLists(s.stickyTabs ?? EMPTY_STICKY_TABS, moved),
        svgTextTabs: remapGroupIdLists(s.svgTextTabs ?? EMPTY_SVG_TEXT_TABS, moved),
      };
    });
    recordOverwrite();
  },

  closeTabsOutsideRoot: (root) => {
    // 切换工作区根:不在新根下的最近关闭条目失效(否则 ⇧⌘T 会打开旧工作区的文件)
    dropClosedEditorRecords((p) => root === null || !isSameOrInsidePath(root, p));
    changeTabsWithWriteBack(get, set, (tabs, active, mru) =>
      getStateAfterClosingTabsOutsideRoot(tabs, active, root, mru),
    );
  },

  reloadFromDisk: (tabId, content, realPath, opts) => {
    const discard = opts?.discardChanges === true;
    // 只回写被重载的 tab:未上抛输入先进 store → tab 变脏 → 下面按 dirty 跳过,不被磁盘覆盖。
    // 别的 tab 被外部改动不打断正在输入的 tab(回写会整篇序列化)。还原时同样先回写:编辑器卸载回写
    // 发现 store 内容已不是它的基线 → 不再把被丢弃的输入写回。
    flushEditorWriteBacks([tabId]);
    let reloaded = false;
    set((s) => {
      const idx = findEditorTabIndexById(s.tabs, tabId);
      if (idx < 0) return s;
      const cur = s.tabs[idx]!;
      // dirty:保留用户改动,不覆盖(还原除外)
      if (cur.dirty && !discard) return s;
      // 还原 / 重新打开 = 放弃未保存的修改,「通过编码保存」待写的编码一并放弃(VSCode revert 后不再脏)
      const linked0 = discard ? withoutPendingEncoding(withRealPath(cur, realPath)) : withRealPath(cur, realPath);
      const linked = opts?.resetContentKind === true ? withoutContentKind(linked0) : linked0;
      const base =
        opts?.encoding === undefined
          ? linked
          : withEncoding(linked, opts.encoding, opts.pinEncoding ?? linked.encodingPinned === true);
      // 内容没变(stat 触发但实际未改 / 已删除的文件以原内容重新出现,如 git checkout 切回):不重挂载视图;
      // 仅同步 realPath、清除已删除标记
      if (!cur.dirty && cur.originalContent === content) {
        if (!cur.orphaned) return base === cur ? s : replaceTabBumpingChrome(s, idx, base);
        const { orphaned: _back, ...kept } = base;
        return replaceTabBumpingChrome(s, idx, kept);
      }
      // 基线已不是自己写盘的内容 → 保存记录失效;读到了磁盘内容 → 文件存在,清除已删除标记
      // 换成磁盘内容 = 编辑器里没能写出的改动也一并丢弃
      // 行尾属性按新内容 / 缺省 LF(VSCode updateModel 按新内容建缓冲、pushEOL 它的行尾)
      const { savedGen: _staleSave, orphaned: _exists, unsavedEdits: _dropped, reloadUndoSkipGroups: _skip, ...rest } = withoutEol(base);
      const next = withHeldSource(s.mode, cur, withMilkdownUnsafe(
        {
          ...rest,
          content,
          originalContent: content,
          dirty: false,
          // 外部内容已变 → 递增 epoch,让 Milkdown 视图按 key remount 拿新内容
          reloadEpoch: (cur.reloadEpoch ?? 0) + 1,
          milkdownTooLarge: computeMilkdownTooLarge(cur.filePath, content),
          // 确认过「仍然切换」后外部写入了新的不安全原因(如合并冲突、frontmatter)→ 作废确认,退回源码
          ...(cur.unsafeEditAccepted && gainsUnsafeReason(cur, content) ? { unsafeEditAccepted: false } : null),
        },
        false,
      ), false); // perf P4
      reloaded = true;
      // perf P14:外部 reload 改 content,chrome(id/filePath/dirty)不变,但 milkdownUnsafe 翻转会改 effectiveMode。
      return replaceTabBumpingChrome(s, idx, next);
    });
    // 挂着的视图随 reloadEpoch 自己套用;后台 tab 缓存着的状态在这里就地套用(不等重挂时重建、丢掉撤销历史)
    if (reloaded) reloadCachedEditorStates(get(), tabId, content);
  },

  setEncoding: (tabId, encoding) =>
    set((s) => {
      const idx = findEditorTabIndexById(s.tabs, tabId);
      if (idx < 0) return s;
      const cur = s.tabs[idx]!;
      const next = withEncoding(withoutPendingEncoding(cur), encoding, true);
      return next === cur ? s : replaceTabBumpingChrome(s, idx, next);
    }),

  setPendingEncoding: (tabId, encoding) =>
    set((s) => {
      const idx = findEditorTabIndexById(s.tabs, tabId);
      if (idx < 0) return s;
      const cur = s.tabs[idx]!;
      if (cur.pendingEncoding === encoding && cur.dirty) return s;
      return replaceTabBumpingChrome(s, idx, withDirtyGen(cur, { ...cur, pendingEncoding: encoding, dirty: true }));
    }),

  dropPendingEncoding: (tabId) =>
    set((s) => {
      const idx = findEditorTabIndexById(s.tabs, tabId);
      if (idx < 0) return s;
      const cur = s.tabs[idx]!;
      if (cur.pendingEncoding === undefined) return s;
      const rest = withoutPendingEncoding(cur);
      return replaceTabBumpingChrome(s, idx, { ...rest, dirty: isTabDirty(rest) });
    }),

  setLineEnding: (tabId, eol) =>
    set((s) => {
      const idx = findEditorTabIndexById(s.tabs, tabId);
      if (idx < 0) return s;
      const cur = s.tabs[idx]!;
      if ((cur.eol ?? 'LF') === eol) return s;
      const withEol = { ...cur, eol };
      return replaceTabBumpingChrome(s, idx, withDirtyGen(cur, { ...withEol, dirty: isTabDirty(withEol) }));
    }),

  setOrphaned: (tabId, orphaned) =>
    set((s) => {
      const idx = findEditorTabIndexById(s.tabs, tabId);
      if (idx < 0) return s;
      const cur = s.tabs[idx]!;
      if (!!cur.orphaned === orphaned || (orphaned && !cur.dirty)) return s;
      const { orphaned: _prev, ...rest } = cur;
      return replaceTabBumpingChrome(s, idx, orphaned ? { ...rest, orphaned: true } : rest);
    }),

  switchTab: (id, opts) => {
    if (opts?.requestFocus !== false) beginUserActivation();
    if (opts?.preview === true && isMultiGroup(get())) {
      const p = groupPreviewTabIdOf(get(), targetGroupId(get(), opts));
      if (p !== undefined && p !== id) flushEditorWriteBacks([p]); // 同 openTab
    }
    set((s) => {
      const pulse = nextFocusPulse(s.editorFocusPulse, opts);
      // tab 已不在(读盘期间被关掉,如拖入多个文件后切到第一个)→ 不切(同多组;此前单组写入已关闭的 id,没有活动 tab)
      if (findEditorTabIndexById(s.tabs, id) < 0) return { editorFocusPulse: pulse };
      if (!isMultiGroup(s)) {
        const previewTabs = previewTabsAfterReopen(s, s.groups[0]?.id ?? PRIMARY_EDITOR_GROUP_ID, id, opts?.preview);
        if (previewTabs === s.previewTabs) return { activeTabId: id, editorFocusPulse: pulse };
        return { activeTabId: id, editorFocusPulse: pulse, previewTabs, chromeVersion: s.chromeVersion + 1 };
      }
      // 多组:在目标组(缺省活动组)激活;文档在别的组打开而不在本组 → 本组也打开它(VSCode 在活动组打开;以预览方式时同 openTab)
      const gid = targetGroupId(s, opts);
      const g = findGroup(s, gid)!;
      const placed = g.tabIds.includes(id)
        ? { group: activateInGroup(g, id, false), replaced: null, previewTabs: previewTabsAfterReopen(s, gid, id, opts?.preview) }
        : placeNewTabInGroup(s, g, id, false, opts);
      const nextG = placed.group;
      const activeGroupId = nextActiveGroupId(s, gid, opts);
      const groups = nextG === g ? s.groups : replaceGroup(s.groups, nextG);
      const r = placed.replaced;
      const tabs = r !== null && !groups.some((x) => x.tabIds.includes(r)) ? s.tabs.filter((t) => t.id !== r) : s.tabs;
      const chromeChanged = nextG.tabIds !== g.tabIds || placed.previewTabs !== s.previewTabs;
      return {
        groups,
        activeGroupId,
        activeTabId: groups.find((x) => x.id === activeGroupId)!.activeTabId,
        editorFocusPulse: pulse,
        ...(tabs === s.tabs ? null : { tabs }),
        ...(placed.previewTabs === s.previewTabs ? null : { previewTabs: placed.previewTabs }),
        ...(chromeChanged ? { chromeVersion: s.chromeVersion + 1 } : null),
      };
    });
  },

  updateContent: (id, content) =>
    set((s) => {
      const idx = findEditorTabIndexById(s.tabs, id);
      if (idx < 0) return s;
      const cur = s.tabs[idx]!;
      if (cur.content === content) return s;
      // 换行被删光:记下删光前的行尾(文档行尾是属性,之后的换行仍按它;VSCode 删掉全部换行模型 EOL 不变)
      const eol = !hasLineBreak(content) && hasLineBreak(cur.content) ? lineEndingOf(cur.content) : cur.eol;
      const edited = eol === cur.eol ? { ...cur, content } : { ...cur, content, eol };
      const next = withDirtyGen(
        cur,
        withHeldSource(s.mode, cur, withMilkdownUnsafe({ ...edited, dirty: isTabDirty(edited) }, true), true),
      );
      // perf P12/P14:持续在已脏 tab 输入(dirty 恒 true、unsafe 不变)不 bump → header selector O(1) 跳过。
      return replaceTabBumpingChrome(s, idx, next);
    }),

  setUnsavedEdits: (id, on) =>
    set((s) => {
      const idx = findEditorTabIndexById(s.tabs, id);
      if (idx < 0) return s;
      const cur = s.tabs[idx]!;
      if ((cur.unsavedEdits === true) === on) return s;
      const { unsavedEdits: _prev, ...rest } = cur;
      const edited: EditorTab = { ...rest, ...(on ? { unsavedEdits: true } : {}) };
      const next = withDirtyGen(cur, { ...edited, dirty: isTabDirty(edited) });
      return replaceTabBumpingChrome(s, idx, next);
    }),

  markSaved: (id, savedContent, savedGen) => {
    set((s) => {
      const idx = findEditorTabIndexById(s.tabs, id);
      if (idx < 0) return s;
      const cur = s.tabs[idx]!;
      // 已写盘内容 = savedContent(省略则退化为当前内容)。dirty 反映"当前内容是否
      // 仍与磁盘一致":写盘 await 期间并发键入会让 cur.content 领先 savedContent,
      // 此时必须保留 dirty,否则那段增量既没落盘又不再触发 autosave → 静默丢失。
      const onDisk = savedContent ?? cur.content;
      // 编辑器里还有没能写进内容的改动(unsavedEdits):写了盘也仍脏
      const dirty = cur.content !== onDisk || cur.unsavedEdits === true;
      if (
        cur.originalContent === onDisk &&
        cur.dirty === dirty &&
        cur.savedGen === savedGen &&
        cur.savedEol === cur.eol &&
        !cur.orphaned
      ) {
        return s;
      }
      // 写盘成功 = 文件已(重新)存在 → 清除已删除标记;保存时的行尾记为基线(见 isTabDirty)
      const { savedGen: _prevSave, orphaned: _recreated, savedEol: _prevEol, ...rest } = cur;
      const next = withDirtyGen(cur, {
        ...rest,
        originalContent: onDisk,
        dirty,
        ...(savedGen === undefined ? {} : { savedGen }),
        ...(cur.eol === undefined ? {} : { savedEol: cur.eol }),
      });
      // 保存期间继续输入 → 仍脏但换了新变脏代际,也须 bump —— 关窗脏确认的上报 effect 只订阅 chromeVersion,
      // 不 bump 则新代际不上报,main 仍按旧代际放行退出,丢失这段输入(终审 P1;dirtyGen 已在 tabChromeChanged)。
      return replaceTabBumpingChrome(s, idx, next);
    });
    get().keepTab(id); // 保存即常驻(各组;BDD: src/__tests__/editor-preview-tab/)
  },

  keepTab: (id, groupId) =>
    set((s) => {
      const prev = s.previewTabs ?? EMPTY_PREVIEW_TABS;
      let next: Map<string, string> | null = null;
      for (const [gid, pid] of prev) {
        if (pid !== id || (groupId !== undefined && gid !== groupId)) continue;
        next ??= new Map(prev);
        next.delete(gid);
      }
      return next === null ? s : { previewTabs: next, chromeVersion: s.chromeVersion + 1 };
    }),

  restorePreviewTab: (groupId, tabId) =>
    set((s) => {
      if (tabId === undefined || groupPreviewTabIdOf(s, groupId) !== undefined) return s;
      const g = materializedGroups(s).find((x) => x.id === groupId);
      if (!g?.tabIds.includes(tabId) || s.tabs.some((t) => t.id === tabId && t.dirty)) return s;
      if (isTabSticky(s, groupId, tabId)) return s;
      return { previewTabs: withPreviewEntry(s.previewTabs ?? EMPTY_PREVIEW_TABS, groupId, tabId), chromeVersion: s.chromeVersion + 1 };
    }),

  restoreGroupMru: (ids) =>
    set((s) => {
      if (ids === undefined || ids.length === 0) return s;
      // 规范化(活动组居首、剔除不存在的组)由 withTabMru 做
      return { groupMru: [s.activeGroupId, ...ids] };
    }),

  restoreStickyTabs: (groupId, ids) =>
    set((s) => {
      if (ids === undefined || ids.length === 0) return s;
      const g = materializedGroups(s).find((x) => x.id === groupId);
      if (!g) return s;
      // 恢复读盘期间用户已固定的 tab 仍固定(排在记录的固定项之后;同活动 / 预览 tab:恢复不覆盖读盘期间用户已有的状态)
      const userSticky = groupStickyTabsOf(s, g.id);
      const restored = [...new Set(ids)].filter((id) => g.tabIds.includes(id));
      if (restored.length === 0) return s;
      const sticky = [...restored, ...userSticky.filter((id) => !restored.includes(id))];
      const order = [...sticky, ...g.tabIds.filter((id) => !sticky.includes(id))];
      return {
        ...withGroupOrder(s, g, order),
        stickyTabs: withStickyEntry(s.stickyTabs ?? EMPTY_STICKY_TABS, g.id, sticky),
        previewTabs: sticky.includes(groupPreviewTabIdOf(s, g.id) ?? '') ? withPreviewEntry(s.previewTabs ?? EMPTY_PREVIEW_TABS, g.id, null) : s.previewTabs,
        chromeVersion: s.chromeVersion + 1,
      };
    }),

  restoreTabOrder: (groupId, ids) =>
    set((s) => {
      const g = materializedGroups(s).find((x) => x.id === groupId);
      if (!g) return s;
      // 已固定的 tab 仍在最左(固定区不被打乱;记录里的固定顺序随后由 restoreStickyTabs 恢复)
      const sticky = groupStickyTabsOf(s, g.id);
      const listed = [...new Set(ids)].filter((id) => g.tabIds.includes(id) && !sticky.includes(id));
      const order = [...sticky, ...g.tabIds.filter((id) => !listed.includes(id) && !sticky.includes(id)), ...listed];
      if (order.every((id, i) => id === g.tabIds[i])) return s;
      return { ...withGroupOrder(s, g, order), chromeVersion: s.chromeVersion + 1 };
    }),

  pinEditor: (id, groupId) =>
    set((s) => {
      const g = materializedGroups(s).find((x) => x.id === (groupId ?? s.activeGroupId));
      const sticky = g ? groupStickyTabsOf(s, g.id) : EMPTY_IDS;
      if (!g || !g.tabIds.includes(id) || sticky.includes(id)) return s;
      // 移到固定区末尾;预览 tab 同时转常驻(VSCode doStick 先 pin)
      return {
        ...withGroupOrder(s, g, moveIdTo(g.tabIds, id, sticky.length)),
        stickyTabs: withStickyEntry(s.stickyTabs ?? EMPTY_STICKY_TABS, g.id, [...sticky, id]),
        previewTabs: groupPreviewTabIdOf(s, g.id) === id ? withPreviewEntry(s.previewTabs ?? EMPTY_PREVIEW_TABS, g.id, null) : s.previewTabs,
        chromeVersion: s.chromeVersion + 1,
      };
    }),

  unpinEditor: (id, groupId) =>
    set((s) => {
      const g = materializedGroups(s).find((x) => x.id === (groupId ?? s.activeGroupId));
      const sticky = g ? groupStickyTabsOf(s, g.id) : EMPTY_IDS;
      if (!g || !sticky.includes(id)) return s;
      const rest = sticky.filter((x) => x !== id);
      // 移到第一个非固定位置(VSCode doUnstick)
      return {
        ...withGroupOrder(s, g, moveIdTo(g.tabIds, id, rest.length)),
        stickyTabs: withStickyEntry(s.stickyTabs ?? EMPTY_STICKY_TABS, g.id, rest),
        chromeVersion: s.chromeVersion + 1,
      };
    }),

  moveTab: (tabId, fromGroupId, toGroupId, index) => {
    let moved = false;
    {
      // 跨组移到还没有它的组:源组的视图状态(光标 / 选区 / 滚动 / 折叠 / 撤销历史)交给目标组(VSCode 移动编辑器带视图状态)
      const groups = materializedGroups(get());
      const src = groups.find((g) => g.id === fromGroupId);
      const dst = groups.find((g) => g.id === toGroupId);
      if (fromGroupId !== toGroupId && src?.tabIds.includes(tabId) && dst && !dst.tabIds.includes(tabId)) {
        handOverEditorViewState(tabId, fromGroupId, toGroupId, liveEditorViewOf(tabId, fromGroupId));
      }
    }
    set((s) => {
      const groups = materializedGroups(s);
      const src = groups.find((g) => g.id === fromGroupId);
      if (!src || !src.tabIds.includes(tabId)) return s;
      const srcSticky = groupStickyTabsOf(s, src.id);
      const wasSticky = srcSticky.includes(tabId);
      if (fromGroupId === toGroupId) {
        // 组内移动(VSCode EditorGroupModel.moveEditor):越过固定区边界随之固定 / 取消固定;位置变了预览 tab 即转常驻
        // (VSCode doMoveEditorInsideGroup 移动后 pin)
        const from = src.tabIds.indexOf(tabId);
        const to = Math.min(Math.max(0, index ?? from), src.tabIds.length - 1);
        if (to === from) return s;
        const order = moveIdTo(src.tabIds, tabId, to);
        const n = srcSticky.length;
        const count = wasSticky ? (to <= n - 1 ? n : n - 1) : to <= n - 1 ? n + 1 : n;
        moved = true;
        return {
          ...withGroupOrder(s, src, order),
          stickyTabs: withStickyEntry(s.stickyTabs ?? EMPTY_STICKY_TABS, src.id, order.slice(0, count)),
          ...(groupPreviewTabIdOf(s, src.id) === tabId ? { previewTabs: withPreviewEntry(s.previewTabs ?? EMPTY_PREVIEW_TABS, src.id, null) } : null),
          chromeVersion: s.chromeVersion + 1,
        };
      }
      const dst = groups.find((g) => g.id === toGroupId);
      if (!dst) return s;
      const dstSticky = groupStickyTabsOf(s, dst.id);
      let dstIds: readonly string[];
      let nextDstSticky = dstSticky;
      if (dst.tabIds.includes(tabId)) {
        // 目标组已有该文件:用目标组的那个(VSCode openEditor 已有编辑器分支),源是固定的 → 它也固定
        dstIds = dst.tabIds;
        if (wasSticky && !dstSticky.includes(tabId)) {
          dstIds = moveIdTo(dst.tabIds, tabId, dstSticky.length);
          nextDstSticky = [...dstSticky, tabId];
        }
      } else if (wasSticky) {
        dstIds = moveIdTo([...dst.tabIds, tabId], tabId, dstSticky.length);
        nextDstSticky = [...dstSticky, tabId];
      } else {
        dstIds = moveIdTo([...dst.tabIds, tabId], tabId, clampOutOfSticky(s, dst.id, index) ?? dst.tabIds.length);
      }
      const nextSrc = closeIdInGroup(src, tabId, groupTabMruOf(s, src.id));
      const nextDst: EditorGroup = { id: dst.id, tabIds: dstIds, activeTabId: tabId };
      const nextGroups = groups.map((g) => (g.id === src.id ? nextSrc : g.id === dst.id ? nextDst : g));
      let stickyTabs = withStickyEntry(s.stickyTabs ?? EMPTY_STICKY_TABS, src.id, srcSticky.filter((x) => x !== tabId));
      stickyTabs = withStickyEntry(stickyTabs, dst.id, nextDstSticky);
      // 移动的编辑器在目标组常驻(VSCode 跨组移动以 pinned 打开)
      let previewTabs = s.previewTabs ?? EMPTY_PREVIEW_TABS;
      if (previewTabs.get(src.id) === tabId) previewTabs = withPreviewEntry(previewTabs, src.id, null);
      if (previewTabs.get(dst.id) === tabId) previewTabs = withPreviewEntry(previewTabs, dst.id, null);
      // svg 的视图随 tab 移过去;目标组已有该文件 → 用目标组的那个(同上)
      const svgTextTabs =
        !dst.tabIds.includes(tabId) && isSvgShownAsText(s, src.id, tabId) ? withSvgText(s.svgTextTabs, dst.id, tabId, true) : s.svgTextTabs;
      moved = true;
      return {
        ...commitGroups(s, s.tabs, nextGroups, dst.id, groups),
        stickyTabs,
        previewTabs,
        svgTextTabs,
        editorFocusPulse: s.editorFocusPulse + 1,
      };
    });
    return moved;
  },

  setMode: (mode) => {
    if (get().mode === mode) return;
    // 新模式视图按 store 内容挂载:先回写。mode 是全局的,所有已挂载编辑器都随之重挂载 → 全量。
    flushEditorWriteBacks();
    set({ mode });
  },

  confirmMilkdownUnsafe: (id) => {
    set((s) => confirmedMilkdownUnsafe(s, (t) => t.id === id));
    const tabs = get().tabs;
    return isTabMilkdownUnsafe(tabs[findEditorTabIndexById(tabs, id)] ?? null);
  },

  acceptUnsafeEdit: (id) =>
    set((s) => {
      const idx = findEditorTabIndexById(s.tabs, id);
      if (idx < 0) return s;
      const cur = s.tabs[idx]!;
      if (cur.unsafeEditAccepted && cur.unsafeSourceLock === undefined) return s;
      const { unsafeSourceLock: _unlocked, ...rest } = cur;
      // effectiveMode 变 → bump 让 EditorHeader action 区更新(同 milkdownUnsafe 翻转)
      return replaceTabBumpingChrome(s, idx, { ...rest, unsafeEditAccepted: true });
    }),

  unlockUnsafeSource: (id) =>
    set((s) => {
      const idx = findEditorTabIndexById(s.tabs, id);
      if (idx < 0 || s.tabs[idx]!.unsafeSourceLock === undefined) return s;
      const { unsafeSourceLock: _unlocked, ...rest } = s.tabs[idx]!;
      return replaceTabBumpingChrome(s, idx, rest);
    }),

  acceptLargeMilkdown: (id) =>
    set((s) => {
      const idx = findEditorTabIndexById(s.tabs, id);
      if (idx < 0 || s.tabs[idx]!.milkdownLargeAccepted) return s;
      return replaceTabBumpingChrome(s, idx, { ...s.tabs[idx]!, milkdownLargeAccepted: true });
    }),

  setSvgAsText: (id, asText, groupId) =>
    set((s) => {
      if (!groupTabsOf(s, groupId).some((t) => t.id === id)) return s;
      const svgTextTabs = withSvgText(s.svgTextTabs, groupId, id, asText);
      return svgTextTabs === s.svgTextTabs ? s : { svgTextTabs, chromeVersion: s.chromeVersion + 1 };
    }),

  noteImageChanged: (id) =>
    set((s) => {
      const idx = findEditorTabIndexById(s.tabs, id);
      if (idx < 0) return s;
      const tabs = s.tabs.slice();
      tabs[idx] = { ...tabs[idx]!, imageEpoch: (tabs[idx]!.imageEpoch ?? 0) + 1 };
      return { tabs };
    }),

  registerView: (tabId, view, groupId = PRIMARY_EDITOR_GROUP_ID) => {
    const stack = liveViews.get(tabId) ?? [];
    if (!stack.some((l) => l.view === view)) liveViews.set(tabId, [...stack, { view, groupId }]);
    set((s) => {
      if (s.viewRefs.get(tabId) === view) return s;
      const viewRefs = new Map(s.viewRefs);
      viewRefs.set(tabId, view);
      return { viewRefs };
    });
  },

  unregisterView: (tabId, expectedView) => {
    const rest = (liveViews.get(tabId) ?? []).filter((l) => l.view !== expectedView);
    if (rest.length > 0) liveViews.set(tabId, rest);
    else liveViews.delete(tabId);
    set((s) => {
      if (s.viewRefs.get(tabId) !== expectedView) return s;
      const viewRefs = new Map(s.viewRefs);
      // 同一文档在另一编辑器组还有视图 → 改指向它(最近登记的),不让仍挂着的视图从登记里消失
      const fallback = rest[rest.length - 1]?.view;
      if (fallback) viewRefs.set(tabId, fallback);
      else viewRefs.delete(tabId);
      return { viewRefs };
    });
  },

  waitForViewRef: (tabId, timeoutMs) => {
    const existing = get().viewRefs.get(tabId);
    if (existing) return Promise.resolve(existing);

    return new Promise((resolve) => {
      let settled = false;
      let unsubscribe: (() => void) | null = null;
      const finish = (view: EditorView | null) => {
        if (settled) return;
        settled = true;
        if (unsubscribe) unsubscribe();
        clearTimeout(timeout);
        resolve(view);
      };
      const timeout = setTimeout(() => {
        finish(get().viewRefs.get(tabId) ?? null);
      }, timeoutMs);

      unsubscribe = api.subscribe((state) => {
        const view = state.viewRefs.get(tabId);
        if (view) finish(view);
      });

      const finalView = get().viewRefs.get(tabId);
      if (finalView) finish(finalView);
    });
  },
})));

// 待确认的 milkdownUnsafe:只有所选是编辑模式时结论才影响显示(引擎 / 提示);其余模式切编辑时由 confirmMilkdownUnsafe 当场确认。
// tab / 模式变化后防抖,再等到空闲时按 tab 的**当前**内容解析并写回(同一次 set 里读内容、写结论,旧文本的结论不会落到新文本上)。
// 较大且落到源码的文档不解析(用不到;接受后 tabs 变化再排)。
function confirmedMilkdownUnsafe(
  s: Pick<EditorState, 'tabs' | 'chromeVersion' | 'mode'>,
  pick: (t: EditorTab) => boolean,
): Pick<EditorState, 'tabs' | 'chromeVersion' | 'mode'> {
  let next = s;
  s.tabs.forEach((t, idx) => {
    if (!t.milkdownUnsafePending || !pick(t)) return;
    const { milkdownUnsafePending: _p, ...rest } = t;
    const confirmed = withHeldSource(s.mode, t, { ...rest, milkdownUnsafe: computeMilkdownUnsafe(t.filePath, t.content) }, false);
    next = { ...next, ...replaceTabBumpingChrome(next, idx, confirmed) };
  });
  return next;
}
const needsIdleConfirm = (t: EditorTab): boolean => t.milkdownUnsafePending === true && !isLargeForced(t);
let milkdownUnsafeConfirmTimer: ReturnType<typeof setTimeout> | null = null;
function confirmPendingWhenIdle(): void {
  milkdownUnsafeConfirmTimer = null;
  const run = (): void => {
    if (useEditorStore.getState().mode === 'edit') useEditorStore.setState((s) => confirmedMilkdownUnsafe(s, needsIdleConfirm));
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 2_000 });
  else run();
}
useEditorStore.subscribe((s, prev) => {
  if ((s.tabs === prev.tabs && s.mode === prev.mode) || s.mode !== 'edit' || !s.tabs.some(needsIdleConfirm)) return;
  if (milkdownUnsafeConfirmTimer !== null) clearTimeout(milkdownUnsafeConfirmTimer);
  milkdownUnsafeConfirmTimer = setTimeout(confirmPendingWhenIdle, MILKDOWN_UNSAFE_CONFIRM_DELAY_MS);
});

// tab 关闭 / 移除(close / 删除路径 / 切 root;按组:在某组关掉即丢该组的)后丢弃其编辑器视图状态。tab 增删改名必 bump chromeVersion,
// 只在它变化时比对(正文输入不触发)。BDD: src/__tests__/editor-view-state/
// 编辑器组关闭(含拆分组收拢回单组)后丢弃该组的视图状态;只丢「此前在、现在不在」的组 —— 会话恢复时为尚未建出的组
// 回填的状态不受影响。BDD: src/__tests__/editor-view-state-groups/
useEditorStore.subscribe((s, prev) => {
  if (s.groups !== prev.groups) {
    const now = new Set(s.groups.map((g) => g.id));
    const gone = prev.groups.filter((g) => !now.has(g.id)).map((g) => g.id);
    if (gone.length > 0) {
      dropEditorViewStatesOfGroups((id) => gone.includes(id));
      forgetRecentlyClosedGroups((id) => gone.includes(id));
    }
  }
  if (s.chromeVersion === prev.chromeVersion) return;
  const open = new Set<string>();
  for (const t of s.tabs) open.add(t.id);
  // 按组记的条目:该组已不开这个 tab(在本组关掉,文件仍开在别的组)即丢 —— 否则之后把它从别的组移回本组 / 在本组重新打开,
  // 取到的是关闭前的旧锚点 / 滚动 / 光标。组不在当前组里(会话恢复时为尚未建出的组回填的)与「任意组」条目照文件是否还开着
  const groupTabs = new Map<string, ReadonlySet<string>>();
  for (const g of materializedGroups(s)) groupTabs.set(g.id, new Set(g.tabIds));
  retainEditorViewStates((id, gid) => (gid === undefined ? undefined : groupTabs.get(gid))?.has(id) ?? open.has(id));
});

// 性能 P4:milkdownUnsafe 派生值的单一计算口径。content / filePath 任一变更时调一次,
// 结果缓存进 tab.milkdownUnsafe。isMilkdownUnsafe 跑未锚定 wiki-link 正则(O(file)),
// 故只在 markdown 文件上算(非 markdown 短路为 false,不扫描)。
function computeMilkdownUnsafe(filePath: string, content: string): boolean {
  return isMarkdownPath(filePath) && isMilkdownUnsafe(content);
}

/** 输入时不超过这么长(UTF-16 code unit)的文档当场做 GFM 全文解析(普通文档几毫秒,嵌套大纲约 20ms),更长的延后到停止输入后(见 withMilkdownUnsafe)。 */
export const MILKDOWN_UNSAFE_SYNC_CHARS = 5_000;
/**
 * 打开 / 外部重读 / 改名时当场做 GFM 全文解析的长度上限(约 2KB/ms,2 万字符几十毫秒),更长的同样标待确认、空闲时解析
 *(第八十一轮审计:不规整大表格打开时同步解析卡界面)。
 */
export const MILKDOWN_UNSAFE_OPEN_SYNC_CHARS = 20_000;
/** 停止输入多久之后(再等到空闲)确认待定的 milkdownUnsafe。 */
export const MILKDOWN_UNSAFE_CONFIRM_DELAY_MS = 300;

/** 较大的 Markdown 且未手动选过编辑 / 预览:编辑 / 预览都落到源码,milkdownUnsafe 只在切模式的确认时用到。 */
function isLargeForced(t: EditorTab): boolean {
  return t.milkdownTooLarge === true && !t.milkdownLargeAccepted;
}

/**
 * 按 next 的 filePath / content 写 milkdownUnsafe(去掉旧的待确认标记)。快判能下结论 → 结论;只差候选表格的 GFM 全文解析
 *(长文档数百毫秒)时:较大且落到源码的文档、输入中(typing)超过 MILKDOWN_UNSAFE_SYNC_CHARS 的文档、打开 / 重读 / 改名时超过
 * MILKDOWN_UNSAFE_OPEN_SYNC_CHARS 的文档延后 —— 沿用上一版结论(没有则按不安全)并标 milkdownUnsafePending,停止输入后在
 * 空闲时解析(见下方订阅);其余当场解析。
 */
function withMilkdownUnsafe(next: EditorTab, typing: boolean): EditorTab {
  const { milkdownUnsafePending: _stale, milkdownConflict: _conflict, ...withoutVerdict } = next;
  const md = isMarkdownPath(next.filePath);
  // 合并冲突(也是快判的一部分):单独缓存,getEffectiveMode 据此不让「仍然切换」豁免
  const conflict = md && hasMergeConflict(next.content);
  const rest: EditorTab = { ...withoutVerdict, milkdownConflict: conflict };
  const quick = md ? (conflict || quickMilkdownUnsafe(next.content)) : false;
  if (quick !== null) return { ...rest, milkdownUnsafe: quick };
  if (!isLargeForced(next) && next.content.length <= (typing ? MILKDOWN_UNSAFE_SYNC_CHARS : MILKDOWN_UNSAFE_OPEN_SYNC_CHARS)) {
    return { ...rest, milkdownUnsafe: hasIrregularGfmTable(next.content) };
  }
  return { ...rest, milkdownUnsafe: next.milkdownUnsafe ?? true, milkdownUnsafePending: true };
}

/**
 * 较大 Markdown 的阈值(UTF-16 code unit):超过即默认以源码模式显示。依据:Milkdown 解析 + 建视图是同步长任务,耗时约与长度
 * 成正比(实测 240 KB ≈ 3.5 s 冻结、编辑模式逐键 80–140 ms),10 万字符约 1.5 s 内;常见文档远小于此。
 * BDD: src/__tests__/markdown-large-file/
 */
export const MILKDOWN_LARGE_DOC_CHARS = 100_000;

function computeMilkdownTooLarge(filePath: string, content: string): boolean {
  return content.length > MILKDOWN_LARGE_DOC_CHARS && isMarkdownPath(filePath);
}

/** tab 是否「较大的 Markdown」(读派生缓存;缺省 = 旧构造 / 测试直接构造,现场按长度算,O(1))。 */
export function isTabMilkdownTooLarge(tab: EditorTab | null): boolean {
  if (!tab) return false;
  return tab.milkdownTooLarge ?? computeMilkdownTooLarge(tab.filePath, tab.content);
}

// 性能 P4/P5:tab 是否 milkdown-unsafe 的**单一读取口径**(当前内容的权威结论)。优先读派生缓存;缺省(旧构造 / 未迁移路径)
// 或待确认(milkdownUnsafePending,缓存是上一版内容的)→ 现场计算(全文解析按文本记忆,同一文本只解析一次)。
export function isTabMilkdownUnsafe(tab: EditorTab | null): boolean {
  if (!tab) return false;
  if (tab.milkdownUnsafe !== undefined && !tab.milkdownUnsafePending) return tab.milkdownUnsafe;
  return computeMilkdownUnsafe(tab.filePath, tab.content);
}

// 较大的 Markdown:编辑 / 预览都落到 Source,除非用户对该 tab 手动选过(acceptLargeMilkdown)。窗口级 mode 不改。
// unsafe markdown 只挡**会写回**的 Milkdown Edit:Preview 只读、不产生 serializer
// 回写,照常放行;Edit 须用户对该 tab 确认过(acceptUnsafeEdit)才放行,否则落到 Source。
export function getEffectiveMode(tab: EditorTab | null): EditorMode {
  const requestedMode = useEditorStore.getState().mode;
  if (requestedMode !== 'source' && isTabMilkdownTooLarge(tab) && !tab?.milkdownLargeAccepted) return 'source';
  if (requestedMode !== 'edit' || !tab) return requestedMode;
  return unsafeHoldsSource(tab) ? 'source' : 'edit';
}

/** tab 内容是否含合并冲突(读派生缓存;缺省现场算)。 */
export function isTabMergeConflict(tab: EditorTab | null): boolean {
  if (!tab) return false;
  return tab.milkdownConflict ?? (isMarkdownPath(tab.filePath) && hasMergeConflict(tab.content));
}

/** 正文以 U+FEFF 开头的 Markdown:同合并冲突,不受「仍然切换」豁免(编辑模式里改一处就写坏文档,见 milkdown-roundtrip-safety)。 */
export function isTabLeadingBomMarkdown(tab: EditorTab | null): boolean {
  return tab !== null && isMarkdownPath(tab.filePath) && tab.content.charCodeAt(0) === 0xfeff;
}

/**
 * 所选为编辑模式时,该 tab 是否因内容不安全(或已被锁定)留在源码。peekOnly:待确认的「安全」结论不当场解析,只查解析记忆
 *(显示时 getEffectiveMode 已为显示的文本解析过;没解析过 = 没显示过,按不留在源码算)—— 输入路径每键调用,不能整篇解析。
 */
function unsafeHoldsSource(tab: EditorTab, peekOnly = false): boolean {
  // 合并冲突不受「仍然切换」豁免:冲突标记必须原样保留(Milkdown 会把它们改写成标题 / 引用)
  if (isTabMergeConflict(tab) || isTabLeadingBomMarkdown(tab)) return true;
  // 用户已在被迫进入的源码里操作:本会话内留在源码,直到主动选编辑
  if (tab.unsafeSourceLock !== undefined) return true;
  if (tab.unsafeEditAccepted) return false;
  // 待确认时上一版是不安全的:先留在源码模式(不改写文件,确认后再放行);上一版安全的不能沿用 —— 进 / 留在编辑模式前当场确认
  if (tab.milkdownUnsafePending && tab.milkdownUnsafe) return true;
  if (peekOnly && tab.milkdownUnsafePending) return peekIrregularGfmTable(tab.content) === true;
  return isTabMilkdownUnsafe(tab);
}

/** 所选为编辑模式、tab 因内容不安全(不是因为较大)正留在源码。 */
function isUnsafeHeldInSource(mode: EditorMode, tab: EditorTab): boolean {
  return mode === 'edit' && isMarkdownPath(tab.filePath) && !isLargeForced(tab) && unsafeHoldsSource(tab, true);
}

/** 该 tab 的源码编辑器有焦点(任一编辑器组)。 */
function sourceViewHasFocus(tabId: string): boolean {
  return liveEditorViewsOf(tabId).some((v) => v.view.hasFocus);
}

/**
 * prev → next 的内容 / 结论变化时,prev 正因不安全留在源码且用户已在其中操作 —— 本次是用户改动(edited:输入、接受冲突),或
 * 结论变化(打开后的延后确认 / 外部重读)时源码编辑器有焦点 —— 则锁定源码(unsafeSourceLock),不让内容变安全时自动换引擎。
 * 打开后尚未操作、焦点也不在编辑器里时照常放行(换引擎无损)。
 */
function withHeldSource(mode: EditorMode, prev: EditorTab, next: EditorTab, edited: boolean): EditorTab {
  if (next.unsafeSourceLock !== undefined || !isUnsafeHeldInSource(mode, prev)) return next;
  if (!edited && !sourceViewHasFocus(prev.id)) return next;
  return { ...next, unsafeSourceLock: isTabMergeConflict(prev) ? 'conflict' : 'unsafe' };
}

/** 外部重读的新内容出现了旧内容没有的不安全原因(线性快判)。 */
function gainsUnsafeReason(prev: EditorTab, content: string): boolean {
  if (!isMarkdownPath(prev.filePath)) return false;
  const before = milkdownUnsafeReasons(prev.content);
  for (const r of milkdownUnsafeReasons(content)) if (!before.has(r)) return true;
  return false;
}

/**
 * 该路径 / tab 当前用 Milkdown 引擎渲染(Markdown 且实际模式不是 source)。编辑面板、引擎预热与插件 SDK 跳行
 * 判定共用 —— 此前各写一份「isMarkdownPath && getEffectiveMode !== 'source'」并靠「同口径」注释维持一致。
 */
export function usesMilkdownEngine(filePath: string, tab: EditorTab | null): boolean {
  return isMarkdownPath(filePath) && getEffectiveMode(tab) !== 'source';
}

/** Markdown tab 正以只读预览显示(不是文本编辑器:改写文本的命令 / 状态栏项不作用于它)。 */
export function showsMarkdownPreview(tab: EditorTab): boolean {
  return isMarkdownPath(tab.filePath) && getEffectiveMode(tab) === 'preview';
}
