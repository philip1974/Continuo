import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MutableRefObject,
  type ReactNode,
} from 'react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  IconButton,
  Input,
  ScrollArea,
  Tabs,
  TruncateStart,
  type TabItem,
} from '@/design';
import {
  selectDisplayedSession,
  useDebugStore,
  type DebugBreakpoint,
  type DebugConsoleLine,
  type DebugScope,
  type DebugSessionShadow,
  type DebugVariable,
} from '@/stores/debug.store';
import { useRegisteredCommandHotkeyText, withHotkey } from '@/lib/hotkey-label';
import { FILE_NAME_TEXT_CLASS, FILE_PATH_PRE_STYLE, revealInvisibleChars } from '@/lib/untrusted-text';
import { tWithFallback } from '@/i18n';
import { DEBUG_COMMANDS, displayedDebugState, runDebugAction, type DebugCommandDef } from './debug-commands';
import { stopReasonLabel } from './debug-status-announcer';
import { useLocale, useT } from '@/i18n';
import { SR_ONLY_STYLE } from '@/lib/sr-only';
import { createUserScrollIntent, UP_SCROLL_KEYS } from '@/lib/user-scroll-intent';
import { revealInScrollParent } from '@/lib/reveal-in-scroll-parent';
import { selectAllWithin } from '@/lib/select-all-within';
import { useCopyMcpConfig } from '@/shell/use-copy-mcp-config';
import { coApp } from '@/plugins/co-app';
import { openFileInEditorOrNotify } from '@/plugins/open-file-in-editor-or-notify';
import { basename, dirname, isAbsolutePath } from '@/lib/path-cross';
import { announce } from '@/lib/announce';
import { getAnnouncingDocument } from '@/shell/dock/popout-documents';
import { detectPlatform, formatHotkey } from '@/plugins/command-palette/format-hotkey';
import { eventHotkeyKey } from '@/plugins/command-palette/event-hotkey-key';

const EMPTY_VARIABLES: readonly [] = [];
const EMPTY_CONSOLE: readonly DebugConsoleLine[] = [];

/**
 * 无会话空态:说明调试会话由 Agent 经 MCP 调试工具启动(Continuo 没有自己的启动配置),给出下一步「复制 MCP 配置」——
 * 与状态栏同一动作与成功 / 失败反馈(useCopyMcpConfig)。对齐 VSCode 运行和调试视图空态:说明 + 主操作按钮。
 */
function DebugEmptyState() {
  const t = useT();
  const mcpCopy = useCopyMcpConfig();
  const titleId = useId();
  return (
    // 根是打开 / 显示面板、F6 回到 dock 的焦点落点(data-panel-empty-focus-root,只经脚本聚焦):不落「复制 MCP 配置」
    // 按钮(再按 Enter 会覆盖剪贴板),Tab 再进(VSCode ViewWelcomeController:欢迎区容器 role=region + 名称)。
    <div
      tabIndex={-1}
      role="region"
      aria-labelledby={titleId}
      data-panel-empty-focus-root=""
      className="flex h-full w-full bg-canvas text-fg outline-none keyboard-focus:outline-solid keyboard-focus:outline-1 keyboard-focus:-outline-offset-1 keyboard-focus:outline-focus-ring"
    >
      <EmptyState>
        <div id={titleId} className="text-sm text-fg">
          {t('panels.debug.empty_session')}
        </div>
        <p className="max-w-xs">{t('panels.debug.empty_hint')}</p>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void mcpCopy.copy()}
          // 可见文本随结果短暂变化(已复制 / 复制失败);可访问名固定为动作,结果由下方 live region 播报(同状态栏 A82)。
          aria-label={t('statusbar.mcp.copy')}
        >
          {mcpCopy.label}
        </Button>
        <span style={SR_ONLY_STYLE} role="status">
          {mcpCopy.announcement}
        </span>
      </EmptyState>
    </div>
  );
}

/** 同一停内的一棵变量树(作用域 / 控制台的一条求值结果)的视图状态:展开的节点 key 与 roving tabindex 记住的节点。 */
interface VariableTreeMemory {
  activeKey: string | null;
  readonly expanded: Set<string>;
}

/**
 * 调试视图的界面记忆(本窗口)。页签切换卸载非活动页、面板收起 / 重开整个卸载,重挂时从这里恢复 —— VSCode 变量 / 调用栈 /
 * 断点是同屏窗格、REPL 是独立视图,切换 / 折叠再展开都不丢状态。只在挂载时读、变化时写,不触发重渲染。
 * 变量树记忆只属于一停(variables_reference 跨停复用):换会话 / 新的一停整体作废。
 */
const debugViewMemory: {
  tab: string;
  /** 各会话控制台的滚动位置与是否跟随(key = 会话 id,见 ConsoleSection;只留最近 CONSOLE_VIEW_MEMORY_MAX 个)。 */
  readonly console: Map<string, ConsoleViewState>;
  /** 调用栈 / 变量 / 断点页签各自的滚动位置(key = 会话 + 停;另一停不恢复)。 */
  readonly scroll: Map<string, { readonly key: string; readonly top: number }>;
  trees: { readonly key: string; readonly byTree: Map<string, VariableTreeMemory> } | null;
} = { tab: 'stack', console: new Map(), scroll: new Map(), trees: null };

/** 测试用:清空调试视图的界面记忆。 */
export function resetDebugPanelViewForTest(): void {
  debugViewMemory.tab = 'stack';
  debugViewMemory.console.clear();
  debugViewMemory.scroll.clear();
  debugViewMemory.trees = null;
}

function variableTreeMemory(stopKey: string, treeId: string): VariableTreeMemory {
  if (debugViewMemory.trees?.key !== stopKey) debugViewMemory.trees = { key: stopKey, byTree: new Map() };
  const { byTree } = debugViewMemory.trees;
  let memory = byTree.get(treeId);
  if (!memory) {
    memory = { activeKey: null, expanded: new Set() };
    byTree.set(treeId, memory);
  }
  return memory;
}

const stopKeyOf = (session: DebugSessionShadow): string => `${session.id}\n${session.stopped?.stopSeq ?? ''}`;

/** 调用栈 / 变量 / 断点页签的滚动区:按页签各自挂载,滚动位置记在 debugViewMemory,重挂时恢复(同一会话同一停)。 */
function TabScrollArea({ tab, viewKey, children }: { readonly tab: string; readonly viewKey: string; readonly children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const saved = debugViewMemory.scroll.get(tab);
    if (ref.current && saved?.key === viewKey) ref.current.scrollTop = saved.top;
    // 只在挂载时恢复一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <ScrollArea
      ref={ref}
      onScroll={(e) => debugViewMemory.scroll.set(tab, { key: viewKey, top: e.currentTarget.scrollTop })}
    >
      {children}
    </ScrollArea>
  );
}

export function DebugPanel() {
  const t = useT();
  const locale = useLocale();
  const [activeTab, setActiveTabState] = useState(() => debugViewMemory.tab);
  const setActiveTab = (id: string): void => {
    debugViewMemory.tab = id;
    setActiveTabState(id);
  };
  // 已停下的会话优先,否则最近的运行中会话(见 selectDisplayedSession)。
  const session = useDebugStore(selectDisplayedSession);
  // 没有存活会话时显示刚结束的会话的控制台(程序跑完即结束时仍能看到输出)。
  const endedConsole = useDebugStore((s) => s.endedConsole);
  const debugTabs = useMemo<readonly TabItem[]>(
    () => {
      void locale;
      return [
        { id: 'stack', label: t('panels.debug.tab.stack') },
        { id: 'variables', label: t('panels.debug.tab.variables') },
        { id: 'breakpoints', label: t('panels.debug.tab.breakpoints') },
        { id: 'console', label: t('panels.debug.tab.console') },
      ];
    },
    [locale, t],
  );

  if (!session && !endedConsole) return <DebugEmptyState />;

  // 窄(侧栏宽,VSCode 调试视图在侧栏)时视图切换叠在上方,宽时在左侧(容器查询,按面板自身宽度)。
  return (
    <div className="@container h-full w-full bg-canvas text-fg">
      <div className="flex h-full w-full flex-col gap-3 p-3 @lg:flex-row">
        <aside className="shrink-0 @lg:w-36">
          <Tabs
            items={debugTabs}
            activeId={activeTab}
            onSelect={setActiveTab}
            ariaLabel={t('panels.debug.views_aria')}
          />
        </aside>
        <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
          {session ? (
            <DebugSessionHeader session={session} />
          ) : (
            <Card className="flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1 truncate text-sm font-medium text-fg">
                {endedConsole!.label ?? endedConsole!.sessionId}
              </div>
              <Badge variant="neutral">{t('panels.debug.ended')}</Badge>
            </Card>
          )}
          {activeTab === 'console' ? (
            <ConsoleSection
              viewState={debugViewMemory.console}
              viewKey={session?.id ?? endedConsole!.sessionId}
              sessionId={session?.id ?? null}
              lines={session ? (session.console ?? EMPTY_CONSOLE) : endedConsole!.lines}
              truncated={session ? session.consoleTruncated === true : endedConsole!.truncated === true}
              stopSeq={session?.stopped?.stopSeq}
            />
          ) : session ? (
            <TabScrollArea key={activeTab} tab={activeTab} viewKey={stopKeyOf(session)}>
              {activeTab === 'stack' && <StackSection session={session} />}
              {activeTab === 'variables' && <VariablesSection session={session} />}
              {activeTab === 'breakpoints' && <BreakpointsSection session={session} />}
            </TabScrollArea>
          ) : (
            <EmptyState>{t('panels.debug.empty_session')}</EmptyState>
          )}
        </section>
      </div>
    </div>
  );
}

