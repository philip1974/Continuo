// 全局 CoApp 实例(M-Plugin v1)。
// 单例:registry 在此创建,贡献点跨整个 app 共享;Plugin 通过 app 字段访问。
//
// 后续(v2+)若加 events / fs / log 等,在此扩 CoApp 接口与实例。

import { CommandRegistry } from './registries/CommandRegistry';
import { EventBus } from './EventBus';
import { EditorActionRegistry } from './registries/EditorActionRegistry';
import { ExplorerContextMenuRegistry } from './registries/ExplorerContextMenuRegistry';
import { ExplorerDecoratorRegistry } from './registries/ExplorerDecoratorRegistry';
import { IpcPluginDataStore } from './PluginDataStore';
import { PanelRegistry } from './registries/PanelRegistry';
import { PluginMcpRegistry } from './registries/PluginMcpRegistry';
import { RibbonRegistry } from './registries/RibbonRegistry';
import { SettingItemRegistry } from './registries/SettingItemRegistry';
import { SettingTabRegistry } from './registries/SettingTabRegistry';
import { StatusBarRegistry } from './registries/StatusBarRegistry';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { createIpcPluginMcpUpstream } from './plugin-mcp-upstream';
import {
  findPluginOpenedTab,
  openFileByPath,
  openFileWithContent,
  type FileOpResult,
  type OpenFileOptions,
  type OpenFileResult,
} from '@/panels/Editor/editor-file-actions';
import { mapFsCodeToEditorCode } from './editor-open-codes';
import { ensurePluginOpenedTabTracking, releasePluginOpenedPath } from './plugin-opened-tabs';
import {
  findEditorFileTabById,
  findEditorFileTabByPath,
} from '@/panels/Editor/editor-tab-lookup';
import { preloadCodeEditorEngine } from '@/panels/Editor/editor-engine-loaders';
import { revealInMarkdown, type MarkdownRevealOutcome } from '@/panels/Editor/markdown-reveal-registry';
import { captureEditorFocusIntent, type EditorFocusIntent } from '@/panels/Editor/editor-focus-registry';
import {
  navigationSelectionAtLine,
  notifyEditorSelection,
  recordNavigationOrigin,
} from '@/panels/Editor/navigation-history';
import type { SymbolRevealType } from '@/panels/Editor/reveal-near-top';
import type { EditorView } from '@codemirror/view';
import { isAbsolutePath } from '@/lib/path-cross';
import { isUntitledPath, searchEditorUntitledNumberOf } from '../../electron/shared/untitled';
import { textGotoLineDoc, validateDocumentPosition, type GotoLineRequest } from './quick-open/goto-line';
import { getUserActivationGen, useEditorStore, usesMilkdownEngine } from '@/stores/editor.store';
import { errorMessage } from '../../electron/shared/error-message';
import { openOrFocusPanel } from '@/shell/dock/dock-api-ref';
import { notify } from '@/notifications/notify';
import { isNotifyLevel } from '../../electron/shared/notify-channels';
import type {
  CoApp,
  CoDockApi,
  CoHostEditorApi,
  CoNotificationsApi,
  CoWorkspaceApi,
  EditorOpenOptions,
  EditorOpenResult,
} from './types';
import { editorFileDeps } from '@/panels/Editor/editor-file-deps';
import { APP_VERSION } from '@/lib/app-version';

// Workspace API — minimal v0.1 surface exposing the current renderer
// window's workspace root (null when no folder open). Plugins use this for
// project-scope features (e.g. resolving project skills root, project
// terminal cwd). Per-window because each Continuo window has its own root.
const workspace: CoWorkspaceApi = {
  async getRoot() {
    return useWorkspaceStore.getState().root;
  },
};

// v5 Phase 4:Plugin → MCP bridge — registry 持 IPC upstream,
// dispose 时通过 preload.pluginMcp.unregisterTool 上行,renderer 启动时
// 在 main-app.ts 订阅 onInvoke 把反向调用路由到 registry.invokeLocal。
const pluginMcpRegistry = new PluginMcpRegistry(
  createIpcPluginMcpUpstream(),
);


/**
 * 等待 viewKey 的 CodeMirror view 挂载,并确认返回时它仍是当前注册的 view(waitForViewRef
 * resolve 到续体之间隔 microtask,期间可能被替换);被替换则按新值再等一次。
 */
