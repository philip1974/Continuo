// 可编辑元素里用键盘打开编辑菜单(VSCode editor.action.showContextMenu:⇧F10;编辑器里菜单键同)。
// Windows / Linux 的 Chromium 把 ⇧F10 / 菜单键变成 contextmenu → main 的原生编辑菜单照常弹出(edit-context-menu),不重复处理;
// mac 的 Chromium 不这样做 → 这里在主窗与 popout 子窗的文档上(捕获阶段)接住,经 IPC 让 main 在光标处弹同一份菜单
//(代码编辑器带编辑器项)。位置同 VSCode:光标(主选区 head)的左下角;输入框没有可取的光标坐标 → 控件左下角。
// 终端(xterm 的隐藏 textarea)不管:终端自己的菜单处理 ⇧F10(terminal-hotkeys)。
// BDD: src/__tests__/edit-context-menu/

import { EditorView } from '@codemirror/view';
import { coApi } from '@/lib/co-api';
import { isContextMenuKey } from '@/lib/context-menu-key';
import { detectPlatform } from '@/plugins/command-palette/format-hotkey';
import { codeEditorContextMenuKindOf } from '@/panels/Editor/codemirror-context-menu';
import { getPopoutDocuments, subscribePopoutDocuments } from '@/shell/dock/popout-documents';
import type { ShowEditContextMenuPayload } from '../../electron/shared/window-channels';

export type EditContextMenuRequest = Omit<ShowEditContextMenuPayload, 'popoutName'>;

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'tel', 'password', 'email', 'number', '']);

function bottomLeft(rect: { left: number; bottom: number }): { x: number; y: number } {
  return { x: Math.max(0, rect.left), y: Math.max(0, rect.bottom) };
}

/** 焦点元素对应的菜单请求;不是可编辑文本控件(或是终端)→ null。 */
export function editContextMenuRequestFor(el: Element | null): EditContextMenuRequest | null {
  if (!el || typeof (el as HTMLElement).tagName !== 'string') return null;
  const target = el as HTMLElement;
  if (target.closest('.xterm')) return null;
  const cm = target.closest<HTMLElement>('.cm-editor');
  const view = cm ? EditorView.findFromDOM(cm) : null;
  if (view) {
    const main = view.state.selection.main;
    const caret = view.coordsAtPos(main.head) ?? view.contentDOM.getBoundingClientRect();
    return {
      ...bottomLeft(caret),
      editable: view.state.facet(EditorView.editable),
      hasSelection: !main.empty,
      kind: codeEditorContextMenuKindOf(view),
    };
  }
  if (target.tagName === 'TEXTAREA' || isTextInput(target)) {
    const field = target as HTMLInputElement | HTMLTextAreaElement;
    let hasSelection = false;
    try {
      hasSelection = field.selectionStart !== null && field.selectionStart !== field.selectionEnd;
    } catch {
      // 不支持选区的类型(如 email 在部分实现里):按无选区
    }
    return {
      ...bottomLeft(field.getBoundingClientRect()),
      editable: !field.readOnly && !field.disabled,
      hasSelection,
      kind: null,
    };
  }
  if (target.isContentEditable) {
    const selection = target.ownerDocument.getSelection();
    const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
    const rects = range ? range.getClientRects() : null;
    const caret = rects && rects.length > 0 ? rects[rects.length - 1]! : null;
    return {
      ...bottomLeft(caret && (caret.width > 0 || caret.height > 0) ? caret : target.getBoundingClientRect()),
      editable: true,
      hasSelection: selection !== null && !selection.isCollapsed,
      kind: null,
    };
  }
  return null;
}

function isTextInput(el: HTMLElement): boolean {
  return el.tagName === 'INPUT' && TEXT_INPUT_TYPES.has((el.getAttribute('type') ?? '').toLowerCase());
}

function keyHandler(doc: Document): (e: KeyboardEvent) => void {
  return (e) => {
    if (!isContextMenuKey(e)) return;
    const request = editContextMenuRequestFor(doc.activeElement);
    if (!request) return;
    e.preventDefault();
    const popoutName = doc === document ? undefined : doc.defaultView?.name;
    void Promise.resolve()
      .then(() => coApi.window.showEditContextMenu(popoutName ? { ...request, popoutName } : request))
      .catch(() => undefined);
  };
}

/** mac:在主窗与当前 popout 子窗文档上接 ⇧F10 / 菜单键(子窗随开随关对账);其它平台 no-op。 */
export function trackEditContextMenuKey(platform = detectPlatform()): { dispose: () => void } {
  if (platform !== 'mac') return { dispose: () => undefined };
  const attached = new Map<Document, (e: KeyboardEvent) => void>();
  const attach = (doc: Document): void => {
    const handler = keyHandler(doc);
    doc.addEventListener('keydown', handler, true);
    attached.set(doc, handler);
  };
  const detach = (doc: Document): void => {
    const handler = attached.get(doc);
    if (handler) doc.removeEventListener('keydown', handler, true);
    attached.delete(doc);
  };
  attach(document);
  const sync = (): void => {
    const docs = getPopoutDocuments();
    for (const doc of [...attached.keys()]) if (doc !== document && !docs.includes(doc)) detach(doc);
    for (const doc of docs) if (!attached.has(doc)) attach(doc);
  };
  const unsubscribe = subscribePopoutDocuments(sync);
  sync();
  return {
    dispose: () => {
      unsubscribe();
      for (const doc of [...attached.keys()]) detach(doc);
    },
  };
}