/** 工具栏按钮图标(仿 VSCode codicon debug-continue / pause / step-over / step-into / step-out / stop;stroke 风格同活动栏)。 */
const DEBUG_ACTION_ICON_PATHS: Readonly<Record<string, ReactNode>> = {
  continue: <path d="M7 5v14l11-7z" />,
  pause: <path d="M8 5v14M16 5v14" />,
  stepOver: (
    <>
      <path d="M4 13a8 8 0 0 1 15-3.5" />
      <path d="M20 5v5h-5" />
      <circle cx="12" cy="18" r="1.6" />
    </>
  ),
  stepIn: (
    <>
      <path d="M12 3v10M8 9l4 4 4-4" />
      <circle cx="12" cy="19" r="1.6" />
    </>
  ),
  stepOut: (
    <>
      <path d="M12 14V4M8 8l4-4 4 4" />
      <circle cx="12" cy="19" r="1.6" />
    </>
  ),
  stop: <rect x="6" y="6" width="12" height="12" rx="1" />,
};

function DebugActionIcon({ action }: { readonly action: string }) {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {DEBUG_ACTION_ICON_PATHS[action]}
    </svg>
  );
}

function DebugActionButton({ def }: { readonly def: DebugCommandDef }) {
  useLocale(); // 切换语言后重渲(tWithFallback 不订阅)
  const hotkey = useRegisteredCommandHotkeyText(coApp.commands, def.id);
  const state = useDebugStore((s) => displayedDebugState(s));
  const label = tWithFallback(def.titleKey, def.title);
  return (
    <IconButton
      aria-label={label}
      title={withHotkey(label, hotkey)}
      disabled={!def.enabledIn.includes(state)}
      onClick={() => void runDebugAction(def.action)}
      data-debug-action={def.action}
    >
      <DebugActionIcon action={def.action} />
    </IconButton>
  );
}

/**
 * 调试工具栏(VSCode debug.toolBarLocation=docked:在调试视图顶部):继续 / 暂停(同一位置按状态切换)、单步跳过、单步调试、
 * 单步跳出、停止;按钮按会话状态启用,tooltip「名称 (键位)」。作用于面板显示的会话(含 agent 启动的)。
 */
function DebugToolbar({ stopped }: { readonly stopped: boolean }) {
  const t = useT();
  const defs = DEBUG_COMMANDS.filter((def) => def.action !== (stopped ? 'pause' : 'continue'));
  return (
    <div role="group" aria-label={t('panels.debug.toolbar_aria')} className="flex shrink-0 items-center gap-0.5">
      {defs.map((def) => (
        <DebugActionButton key={def.id} def={def} />
      ))}
    </div>
  );
}

/**
 * 控制台各类行的颜色(VSCode REPL:stderr 错误色、console 类别警告色、求值输入弱化)与非颜色线索:每行左侧 2px 竖条位,
 * stderr / error 实线、console / important 虚线,stdout 透明占位(强制颜色下 border-transparent 改 Canvas,不显形);
 * 求值输入另有「›」前缀。色觉差异 / 强制颜色下仍能分出错误输出(WCAG 1.4.1;VSCode REPL 只靠颜色)。
 */
const CONSOLE_LINE_CLASS: Readonly<Record<string, string>> = {
  stderr: 'text-error border-solid border-error',
  error: 'text-error border-solid border-error',
  console: 'text-warning border-dashed border-warning',
  important: 'text-warning border-dashed border-warning',
  input: 'text-fg-muted border-transparent',
};
const CONSOLE_LINE_DEFAULT_CLASS = 'text-fg border-transparent';

/**
 * 控制台输入历史(VSCode REPL 历史:↑ 上一条 / ↓ 下一条;本次启动内各会话共用,最近 CONSOLE_HISTORY_MAX 条;不重复 ——
 * 再次输入已有的条目即移到最新,同 VSCode repl.ts 的 HistoryNavigator(Set))。
 */
const CONSOLE_HISTORY_MAX = 100;
const consoleHistory: string[] = [];

/** 测试用:清空控制台输入历史。 */
export function resetDebugConsoleHistoryForTest(): void {
  consoleHistory.length = 0;
}

function rememberConsoleInput(text: string): void {
  const existing = consoleHistory.indexOf(text);
  if (existing !== -1) consoleHistory.splice(existing, 1);
  consoleHistory.push(text);
  if (consoleHistory.length > CONSOLE_HISTORY_MAX) consoleHistory.splice(0, consoleHistory.length - CONSOLE_HISTORY_MAX);
}

/**
 * 一个会话控制台的滚动视图状态(scrollTop、是否跟随底部、参照行),由 DebugPanel 保管、跨页签切换 / 换显示会话保留。
 * 恢复时按参照行(重挂前顶部丢了行时,同一像素位置已是别的内容);参照行都已被丢弃 → 按像素。
 */
interface ConsoleViewState {
  readonly top: number;
  readonly stick: boolean;
  readonly anchor?: ConsoleAnchor;
}
const CONSOLE_VIEW_MEMORY_MAX = 16;
/** 带 ⌘ / ⌃ 时仍可能滚动输出区的键(⌘↑ / ⌘↓、⌃Home / ⌃End 等)。 */
const CONSOLE_NAV_KEY = /^(Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown)$/;

/**
 * 控制台参照行(每次可量的提交、滚动、尺寸变化后记下):视口顶部那行与最后一行的 id 及它们相对内容顶部的位置,连同当时输出区的
 * 宽高与 scrollTop。之后它上方的内容变了(从顶部丢了行、宽度变了致折行变化、继续运行后结果树收成纯文本)或视口高度变了(界面缩放时
 * 浏览器会自行改 scrollTop)→ 按参照行新位置把 scrollTop 设回「当时的 scrollTop + 参照行位移」,正在看的内容不动(同输出面板
 * ScrollReference;代替关掉的浏览器滚动锚定)。优先视口顶部那行;它也被丢了 → 最后一行。
 */
interface ConsoleAnchor {
  readonly width: number;
  readonly height: number;
  readonly scrollTop: number;
  readonly rows: ReadonlyArray<{ readonly id: string; readonly top: number }>;
}

function consoleLineTop(log: HTMLElement, row: HTMLElement): number {
  return row.getBoundingClientRect().top - log.getBoundingClientRect().top + log.scrollTop;
}

function captureConsoleAnchor(log: HTMLElement): ConsoleAnchor {
  const rows = log.querySelectorAll<HTMLElement>(':scope > [data-console-line]');
  const view = { width: log.clientWidth, height: log.clientHeight, scrollTop: log.scrollTop };
  if (rows.length === 0) return { ...view, rows: [] };
  const viewTop = log.getBoundingClientRect().top;
  let lo = 0;
  let hi = rows.length - 1;
  let top = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid]!.getBoundingClientRect().top <= viewTop) {
      top = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  const picks = top === rows.length - 1 ? [rows[top]!] : [rows[top]!, rows[rows.length - 1]!];
  return { ...view, rows: picks.map((row) => ({ id: row.dataset['consoleLine']!, top: consoleLineTop(log, row) })) };
}