async function waitForCurrentView(viewKey: string): Promise<EditorView | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const view = await useEditorStore.getState().waitForViewRef(viewKey, 500);
    if (!view) return null;
    if (useEditorStore.getState().viewRefs.get(viewKey) === view) return view;
  }
  return null;
}

const OPENED: FileOpResult = { ok: true, data: undefined };

const invalidPathResult = {
  ok: false,
  code: 'INVALID_PATH',
  message: 'path must be absolute',
} as const;

/** 宿主内部「打开并定位」的定位方式。 */
export interface EditorRevealOptions {
  /**
   * 行列越界时夹到文档范围(行 → 第 1 行 / 最后一行,列 → 行尾),而不是只打开不定位(⌘P `文件:行`,VSCode 同;与 ⌃G 转到行同一
   * 夹取规则 clampGotoLine)。缺省 false:越界报 line-out-of-range(插件 API 契约)。BDD: src/__tests__/quick-open-file-line/
   */
  readonly clampToDocument?: boolean;
  /**
   * 定位后不把焦点移进编辑器(VSCode openEditor preserveFocus:调试停下时打开停止位置,用户正在别处打字不被打断;
   * BDD: src/__tests__/debug-user-controls/)。缺省 false:定位并聚焦。
   */
  readonly preserveFocus?: boolean;
  /**
   * 用户操作那一刻记下的焦点意图(调用前已有 await 的入口传入,如 Markdown `#L` 链接);缺省在调用时记。定位时焦点已被用户移到
   * 别处的输入框 → 只定位不聚焦(VSCode doOpenEditor shouldRestoreFocus;BDD: src/__tests__/editor-focus-on-open/)。
   */
  readonly focusIntent?: EditorFocusIntent;
  /**
   * 定位的滚动方式(代码编辑器):缺省 center(居中);nearTopIfOutside = 目标在视口内不滚、在外滚到靠上(转到定义:VSCode
   * goToCommands _openReference 的 NearTopIfOutsideViewport;BDD: src/__tests__/editor-go-to-definition/)。
   */
  readonly reveal?: SymbolRevealType;
  /**
   * 调用方已在打开之前记下跳转前的位置(Markdown 锚点链接:先打开、后定位)→ 这里不再按活动编辑器补记(此时活动的已是目标)。
   * 缺省 false:带行号打开前先记下跳转前的位置(recordNavigationOrigin;BDD: src/__tests__/editor-navigation-history/)。
   */
  readonly originRecorded?: boolean;
  /** 同文档 `#片段` 链接跳转(Markdown 预览里目标滚到顶部,见 MarkdownRevealTarget.fragmentNavigation)。 */
  readonly fragmentNavigation?: boolean;
}

/**
 * 宿主内部「打开并定位」的结果:失败保留宿主错误码(FS_UNKNOWN_ENCODING / FS_NOT_UTF8 / FS_FILE_TOO_LARGE …),调用方据此弹编码
 * 选择器、按界面语言提示原因(openFileOrNotify)。只有插件 API(editor.openFile)按 SDK 契约收窄(mapFsCodeToEditorCode)。
 * BDD: src/__tests__/editor-text-encoding/(open-at-line-encoding.spec.ts)
 */
export type HostEditorOpenResult =
  | Extract<EditorOpenResult, { readonly ok: true }>
  | { readonly ok: false; readonly code: string; readonly message: string };

/** 插件 API 的结果:失败码收窄到 SDK 契约(其余归 EXCEPTION、message 保留)。 */
function toPluginOpenResult(r: HostEditorOpenResult): EditorOpenResult {
  return r.ok ? r : { ok: false, code: mapFsCodeToEditorCode(r.code), message: r.message };
}

/**
 * 宿主内部的「打开并定位」(同 editor.openFile),可指定打开方式(OpenFileOptions.preview:搜索结果单击以预览方式、⌘P 常驻;
 * BDD: src/__tests__/editor-preview-tab/)与定位方式(EditorRevealOptions)。插件 API 不暴露这两项。
 */
