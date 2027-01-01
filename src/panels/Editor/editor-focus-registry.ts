// 「打开文件后把 DOM 焦点交给编辑器」(VSCode:Quick Open 回车、Explorer 新建文件后可直接打字)。
// BDD: src/__tests__/editor-focus-on-open/
//
// 两个引擎(CodeEditor / MilkdownEditor)在视图就绪时按 tab 登记聚焦句柄。打开入口在用户操作那一刻(任何 await 打开 / 读盘
// 之前)captureEditorFocusIntent() 记下当时的焦点元素,打开成功后 intent.focus();定位到行时按 intent.shouldFocus 决定是否聚焦
//(VSCode doOpenEditor:await doSetInput 之前 getActiveElement(),之后 shouldRestoreFocus)。
// 兑现放到下一帧:Quick Open 关闭时 Modal 把焦点还给打开前的元素、旧编辑器随 key 变化卸载,
// 都在同一次提交里,须晚于它们。视图还没挂上(读盘 / 引擎 chunk 加载 / Milkdown 异步创建)时记为待兑现,
// 该 tab 的视图登记时(同样下一帧)聚焦一次;超时作废,免得很久之后的重挂载抢焦点;期间 tab 被关掉(视图随之卸载)也作废,
// 之后重新打开同一文件不被旧请求抢焦点(第 132 轮)。确认框关闭后交还焦点用 focusMountedEditor:只在该 tab 当时有挂载的视图时请求,
// 否则不请求也不作废别的请求(第 133 轮)。
// 期间用户把焦点移到了别的可输入元素(如读盘期间按 ⇧⌘F 进搜索框)→ 不再抢回(shouldRestoreFocus)。

import { editorGroupsOf, useEditorStore } from '@/stores/editor.store';
import { getAnnouncingDocument, getPopoutDocuments } from '@/shell/dock/popout-documents';
import { activateWindow, isWindowActivationSuppressed, raiseWindow } from '@/shell/dock/main-window-focus';
import { PRIMARY_EDITOR_GROUP_ID } from '../../../electron/shared/editor-group-id';
import { focusWithinOrLost } from '@/design/focus-within-or-lost';

const PENDING_TTL_MS = 5000;

// 按「编辑器组 + tab」登记:同一文件在两个组各有一个视图(BDD: src/__tests__/editor-groups/)。
const focusers = new Map<string, () => void>();

/** 用户操作那一刻的焦点(VSCode doOpenEditor 的 activeElement)。 */
interface Captured {
  readonly expected: Element | null;
  /** 当时焦点在对话框里(命令面板 / Quick Open):对话框随后关闭,焦点由 Modal 还给打开前的元素。 */
  readonly inDialog: boolean;
  /**
   * 用户发起(不在 withoutWindowActivation 里):聚焦时一并激活编辑器所在窗口;程序来源(插件)只给 DOM 焦点,该窗口移到最上层
   *(不改系统焦点窗口)。
   */
  readonly activates: boolean;
  /**
   * 视图换 id 重挂载(改名 / 移动)后交还焦点:组根所在的文档。兑现时只看该文档的焦点仍在组内或已丢失,只给 DOM 焦点、不激活 /
   * 前置窗口(焦点本就在这个视图里,见 keepEditorFocusAcrossRemount)。
   */
  readonly remountIn?: Document;
}

interface Pending {
  readonly key: string;
  readonly tabId: string;
  readonly groupId: string;
  readonly until: number;
  readonly captured: Captured;
}
let pending: Pending | null = null;
// 视图换 id 重挂载后交还焦点(keepEditorFocusAcrossRemount)按「组 + tab」各占一格:同一文件在主窗与 popout 子窗各开着时两边
// 同时重挂载,各自交还本窗的焦点,不能后发覆盖先发(子窗失焦后其活动元素仍停在编辑器上,也会发请求)。
const remountPending = new Map<string, Pending>();

function keyOf(tabId: string, groupId: string): string {
  return `${groupId}\u0000${tabId}`;
}