function keepAnchorInPlace(log: HTMLElement, anchor: ConsoleAnchor): void {
  for (const ref of anchor.rows) {
    const row = log.querySelector<HTMLElement>(`:scope > [data-console-line="${ref.id}"]`);
    if (!row) continue;
    const target = anchor.scrollTop + consoleLineTop(log, row) - ref.top;
    if (log.scrollTop !== target) log.scrollTop = target;
    return;
  }
}

/** 恢复记下的不跟随位置:先按像素,可量时再按参照行(见 ConsoleViewState)。 */
function restoreConsoleView(log: HTMLElement, memory: ConsoleViewState): void {
  log.scrollTop = memory.top;
  if (memory.anchor && log.isConnected && log.clientHeight > 0) keepAnchorInPlace(log, memory.anchor);
}

/** 「清除控制台」的默认键:VSCode workbench.debug.panel.action.clearReplAction 只在 mac 绑 ⌘K(when 焦点在调试控制台),其它平台无默认键。 */
const CONSOLE_CLEAR_HOTKEY = 'mod+k';

function isConsoleClearKey(e: KeyboardEvent<HTMLElement>): boolean {
  return (
    detectPlatform() === 'mac' &&
    e.metaKey &&
    !e.ctrlKey &&
    !e.altKey &&
    !e.shiftKey &&
    eventHotkeyKey(e) === 'k' && // 按物理键(俄语等非拉丁布局 ⌘Л 即 ⌘K,同快捷键匹配)
    !e.nativeEvent.isComposing
  );
}

/**
 * 调试控制台(VSCode Debug Console / REPL):程序输出(DAP output 事件,stdout / stderr / console 分色,ANSI 已去除,只保留最近的
 * DEBUG_VIEW_OUTPUT_ENTRIES_MAX 行)+ 底部求值输入(Enter 求值;停住时在首帧求值;↑ / ↓ 翻输入历史)。对象结果可展开(子变量懒加载,
 * 只在求值时那一停内)。工具栏「清除控制台」(mac ⌘K,焦点在控制台里时;就地处理并拦下,不落到终端的 ⌘K 清屏)。
 * 新输出到达时若已在底部则跟随滚动。
 */