export async function openFileInEditor(
  path: string,
  opts: EditorOpenOptions | undefined,
  openOpts?: OpenFileOptions,
  revealOpts?: EditorRevealOptions,
): Promise<HostEditorOpenResult> {
  if (!isAbsolutePath(path)) return invalidPathResult;
  // 读盘期间被更晚的用户选择超越(只在后台加入)且之后又有用户选择(如用户自己切回该 tab)→ 不再跳行 / 聚焦(VSCode 被取代的
  // openEditor 不再应用选区)。超越它的打开随后失败、之后没有别的用户选择 → 仍定位(它仍是最后一次有效的定位请求)
  let supersededAt: number | null = null;
  const onSuperseded = (): void => {
    supersededAt = getUserActivationGen();
    openOpts?.onSuperseded?.();
  };
  return openInEditor(
    path,
    opts,
    undefined,
    () => openFileByPath(path, editorFileDeps, { ...openOpts, onSuperseded }),
    revealOpts?.clampToDocument === true,
    revealOpts?.preserveFocus === true ? null : revealOpts?.focusIntent,
    revealOpts?.reveal,
    revealOpts?.originRecorded === true,
    revealOpts?.fragmentNavigation === true,
    () => supersededAt !== null && getUserActivationGen() !== supersededAt,
  );
}

/** 无标题项在弹窗打开期间已被关掉(不在任何 tab 里;没有磁盘文件可读)。 */
const untitledClosedResult = { ok: false, code: 'FS_NOT_FOUND', message: 'untitled editor is closed' } as const;

/**
 * 打开着的无标题编辑器(⌘P 编辑器历史里的 `untitled:` 项)切过去并定位,行列越界按 revealOpts 夹取 —— VSCode 同:历史里的
 * untitled 编辑器带 selection 打开(QuickAccess openAnything → openEditor(input, { selection }))。`untitled:` 不是磁盘路径,
 * 不经 openFileInEditor(插件 API 契约只收绝对路径,否则 INVALID_PATH)。未保存的搜索编辑器没有可定位的文本视图(⌃G 同样不支持)
 * → 只切换、不带行列。已不在任何 tab 里 → FS_NOT_FOUND(不读盘)。BDD: src/__tests__/quick-open-file-line/
 */
export async function openUntitledInEditor(
  path: string,
  opts: EditorOpenOptions | undefined,
  openOpts?: OpenFileOptions,
  revealOpts?: EditorRevealOptions,
): Promise<HostEditorOpenResult> {
  if (!isUntitledPath(path)) return invalidPathResult;
  return openInEditor(
    path,
    searchEditorUntitledNumberOf(path) === null ? opts : undefined,
    undefined,
    async () =>
      findEditorFileTabByPath(useEditorStore.getState().tabs, path) === null
        ? untitledClosedResult
        : openFileByPath(path, editorFileDeps, openOpts),
    revealOpts?.clampToDocument === true,
    revealOpts?.preserveFocus === true ? null : revealOpts?.focusIntent,
  );
}

const editor: CoHostEditorApi = {
  openFile: async (path, opts) => toPluginOpenResult(await openFileInEditor(path, opts)),
  // 安全:插件发起的 openFile 由 scoped app 先经主进程「持锁校验 + 读取」,再用这份内容开标签(见 CoHostEditorApi)。
  // 那次读取在主进程记下的一份「插件打开的路径」归这里处置:新建了标签 → 交给标签(关闭时释放,见
  // plugin-opened-tabs);否则当即释放。
  async openVerifiedFile(canonicalPath, content, opts, requestedPath) {
    ensurePluginOpenedTabTracking();
    let adopted = false;
    try {
      if (!isAbsolutePath(canonicalPath)) return invalidPathResult;
      return toPluginOpenResult(
        await openInEditor(canonicalPath, opts, requestedPath, async () => {
          const r = await openFileWithContent(canonicalPath, content, requestedPath);
          if (!r.ok) return r;
          adopted = r.data;
          return OPENED;
        }),
      );
    } finally {
      if (!adopted) releasePluginOpenedPath(canonicalPath);
    }
  },
};

/**
 * 每个路径最近一次**已打开成功**的带位置请求的发起序号:同一文件连点两条、读盘乱序返回时,被更晚发起且已打开成功的请求
 * 超越的旧定位放弃(后点的那条胜出);更晚的那次打开失败则不压制先前的定位。
 */
const latestRevealByPath = new Map<string, number>();
const REVEAL_PATHS_MAX = 256;
let revealSeq = 0;