/** 有焦点的窗口(popout 子窗优先,否则主窗)里的焦点元素,穿过 shadow root。 */
function activeElementNow(): Element | null {
  if (typeof document === 'undefined') return null; // 非 DOM 环境(node 单测直接调用打开命令)
  let el = getAnnouncingDocument().activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

function isEditableElement(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea') return true;
  // VSCode 编辑区是 textarea / EditContext;CodeMirror / Milkdown 的编辑区是 contenteditable,同样算可输入元素
  if ((el as HTMLElement).isContentEditable === true) return true;
  const ce = el.getAttribute('contenteditable');
  return ce !== null && ce.toLowerCase() !== 'false';
}

function isGroupRoot(el: Element | null, groupId: string): boolean {
  return el?.getAttribute('data-editor-group-id') === groupId;
}

/** doc 里有没有编辑器组 groupId(组在 popout 子窗时它在子窗文档里)。 */
function hasGroupRoot(doc: Document, groupId: string): boolean {
  for (const el of doc.querySelectorAll('[data-editor-panel-root]')) if (isGroupRoot(el, groupId)) return true;
  return false;
}

/**
 * 聚焦编辑器,并让编辑器组 groupId 所在窗口成为系统焦点窗口:从主窗把焦点交给 popout 子窗里的编辑器(双击资源管理器、Quick Open、
 * 大纲…)或反过来时,DOM 焦点到了那边,按键却仍落进原窗口(renderer 的 window.focus() 不激活原生窗口,见 main-window-focus)。
 * 程序来源的意图(captured.activates = false)只把该窗口移到最上层(VSCode 扩展 showTextDocument → activateGroup → moveTop)。
 */
function focusInWindow(focus: () => void, captured: Captured, groupId: string): void {
  focus();
  if (captured.remountIn === undefined) activateGroupWindow(captured, groupId);
}

function activateGroupWindow(captured: Captured, groupId: string): void {
  if (typeof document === 'undefined') return; // 非 DOM 环境(同 activeElementNow)
  const doc = [document, ...getPopoutDocuments()].find((d) => hasGroupRoot(d, groupId));
  if (captured.activates) activateWindow(doc?.defaultView);
  else raiseWindow(doc?.defaultView);
}

/**
 * 此刻是否仍把焦点交给编辑器组 groupId。Ported from `EditorPanes.shouldRestoreFocus`
 *(microsoft/vscode `src/vs/workbench/browser/parts/editor/editorPanes.ts`,MIT):请求时无焦点 / 现在无焦点 / 仍是请求时
 * 的元素 / 现在的不是可输入元素 / 现在的在本编辑器组内 → 聚焦;否则(用户已在别处输入)不聚焦。
 * Continuo 补两条(焦点是程序移走的,不是用户):
 * - 请求时焦点在对话框里、该元素已随对话框关闭脱离文档 → 聚焦(Modal 关闭时把焦点还给打开前的元素,如终端);
 * - 现在的焦点在另一个窗口、且那是目标组所在的 popout 子窗 → 聚焦(打开时把目标组的窗口拉到前台,子窗里原先的焦点元素
 *   如终端随之成为活动元素)。
 */
function shouldRestoreFocus({ expected, inDialog, remountIn }: Captured, groupId: string): boolean {
  if (remountIn !== undefined) {
    const root = [...remountIn.querySelectorAll('[data-editor-panel-root]')].find((el) => isGroupRoot(el, groupId));
    return root !== undefined && focusWithinOrLost(remountIn, root);
  }
  if (expected === null) return true;
  if (inDialog && !expected.isConnected) return true;
  const active = activeElementNow();
  if (active === null || active === active.ownerDocument.body) return true;
  if (active === expected) return true;
  if (!isEditableElement(active)) return true;
  if (isGroupRoot(active.closest('[data-editor-panel-root]'), groupId)) return true;
  return active.ownerDocument !== expected.ownerDocument && hasGroupRoot(active.ownerDocument, groupId);
}

function focusNextFrame(key: string, focus: () => void, req: Pending): void {
  requestAnimationFrame(() => {
    // 期间已卸载 / 被同 tab 的新视图取代 → 不聚焦旧的
    if (focusers.get(key) === focus && shouldRestoreFocus(req.captured, req.groupId)) focusInWindow(focus, req.captured, req.groupId);
  });
}

/** 视图就绪时登记(同组同 tab 后登记者取代先登记者);返回注销函数。 */
export function registerEditorFocus(
  tabId: string,
  focus: () => void,
  groupId: string = PRIMARY_EDITOR_GROUP_ID,
): () => void {
  const key = keyOf(tabId, groupId);
  focusers.set(key, focus);
  const req = pending?.key === key ? pending : remountPending.get(key);
  if (req !== undefined) {
    if (pending === req) pending = null;
    else remountPending.delete(key);
    if (performance.now() <= req.until) focusNextFrame(key, focus, req);
  }
  return () => {
    if (focusers.get(key) === focus) focusers.delete(key);
    // 视图卸载时 tab 已从该组关掉 → 请求作废(之后重新打开同一文件 —— 如资源管理器单击预览 —— 不该被很久以前的请求抢焦点)。
    // tab 仍开着、视图换一个(Markdown 切换模式重挂载)→ 留给新视图兑现。
    if (isTabInGroup(tabId, groupId)) return;
    if (pending !== null && pending.key === key) pending = null;
    remountPending.delete(key);
  };
}

function isTabInGroup(tabId: string, groupId: string): boolean {
  return editorGroupsOf(useEditorStore.getState()).some((g) => g.id === groupId && g.tabIds.includes(tabId));
}

function request(captured: Captured, tabId: string, groupId: string): void {
  const key = keyOf(tabId, groupId);
  const req: Pending = { key, tabId, groupId, until: performance.now() + PENDING_TTL_MS, captured };
  const remount = captured.remountIn !== undefined;
  // 新的用户意图(打开 / 聚焦)取代一切待兑现请求;重挂载交还只占自己那一格,同时取代普通请求(焦点本在这个视图里)
  if (remount) remountPending.set(key, req);
  else remountPending.clear();
  pending = remount ? null : req;
  requestAnimationFrame(() => {
    if ((remount ? remountPending.get(key) : pending) !== req) return;
    const focus = focusers.get(key);
    if (focus === undefined) return; // 视图还没挂上:等它登记
    if (remount) remountPending.delete(key);
    else pending = null;
    if (shouldRestoreFocus(req.captured, req.groupId)) focusInWindow(focus, req.captured, req.groupId);
  });
}

function captureNow(): Captured {
  const expected = activeElementNow();
  return {
    expected,
    inDialog: expected?.closest('.wm-modal-content') != null,
    activates: !isWindowActivationSuppressed(),
  };
}

/** 用户操作那一刻记下的「打开后聚焦编辑器」意图。 */
export interface EditorFocusIntent {
  /** 此刻是否仍应把焦点交给编辑器组 groupId(缺省活动组;定位到行时据此决定聚焦与否)。 */
  shouldFocus(groupId?: string): boolean;
  /**
   * 请求聚焦该 tab(缺省活动组的活动 tab)在组 groupId(缺省活动组)里的编辑器:已就绪 → 下一帧聚焦;否则就绪时聚焦。
   * 兑现时按 shouldFocus 判断。新请求取代旧请求。
   */
  focus(tabId?: string, groupId?: string): void;
  /**
   * 调用方已按 shouldFocus 把焦点交给组 groupId(缺省活动组)里的编辑器(打开并定位到行:CodeMirror scrollToLine / Milkdown
   * 定位)之后调用:用户发起 → 激活该组所在窗口(同 focus 兑现时);程序来源(意图记于 withoutWindowActivation 里)→ 只把该窗口
   * 移到最上层(raiseWindow)。
   */
  activateWindow(groupId?: string): void;
  /**
   * 这次打开读盘期间被更晚的用户选择超越(OpenFileOptions.onSuperseded):之后不再聚焦 / 激活窗口(VSCode 被取代的打开不聚焦)。
   */
  cancel(): void;
}

/**
 * 在用户操作那一刻(打开 / 读盘的任何 await 之前)调用。在 withoutWindowActivation 里调用 = 程序来源(插件 editor.openFile、
 * 执行宿主命令):之后聚焦编辑器时不激活其所在窗口,只把它移到最上层。
 */
export function captureEditorFocusIntent(): EditorFocusIntent {
  const captured = captureNow();
  let canceled = false;
  return {
    shouldFocus: (groupId = useEditorStore.getState().activeGroupId) => !canceled && shouldRestoreFocus(captured, groupId),
    activateWindow(groupId = useEditorStore.getState().activeGroupId) {
      if (!canceled) activateGroupWindow(captured, groupId);
    },
    cancel() {
      canceled = true;
    },
    focus(tabId, groupId) {
      if (canceled) return;
      const s = useEditorStore.getState();
      const id = tabId ?? s.activeTabId;
      if (id !== null) request(captured, id, groupId ?? s.activeGroupId);
    },
  };
}

/** 同步入口(命令 / 按键当场打开):此刻捕获并请求聚焦该 tab 在组 groupId(缺省活动组)里的编辑器。 */
export function requestEditorFocus(tabId: string, groupId: string = useEditorStore.getState().activeGroupId): void {
  captureEditorFocusIntent().focus(tabId, groupId);
}

/**
 * 当场(同步)聚焦该 tab 在组 groupId 里已挂载的编辑器视图;没有已挂载视图 → false。撤销 / 重做转给活动编辑器时用(VSCode
 * EditorOrNativeTextInputCommand 的 generic-dom 实现:`activeEditor.focus()` 后在编辑器上执行)。
 */
export function focusEditorNow(tabId: string, groupId: string): boolean {
  const focus = focusers.get(keyOf(tabId, groupId));
  if (focus === undefined) return false;
  focus();
  return true;
}

/**
 * 确认框关闭后把焦点交还给该 tab 的编辑器(下一帧,同 requestEditorFocus 的 shouldRestoreFocus 判断)。只在此刻该 tab 已有挂载的
 * 视图时请求:请求跟着 tab 走,视图换一个(同一提交里仍然切换到编辑模式,旧 CodeEditor 随后注销、Milkdown 异步登记)仍由新视图
 * 兑现;tab 随确认被关掉 → 作废(视图注销时),之后以预览打开同一文件不被抢焦点(第 132 轮)。此刻没有已挂载的视图(确认后活动
 * tab 换成了别的,新视图还没登记)→ 不请求、也不动别的待兑现请求:关闭流程(closeTabs)已为新的活动 tab 请求过,不能把它作废
 *(第 133 轮)。
 */
export function focusMountedEditor(tabId: string, groupId: string = useEditorStore.getState().activeGroupId): void {
  if (focusers.has(keyOf(tabId, groupId))) request(captureNow(), tabId, groupId);
}

/**
 * 有焦点的编辑器视图因 tab 换 id(资源管理器改名 / 移动,含改上级文件夹)重挂载:新视图就绪后把焦点交还给它(VSCode
 * editorService.handleMovedFile 以 preserveFocus 替换被移动的编辑器,DOM 焦点留在编辑器)。调用方在旧视图卸载前(焦点仍在组内)
 * 调用;doc 为组根所在文档(popout 子窗里的组看子窗)。兑现时该文档的焦点已移到组外 → 不抢;只给 DOM 焦点,不激活 / 前置窗口
 *(改名常在主窗资源管理器里发起,不能把后台子窗拉到前台)。
 */
export function keepEditorFocusAcrossRemount(tabId: string, groupId: string, doc: Document): void {
  request({ expected: null, inDialog: false, activates: false, remountIn: doc }, tabId, groupId);
}