function ConsoleSection({
  viewState,
  viewKey,
  sessionId,
  lines,
  truncated,
  stopSeq,
}: {
  readonly viewState: Map<string, ConsoleViewState>;
  readonly viewKey: string;
  readonly sessionId: string | null;
  readonly lines: readonly DebugConsoleLine[];
  readonly truncated: boolean;
  readonly stopSeq: number | undefined;
}) {
  const t = useT();
  const evaluate = useDebugStore((s) => s.evaluate);
  const clearConsole = useDebugStore((s) => s.clearConsole);
  const [expression, setExpression] = useState('');
  // 历史游标:consoleHistory.length = 不在历史里(正在输入新内容)。
  const historyIndexRef = useRef(consoleHistory.length);
  // ↑ / ↓ 是否翻历史(VSCode repl.ts setHistoryNavigationEnablement):输入框为空、或内容是刚翻出未改动时才翻;
  // 用户输入 / 改动后不翻(草稿不被覆盖,↑ / ↓ 照常移动光标)。
  const historyNavRef = useRef(true);
  const changeExpression = (value: string): void => {
    historyNavRef.current = value === '';
    setExpression(value);
  };
  const logRef = useRef<HTMLDivElement>(null);
  // 是否跟随底部。只按用户滚动改(见 user-scroll-intent):弹出到 popout 子窗 / 收回主窗时 scrollTop 归零的 scroll 事件不算。
  // 跟随时标 data-keep-scroll-bottom,重新显示 / 搬家后由 keepScrollWhileHidden 写回到底部。
  // 同一会话的控制台从其它页签切回:沿用切走前的跟随状态与位置(只在原本位于底部时跟随,同 VSCode refreshReplElements)。
  const [saved] = useState(() => viewState.get(viewKey) ?? null);
  const stickRef = useRef(saved?.stick ?? true);
  const [stick, setStickState] = useState(saved?.stick ?? true);
  const [intent] = useState(createUserScrollIntent);
  // 用户滚轮 / 按键滚动输入时的内容高度(指针按下清空)。键盘滚动(End / PageDown)是平滑滚动,目标是按键时的底部;途中新行加入,停下时离新底部还差几行。
  // 到达按键时的底部也算在底部(VSCode repl.ts onDidChangeContentHeight 按内容变化前的高度 previousTreeScrollHeight 判断)。
  const inputHeightRef = useRef(Number.POSITIVE_INFINITY);
  // 最近一次程序滚到底的 scrollTop(向下 / 指针输入后清空):上滚输入刚停止跟随时,同帧排队的这次滚动的 scroll 事件仍停在底部,
  // 不能据此恢复跟随(同输出面板 programmaticTop)。
  const programmaticTopRef = useRef<number | null>(null);
  const scrollToBottom = (el: HTMLElement): void => {
    el.scrollTop = el.scrollHeight;
    programmaticTopRef.current = el.scrollTop;
  };
  // 用户滚动输入(同输出面板 lockOrRelease):往上滚 → 立即停止跟随(平滑滚动尚未出 scroll 事件时新行到达,不能再被拉回底部),
  // 不记内容高度;其余 → 记下内容高度,之后的 scroll 事件按位置判定。
  const scrollInput = (el: HTMLElement, up: boolean): void => {
    intent.input();
    inputHeightRef.current = up ? Number.POSITIVE_INFINITY : el.scrollHeight;
    if (up && el.scrollTop > 0) setStick(false);
    else programmaticTopRef.current = null;
  };
  // 参照行(见 ConsoleAnchor;每次可量的提交、滚动、尺寸变化后记下)与上次可量的提交时的首行 / 停止序号(判断上方内容是否变了)。
  const anchorRef = useRef<ConsoleAnchor>({ width: 0, height: 0, scrollTop: 0, rows: [] });
  const shownRef = useRef({ firstId: lines[0]?.id, stopSeq });
  // 先补偿再重记参照行:参照行上方内容变了(changedAbove)或视口宽高变了(调宽窄后折行变化;界面缩放时浏览器自行改 scrollTop;
  // scroll 事件 / 提交可能先于尺寸观察者回调量到新布局,所以各处重记前都按宽高检查)→ 不跟随且用户没在滚动时按参照行保持正在看的
  // 内容不动(关掉的浏览器滚动锚定原本会做)。宽高都没变的内容高度变化(结果树展开)不补偿。隐藏(量不到布局)时不补偿、不重记。
  // 重记后一并记入视图状态(重挂时按参照行恢复)。
  // 隐藏过(同组切到别的面板:dockview 只卸下内容 DOM、组件不卸载,期间可能从顶部丢了行)→ 重新可量后第一次同样按参照行校正:
  // keepScrollWhileHidden 按像素写回的 scrollTop 已错开,其 scroll 事件不能按错开后的位置重记(同输出面板 wasHidden)。
  const hiddenRef = useRef(false);
  const syncAnchor = (el: HTMLElement, changedAbove: boolean): void => {
    if (!el.isConnected || el.clientHeight === 0) {
      hiddenRef.current = true;
      return;
    }
    const wasHidden = hiddenRef.current;
    hiddenRef.current = false;
    const anchor = anchorRef.current;
    const resized = anchor.width !== el.clientWidth || anchor.height !== el.clientHeight;
    if (!stickRef.current && !intent.recent() && (changedAbove || resized || wasHidden)) keepAnchorInPlace(el, anchor);
    anchorRef.current = captureConsoleAnchor(el);
    remember(anchorRef.current);
  };
  // 尺寸观察者:调宽窄当下就保持视口(不等下一次滚动 / 输出)。按输出区所在窗口建立:popout 弹出 / 收回只移动 DOM,主窗的观察者
  // 观察子窗元素要等主窗下一次渲染才派发 → 换了窗口就重建。
  const resizeRef = useRef<{ readonly win: Window; readonly observer: ResizeObserver } | null>(null);
  const observeResize = (el: HTMLElement): void => {
    const win = el.ownerDocument.defaultView;
    const RO = win?.ResizeObserver;
    if (!win || !RO || resizeRef.current?.win === win) return;
    resizeRef.current?.observer.disconnect();
    const observer = new RO(() => syncAnchor(el, false));
    observer.observe(el);
    resizeRef.current = { win, observer };
  };
  useEffect(() => () => resizeRef.current?.observer.disconnect(), []);
  // 当前显示的会话(换会话的处理里更新):尺寸观察者的回调是建立时那次渲染的闭包,记视图状态不能用闭包里的 viewKey。
  const viewKeyRef = useRef(viewKey);
  const remember = (captured?: ConsoleAnchor): void => {
    const el = logRef.current;
    if (!el) return;
    const anchor = captured ?? (el.isConnected && el.clientHeight > 0 ? captureConsoleAnchor(el) : undefined);
    const key = viewKeyRef.current;
    viewState.delete(key); // 移到最近
    viewState.set(key, { top: el.scrollTop, stick: stickRef.current, anchor });
    if (viewState.size > CONSOLE_VIEW_MEMORY_MAX) viewState.delete(viewState.keys().next().value!);
  };
  const setStick = (next: boolean): void => {
    stickRef.current = next;
    setStickState(next);
    remember();
  };
  useLayoutEffect(() => {
    const el = logRef.current;
    if (el && saved && !saved.stick) restoreConsoleView(el, saved);
    // 只在挂载时恢复一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 换了显示的会话:新会话(没显示过)跟随并滚到末尾(VSCode repl.ts selectSession 后 revealLastElement);显示过的会话恢复
  // 它的滚动 / 跟随状态 —— 显示的会话按「已停下优先」自动选,对较早的会话单步时先 continued(临时显示最近的会话)再停下切回,
  // VSCode 单步期间焦点会话不变、不 reveal。同一会话切页签 / 面板收起重开是重挂,沿用 viewState(见上)。
  useLayoutEffect(() => {
    if (viewKeyRef.current === viewKey) return;
    viewKeyRef.current = viewKey;
    inputHeightRef.current = Number.POSITIVE_INFINITY; // 记下的是上一会话的内容高度
    const memory = viewState.get(viewKey);
    const el = logRef.current;
    if (el && memory && !memory.stick) restoreConsoleView(el, memory);
    else if (el) el.scrollTop = el.scrollHeight;
    setStick(memory?.stick ?? true);
    // 只看 viewKey 变化
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewKey]);
  // 新输出:跟随 → 滚到底。不跟随 → 只在参照行上方的内容确实变了时(满 DEBUG_VIEW_OUTPUT_ENTRIES_MAX 行后从顶部丢了行 = 首行变了;
  // 继续运行 / 下一停后结果树收成纯文本 = 停止序号变了)按参照行的位移补偿 scrollTop,正在看的内容不动(同输出面板只在首行号变大时
  // 补偿)。浏览器自带滚动锚定关掉(overflow-anchor: none):它在 End 平滑滚动途中不断回调 scrollTop,停下时到不了按键时的底部。
  // 用户正在滚动时不补偿(设 scrollTop 会打断平滑滚动)。隐藏(量不到布局)时不补偿、不改参照行与首行记录(重新可量后一并补偿)。
  // 排在换会话的处理之后(先恢复该会话的跟随状态)。
  useLayoutEffect(() => {
    const el = logRef.current;
    if (!el) return;
    observeResize(el);
    if (stickRef.current) scrollToBottom(el);
    if (!el.isConnected || el.clientHeight === 0) {
      hiddenRef.current = true;
      return;
    }
    const shown = shownRef.current;
    shownRef.current = { firstId: lines[0]?.id, stopSeq };
    syncAnchor(el, shown.firstId !== lines[0]?.id || shown.stopSeq !== stopSeq);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, stopSeq]);
  const clearLabel = t('panels.debug.console.clear');
  const clearHotkey = detectPlatform() === 'mac' ? formatHotkey(CONSOLE_CLEAR_HOTKEY, 'mac') : undefined;
  const inputRef = useRef<HTMLInputElement>(null);
  const clear = () => {
    setStick(true);
    clearConsole(sessionId);
    // VSCode repl.ts clearRepl 最后 replInput.focus():「清除」按钮随之禁用,焦点留在它上面会落到 body。结束的会话没有输入框 → 输出区。
    (inputRef.current ?? logRef.current)?.focus({ preventScroll: true });
  };
  // VSCode navigateHistory:↑ = 上一条(已在最早一条则停在它),↓ = 下一条(过了最新一条则清空);读屏播报取出的内容。
  const navigateHistory = (previous: boolean): boolean => {
    if (consoleHistory.length === 0) return false;
    const index = Math.min(historyIndexRef.current, consoleHistory.length);
    const next = previous ? Math.max(index - 1, 0) : Math.min(index + 1, consoleHistory.length);
    historyIndexRef.current = next;
    const value = consoleHistory[next] ?? '';
    setExpression(value);
    historyNavRef.current = true;
    if (value !== '') announce(value, { doc: getAnnouncingDocument() });
    return true;
  };
  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-2"
      onKeyDown={(e) => {
        if (!isConsoleClearKey(e)) return;
        e.preventDefault();
        e.stopPropagation();
        clear();
      }}
    >
      <div className="flex shrink-0 items-center justify-end">
        <IconButton
          size="sm"
          aria-label={clearLabel}
          title={withHotkey(clearLabel, clearHotkey)}
          disabled={lines.length === 0 && !truncated}
          onClick={clear}
          data-debug-console-action="clear"
        >
          <ClearConsoleIcon />
        </IconButton>
      </div>
      <ScrollArea
        ref={logRef}
        role="log"
        // role="log" 隐含 aria-live=polite:程序输出会被读屏逐条播报。VSCode 调试控制台不是 live region(只在翻输入历史时 aria.status)。
        aria-live="off"
        aria-label={t('panels.debug.console.log_aria')}
        tabIndex={0}
        className="min-h-0 flex-1 rounded border border-line bg-panel-soft p-2 font-mono text-xs outline-none [overflow-anchor:none] focus-visible:ring-1 focus-visible:ring-focus-ring"
        data-keep-scroll-bottom={stick ? '' : undefined}
        onWheel={(e) => scrollInput(e.currentTarget, e.deltaY < 0)}
        // 捕获阶段记按键:结果树节点的方向键在节点上处理并截住冒泡,其最小 reveal 引起的滚动也算用户滚动
        //(否则跟随底部时被拉回底部)。上滚键只在输出区本身聚焦时(原生键盘滚动)立即停止跟随;树节点的 ↑ / Home 移动焦点,
        // 只在 reveal 真的滚动时按位置判定。
        // 带 ⌘ / ⌃ 的非导航键(⌘- / ⌘= 缩放、⌘A 等)不滚动,不算(否则缩放后的视口保持被当成用户正在滚动而跳过)。
        onKeyDownCapture={(e) => {
          if ((e.metaKey || e.ctrlKey) && !CONSOLE_NAV_KEY.test(e.key)) return;
          scrollInput(e.currentTarget, e.target === e.currentTarget && UP_SCROLL_KEYS.has(e.key));
        }}
        onKeyDown={(e) => {
          selectAllWithin(e, e.currentTarget);
        }}
        onPointerDown={(e) => {
          intent.pointerDown(e.currentTarget.ownerDocument);
          // 按住期间内容会增长:拖滚动条按当前底部判断(同输出面板)
          inputHeightRef.current = Number.POSITIVE_INFINITY;
          programmaticTopRef.current = null;
        }}
        onScroll={(e) => {
          const el = e.currentTarget;
          // 参照行跟着当前视口(之后上方内容变化按正在看的这行补偿);popout 弹出 / 收回后在新窗口重建尺寸观察者。
          observeResize(el);
          syncAnchor(el, false);
          if (!intent.isUserScroll()) {
            if (stickRef.current) scrollToBottom(el);
            return;
          }
          if (programmaticTopRef.current !== null && el.scrollTop === programmaticTopRef.current) return; // 程序滚到底的回声
          const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
          const reachedInputBottom = el.scrollTop + el.clientHeight >= inputHeightRef.current - 2;
          setStick(atBottom || reachedInputBottom);
          if (!atBottom && reachedInputBottom) scrollToBottom(el);
        }}
      >
        {truncated && <div className="text-fg-dim">{t('panels.debug.console.truncated')}</div>}
        {lines.length === 0 ? (
          <div className="text-fg-dim">{t('panels.debug.console.empty')}</div>
        ) : (
          lines.map((line) =>
            sessionId !== null &&
            line.variablesReference !== undefined &&
            line.stopSeq !== undefined &&
            line.stopSeq === stopSeq ? (
              <div
                key={line.id}
                data-console-line={line.id}
                data-category={line.category}
                role="tree"
                aria-label={t('panels.debug.console.expand_aria')}
                className={VARIABLE_TREE_CLIP_CLASS}
              >
                <VariableTreeFocusProvider
                  repl
                  memory={variableTreeMemory(`${sessionId}\n${stopSeq}`, `console:${line.id}`)}
                >
                  <VariableNode
                    sessionId={sessionId}
                    variable={{ name: '', value: line.text, variables_reference: line.variablesReference }}
                    level={1}
                    nodeKey={`console-${line.id}`}
                    first
                    hideName
                  />
                </VariableTreeFocusProvider>
              </div>
            ) : (
              <div
                key={line.id}
                data-console-line={line.id}
                data-category={line.category}
                className={`min-h-[1lh] min-w-0 whitespace-pre-wrap break-all border-l-2 pl-1.5 ${CONSOLE_LINE_CLASS[line.category] ?? CONSOLE_LINE_DEFAULT_CLASS}`}
              >
                {/* 空行(console.log(''))放 <br>:占一行高,选中 / 复制跨空行时保留换行(同输出面板)。 */}
                {line.category === 'input' ? `› ${line.text}` : line.text.replace(/\r?\n$/, '') || <br />}
              </div>
            ),
          )
        )}
      </ScrollArea>
      {sessionId !== null && (
        <Input
          ref={inputRef}
          size="sm"
          variant="mono"
          value={expression}
          placeholder={t('panels.debug.console.input_placeholder')}
          aria-label={t('panels.debug.console.input_aria')}
          onChange={(e) => changeExpression(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
              if (historyNavRef.current && navigateHistory(e.key === 'ArrowUp')) e.preventDefault();
              return;
            }
            if (e.key !== 'Enter') return;
            const text = expression.trim();
            if (text === '') return;
            e.preventDefault();
            changeExpression('');
            rememberConsoleInput(text);
            historyIndexRef.current = consoleHistory.length;
            setStick(true);
            void evaluate(sessionId, text);
          }}
        />
      )}
    </div>
  );
}

