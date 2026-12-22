import type { ChangeDesc, Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { canSetBreakpointsIn, type DebugBreakpoint } from '../../../../electron/shared/debug-view-channels';
import { isUserBreakpointOf, useDebugStore, type DebugSessionShadow } from '@/stores/debug.store';
import { liveEditorViewsOf, useEditorStore, type EditorTab } from '@/stores/editor.store';
import { isMarkdownPath } from '../editor-path-utils';
import type { setDebugDecorations } from './debug-decorations';
import { findEditorFileTabById, tabMatchesDiskPath } from '../editor-tab-lookup';

// perf E5:本模块随 EditorPanel 静态加载,不得静态 import ./debug-decorations(运行时依赖
// @codemirror/view + state,~245KB),否则 Welcome / 未开代码 tab 也要付这笔下载解析。
// 装饰实现由 debug-decorations 模块求值时经 provideDebugDecorationsApplier 注册:view 只由已静态
// import 它的 CodeEditor 注册,所以有 view 时实现必已就绪,同步语义不变。兜底:有 view 而实现未就绪时
// 动态 import,加载完成后补做一次同步。
type ApplyDebugDecorations = typeof setDebugDecorations;
let applyDebugDecorations: ApplyDebugDecorations | null = null;
let applierLoad: Promise<unknown> | null = null;
/** 磁盘重载 prev → next 时断点行的去向(实现同在 debug-decorations,随 CodeEditor 加载;未加载 = 没有代码编辑器,不映射)。 */
type ReloadLineMapper = (prev: string, next: string) => (line: number) => number;
let reloadLineMapper: ReloadLineMapper | null = null;

export function provideDebugDecorationsApplier(apply: ApplyDebugDecorations, mapReload: ReloadLineMapper): void {
  applyDebugDecorations = apply;
  reloadLineMapper = mapReload;
}

/**
 * VSCode 断点装饰的位置(breakpointEditorContribution.createBreakpointDecorations):该行首个非空白字符(空白行 → 行首),
 * TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges —— 恰在它前面的插入把它推后;所在内容被删 → 落在删除处。
 * 落在替换段里的(粘贴盖住选中的几行):距段首不超过「删除与插入长度的较小者」的保持原偏移,其余落到插入末尾
 *(VSCode intervalTree nodeAcceptEdit 的 commonLength;此前一律落到末尾,段内断点挤成一个)。按此把 startDoc 的第 line 行
 * 映射到 changes 之后的行号(行号不在 startDoc 范围内的原样返回)。
 */
export function mapBreakpointLine(startDoc: Text, changes: ChangeDesc, doc: Text, line: number): number {
  if (!Number.isInteger(line) || line < 1 || line > startDoc.lines) return line;
  const { from, text } = startDoc.line(line);
  const indent = /^[ \t]*/.exec(text)![0].length;
  const anchor = indent === text.length ? from : from + indent;
  let mapped: number | null = null;
  changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    if (mapped === null && anchor >= fromA && anchor < fromA + Math.min(toA - fromA, toB - fromB)) mapped = fromB + (anchor - fromA);
  });
  return doc.lineAt(mapped ?? changes.mapPos(anchor, 1)).number;
}

/**
 * 会话断点在该 tab 上:会话断点按真实文件分组,登记拼写(file)或真实路径(realFile,以符号链接拼写登记的组才有)与 tab 的
 * filePath / realPath 任一命中。显示、点击判断、随编辑移动同一口径(与 main removeBreakpoint / moveSessionBreakpoints 按
 * realpath 找组一致)。
 */
function sessionBreakpointInTab(tab: EditorTab, breakpoint: DebugBreakpoint): boolean {
  return (
    tabMatchesDiskPath(tab, breakpoint.file) ||
    (breakpoint.realFile !== undefined && tabMatchesDiskPath(tab, breakpoint.realFile))
  );
}

/** tab 上的全部断点行(用户断点 + 各会话的断点,不论当前显示哪一种):随文本移动时都要跟着走。 */
function allBreakpointLinesForTab(
  state: Pick<ReturnType<typeof useDebugStore.getState>, 'sessions' | 'userBreakpoints'>,
  tab: EditorTab,
): Set<number> {
  const lines = new Set<number>();
  for (const breakpoint of state.userBreakpoints) if (isUserBreakpointOf(tab.filePath, breakpoint.file)) lines.add(breakpoint.line);
  for (const session of state.sessions.values()) {
    for (const breakpoint of session.breakpoints) if (sessionBreakpointInTab(tab, breakpoint)) lines.add(breakpoint.line);
  }
  return lines;
}