async function openInEditor(
  path: string,
  opts: EditorOpenOptions | undefined,
  /** 插件原路径(openVerifiedFile):找标签跳行与打开时的判重同一口径(findPluginOpenedTab)。 */
  requestedPath: string | undefined,
  /** 打开;成功结果带 path(openFileByPath:实际打开 / 切换到的标签路径,可能与 path 只差大小写)→ 按它找标签。 */
  open: () => Promise<FileOpResult | OpenFileResult>,
  /** 行列越界时夹到文档范围(见 EditorRevealOptions.clampToDocument)。 */
  clamp = false,
  /**
   * 定位后是否聚焦:null = 不聚焦(EditorRevealOptions.preserveFocus);否则按焦点意图(缺省在这里、打开的 await 之前记)
   * 判断 —— 打开 / 读盘期间焦点被用户移到别处的输入框 → 只定位不聚焦。
   */
  focusIntent: EditorFocusIntent | null = captureEditorFocusIntent(),
  /** 代码编辑器定位的滚动方式(见 EditorRevealOptions.reveal)。 */
  reveal?: SymbolRevealType,
  /** 调用方已记下跳转前的位置(见 EditorRevealOptions.originRecorded)。 */
  originRecorded = false,
  /** 同文档 `#片段` 链接跳转(见 EditorRevealOptions.fragmentNavigation)。 */
  fragmentNavigation = false,
  /** 这次打开读盘期间被更晚的用户选择超越、之后又有用户选择 → 不跳行(定位前复核)。 */
  openSuperseded: () => boolean = () => false,
): Promise<HostEditorOpenResult> {
  // 带位置打开(VSCode TextEditorSelectionSource.NAVIGATION):活动编辑器是 Markdown 编辑 / 预览 → 先记下跳转前所在的源码行 ——
  // 其光标不经 CodeMirror 选区记录,不先记则同文档相距 < 10 行的目标会替换掉只记了文件的当前这条(代码编辑器的光标已在栈里)
  if (opts?.line !== undefined && !originRecorded) {
    const before = useEditorStore.getState();
    const from = before.activeTabId === null ? null : findEditorFileTabById(before.tabs, before.activeTabId);
    if (from && usesMilkdownEngine(from.filePath, from)) recordNavigationOrigin();
  }
  const seq = opts?.line === undefined ? 0 : ++revealSeq;
  const superseded = (): boolean => seq !== 0 && (latestRevealByPath.get(path) ?? 0) > seq;
  let openResult;
  try {
    openResult = await open();
  } catch (err) {
    return {
      ok: false,
      code: 'EXCEPTION',
      message: errorMessage(err),
    };
  }

  // 失败码原样交给调用方(宿主入口按它弹编码选择器 / 本地化;插件 API 由 toPluginOpenResult 收窄)
  if (!openResult.ok) return { ok: false, code: openResult.code, message: openResult.message };

  if (opts?.line === undefined) {
    return { ok: true, lineApplied: false, reason: 'no-line-arg' };
  }
  if (superseded() || openSuperseded()) return { ok: true, lineApplied: false, reason: 'tab-not-mounted' };
  // 只增不减(中间穿插别的文件也不丢);条目数有界:超了丢最早登记的
  latestRevealByPath.delete(path);
  latestRevealByPath.set(path, seq);
  if (latestRevealByPath.size > REVEAL_PATHS_MAX) latestRevealByPath.delete(latestRevealByPath.keys().next().value!);
  const target = { ...opts, line: opts.line };

  // 跨平台(复查 P2,X10 的 SDK 兄弟):用平台感知 pathEquals 找已开 tab —— Windows
  // 上插件传的 path 与既有 tab id 仅大小写不同时,openFileByPath(X10)已切到既有 tab,但
  // 这里若用 `t.id === path` 找不到 activeTab、waitForViewRef 用错 key → 行号跳转失败。
  // viewRef 必须用**已开 tab 的真实 id**(大小写可能不同)查。
  const state = useEditorStore.getState();
  const openedPath = 'path' in openResult ? openResult.path : path;
  const activeTab =
    requestedPath === undefined
      ? findEditorFileTabByPath(state.tabs, openedPath)
      : findPluginOpenedTab(state.tabs, path, requestedPath);
  const viewKey = activeTab?.id ?? path;
  // 按标签实际的打开路径判引擎(与 EditorPanel 同口径):经链接打开时其扩展名可能与 canonical 不同。
  const inMilkdown = usesMilkdownEngine(activeTab?.filePath ?? path, activeTab ?? null);
  if (activeTab && inMilkdown) {
    // Markdown 编辑 / 预览(Milkdown):视图就绪后按源码行 / 列定位并选中(在文件中查找打开结果;BDD: src/__tests__/search-open-markdown/)
    let outcome: MarkdownRevealOutcome;
    // 按源码行定位:夹取也按标签的源码文本
    const at: GotoLineRequest = clamp ? validateDocumentPosition(target, textGotoLineDoc(activeTab.content)) : target;
    try {
      outcome = await revealInMarkdown(viewKey, {
        line: at.line,
        column: at.column,
        length: opts.length,
        ...(fragmentNavigation ? { fragmentNavigation } : {}),
        // 等视图期间被超越后又有用户选择(如用户自己切回该 tab)→ 不按这次的旧请求定位(同下方代码编辑器分支)
        stillWanted: () => !superseded() && !openSuperseded(),
        // 视图就绪、定位那一刻才判断(读盘 / 挂载期间焦点可能被用户移走);判定聚焦(视图紧接着获焦)→ 用户发起时激活编辑器所在
        // 窗口(搜索结果 / 链接 / 转到定义…打开到另一窗口的编辑器;程序来源只移到最上层,见 EditorFocusIntent.activateWindow)
        focus:
          focusIntent === null
            ? false
            : () => {
                const focus = focusIntent.shouldFocus(state.activeGroupId);
                if (focus) focusIntent.activateWindow(state.activeGroupId);
                return focus;
              },
      });
    } catch (err) {
      return { ok: false, code: 'EXCEPTION', message: errorMessage(err) };
    }
    if (outcome === 'applied') {
      // 定位不经 CodeMirror 选区:目标位置在这里按源码行记,来源同代码编辑器分支(navigation:相距 < 10 行也新记一条)
      notifyEditorSelection(
        useEditorStore.getState().activeGroupId,
        activeTab.id,
        navigationSelectionAtLine(at.line),
        undefined,
        false,
        'navigation',
      );
      return { ok: true, lineApplied: true };
    }
    return { ok: true, lineApplied: false, reason: outcome === 'out-of-range' ? 'line-out-of-range' : 'tab-not-mounted' };
  }

  // perf E1:scrollToLine 运行时依赖 @codemirror/view。co-app 在 main-app 启动路径上,静态
  // import 会把整套 CodeMirror 拖进启动包、破坏 Editor 懒加载边界,故动态 import。
  // 冷加载(复审 #1):Editor 面板与 CodeEditor 是串行两级 lazy chunk,固定 500ms 的挂载等待
  // 可能在 chunk 下载期间就超时 → 永久漏跳。先并行拉齐 scrollToLine 与 CodeEditor 引擎 chunk,
  // 模块就绪后才开始有界等待:剩余工作只有 React 提交 + EditorView 构造,500ms 足够;热路径
  // 模块均已缓存,只多几个 microtask。
  // 并发(复审 #2):view 在模块就绪**之后**取,并按当前注册值复核 —— 加载期间切 tab / 切 mode
  // 销毁的旧 view 不会被跳行(destroy 后 dispatch 不抛错,会谎报成功)。
  // 错误契约(复审 #4):chunk 加载失败 / 跳行抛错同样映射为 EXCEPTION 结果,不让 openFile reject。
  let outcome: ReturnType<
    typeof import('@/panels/Editor/scrollToLine').scrollToLine
  >;
  try {
    const [{ scrollToLine }] = await Promise.all([
      import('@/panels/Editor/scrollToLine'),
      preloadCodeEditorEngine(),
    ]);
    const view = await waitForCurrentView(viewKey);
    if (!view) {
      return { ok: true, lineApplied: false, reason: 'tab-not-mounted' };
    }
    // 并发(复审 r3 #2):切 tab / Source→Edit 时 store 同步变化,但旧 view 要到 useEffect
    // cleanup 才 unregister —— 这一窗口内 Map 里仍是将被销毁的旧 view。跳行前紧挨着按 store
    // 当前态复核:目标仍为活动 tab、仍处 CodeMirror 模式(与上方 inMilkdown 同口径)。
    const now = useEditorStore.getState();
    const nowTab = findEditorFileTabById(now.tabs, viewKey);
    if (usesMilkdownEngine(nowTab?.filePath ?? path, nowTab)) {
      return { ok: true, lineApplied: false, reason: 'milkdown-engine' };
    }
    if (superseded() || openSuperseded() || now.activeTabId !== viewKey || now.viewRefs.get(viewKey) !== view) {
      return { ok: true, lineApplied: false, reason: 'tab-not-mounted' };
    }
    const at: GotoLineRequest = clamp ? validateDocumentPosition(target, view.state.doc) : target;
    // 焦点意图判否(preserveFocus,或打开期间焦点被用户移到别处的输入框)→ 只定位不聚焦;聚焦 → 用户发起时同时激活编辑器所在
    // 窗口(同上方 Milkdown 分支)
    // 带位置打开(VSCode TextEditorSelectionSource.NAVIGATION):导航历史在相距 < 10 行时也新记一条
    if (focusIntent !== null && focusIntent.shouldFocus(now.activeGroupId)) {
      outcome =
        reveal === undefined
          ? scrollToLine(view, at.line, at.column, opts.length, { source: 'navigation' })
          : scrollToLine(view, at.line, at.column, opts.length, { reveal, source: 'navigation' });
      if (outcome === 'applied') focusIntent.activateWindow(now.activeGroupId);
    } else {
      outcome = scrollToLine(view, at.line, at.column, opts.length, { focus: false, reveal, source: 'navigation' });
    }
  } catch (err) {
    return {
      ok: false,
      code: 'EXCEPTION',
      message: errorMessage(err),
    };
  }
  if (outcome === 'out-of-range') {
    return {
      ok: true,
      lineApplied: false,
      reason: 'line-out-of-range',
    };
  }
  return { ok: true, lineApplied: true };
}