/** 「清除控制台」图标(仿 VSCode codicon clear-all:三条横线 + 斜杠)。 */
function ClearConsoleIcon() {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M4 7h11M4 12h8M4 17h5M14 20l6-8" />
    </svg>
  );
}

function DebugSessionHeader({ session }: { readonly session: DebugSessionShadow }) {
  const t = useT();
  const stopped = session.stopped;
  // 运行中不显示位置行(徽章已标「运行中」);已停下但栈帧未到 → 「已暂停」。
  const location = !stopped ? null : stopped.file !== undefined && stopped.line !== undefined ? (
    <SourceLocation path={stopped.file} line={stopped.line} />
  ) : (
    <div className="truncate text-xs text-fg-muted">{t('panels.debug.paused')}</div>
  );
  // 会话名(VSCode 调用栈 / 调试工具栏同样显示会话名):程序名或 launch name,main 没给时回退内部 id。
  const title = session.label ?? session.id;
  return (
    <Card className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      {/* 工具栏单独一行在最上(VSCode 调试视图顶部的 docked 工具栏);窄侧栏里也不挤掉会话名 */}
      <DebugToolbar stopped={session.stopped !== undefined} />
      <div className="min-w-0 basis-full" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-fg" title={title}>
          {title}
        </div>
        {location}
      </div>
      <Badge variant={session.stopped ? 'warning-soft' : 'neutral'}>
        {session.stopped
          ? (stopReasonLabel(t, session.stopped.reason) ?? t('panels.debug.paused'))
          : t('panels.debug.running')}
      </Badge>
    </Card>
  );
}

/**
 * 点栈帧 / 断点:打开源码并定位到行(同插件 SDK editor.openFile);失败按 code 本地化提示,不静默。
 * keepFocus(VSCode ResourceNavigator 单击 / 空格 list.toggleExpand):以预览方式打开、焦点留在调试视图;否则(双击 / Enter)
 * 常驻打开并聚焦编辑器(callStackView / breakpointsView onDidOpen 按 editorOptions 的 preserveFocus / pinned 打开)。
 */
function openSource(path: string, rawLine: number, keepFocus: boolean): void {
  // DAP 行号未知时给 0:落在第 1 行(同后台定位 debug-auto-reveal 的 Math.max(line, 1))。夹取沿用「转到行」,≤ 0 从文末倒数,不先抬到 1
  // 会跳到末行
  const line = Math.max(rawLine, 1);
  // 失败处理同资源管理器打开(不是 UTF-8 → 编码选择器;二进制 / 过大按界面语言提示)
  // 常驻(preview: false):已以预览开着的 tab 转为常驻(同资源管理器 / 搜索结果双击)
  // 行超出文档(断点 / 栈帧之后文件被改短)夹到末行(同自动定位 debug-auto-reveal、⌘P);此前光标原地不动、无提示
  void openFileInEditorOrNotify(
    keepFocus
      ? [path, { line }, { preview: true }, { preserveFocus: true, clampToDocument: true }]
      : [path, { line }, { preview: false }, { clampToDocument: true }],
  );
}

/**
 * 源码位置一行(VSCode 调用栈同款):「文件名:行号」为主,父目录弱化放其后并从前截断(保留靠近文件的目录);
 * 完整「路径:行号」在 title。路径未知 → 「未知:行号」。
 */
function SourceLocation({
  path,
  line,
  emphasized = false,
}: {
  readonly path: string | undefined;
  readonly line: number;
  readonly emphasized?: boolean;
}) {
  const t = useT();
  const name = path === undefined ? t('panels.debug.unknown') : basename(path) || path;
  const parent = path === undefined || name === path ? '' : dirname(path);
  const full = path === undefined ? undefined : `${path}:${line}`;
  return (
    <span className="flex w-full min-w-0 items-baseline gap-1.5" title={full}>
      <span
        className={`max-w-[70%] shrink-0 ${FILE_NAME_TEXT_CLASS} ${emphasized ? 'text-sm font-medium text-fg' : 'text-xs text-fg-muted'}`}
      >
        {revealInvisibleChars(`${name}:${line}`)}
      </span>
      {parent !== '' && (
        <TruncateStart text={parent} title={full} style={FILE_PATH_PRE_STYLE} className="min-w-0 flex-1 text-2xs text-fg-dim">
          {revealInvisibleChars(parent)}
        </TruncateStart>
      )}
    </span>
  );
}

/**
 * 栈帧 / 断点行:整行是一个按钮(点击跳源码),右侧徽章在按钮外。title 省略时位置行即标题(断点)。
 * 打不开的帧(无源码 / 内部伪路径)不是按钮:VSCode 调用栈给这类帧加 .disabled(opacity 0.65)弱化;这里不叠透明度
 *(禁用按钮 opacity 0.5 把路径压到 2.34:1),改非交互元素 + 斜体 + 弱化文字色,各段对比度 ≥ 4.5。
 */