function moveBreakpointsInTab(tab: EditorTab, mapLine: (line: number) => number): void {
  const debug = useDebugStore.getState();
  const moves = new Map<number, number>();
  for (const line of allBreakpointLinesForTab(debug, tab)) {
    const to = mapLine(line);
    if (to !== line) moves.set(line, to);
  }
  if (moves.size > 0) debug.moveBreakpointLines(tab.filePath, (breakpoint) => sessionBreakpointInTab(tab, breakpoint), moves);
}

function breakpointTabFor(tabs: readonly EditorTab[], tabId: string): EditorTab | null {
  const tab = findEditorFileTabById(tabs, tabId);
  return tab !== null && canSetBreakpointsIn(tab.filePath) ? tab : null;
}

/**
 * 编辑器里的一次本地编辑(发起编辑的那个视图调用一次;同一文档别的视图套用的同一修改、磁盘重载不经这里):该文件的断点随文本
 * 移动(VSCode onModelDecorationsChanged → updateBreakpoints)。BDD: src/__tests__/debug-user-controls/breakpoint-tracking.spec.tsx
 */
export function moveBreakpointsWithEdit(tabId: string, startDoc: Text, changes: ChangeDesc, doc: Text): void {
  const tab = breakpointTabFor(useEditorStore.getState().tabs, tabId);
  if (tab === null) return;
  moveBreakpointsInTab(tab, (line) => mapBreakpointLine(startDoc, changes, doc, line));
}

/**
 * 磁盘重载 / 还原(reloadEpoch 递增)换掉了 tab 的内容:断点按新旧内容的差异移动(VSCode 重载经 modelService.updateModel
 * 按差异编辑 text model,断点装饰随之映射)。各视图随后套用重载时不再各自移动(见 CodeEditor 的 value 同步)。
 */
function moveBreakpointsWithReload(nextTabs: readonly EditorTab[], prevTabs: readonly EditorTab[]): void {
  if (reloadLineMapper === null || nextTabs === prevTabs) return;
  let before: Map<string, EditorTab> | null = null;
  for (let i = 0; i < nextTabs.length; i++) {
    const tab = nextTabs[i]!;
    if (tab.reloadEpoch === undefined || prevTabs[i] === tab) continue;
    // 通常顺序不变:按下标对上;对不上(增删 / 重排)再按 id 找
    let old = prevTabs[i]?.id === tab.id ? prevTabs[i] : undefined;
    if (old === undefined) {
      before ??= new Map(prevTabs.map((t) => [t.id, t]));
      old = before.get(tab.id);
    }
    if (old === undefined || old.reloadEpoch === tab.reloadEpoch || old.filePath !== tab.filePath) continue;
    if (!canSetBreakpointsIn(tab.filePath)) continue;
    if (allBreakpointLinesForTab(useDebugStore.getState(), tab).size === 0) continue;
    moveBreakpointsInTab(tab, reloadLineMapper(old.content, tab.content));
  }
}

let unsubscribeDebug: (() => void) | null = null;
let unsubscribeEditor: (() => void) | null = null;
let refCount = 0;

type GutterBreakpointState = Pick<
  ReturnType<typeof useDebugStore.getState>,
  'sessions' | 'userBreakpoints' | 'otherRootSessionIds'
>;

/** 在当前工作区根下启动的会话(gutter 增删同步给它们);换文件夹前启动、仍在运行的不算(main 推 otherRootSessionIds)。 */
function currentRootSessions(state: Pick<GutterBreakpointState, 'sessions' | 'otherRootSessionIds'>): DebugSessionShadow[] {
  return [...state.sessions.values()].filter((session) => !state.otherRootSessionIds.includes(session.id));
}

/**
 * tab 上显示红点的行:有当前根下的调试会话时显示这些会话的断点(adapter 校正后的行;用户断点在 launch / 切换时已下发给会话),
 * 没有时显示窗口级用户断点(编辑器 gutter 设的,存到下次 launch;换文件夹前启动的会话不收新根的增删,不按它们显示)。
 * gutter 点击据此判断是删除还是新增。
 * 用户断点只显示在记录路径完全相同的 tab 上(isUserBreakpointOf,与 main 增删同一口径:符号链接 tab 不显示真实路径上的,
 * 否则点它播「已删除」而 main 什么也不删);会话断点按真实文件分组,见 sessionBreakpointInTab。
 */