const dock: CoDockApi = {
  openPanel(panelId) {
    const spec = coApp.panels.get(panelId);
    if (!spec || spec.hidden === true) return;
    openOrFocusPanel(spec.type, spec.type, spec.title, spec.titleKey);
  },
};

// 边界(E52,插件 API 输入校验):app.notifications.show() 的 message/code 是插件直传,直接进
// notify() → console mirror → Toast DOM 渲染。单条通知不走 MAX_NOTIFICATIONS 队列上限,畸形/恶意
// 插件可传超大字符串造成 renderer 内存膨胀 + console/DOM 卡顿。入口只做类型校验(message 非空 string、
// code 非字符串则丢弃);限长(message 截断、超长 / 空 code 丢弃)统一在 notify 的唯一入口 notifyCore。

const notifications: CoNotificationsApi = {
  // 边界(E271,E52 续 / 插件 API 对象形态守卫):opts 为插件直传 —— JS 插件可传 null/undefined/非对象。
  // 此前在参数处直接解构 `{ kind, message, code }`,对 null/非对象会抛 TypeError 冒泡到插件激活/命令执行
  // (本应按边界策略静默丢弃非法通知)。改按 unknown 接收(满足接口:参数逆变),先判对象形态再读字段。
  show(rawOpts: unknown) {
    if (rawOpts === null || typeof rawOpts !== 'object' || Array.isArray(rawOpts)) {
      return;
    }
    const { kind, message, code } = rawOpts as {
      kind?: unknown;
      message?: unknown;
      code?: unknown;
    };
    const level = isNotifyLevel(kind) ? kind : 'info';
    if (typeof message !== 'string' || message.length === 0) return; // 非法 message 不渲染
    // 这里只做类型校验;限长(message 截断、超长 / 空 code 丢弃)统一在 notify 的唯一入口 notifyCore。
    notify(message, level, typeof code === 'string' ? { code } : undefined);
  },
};

export const coApp: CoApp = {
  version: APP_VERSION,
  panels: new PanelRegistry(),
  commands: new CommandRegistry(),
  statusBar: new StatusBarRegistry(),
  ribbon: new RibbonRegistry(),
  events: new EventBus(),
  // Lazy IPC-backed; first plugin data read triggers load from userData.
  dataStore: new IpcPluginDataStore(),
  settingTabs: new SettingTabRegistry(),
  settingItems: new SettingItemRegistry(),
  explorerDecorators: new ExplorerDecoratorRegistry(),
  editorActions: new EditorActionRegistry(),
  explorerContextMenu: new ExplorerContextMenuRegistry(),
  mcp: pluginMcpRegistry,
  workspace,
  editor,
  dock,
  notifications,
};