function SourceRow({
  title,
  detail,
  path,
  line,
  badge,
}: {
  readonly title?: string;
  readonly detail?: string;
  readonly path: string | undefined;
  readonly line: number;
  readonly badge: ReactNode;
}) {
  // 只有绝对路径能打开:适配器给的 source.path 可能是内部伪路径(如 node 内部模块),点了只会报 INVALID_PATH。
  const openable = path !== undefined && isAbsolutePath(path);
  const tooltip = path === undefined ? undefined : `${path}:${line}`;
  const content = (
    <>
      {title !== undefined && (
        <span className={`w-full truncate text-sm font-medium ${openable ? 'text-fg' : 'text-fg-muted'}`}>{title}</span>
      )}
      <SourceLocation path={path} line={line} emphasized={title === undefined} />
      {detail !== undefined && <span className="w-full truncate text-xs text-fg-muted">{detail}</span>}
    </>
  );
  return (
    <Card className="flex items-center justify-between gap-3">
      {openable ? (
        <Button
          variant="ghost"
          size="sm"
          className="min-w-0 flex-1 flex-col items-start text-left"
          // 指针单击(detail 1)预览、焦点留下;双击的第二下(detail 2)与 Enter(键盘激活 detail 0)常驻并聚焦编辑器
          onClick={(e) => openSource(path, line, e.detail === 1)}
          onKeyDown={(e) => {
            // 空格 = VSCode list.toggleExpand(叶子项 selectElement(retainCurrentFocus)):预览、焦点留下;拦下按钮原生的空格激活
            if (e.key !== ' ') return;
            e.preventDefault();
            if (!e.repeat) openSource(path, line, true);
          }}
          title={tooltip}
        >
          {content}
        </Button>
      ) : (
        // 内边距同 Button sm(--wm-space-1_5 / --wm-space-2_5),与可打开的帧左对齐
        <div
          className="flex min-w-0 flex-1 flex-col items-start px-2.5 py-1.5 text-left italic"
          data-deemphasized=""
          title={tooltip}
        >
          {content}
        </div>
      )}
      {badge}
    </Card>
  );
}

function StackSection({ session }: { readonly session: DebugSessionShadow }) {
  const t = useT();
  if (session.frames.length === 0) {
    return <EmptyState>{t('panels.debug.empty_stack')}</EmptyState>;
  }
  return (
    <div className="flex flex-col gap-2">
      {session.frames.map((frame, index) =>
        frame.presentation_hint === 'label' ? (
          // 标签帧(DAP presentationHint 'label',如 js-debug 的异步分隔 `await` / `Timeout`):VSCode callStackView 给 .stack-frame.label
          // 居中斜体、隐藏文件名与行号,行不打开源码(无可用源码)。这里画成不可聚焦的分隔行,不带位置与 #id 徽章。
          <div
            // key 带序号:标签帧的 id 可能相同(缺 id 的帧 main 回落为 0)→ React 重复 key
            key={`${index}:${frame.id}`}
            role="separator"
            aria-label={frame.name}
            title={frame.name}
            className="truncate px-2.5 text-center text-xs italic text-fg-muted"
            data-stack-frame-label=""
          >
            {frame.name}
          </div>
        ) : (
          <SourceRow
            key={`${index}:${frame.id}`}
            title={frame.name}
            path={frame.source_path}
            line={frame.line}
            badge={<Badge variant="info">#{frame.id}</Badge>}
          />
        ),
      )}
    </div>
  );
}

function VariablesSection({ session }: { readonly session: DebugSessionShadow }) {
  const t = useT();
  if (session.scopes.length === 0) {
    return <EmptyState>{t('panels.debug.empty_variables')}</EmptyState>;
  }
  // 每一停重挂(variables_reference 跨停复用,展开状态与自动加载都只属于这一停)。
  const stopSeq = session.stopped?.stopSeq ?? 0;
  return (
    <div className="flex flex-col gap-2">
      {session.scopes.map((scope, index) => (
        <ScopeCard
          key={`${session.id}\n${stopSeq}:${scope.variables_reference}`}
          session={session}
          scope={scope}
          // 同 VSCode:第一个作用域(通常是 Locals)自动展开;expensive 的不自动取。
          autoLoad={index === 0 && !scope.expensive}
        />
      ))}
    </div>
  );
}

function ScopeCard({
  session,
  scope,
  autoLoad,
}: {
  readonly session: DebugSessionShadow;
  readonly scope: DebugScope;
  readonly autoLoad: boolean;
}) {
  const t = useT();
  const loadVariables = useDebugStore((state) => state.loadVariables);
  const [loading, setLoading] = useState(false);
  const sessionId = session.id;
  const reference = scope.variables_reference;
  const loaded = useDebugStore(
    (state) => state.sessions.get(sessionId)?.variableRefs.has(reference) ?? false,
  );
  // 本作用域这棵树在这一停的展开 / 焦点记忆(切页签、面板重开后恢复;ScopeCard 按会话 + 停重挂)
  const [treeMemory] = useState(() => variableTreeMemory(stopKeyOf(session), `scope:${reference}`));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      await loadVariables(sessionId, reference);
    } finally {
      setLoading(false);
    }
  }, [loadVariables, sessionId, reference]);

  useEffect(() => {
    if (autoLoad) void load();
  }, [autoLoad, load]);

  return (
    <Card>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate text-sm font-medium text-fg">{scope.name}</div>
          <div className="text-xs text-fg-muted">
            {t('panels.debug.scope_ref', { ref: reference })}
          </div>
        </div>
        {!loaded && (
          <Button variant="secondary" size="sm" onClick={load} disabled={loading}>
            {loading
              ? t('common.loading')
              : t('panels.debug.load_scope', { scope: scope.name })}
          </Button>
        )}
      </div>
      {loaded && (
        <div
          role="tree"
          aria-label={scope.name}
          className={`mt-3 flex flex-col gap-0.5 border-t border-line pt-2 ${VARIABLE_TREE_CLIP_CLASS}`}
        >
          <VariableTreeFocusProvider memory={treeMemory}>
            <VariableList sessionId={sessionId} reference={reference} level={1} parentKey="" />
          </VariableTreeFocusProvider>
        </div>
      )}
    </Card>
  );
}

/**
 * 变量树 / 控制台结果树容器的横向裁切(同资源管理器树;VSCode workbench.list.horizontalScrolling 默认 false,list.css
 * `.monaco-list-row { overflow: hidden }`):深层节点每层 12px 缩进(paddingLeft)超过面板宽时行被撑宽,裁掉超出部分,不撑出
 * 滚动区的横向滚动、聚焦深层节点不横滚。clip 只裁横向、不可程序滚动,纵向 visible;左右各 1px 内边距(负外边距抵消位置)
 * 让行外侧 1px 焦点环不被裁掉。
 */
const VARIABLE_TREE_CLIP_CLASS = '-mx-px overflow-x-clip px-px';

/**
 * 变量树的 roving tabindex(APG Tree View / VSCode 变量视图):整棵树只有一个节点 tabindex=0,跟随焦点;
 * Tab 离开再回来回到上次的节点。节点 key = 父 key + "/" + 序号:名称(「加载更多」为父 key + "/more")。
 * pendingFocus:异步加载后要把焦点交给的节点 key(节点渲染时认领)。
 * 可 Tab 到的节点 tabStopKey 由记住的 activeKey 推出:它在树中 → 它;不在(祖先收起 / 重取后改名、消失、变成不可展开)
 * → 最近仍存在的祖先;都不在(或 null)→ 第一个节点,否则整棵树没有可 Tab 到的节点(VSCode 列表容器本身可 Tab 到)。
 * activeKey 本身不因节点卸载改写:求值后重取时子变量会暂时卸载(父节点「加载中」),取回后仍在就回到它
 * (VSCode AsyncDataTree 刷新后按 identity 恢复焦点)。
 */
interface VariableTreeFocus {
  readonly activeKey: string | null;
  readonly tabStopKey: string | null;
  readonly setActiveKey: (key: string) => void;
  readonly pendingFocus: MutableRefObject<string | null>;
  /** 节点挂载时登记 key,返回卸载时的注销函数。 */
  readonly register: (key: string) => () => void;
  /** 调试控制台的求值结果树(VSCode REPL 树 mouseSupport: false):只有可展开项是手形光标。 */
  readonly repl: boolean;
  /** 这棵树在这一停的记忆(展开的节点;activeKey 同步写入):卸载重挂(切页签 / 面板重开)后恢复。 */
  readonly memory: VariableTreeMemory;
}
const VariableTreeFocusContext = createContext<VariableTreeFocus | null>(null);

