// @vitest-environment jsdom
// 真实 Crepe(不 mock):点击 / 双击改了 DOM 选区、selectionchange 还没处理时按键,按键作用在新选区(第一百轮审计 B 组)。
// 浏览器先改 DOM 选区、稍后才派发 selectionchange;主线程忙时 keydown 排在它前面。这里直接改 DOM 选区后同步派发 keydown,
// 中间不让 selectionchange 有机会被处理,即复现该时序。见同目录 README.md。
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import { TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { clickFocusGuard } from '../../panels/Editor/milkdown-click-focus-guard';

beforeAll(() => {
  // jsdom 没有布局:Crepe 浮层 / 虚拟光标定位要用
  const rect = (): DOMRect => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) });
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = rect;
});

const editors: Crepe[] = [];

async function open(markdown: string): Promise<{ crepe: Crepe; view: EditorView }> {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const crepe = new Crepe({
    root,
    defaultValue: markdown,
    features: { [Crepe.Feature.ImageBlock]: false, [Crepe.Feature.Latex]: false },
  });
  crepe.editor.use(clickFocusGuard);
  editors.push(crepe);
  await crepe.create();
  const view = crepe.editor.ctx.get<EditorView, 'editorView'>('editorView');
  view.hasFocus = () => true; // jsdom 里 contenteditable 拿不到焦点
  return { crepe, view };
}

afterEach(async () => {
  for (const crepe of editors.splice(0)) await crepe.destroy();
  document.body.innerHTML = '';
});

/** 编辑器状态选区选中 / 停在第一处 `needle`(经 dispatch,ProseMirror 同步写 DOM 选区)。 */
function selectState(view: EditorView, needle: string, collapseAtEnd?: boolean): void {
  let from = -1;
  view.state.doc.descendants((node, p) => {
    if (from < 0 && node.isText && node.text!.includes(needle)) from = p + node.text!.indexOf(needle);
  });
  const to = from + needle.length;
  const sel = collapseAtEnd === undefined ? TextSelection.create(view.state.doc, from, to) : TextSelection.create(view.state.doc, collapseAtEnd ? to : from);
  view.dispatch(view.state.tr.setSelection(sel));
}

/** 像浏览器处理点击 / 双击那样只改 DOM 选区(选中第一处 `needle`;`caretAtEnd` → 光标收在它末尾)。 */
function selectDom(view: EditorView, needle: string, caretAtEnd = false): void {
  const walker = document.createTreeWalker(view.dom, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const i = n.textContent!.indexOf(needle);
    if (i < 0) continue;
    const end = i + needle.length;
    document.getSelection()!.setBaseAndExtent(n, caretAtEnd ? end : i, n, end);
    return;
  }
  throw new Error(`找不到 ${needle}`);
}

function press(view: EditorView, init: KeyboardEventInit): void {
  view.dom.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
}

describe('点击 / 双击后紧接着按键:作用在新选区,不作用在旧选区', () => {
  it('先选中 alpha,再双击 gamma 后立刻 Backspace → 删掉 gamma', async () => {
    const { crepe, view } = await open('alpha beta gamma delta\n\nOther para.\n');
    selectState(view, 'alpha');
    selectDom(view, 'gamma');
    press(view, { key: 'Backspace' });
    expect(crepe.getMarkdown()).toBe('alpha beta  delta\n\nOther para.\n');
  });

  it('光标在 B 段,单击 A 段词尾后立刻回车 → 在 A 段该词后拆段', async () => {
    const { view } = await open('TARGET alpha gamma delta\n\nSTALE first second\n');
    selectState(view, 'first', true);
    selectDom(view, 'gamma', true);
    press(view, { key: 'Enter' });
    const paragraphs: string[] = [];
    view.state.doc.forEach((node) => paragraphs.push(node.textContent));
    expect(paragraphs).toEqual(['TARGET alpha gamma', ' delta', 'STALE first second']);
  });

  it('先选中 alpha,再双击 gamma 后立刻 ⌘B / Ctrl+B → 加粗 gamma', async () => {
    const { crepe, view } = await open('alpha beta gamma delta\n');
    selectState(view, 'alpha');
    selectDom(view, 'gamma');
    press(view, { key: 'b', ctrlKey: true });
    expect(crepe.getMarkdown()).toBe('alpha beta **gamma** delta\n');
  });

  it('点击获焦后马上按 Home 回到文首 → 光标留在文首,不被当成获焦重置退回点击处', async () => {
    const { view } = await open('Go here now\n\nTail.\n');
    selectState(view, 'now', true); // 点击处
    view.dom.dispatchEvent(new FocusEvent('focus')); // 点击时获焦
    view.dom.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    const text = view.dom.querySelector('p')!.firstChild!;
    document.getSelection()!.setBaseAndExtent(text, 0, text, 0); // 浏览器处理 Home
    press(view, { key: 'ArrowRight' });
    expect(view.state.selection.head).toBe(1);
  });
});
