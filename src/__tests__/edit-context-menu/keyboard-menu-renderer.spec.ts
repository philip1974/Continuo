// @vitest-environment jsdom
// BDD:mac 上可编辑元素(代码编辑器 / Markdown 编辑 / 输入框)里 ⇧F10 / 菜单键 → 请求 main 在光标处弹编辑菜单;
// Windows / Linux 交给 Chromium(原生 contextmenu)不重复处理;终端不管。见同目录 README「键盘打开(⇧F10 / 菜单键)」。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState, type Extension } from '@codemirror/state';
import { json } from '@codemirror/lang-json';

const { showEditContextMenu } = vi.hoisted(() => ({ showEditContextMenu: vi.fn(async () => ({ ok: true, data: true })) }));
vi.mock('@/lib/co-api', () => ({ coApi: { window: { showEditContextMenu } } }));

import { codeEditorContextMenuMarker } from '@/panels/Editor/codemirror-context-menu';
import { editContextMenuRequestFor, trackEditContextMenuKey } from '@/shell/edit-context-menu-key';

const views: EditorView[] = [];
let tracker: { dispose: () => void } | null = null;
beforeEach(() => showEditContextMenu.mockClear());
afterEach(() => {
  tracker?.dispose();
  tracker = null;
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

function mount(ext: Extension[], doc = 'hello world'): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({ state: EditorState.create({ doc, extensions: ext }), parent });
  views.push(view);
  return view;
}

const shiftF10 = (target: Element, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e;
};

describe('焦点元素 → 菜单请求', () => {
  it('代码编辑器:位置 = 主选区 head 的左下角,带选区状态与菜单种类(JSON → code-format)', () => {
    const view = mount([codeEditorContextMenuMarker, json()], '{"a": 1}');
    view.dispatch({ selection: EditorSelection.range(1, 4) });
    view.coordsAtPos = (pos: number) => ({ left: 10 * pos, right: 10 * pos, top: 5, bottom: 20 });
    expect(editContextMenuRequestFor(view.contentDOM)).toEqual({ x: 40, y: 20, editable: true, hasSelection: true, kind: 'code-format' });
  });

  it('没装代码编辑器右键菜单的 CodeMirror(如 Markdown 编辑里的代码块)→ 普通编辑菜单(kind null)', () => {
    const view = mount([]);
    view.coordsAtPos = () => ({ left: 3, right: 3, top: 0, bottom: 9 });
    expect(editContextMenuRequestFor(view.contentDOM)).toMatchObject({ x: 3, y: 9, hasSelection: false, kind: null });
  });

  it('输入框:控件左下角;选区 / 只读跟随控件', () => {
    document.body.innerHTML = '<input data-x="a" value="abc"><textarea data-x="b" readonly>xyz</textarea><input type="checkbox" data-x="c">';
    const input = document.querySelector<HTMLInputElement>('[data-x="a"]')!;
    input.getBoundingClientRect = () => ({ left: 7, bottom: 30 }) as DOMRect;
    input.setSelectionRange(0, 2);
    expect(editContextMenuRequestFor(input)).toEqual({ x: 7, y: 30, editable: true, hasSelection: true, kind: null });
    expect(editContextMenuRequestFor(document.querySelector('[data-x="b"]'))).toMatchObject({ editable: false, hasSelection: false });
    expect(editContextMenuRequestFor(document.querySelector('[data-x="c"]'))).toBeNull();
  });

  it('contenteditable(Milkdown):可编辑,kind null;终端(xterm 的 textarea)/ 普通元素 → null', () => {
    document.body.innerHTML =
      '<div contenteditable="true" data-x="pm">text</div><div class="xterm"><textarea data-x="xt"></textarea></div><button data-x="btn">b</button>';
    const pm = document.querySelector<HTMLElement>('[data-x="pm"]')!;
    // jsdom 不实现 isContentEditable
    Object.defineProperty(pm, 'isContentEditable', { value: true });
    expect(editContextMenuRequestFor(pm)).toMatchObject({ editable: true, kind: null });
    expect(editContextMenuRequestFor(document.querySelector('[data-x="xt"]'))).toBeNull();
    expect(editContextMenuRequestFor(document.querySelector('[data-x="btn"]'))).toBeNull();
  });
});

describe('按键', () => {
  it('mac:代码编辑器里 ⇧F10 → 请求弹菜单(截住默认行为);菜单键同', () => {
    tracker = trackEditContextMenuKey('mac');
    const view = mount([codeEditorContextMenuMarker]);
    view.coordsAtPos = () => ({ left: 12, right: 12, top: 0, bottom: 18 });
    view.contentDOM.focus();
    expect(shiftF10(view.contentDOM).defaultPrevented).toBe(true);
    view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true, cancelable: true }));
    return Promise.resolve().then(() => {
      expect(showEditContextMenu).toHaveBeenCalledTimes(2);
      expect(showEditContextMenu).toHaveBeenLastCalledWith({ x: 12, y: 18, editable: true, hasSelection: false, kind: 'code' });
    });
  });

  it('mac:组件自己 stopPropagation(如设置项输入框)也照样接住(捕获阶段)', async () => {
    tracker = trackEditContextMenuKey('mac');
    document.body.innerHTML = '<div data-x="row"><input data-x="in"></div>';
    document.querySelector('[data-x="row"]')!.addEventListener('keydown', (e) => e.stopPropagation());
    const input = document.querySelector<HTMLInputElement>('[data-x="in"]')!;
    input.focus();
    shiftF10(input);
    await Promise.resolve();
    expect(showEditContextMenu).toHaveBeenCalledTimes(1);
  });

  it('其它修饰键 / F10 单按 / 焦点不在可编辑控件 → 不处理', async () => {
    tracker = trackEditContextMenuKey('mac');
    document.body.innerHTML = '<input data-x="in"><button data-x="btn">b</button>';
    const input = document.querySelector<HTMLInputElement>('[data-x="in"]')!;
    input.focus();
    expect(shiftF10(input, { metaKey: true }).defaultPrevented).toBe(false);
    expect(shiftF10(input, { shiftKey: false }).defaultPrevented).toBe(false);
    const btn = document.querySelector<HTMLElement>('[data-x="btn"]')!;
    btn.focus();
    expect(shiftF10(btn).defaultPrevented).toBe(false);
    await Promise.resolve();
    expect(showEditContextMenu).not.toHaveBeenCalled();
  });

  it('Windows / Linux:不接管(Chromium 自己把 ⇧F10 变成 contextmenu,原生菜单照常弹)', async () => {
    {
      tracker = trackEditContextMenuKey('other');
      document.body.innerHTML = '<input data-x="in">';
      const input = document.querySelector<HTMLInputElement>('[data-x="in"]')!;
      input.focus();
      expect(shiftF10(input).defaultPrevented).toBe(false);
      tracker.dispose();
    }
    tracker = null;
    await Promise.resolve();
    expect(showEditContextMenu).not.toHaveBeenCalled();
  });

  it('dispose 后不再接', async () => {
    trackEditContextMenuKey('mac').dispose();
    document.body.innerHTML = '<input data-x="in">';
    const input = document.querySelector<HTMLInputElement>('[data-x="in"]')!;
    input.focus();
    shiftF10(input);
    await Promise.resolve();
    expect(showEditContextMenu).not.toHaveBeenCalled();
  });
});