function VariableTreeFocusProvider({
  children,
  repl = false,
  memory: memoryProp,
}: {
  readonly children: ReactNode;
  readonly repl?: boolean;
  readonly memory: VariableTreeMemory;
}) {
  const [memory] = useState(memoryProp);
  const [activeKey, setActiveKeyState] = useState<string | null>(memory.activeKey);
  const [tabStopKey, setTabStopKey] = useState<string | null>(memory.activeKey);
  const pendingFocus = useRef<string | null>(null);
  const mountedKeys = useRef(new Set<string>());
  const activeKeyRef = useRef<string | null>(memory.activeKey);
  const resolveScheduled = useRef(false);
  const setActiveKey = useCallback(
    (key: string) => {
      memory.activeKey = key;
      activeKeyRef.current = key;
      setActiveKeyState(key);
      setTabStopKey(key);
    },
    [memory],
  );
  const register = useCallback((key: string) => {
    // 同一次提交里的卸载 / 挂载都完成后再统一判断一次(子孙先于或晚于祖先注销都不影响);结果不变时 setState 不重渲染
    const scheduleResolve = () => {
      if (resolveScheduled.current) return;
      resolveScheduled.current = true;
      queueMicrotask(() => {
        resolveScheduled.current = false;
        const current = activeKeyRef.current;
        if (current === null || mountedKeys.current.has(current)) {
          setTabStopKey(current);
          return;
        }
        let fallback: string | null = null;
        for (const k of mountedKeys.current) {
          if (current.startsWith(`${k}/`) && (fallback === null || k.length > fallback.length)) fallback = k;
        }
        setTabStopKey(fallback);
      });
    };
    mountedKeys.current.add(key);
    scheduleResolve();
    return () => {
      mountedKeys.current.delete(key);
      scheduleResolve();
    };
  }, []);
  const value = useMemo(
    () => ({ activeKey, tabStopKey, setActiveKey, pendingFocus, register, repl, memory }),
    [activeKey, tabStopKey, setActiveKey, register, repl, memory],
  );
  return <VariableTreeFocusContext.Provider value={value}>{children}</VariableTreeFocusContext.Provider>;
}

/** 树节点的焦点接线:是否可 Tab 到、获得焦点时记为 active、认领异步加载后的待定焦点。 */
function useTreeItemFocus(key: string, first: boolean) {
  const focus = useContext(VariableTreeFocusContext)!;
  const ref = useRef<HTMLDivElement>(null);
  const { register } = focus;
  useLayoutEffect(() => register(key), [register, key]);
  useEffect(() => {
    if (focus.pendingFocus.current !== key) return;
    focus.pendingFocus.current = null;
    if (ref.current) focusTreeItem(ref.current);
  });
  return {
    focus,
    props: {
      ref,
      tabIndex: focus.tabStopKey === key || (focus.tabStopKey === null && first) ? 0 : -1,
      onFocus: (e: { target: EventTarget; currentTarget: EventTarget }) => {
        if (e.target === e.currentTarget) focus.setActiveKey(key);
      },
    },
  };
}

/**
 * 键盘把焦点移到树节点:不用原生 focus 滚动(完全不可见时居中、比视口高时不滚,且按含展开子节点的整个节点算),
 * 改为只按节点自身那一行做最小 reveal(VSCode list.reveal:出视口贴边,可见不滚)。
 * 变量节点的行是第一个子元素(其后是展开的子节点 group);「加载更多」节点本身就是一行(无子元素)。
 */
function focusTreeItem(item: HTMLElement): void {
  item.focus({ preventScroll: true });
  revealInScrollParent((item.firstElementChild as HTMLElement | null) ?? item);
}

/**
 * 树节点共用的键盘:↑↓ 在可见节点间移动,Home / End 到首 / 末可见节点(VSCode list.focusFirst / focusLast),
 * ← 回到父节点;其余键交给 onKey(返回是否处理)。节点嵌套:只处理焦点所在的这一层,不冒泡到父节点。
 */
function handleTreeItemKey(e: KeyboardEvent<HTMLDivElement>, onKey: (key: string) => boolean): void {
  if (e.target !== e.currentTarget) return;
  // 带 ⌘ / Ctrl / Alt 的方向 / 首末键不归树(VSCode 列表键位要求修饰键完全匹配):不处理、不截住,交给全局绑定(⌥⌘← / ⌥⌘→ 切编辑器)
  if ((e.metaKey || e.ctrlKey || e.altKey) && /^(Arrow(Up|Down|Left|Right)|Home|End)$/.test(e.key)) return;
  const self = e.currentTarget;
  const focusItem = (item: HTMLElement | null | undefined) => {
    if (item) focusTreeItem(item);
  };
  const move = (delta: number) => {
    const items = visibleTreeItems(self);
    focusItem(items[items.indexOf(self) + delta]);
  };
  if (e.key === 'ArrowDown') move(1);
  else if (e.key === 'ArrowUp') move(-1);
  else if (e.key === 'Home') focusItem(visibleTreeItems(self)[0]);
  else if (e.key === 'End') focusItem(visibleTreeItems(self).at(-1));
  else if (!onKey(e.key)) {
    if (e.key !== 'ArrowLeft') return;
    focusItem(self.parentElement?.closest<HTMLElement>('[role="treeitem"]'));
  }
  e.preventDefault();
  e.stopPropagation();
}

/** 某 reference(作用域或对象变量)下已加载的变量,满页时末尾「加载更多」。作用域与展开的子节点共用。 */
function VariableList({
  sessionId,
  reference,
  level,
  parentKey,
}: {
  readonly sessionId: string;
  readonly reference: number;
  readonly level: number;
  readonly parentKey: string;
}) {
  const t = useT();
  const loadMoreVariables = useDebugStore((state) => state.loadMoreVariables);
  const [loadingMore, setLoadingMore] = useState(false);
  const moreKey = `${parentKey}/more`;
  const more = useTreeItemFocus(moreKey, false);
  const variables = useDebugStore(
    (state) => state.sessions.get(sessionId)?.variableRefs.get(reference) ?? EMPTY_VARIABLES,
  );
  // main 每页有上限,满页回 next_start → 显示「加载更多」把后续页追加到本 reference 下。
  const hasMore = useDebugStore(
    (state) => state.sessions.get(sessionId)?.variableNextStart?.has(reference) ?? false,
  );

  const loadMore = async () => {
    if (loadingMore) return;
    const el = more.props.ref.current;
    const hadFocus = el !== null && el.ownerDocument.activeElement === el;
    const before = variables.length;
    setLoadingMore(true);
    try {
      await loadMoreVariables(sessionId, reference);
    } finally {
      setLoadingMore(false);
    }
    // VSCode:加载更多后焦点到新加载的第一项(「加载更多」可能随末页消失,焦点不掉到 body)
    const loaded = useDebugStore.getState().sessions.get(sessionId)?.variableRefs.get(reference);
    const first = loaded?.[before];
    if (hadFocus && first !== undefined) {
      const key = `${parentKey}/${before}:${first.name}`;
      more.focus.pendingFocus.current = key;
      more.focus.setActiveKey(key);
    }
  };

  return (
    <>
      {variables.map((variable, index) => (
        <VariableNode
          key={`${index}:${variable.name}`}
          sessionId={sessionId}
          variable={variable}
          level={level}
          nodeKey={`${parentKey}/${index}:${variable.name}`}
          first={level === 1 && index === 0}
        />
      ))}
      {hasMore && (
        // 「加载更多」是树节点(VSCode 变量视图同):方向键可到达,Enter / 空格加载下一页
        <div
          role="treeitem"
          aria-level={level}
          aria-disabled={loadingMore || undefined}
          {...more.props}
          // 手形光标同变量行(VSCode list.css `.monaco-list.mouse-support .monaco-list-row { cursor: pointer }`)
          className="cursor-pointer rounded text-xs text-accent outline-none hover:bg-hover focus-visible:ring-1 focus-visible:ring-focus-ring"
          style={{ paddingLeft: `calc(${indentOf(level)} + 0.75rem + 0.375rem)` }}
          onKeyDown={(e) =>
            handleTreeItemKey(e, (key) => {
              if (key !== 'Enter' && key !== ' ') return false;
              void loadMore();
              return true;
            })
          }
          onClick={(e) => {
            // 不冒泡成父节点的展开 / 收起
            e.stopPropagation();
            void loadMore();
          }}
        >
          {loadingMore ? t('common.loading') : t('panels.debug.load_more')}
        </div>
      )}
    </>
  );
}

const indentOf = (level: number): string => `${(level - 1) * 12}px`;

/** 同一棵树里当前渲染(= 可见)的全部节点,按文档顺序。 */
function visibleTreeItems(from: HTMLElement): HTMLElement[] {
  const tree = from.closest('[role="tree"]');
  return tree ? Array.from(tree.querySelectorAll<HTMLElement>('[role="treeitem"]')) : [];
}