export function breakpointLinesForTab(state: GutterBreakpointState, tab: EditorTab): number[] {
  const lines: number[] = [];
  const sessions = currentRootSessions(state);
  if (sessions.length === 0) {
    for (const breakpoint of state.userBreakpoints) {
      if (isUserBreakpointOf(tab.filePath, breakpoint.file)) lines.push(breakpoint.line);
    }
    return lines;
  }
  for (const session of sessions) {
    for (const breakpoint of session.breakpoints) {
      if (sessionBreakpointInTab(tab, breakpoint)) lines.push(breakpoint.line);
    }
  }
  return lines;
}

/**
 * 其中调试进行中未验证的断点行(VSCode getBreakpointMessageAndIcon:调试进行中 && !verified → debug-breakpoint-unverified
 * 灰色空心圆):任一会话在该行有已验证的断点就不算。没有当前根下的会话时不区分(用户断点照常画实心红点)。
 */
export function unverifiedBreakpointLinesForTab(
  state: Pick<GutterBreakpointState, 'sessions' | 'otherRootSessionIds'>,
  tab: EditorTab,
): number[] {
  const verified = new Set<number>();
  const unverified = new Set<number>();
  for (const session of currentRootSessions(state)) {
    for (const breakpoint of session.breakpoints) {
      if (sessionBreakpointInTab(tab, breakpoint)) (breakpoint.verified ? verified : unverified).add(breakpoint.line);
    }
  }
  return Array.from(unverified).filter((line) => !verified.has(line));
}

function execLineForTab(
  session: DebugSessionShadow | undefined,
  tab: EditorTab,
): number | null {
  const stopped = session?.stopped;
  if (
    stopped?.file === undefined ||
    stopped.line === undefined ||
    !tabMatchesDiskPath(tab, stopped.file)
  ) {
    return null;
  }
  return stopped.line;
}

/**
 * 当前会话以外已停下的会话在该 tab 上的停止行(VSCode callStackEditorContribution:所有会话已停下线程的顶帧都整行高亮,
 * gutter 箭头只给聚焦的会话)。会话继续 / 结束后 stopped 清掉,随之消失。
 */
function otherStopLinesForTab(
  sessions: ReadonlyMap<string, DebugSessionShadow>,
  activeSessionId: string | null,
  tab: EditorTab,
): number[] {
  const lines: number[] = [];
  for (const session of sessions.values()) {
    if (session.id === activeSessionId) continue;
    const line = execLineForTab(session, tab);
    if (line !== null) lines.push(line);
  }
  return lines;
}

// 每个 view 上次应用的装饰签名。签名没变就不再派发事务(chromeVersion 也随 dirty 翻转 bump 等)。
const appliedSignatures = new WeakMap<EditorView, string>();

function applyDecorations(
  view: EditorView,
  breakpointLines: readonly number[],
  unverifiedLines: readonly number[],
  execLine: number | null,
  otherStopLines: readonly number[],
): void {
  // 只看行号:文档变化时的重贴由 view 侧的 StateField 自己完成(见 debug-decorations)。
  const signature = `${execLine ?? ''}|${breakpointLines.join(',')}|${unverifiedLines.join(',')}|${otherStopLines.join(',')}`;
  if (applyDebugDecorations === null || appliedSignatures.get(view) === signature) return;
  appliedSignatures.set(view, signature);
  applyDebugDecorations(view, { breakpointLines, unverifiedLines, execLine, otherStopLines });
}

const NO_BREAKPOINT_LINES: readonly number[] = [];

function clearView(view: EditorView): void {
  applyDecorations(view, NO_BREAKPOINT_LINES, NO_BREAKPOINT_LINES, null, NO_BREAKPOINT_LINES);
}

