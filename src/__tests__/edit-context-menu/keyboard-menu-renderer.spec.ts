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

// jsdom 没有 Range 的布局 API;CodeMirror 的测量帧(取坐标前要等它)会调用
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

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
  it('代码编辑器:位置 = 主选区 head 的左下角,带选区状态与菜单种类(JSON → code-format)', async () => {
    const view = mount([codeEditorContextMenuMarker, json()], '{"a": 1}');
    view.dispatch({ selection: EditorSelection.range(1, 4) });
    view.coordsAtPos = (pos: number) => ({ left: 10 * pos, right: 10 * pos, top: 5, bottom: 20 });
    expect(await editContextMenuRequestFor(view.contentDOM)).toEqual({ x: 40, y: 20, editable: true, hasSelection: true, kind: 'code-format', textField: false });
  });

  it('没装代码编辑器右键菜单的 CodeMirror(如 Markdown 编辑里的代码块)→ 普通编辑菜单(kind null),不是原生输入框(无撤销 / 重做)', async () => {
    const view = mount([]);
    view.coordsAtPos = () => ({ left: 3, right: 3, top: 0, bottom: 9 });
    expect(await editContextMenuRequestFor(view.contentDOM)).toMatchObject({ x: 3, y: 9, hasSelection: false, kind: null, textField: false });
  });

  it('输入框:控件左下角;选区 / 只读跟随控件', async () => {
    document.body.innerHTML = '<input data-x="a" value="abc"><textarea data-x="b" readonly>xyz</textarea><input type="checkbox" data-x="c">';
    const input = document.querySelector<HTMLInputElement>('[data-x="a"]')!;
    input.getBoundingClientRect = () => ({ left: 7, bottom: 30 }) as DOMRect;
    input.setSelectionRange(0, 2);
    expect(await editContextMenuRequestFor(input)).toEqual({ x: 7, y: 30, editable: true, hasSelection: true, kind: null, textField: true });
    expect(await editContextMenuRequestFor(document.querySelector('[data-x="b"]'))).toMatchObject({ editable: false, hasSelection: false, textField: true });
    expect(editContextMenuRequestFor(document.querySelector('[data-x="c"]'))).toBeNull();
  });

  it('代码编辑器查找面板里的查找框 / 替换框(原生 input)→ 输入框菜单(textField true,kind null),不是代码编辑器菜单(VSCode showContextMenu 只在 textInputFocus)', async () => {
    const view = mount([codeEditorContextMenuMarker, json()], '{"a": 1}');
    const panel = document.createElement('div');
    panel.className = 'cm-panels';
    panel.innerHTML = '<input data-x="find" value="abc">';
    view.dom.appendChild(panel);
    const input = panel.querySelector<HTMLInputElement>('[data-x="find"]')!;
    input.getBoundingClientRect = () => ({ left: 5, bottom: 12 }) as DOMRect;
    expect(await editContextMenuRequestFor(input)).toEqual({ x: 5, y: 12, editable: true, hasSelection: false, kind: null, textField: true });
  });

  it('contenteditable(Milkdown):可编辑,kind null;终端(xterm 的 textarea)/ 普通元素 → null', async () => {
    document.body.innerHTML =
      '<div contenteditable="true" data-x="pm">text</div><div class="xterm"><textarea data-x="xt"></textarea></div><button data-x="btn">b</button>';
    const pm = document.querySelector<HTMLElement>('[data-x="pm"]')!;
    // jsdom 不实现 isContentEditable
    Object.defineProperty(pm, 'isContentEditable', { value: true });
    expect(await editContextMenuRequestFor(pm)).toMatchObject({ editable: true, kind: null, textField: false });
    expect(editContextMenuRequestFor(document.querySelector('[data-x="xt"]'))).toBeNull();
    expect(editContextMenuRequestFor(document.querySelector('[data-x="btn"]'))).toBeNull();
  });
});

