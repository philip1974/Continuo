// 后退 / 前进(VSCode workbench.action.navigateBack / navigateForward)。每个渲染进程一份导航栈 = 每个主窗一份,
// popout 子窗与其主窗共用(VSCode 辅助窗口与主窗共用一个 HistoryService)。只在内存,不跨重启。
// 记录(见 navigation-stack):
// - 换编辑器:editor.store 的活动编辑器(活动组 + 其活动 tab)变了,且是用户动作 —— 打开 / 切换(editorFocusPulse 递增)、
//   换活动组、原活动 tab 被关掉 / 改名;会话恢复的程序化打开(requestFocus:false)不记;
// - 光标:活动编辑器的 CodeMirror 选区变化(codemirror-navigation-history)→ notifyEditorSelection;当前这条还没有光标、
//   且这次是用户动作(点击 / 方向键 / 打字)时先按移动前的光标补上 —— 那是用户在该视图里实际停留过的位置。程序化定位
//  (搜索结果 / 终端链接 / 后退到未打开的文件等「打开到第 N 行」:视图刚挂载即 scrollToLine)不补,目标直接替换只记文件的
//   当前这条(VSCode:打开到某行只记一条,后退一次即回到来处)。
// - 跳转前位置:Markdown 锚点链接、带行号打开(co-app openFileInEditor:搜索结果 / ⌘P file:N 等)等程序化跳转先 recordNavigationOrigin(Markdown 编辑 / 预览按源码行记,BDD: src/__tests__/markdown-anchor-links/)。
// 执行:打开 / 激活该条的文件(原组不在 → 触发窗口的编辑器组),有光标则 scrollToLine 居中并聚焦(Markdown 编辑 / 预览经
// markdown-reveal-registry 按源码行定位);执行期间的通知不记录。
// 文件删除 / 移动(onEditorPathChange)、已关闭的文件被外部删除(工作区文件监听,pruneDeletedNavigationEntries)、关掉的无标题文件、
// 切换工作区根 → 剔除 / 改写条目。
// 本模块在启动路径上(editor-commands):不静态引入编辑引擎(scrollToLine 动态 import)。
// BDD: src/__tests__/editor-navigation-history/

