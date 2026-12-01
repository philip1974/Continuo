// 「打开文件后把 DOM 焦点交给编辑器」(VSCode:Quick Open 回车、Explorer 新建文件后可直接打字)。
// BDD: src/__tests__/editor-focus-on-open/
//
// 两个引擎(CodeEditor / MilkdownEditor)在视图就绪时按 tab 登记聚焦句柄;打开入口在打开成功后 requestEditorFocus。
// 兑现放到下一帧:Quick Open 关闭时 Modal 把焦点还给打开前的元素(旧编辑器)、旧编辑器随 key 变化卸载,
// 都在同一次提交里,须晚于它们。视图还没挂上(读盘 / 引擎 chunk 加载 / Milkdown 异步创建)时记为待兑现,
// 该 tab 的视图登记时(同样下一帧)聚焦一次;超时作废,免得很久之后的重挂载抢焦点。
// 等待期间用户把焦点移到了别的可输入元素(如视图挂载前按 ⇧⌘F 进搜索框)→ 不再抢回(shouldRestoreFocus)。

import { useEditorStore } from '@/stores/editor.store';
import { getAnnouncingDocument } from '@/shell/dock/popout-documents';
import { PRIMARY_EDITOR_GROUP_ID } from '../../../electron/shared/editor-group-id';

const PENDING_TTL_MS = 5000;

// 按「编辑器组 + tab」登记:同一文件在两个组各有一个视图(BDD: src/__tests__/editor-groups/)。
const focusers = new Map<string, () => void>();
interface Pending {
  readonly key: string;
  readonly groupId: string;
  readonly until: number;
  /** 请求时的焦点元素(VSCode doOpenEditor 的 activeElement) */
  readonly expected: Element | null;
}
let pending: Pending | null = null;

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

/**
 * 视图挂载后是否仍把焦点交给编辑器。Ported from `EditorPanes.shouldRestoreFocus`
 *(microsoft/vscode `src/vs/workbench/browser/parts/editor/editorPanes.ts`,MIT):请求时无焦点 / 现在无焦点 / 仍是请求时
 * 的元素 / 现在的不是可输入元素 / 现在的在本编辑器组内 → 聚焦;否则(用户已在别处输入)不聚焦。
 * Continuo 补一条:请求时的元素已脱离文档 → 聚焦(Quick Open / 命令面板关闭、旧编辑器卸载时焦点被程序还给别的元素,
 * 不是用户移走的)。
 */
function shouldRestoreFocus(expected: Element | null, groupId: string): boolean {
  if (expected === null || !expected.isConnected) return true;
  const active = activeElementNow();
  if (active === null || active === active.ownerDocument.body) return true;
  if (active === expected) return true;
  if (!isEditableElement(active)) return true;
  return active.closest('[data-editor-panel-root]')?.getAttribute('data-editor-group-id') === groupId;
}

function focusNextFrame(key: string, focus: () => void, req: Pending): void {
  requestAnimationFrame(() => {
    // 期间已卸载 / 被同 tab 的新视图取代 → 不聚焦旧的
    if (focusers.get(key) === focus && shouldRestoreFocus(req.expected, req.groupId)) focus();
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
  if (pending !== null && pending.key === key) {
    const req = pending;
    pending = null;
    if (performance.now() <= req.until) focusNextFrame(key, focus, req);
  }
  return () => {
    if (focusers.get(key) === focus) focusers.delete(key);
  };
}

/**
 * 请求聚焦该 tab 在组 groupId(缺省活动组)里的编辑器:已就绪 → 下一帧聚焦;否则就绪时聚焦(期间焦点被用户移到别处的
 * 可输入元素 → 不聚焦,见 shouldRestoreFocus)。新请求取代旧请求。
 */
export function requestEditorFocus(tabId: string, groupId: string = useEditorStore.getState().activeGroupId): void {
  const key = keyOf(tabId, groupId);
  // 同 VSCode doOpenEditor:打开前记下当时的焦点元素,兑现时据此判断焦点是否已被移走
  const req: Pending = { key, groupId, until: performance.now() + PENDING_TTL_MS, expected: activeElementNow() };
  pending = req;
  requestAnimationFrame(() => {
    if (pending !== req) return;
    const focus = focusers.get(key);
    if (focus === undefined) return;
    pending = null;
    if (shouldRestoreFocus(req.expected, req.groupId)) focus();
  });
}

/** 打开文件成功后调用:聚焦活动组的活动 tab 的编辑器。 */
export function focusActiveEditor(): void {
  const { activeTabId, activeGroupId } = useEditorStore.getState();
  if (activeTabId !== null) requestEditorFocus(activeTabId, activeGroupId);
}