describe('光标滚出视口时先滚进来再取坐标(VSCode contextmenu.ts revealPosition)', () => {
  it('代码编辑器:请求把主选区 head 滚进视口,坐标取滚动之后的', async () => {
    const view = mount([codeEditorContextMenuMarker], 'a\n'.repeat(200));
    view.dispatch({ selection: { anchor: 5 } });
    let revealed = false;
    const unpatchedDispatch = view.dispatch.bind(view);
    view.dispatch = ((...args: Parameters<EditorView['dispatch']>) => {
      const spec = args[0] as { scrollIntoView?: boolean };
      if (spec && spec.scrollIntoView) {
        // CodeMirror 在下一帧的测量里滚动:滚动完成前光标仍在视口外(模拟)
        requestAnimationFrame(() => {
          revealed = true;
        });
      }
      unpatchedDispatch(...args);
    }) as EditorView['dispatch'];
    // 滚动前:光标在视口上方(top < 0);滚动后:回到视口内
    view.coordsAtPos = () => (revealed ? { left: 30, right: 30, top: 100, bottom: 118 } : { left: 30, right: 30, top: -500, bottom: -482 });
    expect(await editContextMenuRequestFor(view.contentDOM)).toMatchObject({ x: 30, y: 118 });
    expect(revealed).toBe(true);
  });

  it('contenteditable(Milkdown):逐层滚动可滚动祖先,让光标进入可视区后取坐标', async () => {
    document.body.innerHTML = '<div data-x="scroller" style="overflow-y: auto"><div contenteditable="true" data-x="pm">text</div></div>';
    const scroller = document.querySelector<HTMLElement>('[data-x="scroller"]')!;
    const pm = document.querySelector<HTMLElement>('[data-x="pm"]')!;
    Object.defineProperty(pm, 'isContentEditable', { value: true });
    Object.defineProperty(scroller, 'scrollHeight', { value: 2000 });
    Object.defineProperty(scroller, 'clientHeight', { value: 400 });
    scroller.getBoundingClientRect = () => ({ top: 100, bottom: 500, left: 0, right: 300 }) as DOMRect;
    // 光标在文档 y=900(内容坐标),视口坐标 = 900 - scrollTop + 100;初始 scrollTop 0 → 在可视区下方
    const range = document.createRange();
    range.setStart(pm.firstChild!, 2);
    range.collapse(true);
    range.getClientRects = () => {
      const top = 900 - scroller.scrollTop + 100;
      return [{ left: 40, right: 41, width: 1, height: 18, top, bottom: top + 18 }] as unknown as DOMRectList;
    };
    const sel = document.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    vi.spyOn(sel, 'getRangeAt').mockReturnValue(range);
    const req = await editContextMenuRequestFor(pm);
    expect(scroller.scrollTop).toBeGreaterThan(0);
    expect(req!.y).toBeLessThanOrEqual(500);
    expect(req!.y).toBeGreaterThan(100);
    expect(req!.x).toBe(40);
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
    return vi.waitFor(() => {
      expect(showEditContextMenu).toHaveBeenCalledTimes(2);
      expect(showEditContextMenu).toHaveBeenLastCalledWith({ x: 12, y: 18, editable: true, hasSelection: false, kind: 'code', textField: false });
    });
  });

  it('mac:组件自己 stopPropagation(如设置项输入框)也照样接住(捕获阶段)', async () => {
    tracker = trackEditContextMenuKey('mac');
    document.body.innerHTML = '<div data-x="row"><input data-x="in"></div>';
    document.querySelector('[data-x="row"]')!.addEventListener('keydown', (e) => e.stopPropagation());
    const input = document.querySelector<HTMLInputElement>('[data-x="in"]')!;
    input.focus();
    shiftF10(input);
    await vi.waitFor(() => expect(showEditContextMenu).toHaveBeenCalledTimes(1));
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

  it('mac:焦点在「正在录制按键」的元素里(data-recording-keys,如快捷键页录制中的搜索框)→ 让行,⇧F10 交给录制', async () => {
    tracker = trackEditContextMenuKey('mac');
    document.body.innerHTML = '<input data-x="in" data-recording-keys>';
    const input = document.querySelector<HTMLInputElement>('[data-x="in"]')!;
    input.focus();
    expect(shiftF10(input).defaultPrevented).toBe(false);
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