/**
 * 变量树节点(WAI-ARIA tree):variables_reference > 0 的对象变量可展开,展开时按需加载子变量(loadVariables 同一停内
 * 有缓存)。键盘同 VSCode / APG:↑↓ 移动,→ 展开 / 进入第一个子节点,← 收起 / 回到父节点,Enter 切换。
 */
function VariableNode({
  sessionId,
  variable,
  level,
  nodeKey,
  first,
  hideName = false,
}: {
  readonly sessionId: string;
  readonly variable: DebugVariable;
  readonly level: number;
  readonly nodeKey: string;
  readonly first: boolean;
  /** 只显示值(调试控制台的求值结果:没有变量名)。 */
  readonly hideName?: boolean;
}) {
  const t = useT();
  const { focus, props: focusProps } = useTreeItemFocus(nodeKey, first);
  const loadVariables = useDebugStore((state) => state.loadVariables);
  const childRef = variable.variables_reference ?? 0;
  const expandable = childRef > 0;
  // 展开状态同时记进这棵树的记忆:切页签 / 面板重开重挂后恢复(子变量不在缓存时下面的 effect 照样去取)
  const [expanded, setExpandedState] = useState(() => focus.memory.expanded.has(nodeKey));
  const setExpanded = (open: boolean): void => {
    if (open) focus.memory.expanded.add(nodeKey);
    else focus.memory.expanded.delete(nodeKey);
    setExpandedState(open);
  };
  // 重取后变成不可展开(对象 → 基本类型,reference 0)→ 清掉展开状态(渲染期调整;VSCode 不保留不可展开节点的展开,
  // 之后又变回对象也不自动展开),否则会用 reference 0 取子变量并一直「Loading」
  if (expanded && !expandable) setExpanded(false);
  const childrenLoaded = useDebugStore(
    (state) => state.sessions.get(sessionId)?.variableRefs.has(childRef) ?? false,
  );

  // 展开中而子变量不在缓存(刚展开;或控制台求值后重取变量丢了缓存)→ 取子变量(VSCode updateViews 保留展开并重取已展开节点的子项)
  // 取失败(已提示)→ 收起,不一直停在「Loading」(VSCode fetchVariables 失败时子项位置显示错误,不转圈);再展开即重试
  useEffect(() => {
    if (!expanded || !expandable || childrenLoaded) return;
    let current = true;
    void loadVariables(sessionId, childRef).then(() => {
      if (current && !useDebugStore.getState().sessions.get(sessionId)?.variableRefs.has(childRef)) setExpanded(false);
    });
    return () => {
      current = false;
    };
    // setExpanded 只写本节点状态与树记忆(每次渲染新建,不作依赖)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, expandable, childrenLoaded, loadVariables, sessionId, childRef]);

  const setOpen = (open: boolean) => {
    if (!expandable) return;
    // 收起:焦点记忆在其子孙上 → 回到本节点(否则整棵树没有可 Tab 到的节点)
    if (!open && focus.activeKey?.startsWith(`${nodeKey}/`)) focus.setActiveKey(nodeKey);
    setExpanded(open);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const self = e.currentTarget;
    handleTreeItemKey(e, (key) => {
      if (key === 'ArrowRight') {
        if (expandable && !expanded) setOpen(true);
        else if (expanded) {
          const child = self.querySelector<HTMLElement>('[role="treeitem"]');
          if (child) focusTreeItem(child);
        }
        return true;
      }
      if (key === 'ArrowLeft' && expanded) {
        setOpen(false);
        return true;
      }
      if (key === 'Enter') {
        setOpen(!expanded);
        return true;
      }
      // 空格 = VSCode list.toggleExpand:可展开项切换展开;不可展开项也截住(不滚动面板)
      if (key === ' ') {
        if (expandable) setOpen(!expanded);
        return true;
      }
      return false;
    });
  };

  return (
    <div
      role="treeitem"
      aria-level={level}
      aria-expanded={expandable ? expanded : undefined}
      // APG:展开中、子节点还没加载到 → aria-busy
      aria-busy={expanded && !childrenLoaded ? true : undefined}
      aria-label={hideName ? variable.value : `${variable.name}: ${variable.value}`}
      {...focusProps}
      className="rounded outline-none focus-visible:ring-1 focus-visible:ring-focus-ring"
      onKeyDown={onKeyDown}
      onClick={(e) => {
        e.stopPropagation();
        setOpen(!expanded);
      }}
    >
      <div
        // 变量视图(VSCode mouse-support 列表)每行手形;调试控制台结果树(REPL 树 mouseSupport: false,repl.css 只给
        // `.monaco-tl-twistie.collapsible + .monaco-tl-contents` cursor: pointer)只有可展开项手形,叶子行箭头
        className={`grid ${focus.repl && !expandable ? 'cursor-default' : 'cursor-pointer'} items-center gap-x-1.5 rounded text-xs hover:bg-hover ${
          hideName ? 'grid-cols-[0.75rem_minmax(0,1fr)]' : 'grid-cols-[0.75rem_minmax(0,1fr)_minmax(0,1fr)]'
        }`}
        style={{ paddingLeft: indentOf(level) }}
      >
        <span className="text-2xs text-fg-dim" aria-hidden="true">
          {expandable ? (expanded ? '▾' : '▸') : ''}
        </span>
        {!hideName && (
          <span className="truncate text-fg" title={variable.name}>
            {variable.name}
          </span>
        )}
        <span className={`truncate ${hideName ? 'text-fg' : 'text-fg-muted'}`} title={variable.value}>
          {variable.value}
        </span>
      </div>
      {expanded && (
        <div role="group" className="flex flex-col gap-0.5">
          {childrenLoaded ? (
            <VariableList sessionId={sessionId} reference={childRef} level={level + 1} parentKey={nodeKey} />
          ) : (
            // 视觉提示;读屏经父节点 aria-busy 得知(不是树节点,方向键不经过)
            <div aria-hidden="true" className="text-xs text-fg-dim" style={{ paddingLeft: indentOf(level + 1) }}>
              {t('common.loading')}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function BreakpointsSection({ session }: { readonly session: DebugSessionShadow }) {
  const t = useT();
  const rows = useMemo(() => [...session.breakpoints].sort(compareBreakpoints), [session.breakpoints]);
  if (rows.length === 0) {
    return <EmptyState>{t('panels.debug.empty_breakpoints')}</EmptyState>;
  }
  return (
    <div className="flex flex-col gap-2">
      {rows.map((breakpoint) => {
        // VSCode getBreakpointMessageAndIcon:未验证 → adapter 的提示,没有则「未验证的断点」。形如 `a.b` 的提示是 adapter
        // 未本地化的键(js-debug 父连接回 `breakpoint.provisionalBreakpoint`),不显示。
        const message = breakpoint.message && !isMessageKey(breakpoint.message) ? breakpoint.message : undefined;
        const detail = message ?? (breakpoint.verified ? undefined : t('panels.debug.breakpoint.unverified'));
        return (
          <SourceRow
            key={`${breakpoint.file}:${breakpoint.line}`}
            {...(detail !== undefined ? { detail } : {})}
            path={breakpoint.file}
            line={breakpoint.line}
            badge={
              <Badge variant={breakpoint.verified ? 'success-soft' : 'warning-soft'}>
                {breakpoint.verified
                  ? t('panels.debug.breakpoint.verified')
                  : t('panels.debug.breakpoint.pending')}
              </Badge>
            }
          />
        );
      })}
    </div>
  );
}

/**
 * 断点列表顺序:文件名、行、列(Ported from microsoft/vscode src/vs/workbench/contrib/debug/common/debugModel.ts
 * sortAndDeDup:按 basename localeCompare,再行、列;
 * 同名不同目录的文件再按完整路径,使同一文件的断点连在一起)。
 */
function compareBreakpoints(a: DebugBreakpoint, b: DebugBreakpoint): number {
  if (a.file !== b.file) {
    return (basename(a.file) || a.file).localeCompare(basename(b.file) || b.file) || a.file.localeCompare(b.file);
  }
  if (a.line !== b.line) return a.line - b.line;
  return (a.column ?? 0) - (b.column ?? 0);
}

/** adapter 回的提示是未本地化的消息键(点分标识符,如 `breakpoint.provisionalBreakpoint`),不是给人看的文案。 */
function isMessageKey(message: string): boolean {
  return /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)+$/.test(message);
}