import { isUntitledPath } from '../../../electron/shared/untitled';
import { lowerIfNeeded } from '../../../electron/shared/lower-if-needed';
import type { EditorSelection, Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import {
  editorGroupIdsOf,
  groupActiveTabIdOf,
  groupTabsOf,
  liveEditorViewOf,
  onEditorPathChange,
  useEditorStore,
  usesMilkdownEngine,
} from '@/stores/editor.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { isSameOrInsidePath, pathEquals, splitPathSegments, stripRootPrefix } from '@/lib/path-cross';
import { getDockApi } from '@/shell/dock/dock-api-ref';
import { activateDockPanel } from '@/shell/dock/wrap-panel-close';
import { openFileOrNotify } from '@/notifications/notify-open-failed';
import { basenamePreserveTrailing } from '@/panels/Explorer/path-utils';
import type { TextEncodingId } from '../../../electron/shared/text-encoding';
import { commandEditorGroupId, isEditorGroupCoveredByEditorArea } from './editor-groups-actions';
import { editorGroupForOpen } from './editor-open-group';
import { captureEditorFocusIntent, type EditorFocusIntent } from './editor-focus-registry';
import { openFileByPath } from './editor-file-actions';
import { editorFileDeps } from './editor-file-deps';
import { findEditorFileTabByPath } from './editor-tab-lookup';
import { holdsImageFingerprint } from './editor-image';
import {
  EditorNavigationStack,
  type NavigationLocation,
  type NavigationSelection,
  type NavigationSelectionSource,
} from './navigation-stack';
import { markdownViewLine, revealInMarkdown } from './markdown-reveal-registry';
import { clampGotoLine, textGotoLineDoc, validateDocumentPosition } from '@/plugins/quick-open/goto-line';

/** 命令 id(VSCode 同)。默认键按平台见 navigationCommandHotkeys。 */
export const NAVIGATE_BACK_COMMAND_ID = 'workbench.action.navigateBack';
export const NAVIGATE_FORWARD_COMMAND_ID = 'workbench.action.navigateForward';

/**
 * 默认键(VSCode):mac ⌃- / ⌃⇧-;Windows Alt+← / Alt+→(Linux 在 VSCode 是 Ctrl+Alt+- / Ctrl+Shift+-,
 * Continuo 的平台模型不区分 Windows 与 Linux,按 Windows 取)。
 */
export function navigationCommandHotkeys(isMac: boolean): { readonly back: string; readonly forward: string } {
  return isMac ? { back: 'ctrl+-', forward: 'ctrl+shift+-' } : { back: 'alt+left', forward: 'alt+right' };
}

/** 等待目标编辑器视图挂载的上限(超时只激活不定位光标)。 */
const VIEW_WAIT_MS = 2000;

let stack = new EditorNavigationStack();
/** 正在执行后退 / 前进(可重叠:连按时前一次的读盘还没完成)。 */
let navigating = 0;
/** withoutNavigationRecording 嵌套计数。 */
let suppressed = 0;
/** replacingNavigationEntry 嵌套计数。 */
let replacing = 0;
/** recordingOnlyFinalEditor 嵌套计数。 */
let quiet = 0;
/**
 * 关闭时用户选定了编码(encodingPinned:通过编码重新打开 / 保存、打开非 UTF-8 时在选择器里选的)的文件 → 该编码。后退 / 前进回到已关闭的
 * 文件时按它读(VSCode 导航记录持有的 EditorInput 带 preferredEncoding;否则 GBK / Latin-1 等文件自动识别打不开)。只记栈里有条目的路径。
 */
let closedEncodings = new Map<string, TextEncodingId>();

/** 导航栈(只读;规范与调试用)。 */
export function navigationStack(): EditorNavigationStack {
  return stack;
}

/** 清空后退 / 前进栈(「清除编辑器历史记录」,VSCode HistoryService.clear → clearEditorNavigationStacks);执行中的导航照常完成。 */
export function clearNavigationHistory(): void {
  stack = new EditorNavigationStack();
  closedEncodings = new Map();
}

/** 清空(规范用)。 */
export function resetNavigationHistory(): void {
  stack = new EditorNavigationStack();
  closedEncodings = new Map();
  navigating = 0;
  suppressed = 0;
  replacing = 0;
  quiet = 0;
}

/** CodeMirror 选区 → 导航光标(head 的行列;比较用选区起止中较小的行)。位置越界(文档已变短)收进范围。 */
export function navigationSelectionOf(doc: Text, selection: EditorSelection): NavigationSelection {
  const { anchor, head } = selection.main;
  const h = doc.lineAt(Math.min(head, doc.length));
  const a = doc.lineAt(Math.min(anchor, doc.length));
  return { line: h.number, column: Math.min(head, doc.length) - h.from + 1, startLine: Math.min(a.number, h.number) };
}

/** fn 期间的选区变化不记录(转到行的实时预览 / 取消恢复)。 */
export function withoutNavigationRecording<T>(fn: () => T): T {
  suppressed++;
  try {
    return fn();
  } finally {
    suppressed--;
  }
}

/**
 * fn 期间换到的编辑器不新记,而是替换当前这条(⌃Tab 按住修饰键连按:途经的编辑器不留记录,VSCode 在选择器里浏览不打开编辑器)。
 */
export function replacingNavigationEntry<T>(fn: () => T): T {
  replacing++;
  try {
    return fn();
  } finally {
    replacing--;
  }
}

/**
 * fn 期间活动编辑器的变化都不动历史,结束后只按最终的活动编辑器记一次(合并编辑器组:逐个移过去的 tab 都会临时激活;
 * 途经的用 replacingNavigationEntry 逐条替换时,与栈里前一条是同一编辑器的会合并、接着把那条无关的记录覆盖掉)。
 */
export function recordingOnlyFinalEditor<T>(fn: () => T): T {
  quiet++;
  try {
    return fn();
  } finally {
    quiet--;
    if (quiet === 0) {
      const s = useEditorStore.getState();
      const tabId = s.activeTabId;
      if (tabId !== null) {
        const view = liveEditorViewOf(tabId, s.activeGroupId);
        const loc: NavigationLocation = {
          groupId: s.activeGroupId,
          path: tabId,
          selection: view ? navigationSelectionOf(view.state.doc, view.state.selection) : undefined,
        };
        // 当前条所在的组已经没了(活动组被并走)→ 替换这一条,不在它后面另记(否则后退第一下落到已关闭的组)
        const current = stack.currentLocation;
        // (只在是同一文件同一行时替换:同一文件两个组里光标不同的,旧位置留着 —— 已关闭组的条目本来就留着,在当前组重开)
        const sameSpot =
          current !== null &&
          current.path === loc.path &&
          (current.selection === undefined || loc.selection === undefined || current.selection.line === loc.selection.line);
        if (current !== null && sameSpot && !s.groups.some((g) => g.id === current.groupId)) stack.replaceCurrent(loc);
        else stack.notify(loc, false);
      }
    }
  }
}

function isActiveEditor(groupId: string, tabId: string): boolean {
  const s = useEditorStore.getState();
  return s.activeGroupId === groupId && groupActiveTabIdOf(s, groupId) === tabId;
}

/**
 * 编辑器组 groupId 里 tab 的光标变成 selection(before = 变化前的光标,当前这条还没有光标时据此补上)。
 * programmatic = 不是用户动作引起的选区变化(CodeMirror 事务无 userEvent,如 scrollToLine):不补 before(它只是视图刚挂载
 * 时的初始光标,用户没有停留过),目标直接替换只记文件的当前这条。
 * source = 跳转 / 导航来源(转到行、`@` 符号、带位置打开;见 navigationSelectionSource):相距 < 10 行也新记一条。
 * 不是活动编辑器 / 正在被 withoutNavigationRecording 抑制 → 忽略。
 */
export function notifyEditorSelection(
  groupId: string,
  tabId: string,
  selection: NavigationSelection,
  before?: NavigationSelection,
  programmatic = false,
  source?: NavigationSelectionSource,
): void {
  if (suppressed > 0 || !isActiveEditor(groupId, tabId)) return;
  const cur = stack.currentLocation;
  if (before && !programmatic && (!cur || cur.groupId !== groupId || cur.path !== tabId || !cur.selection)) {
    stack.notify({ groupId, path: tabId, selection: before }, navigating > 0);
  }
  stack.notify({ groupId, path: tabId, selection }, navigating > 0, source);
}

/** 源码行 → 导航光标(Markdown 编辑 / 预览按源码行记,列取行首)。 */
export function navigationSelectionAtLine(line: number): NavigationSelection {
  return { line, column: 1, startLine: line };
}

/**
 * 跳转前先记下活动编辑器当前所在的位置(⌘点击 Markdown 锚点链接等程序化跳转;转到行的 Enter 同理):CodeMirror 取光标,
 * Markdown 编辑 / 预览取所在源码行(编辑:光标行;预览:顶部可见行)。随后的跳转目标相距 ≥ 10 行即新记一条,后退回到这里。
 */
export function recordNavigationOrigin(): void {
  const s = useEditorStore.getState();
  const groupId = s.activeGroupId;
  const tabId = groupActiveTabIdOf(s, groupId);
  if (tabId === null) return;
  const tab = groupTabsOf(s, groupId).find((t) => t.id === tabId);
  let selection: NavigationSelection | undefined;
  if (tab && usesMilkdownEngine(tab.filePath, tab)) {
    const line = markdownViewLine(tabId, groupId);
    if (line !== null) selection = navigationSelectionAtLine(line);
  } else {
    const view = liveEditorViewOf(tabId, groupId);
    if (view) selection = navigationSelectionOf(view.state.doc, view.state.selection);
  }
  if (selection) notifyEditorSelection(groupId, tabId, selection);
}

type StoreState = ReturnType<typeof useEditorStore.getState>;

/** 关掉的 tab:选定了编码且栈里有它 → 记下编码;没选定 → 清掉旧记录(之后按自动识别打开过)。栈里已没有的路径一并丢弃。 */
function recordClosedEncodings(tabs: StoreState['tabs'], prevTabs: StoreState['tabs']): void {
  let changed = false;
  for (const tab of prevTabs) {
    const pinned = tab.encodingPinned === true;
    if (!pinned && !closedEncodings.has(tab.id)) continue;
    if (tabs.some((t) => t.id === tab.id)) continue;
    if (pinned) closedEncodings.set(tab.id, tab.encoding ?? 'utf8');
    else closedEncodings.delete(tab.id);
    changed = true;
  }
  if (changed) pruneClosedEncodings();
}

/**
 * 关掉的无标题文件(已释放,没有可回的内容)→ 剔除其条目、相邻重复合并(VSCode 编辑器 onWillDispose → remove)。否则后退白按一次,
 * 编号复用时还会跳到同名的新无标题文件。另存为在换 id 前已把条目改指新路径(retargetNavigationHistory),这里不再命中。
 */
function removeClosedUntitled(tabs: StoreState['tabs'], prevTabs: StoreState['tabs']): void {
  const closed = new Set<string>();
  for (const tab of prevTabs) if (isUntitledPath(tab.id) && !tabs.some((t) => t.id === tab.id)) closed.add(tab.id);
  if (closed.size > 0) stack.remove((p) => closed.has(p));
}

function pruneClosedEncodings(): void {
  if (closedEncodings.size === 0) return;
  const kept = new Set(stack.entries.map((e) => e.path));
  for (const path of closedEncodings.keys()) if (!kept.has(path)) closedEncodings.delete(path);
}

/**
 * 离开的编辑器(换走 / 关掉;此刻视图仍登记着):当前这条只记了文件 → 按视图此刻的光标补上。VSCode 换编辑器即记下新编辑器的选区
 *(视图状态已恢复);这里 ⌘P 等切回后台 tab 时视图在活动 tab 变化之后才挂载、按缓存恢复光标不产生选区变化,不补则之后关掉再后退
 * 只能落在第 1 行。Markdown 编辑 / 预览只记文件(同换编辑器时)。
 */
function fillDepartingSelection(prev: StoreState, groupId: string, tabId: string): void {
  const tab = groupTabsOf(prev, groupId).find((t) => t.id === tabId);
  if (!tab || usesMilkdownEngine(tab.filePath, tab)) return;
  const view = liveEditorViewOf(tabId, groupId);
  if (view) stack.fillCurrentSelection({ groupId, path: tabId, selection: navigationSelectionOf(view.state.doc, view.state.selection) });
}

/** 活动编辑器变了且是用户动作(见文件头)→ 记一条(带该视图当前光标,未挂载 → 只记文件)。 */
function onEditorStoreChange(s: StoreState, prev: StoreState): void {
  if (s.groups !== prev.groups) {
    const ids = new Set(s.groups.map((g) => g.id));
    const gone = new Set(prev.groups.map((g) => g.id).filter((id) => !ids.has(id)));
    if (gone.size > 0) stack.removeGroups(gone);
  }
  if (s.tabs !== prev.tabs) {
    recordClosedEncodings(s.tabs, prev.tabs);
    removeClosedUntitled(s.tabs, prev.tabs);
  }
  if (quiet > 0) return;
  if (s.activeGroupId === prev.activeGroupId && s.activeTabId === prev.activeTabId) return;
  const tabId = s.activeTabId;
  if (tabId === null) return;
  const prevGone =
    prev.activeTabId !== null && !groupTabsOf(s, s.activeGroupId).some((t) => t.id === prev.activeTabId);
  if (s.editorFocusPulse === prev.editorFocusPulse && s.activeGroupId === prev.activeGroupId && !prevGone) return;
  if (navigating === 0 && prev.activeTabId !== null) fillDepartingSelection(prev, prev.activeGroupId, prev.activeTabId);
  const view = liveEditorViewOf(tabId, s.activeGroupId);
  const loc: NavigationLocation = {
    groupId: s.activeGroupId,
    path: tabId,
    selection: view ? navigationSelectionOf(view.state.doc, view.state.selection) : undefined,
  };
  if (replacing > 0 && navigating === 0) stack.replaceCurrent(loc);
  else stack.notify(loc, navigating > 0);
}

/** 订阅活动编辑器、路径变更与工作区根;返回取消订阅(EditorPlugin 卸载时)。 */
export function installNavigationHistory(): () => void {
  const offStore = useEditorStore.subscribe(onEditorStoreChange);
  const offPath = onEditorPathChange((change) => {
    if (change.kind === 'moved') {
      stack.move(change.oldPath, change.newPath);
      const moved = [...closedEncodings].filter(([p]) => isSameOrInsidePath(change.oldPath, p));
      for (const [p] of moved) closedEncodings.delete(p);
      for (const [p, enc] of moved) closedEncodings.set(change.newPath + p.slice(change.oldPath.length), enc);
    } else stack.remove((p) => change.paths.some((removed) => isSameOrInsidePath(removed, p)));
    pruneClosedEncodings();
  });
  const offRoot = useWorkspaceStore.subscribe((s, prev) => {
    if (s.root === prev.root) return;
    const root = s.root;
    stack.remove((p) => root === null || !isSameOrInsidePath(root, p));
    pruneClosedEncodings();
  });
  return () => {
    offStore();
    offPath();
    offRoot();
  };
}

/**
 * 文件监听上报的文件名匹配键:大小写 + Unicode NFC 折叠(宁多查不漏查;外部文件同步 useExternalFileSync 的匹配与这里的剔除同一口径)。
 */
export function foldFileName(name: string): string {
  return lowerIfNeeded(name.normalize('NFC'));
}

/** 文件监听报告变化后确认删除的复查间隔(同 useExternalFileSync EXTERNAL_DELETE_CONFIRM_MS:原子保存先删后建的中间态不算删除)。 */
const DELETE_CONFIRM_MS = 500;

/**
 * 工作区文件监听(fs:dir-changed,由外部文件同步 useExternalFileSync 转来)报告目录 dir 里名为 files 的项变了(缺省 = 不知道哪些;
 * changeOnly = 只改了内容):栈里的条目是变化项本身或在其下(删除目录时只报目录名)→ stat 确认不存在、复查仍不存在 → 剔除并合并相邻
 * 重复(VSCode onDidFilesChange gotDeleted → remove)。否则已关闭的文件被外部删除后,后退落到它时「打开失败」、停在原处。
 * 打开着的文件被删除另由外部同步走 markPathsDeleted(onEditorPathChange)。statNotFound:true = 不存在,false = 存在,null = 无法确认。
 */
export function pruneDeletedNavigationEntries(
  dir: string,
  files: readonly string[] | undefined,
  changeOnly: boolean,
  statNotFound: (path: string) => Promise<boolean | null>,
): void {
  if (changeOnly) return;
  const names = files === undefined ? null : new Set(files.map(foldFileName));
  const candidates = new Set<string>();
  for (const { path } of stack.entries) {
    if (isUntitledPath(path) || !isSameOrInsidePath(dir, path) || pathEquals(dir, path)) continue;
    // 首段按平台分隔符切(macOS / Linux 上 `x\y` 是一个目录名,与 main 广播的名字同口径)
    if (names === null || names.has(foldFileName(splitPathSegments(stripRootPrefix(dir, path), path)[0]!))) candidates.add(path);
  }
  for (const path of candidates) {
    void (async () => {
      if ((await statNotFound(path)) !== true) return;
      await new Promise((resolve) => setTimeout(resolve, DELETE_CONFIRM_MS));
      if ((await statNotFound(path)) !== true) return;
      stack.remove((p) => p === path);
      pruneClosedEncodings();
    })();
  }
}

/**
 * 无标题文件另存为把 tab 从 oldPath 换到 newPath(BDD: src/__tests__/editor-save-as/):历史里指向它的条目改指新路径(无标题文件
 * 没有磁盘文件可回;已有文件另存为不改写,见 save-as)。在 store 换 id 之前调用,随后的活动编辑器变化与当前这条合并。
 */
export function retargetNavigationHistory(oldPath: string, newPath: string): void {
  stack.move(oldPath, newPath);
}

/** tab 在组 groupId 里的 CodeMirror 视图挂载(或超时 → undefined)。 */
function waitForGroupView(tabId: string, groupId: string): Promise<EditorView | undefined> {
  const now = liveEditorViewOf(tabId, groupId);
  if (now) return Promise.resolve(now);
  return new Promise((resolve) => {
    const finish = (view: EditorView | undefined): void => {
      clearTimeout(timer);
      unsubscribe();
      resolve(view);
    };
    const unsubscribe = useEditorStore.subscribe(() => {
      const view = liveEditorViewOf(tabId, groupId);
      if (view) finish(view);
    });
    const timer = setTimeout(() => finish(undefined), VIEW_WAIT_MS);
  });
}

/** 打开 / 激活该条的文件并恢复光标。fallbackGroup = 原组已不在时用的组(触发窗口的编辑器组)。 */
async function openLocation(
  loc: NavigationLocation,
  fallbackGroup: string | undefined,
  focusIntent: EditorFocusIntent,
): Promise<void> {
  const s = useEditorStore.getState();
  // 原组已不在且触发窗口没有编辑器组 → 同打开文件(editorGroupForOpen):活动编辑器组在别的窗口时不落进去,主窗新建一个
  const groupId = editorGroupIdsOf(s).includes(loc.groupId)
    ? loc.groupId
    : (fallbackGroup ?? editorGroupForOpen() ?? useEditorStore.getState().activeGroupId);
  // 编辑器组面板不是所在窗口 dock 的活动面板(同组里终端在前)→ 先显示它
  const panel = getDockApi()?.getPanel(groupId);
  if (panel) activateDockPanel(panel);
  const existing = findEditorFileTabByPath(s.tabs, loc.path);
  let openedPath = loc.path;
  if (existing) {
    s.switchTab(existing.id, { groupId });
  } else if (isUntitledPath(loc.path)) {
    return; // 已关闭的无标题文件没有可重新打开的内容(不按「路径」读盘报错)
  } else {
    s.setActiveGroup(groupId);
    // 显式指定组:openFileByPath 不再按触发窗口改投(原组可以在别的窗口,VSCode 后退 / 前进回到原组)。关闭时选定过编码 → 按它读。
    // 失败处理同资源管理器打开:不是 UTF-8 → 编码选择器,选定后按该编码打开并恢复该条的位置(仍算执行中:不新记条目、不截前进部分);
    // 其它失败「打开失败 <文件名>：<原因>」。BDD: src/__tests__/editor-navigation-history/
    const encoding = closedEncodings.get(loc.path);
    let opened = null as string | null;
    const ok = await openFileOrNotify(
      async () => {
        const r = await openFileByPath(loc.path, editorFileDeps, encoding === undefined ? { groupId } : { groupId, encoding });
        if (r.ok) opened = r.path;
        return r;
      },
      basenamePreserveTrailing(loc.path),
      undefined,
      async (picked) => {
        navigating++;
        try {
          const r = await openFileByPath(loc.path, editorFileDeps, { groupId, encoding: picked });
          if (r.ok) await revealLocation(loc, groupId, r.path, focusIntent);
          return r;
        } finally {
          navigating--;
        }
      },
    );
    if (!ok || opened === null) return;
    openedPath = opened;
  }
  await revealLocation(loc, groupId, openedPath, focusIntent);
}

/** 打开后:恢复该条的光标并按焦点意图聚焦。读盘期间用户已切到别处 → 不动。 */
async function revealLocation(
  loc: NavigationLocation,
  groupId: string,
  openedPath: string,
  focusIntent: EditorFocusIntent,
): Promise<void> {
  const after = useEditorStore.getState();
  const tab = findEditorFileTabByPath(after.tabs, openedPath);
  // 读盘期间用户已切到别处(openFileByPath 只在后台加入)→ 不抢焦点 / 光标
  if (!tab || groupActiveTabIdOf(after, groupId) !== tab.id) return;
  const sel = loc.selection;
  // 记下的位置可能已超出文档(文件之后被外部改短):夹到末行 / 行尾(VSCode setSelection 由模型校正;同转到行 / ⌘P「文件:行」),
  // 此前超出时原地不动,后退看起来没反应
  if (sel && usesMilkdownEngine(tab.filePath, tab)) {
    // Markdown 编辑 / 预览:按源码行定位(锚点链接跳转记下的位置)
    await revealInMarkdown(tab.id, { line: clampGotoLine({ line: sel.line }, textGotoLineDoc(tab.content)).line }, groupId);
  } else if (sel && !holdsImageFingerprint(tab)) {
    const view = await waitForGroupView(tab.id, groupId);
    if (view?.dom.isConnected) {
      const { scrollToLine } = await import('./scrollToLine');
      // 行超出文档 → 文档末尾(VSCode TextModel._validatePosition),不沿用原列
      const at = validateDocumentPosition({ line: sel.line, column: sel.column }, view.state.doc);
      if (view.dom.isConnected) scrollToLine(view, at.line, at.column, undefined, { focus: false });
    }
  }
  focusIntent.focus(tab.id, groupId);
}

/**
 * 冲突比较差异 tab 等编辑器区面板挡住了触发窗口的编辑器组 → 该组的活动 tab(后退的第一步:露出它)。VSCode 里差异编辑器是活动编辑器、
 * 在导航栈顶,后退回到冲突文件;这里差异 tab 不记入栈(前进回不到它),栈不动。焦点在同组终端里(终端在差异 tab 前)也算挡住
 *(isEditorGroupCoveredByEditorArea)。
 */
function coveredEditorLocation(groupId: string | undefined): NavigationLocation | undefined {
  if (groupId === undefined || !isEditorGroupCoveredByEditorArea(groupId)) return undefined;
  const path = groupActiveTabIdOf(useEditorStore.getState(), groupId);
  return path === null ? undefined : { groupId, path };
}

async function navigate(delta: 1 | -1): Promise<void> {
  // 触发窗口与焦点意图(含来源:插件执行 → 不激活窗口,见 withoutWindowActivation)在第一个 await 前读出(之后不再是热键分发 /
  // 插件执行的同步上下文)
  const fallbackGroup = commandEditorGroupId();
  const focusIntent = captureEditorFocusIntent();
  const loc = (delta < 0 ? coveredEditorLocation(fallbackGroup) : undefined) ?? (delta < 0 ? stack.back() : stack.forward());
  if (!loc) return;
  navigating++;
  try {
    await openLocation(loc, fallbackGroup, focusIntent);
  } finally {
    navigating--;
  }
}

/** workbench.action.navigateBack。 */
export function navigateBack(): Promise<void> {
  return navigate(-1);
}

/** workbench.action.navigateForward。 */
export function navigateForward(): Promise<void> {
  return navigate(1);
}