function syncDebugDecorations(): void {
  const editorState = useEditorStore.getState();
  if (applyDebugDecorations === null) {
    if (editorState.viewRefs.size > 0 && applierLoad === null) {
      applierLoad = import('./debug-decorations').then(
        () => {
          // 只在同步仍在运行时补做;dispose 后不再碰 view
          if (refCount > 0) syncDebugDecorations();
        },
        () => {
          applierLoad = null; // 失败不缓存,下次同步重试
        },
      );
    }
    return;
  }
  const debugState = useDebugStore.getState();
  const activeSession =
    debugState.activeSessionId === null
      ? undefined
      : debugState.sessions.get(debugState.activeSessionId);

  for (const tabId of editorState.viewRefs.keys()) {
    const tab = findEditorFileTabById(editorState.tabs, tabId);
    const markdown = tab === null || isMarkdownPath(tab.filePath);
    // 会话断点 / 帧路径通常是调用方拼写(main 已换回),但 agent 也可能直接用真实路径设断点:filePath / realPath 任一命中
    //(用户断点只按记录路径,见 breakpointLinesForTab)。
    const breakpointLines = markdown ? NO_BREAKPOINT_LINES : breakpointLinesForTab(debugState, tab);
    const unverifiedLines = markdown ? NO_BREAKPOINT_LINES : unverifiedBreakpointLinesForTab(debugState, tab);
    const execLine = markdown ? null : execLineForTab(activeSession, tab);
    const otherStopLines = markdown
      ? NO_BREAKPOINT_LINES
      : otherStopLinesForTab(debugState.sessions, debugState.activeSessionId, tab);
    // 同一文件开在多个编辑器组:每组一个视图,都要装饰(viewRefs 只指向最近登记的那个)
    for (const view of viewsOfTab(editorState, tabId)) {
      applyDecorations(view, breakpointLines, unverifiedLines, execLine, otherStopLines);
    }
  }
}

function viewsOfTab(editorState: ReturnType<typeof useEditorStore.getState>, tabId: string): EditorView[] {
  const views = liveEditorViewsOf(tabId).map((live) => live.view);
  const latest = editorState.viewRefs.get(tabId);
  if (latest !== undefined && !views.includes(latest)) views.push(latest);
  return views;
}

function clearAllViews(): void {
  const editorState = useEditorStore.getState();
  for (const tabId of editorState.viewRefs.keys()) {
    for (const view of viewsOfTab(editorState, tabId)) clearView(view);
  }
}

// perf E4:只在装饰输入真变化时才同步(每次同步 = 每 view 线性找 tab + 扫全部断点做路径比较,
// O(T²+T·B))。editor 侧:viewRefs(新开/关闭 view)或 chromeVersion(tab 增删/改名/改路径都经 store
// action bump;按键在已脏 tab 不 bump)。debug 侧:activeSessionId,或某 session 的 breakpoints / stopped
// 引用变化(loadVariables、帧/作用域等无关更新保留原引用)。正文变化后的装饰重建由 view 侧 StateField
// 在 docChanged 时按行号完成(见 debug-decorations),不依赖 editor store 的正文通知。
type EditorDecorationInputs = Pick<
  ReturnType<typeof useEditorStore.getState>,
  'viewRefs' | 'chromeVersion'
>;

function editorDecorationInputsChanged(
  next: EditorDecorationInputs,
  prev: EditorDecorationInputs,
): boolean {
  return next.viewRefs !== prev.viewRefs || next.chromeVersion !== prev.chromeVersion;
}

type DebugDecorationInputs = Pick<
  ReturnType<typeof useDebugStore.getState>,
  'sessions' | 'activeSessionId' | 'userBreakpoints' | 'otherRootSessionIds'
>;

function debugDecorationInputsChanged(
  next: DebugDecorationInputs,
  prev: DebugDecorationInputs,
): boolean {
  if (next.activeSessionId !== prev.activeSessionId) return true;
  if (next.userBreakpoints !== prev.userBreakpoints) return true;
  if (next.otherRootSessionIds !== prev.otherRootSessionIds) return true;
  if (next.sessions === prev.sessions) return false;
  if (next.sessions.size !== prev.sessions.size) return true;
  for (const [id, session] of next.sessions) {
    const before = prev.sessions.get(id);
    if (
      before === undefined ||
      before.breakpoints !== session.breakpoints ||
      before.stopped !== session.stopped
    ) {
      return true;
    }
  }
  return false;
}

export function startDebugDecorationSync(): () => void {
  refCount += 1;
  if (unsubscribeDebug === null && unsubscribeEditor === null) {
    unsubscribeDebug = useDebugStore.subscribe((next, prev) => {
      if (debugDecorationInputsChanged(next, prev)) syncDebugDecorations();
    });
    unsubscribeEditor = useEditorStore.subscribe((next, prev) => {
      // 磁盘重载(干净 tab 的重载不 bump chromeVersion):先移动断点(改 debug store → 由上面的订阅推到各视图)
      moveBreakpointsWithReload(next.tabs, prev.tabs);
      if (editorDecorationInputsChanged(next, prev)) syncDebugDecorations();
    });
    syncDebugDecorations();
  }

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    refCount -= 1;
    if (refCount > 0) return;

    clearAllViews();
    unsubscribeDebug?.();
    unsubscribeEditor?.();
    unsubscribeDebug = null;
    unsubscribeEditor = null;
  };
}
