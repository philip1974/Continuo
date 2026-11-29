// @vitest-environment jsdom
// 真实 Crepe(不 mock),与 MilkdownEditor 相同的序列化配置:列表 / 块的键盘操作(第七十二轮审计 B 组 3 / 7 / 8)——
// 无法缩进处 Tab 不插空格(不写出 `&#x20;`)、⌥↑ / ⌥↓ 移动列表项 / 块、⌘Enter 切换任务勾选。勾选框的读屏语义见
// list-item-patches.spec.ts(构建期补丁)。见同目录 README.md。
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import { undo } from '@milkdown/kit/prose/history';
import { TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { configureMarkdownStyle } from '../../panels/Editor/milkdown-markdown-style';
import { configureMarkdownMath } from '../../panels/Editor/milkdown-math';
import { configureSourceBlocks } from '../../panels/Editor/milkdown-source-blocks';
import { markdownWritingKeys } from '../../panels/Editor/milkdown-writing-keys';

const editors: Crepe[] = [];

beforeAll(() => {
  const rect = (): DOMRect => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) });
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = rect;
});

async function open(markdown: string, readonly = false): Promise<{ crepe: Crepe; view: EditorView }> {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const crepe = new Crepe({ root, defaultValue: markdown, features: { [Crepe.Feature.ImageBlock]: false } });
  configureMarkdownStyle(crepe, markdown);
  configureSourceBlocks(crepe, markdown);
  configureMarkdownMath(crepe);
  crepe.editor.use(markdownWritingKeys);
  if (readonly) crepe.setReadonly(true);
  editors.push(crepe);
  await crepe.create();
  return { crepe, view: crepe.editor.ctx.get<EditorView, 'editorView'>('editorView') };
}

afterEach(async () => {
  for (const crepe of editors.splice(0)) await crepe.destroy();
  document.body.innerHTML = '';
});

function posOf(view: EditorView, needle: string): number {
  let pos = -1;
  view.state.doc.descendants((node, p) => {
    if (pos < 0 && node.isText && node.text!.includes(needle)) pos = p + node.text!.indexOf(needle);
  });
  if (pos < 0) throw new Error(`找不到 ${needle}`);
  return pos;
}

function caret(view: EditorView, pos: number): void {
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
}

function press(view: EditorView, init: KeyboardEventInit): boolean {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  view.dom.dispatchEvent(e);
  return e.defaultPrevented;
}

describe('Tab:无法缩进处不插空格(B3)', () => {
  it('段首 / 段中 Tab → 不插空格(不写出 `&#x20;`),按键仍被吞掉', async () => {
    const md = 'Para text here\n\n# Head\n';
    const { crepe, view } = await open(md);
    caret(view, posOf(view, 'Para'));
    expect(press(view, { key: 'Tab' })).toBe(true);
    caret(view, posOf(view, 'text'));
    press(view, { key: 'Tab' });
    caret(view, posOf(view, 'Head'));
    press(view, { key: 'Tab' });
    expect(crepe.getMarkdown()).toBe(md);
  });

  it('列表项:能缩进就缩进;首项 / 有序列表首项 / 任务首项缩不进去 → 不动', async () => {
    const md = '1. first\n2. second\n\n- [ ] todo one\n';
    const { crepe, view } = await open(md);
    caret(view, posOf(view, 'first'));
    expect(press(view, { key: 'Tab' })).toBe(true);
    caret(view, posOf(view, 'todo'));
    press(view, { key: 'Tab' });
    expect(crepe.getMarkdown()).toBe(md);
    caret(view, posOf(view, 'second'));
    press(view, { key: 'Tab' });
    expect(crepe.getMarkdown()).not.toContain('&#x20;');
    expect(view.state.doc.firstChild!.childCount).toBe(1); // second 成了 first 的子项
  });

  it('只读预览不处理', async () => {
    const { view } = await open('Para\n', true);
    caret(view, 1);
    expect(press(view, { key: 'Tab' })).toBe(false);
  });
});

describe('⌥↑ / ⌥↓ 移动列表项 / 块(B8)', () => {
  it('列表项在同一列表内上移 / 下移(带着子列表),光标跟着走;到头不动', async () => {
    const { crepe, view } = await open('- one\n- two\n  - child\n- three\n\ntail\n');
    caret(view, posOf(view, 'two') + 1);
    expect(press(view, { key: 'ArrowUp', altKey: true })).toBe(true);
    expect(crepe.getMarkdown()).toBe('- two\n  - child\n- one\n- three\n\ntail\n');
    view.dispatch(view.state.tr.insertText('!'));
    expect(crepe.getMarkdown()).toContain('- t!wo');
    press(view, { key: 'ArrowUp', altKey: true });
    expect(crepe.getMarkdown()).toBe('- t!wo\n  - child\n- one\n- three\n\ntail\n');
    caret(view, posOf(view, 'one'));
    press(view, { key: 'ArrowDown', altKey: true });
    press(view, { key: 'ArrowDown', altKey: true });
    expect(crepe.getMarkdown()).toBe('- t!wo\n  - child\n- three\n- one\n\ntail\n');
  });

  it('有序列表:移动后编号按位置重排(不把原文的编号原样搬走)', async () => {
    const { crepe, view } = await open('1. first\n2. second\n3. third\n\ntail\n');
    caret(view, posOf(view, 'second'));
    press(view, { key: 'ArrowUp', altKey: true });
    expect(crepe.getMarkdown()).toBe('1. second\n2. first\n3. third\n\ntail\n');
    caret(view, posOf(view, 'third'));
    press(view, { key: 'ArrowUp', altKey: true });
    expect(crepe.getMarkdown()).toBe('1. second\n2. third\n3. first\n\ntail\n');
  });

  it('子列表项只在子列表内移动;任务项保持勾选', async () => {
    const { crepe, view } = await open('- a\n  - a1\n  - a2\n- [x] b\n- [ ] c\n');
    caret(view, posOf(view, 'a2'));
    press(view, { key: 'ArrowUp', altKey: true });
    expect(crepe.getMarkdown()).toBe('- a\n  - a2\n  - a1\n- [x] b\n- [ ] c\n');
    caret(view, posOf(view, 'c'));
    press(view, { key: 'ArrowUp', altKey: true });
    expect(crepe.getMarkdown()).toBe('- a\n  - a2\n  - a1\n- [ ] c\n- [x] b\n');
  });

  it('段落 / 标题 / 整个列表等顶层块上下移动;引用里的段落在引用内移动;未改动的块原样写回', async () => {
    const md = '# H\n\npara *x*\n\n* l1\n* l2\n\n> q1\n>\n> q2\n';
    const { crepe, view } = await open(md);
    caret(view, posOf(view, 'para'));
    press(view, { key: 'ArrowDown', altKey: true });
    expect(crepe.getMarkdown()).toBe('# H\n\n* l1\n* l2\n\npara *x*\n\n> q1\n>\n> q2\n');
    caret(view, posOf(view, 'H'));
    press(view, { key: 'ArrowUp', altKey: true });
    expect(crepe.getMarkdown()).toBe('# H\n\n* l1\n* l2\n\npara *x*\n\n> q1\n>\n> q2\n');
    caret(view, posOf(view, 'q2'));
    press(view, { key: 'ArrowUp', altKey: true });
    expect(crepe.getMarkdown()).toBe('# H\n\n* l1\n* l2\n\npara *x*\n\n> q2\n>\n> q1\n');
  });

  it('选区跨多个列表项 → 一起移动;一次撤销还原', async () => {
    const md = '- a\n- b\n- c\n- d\n';
    const { crepe, view } = await open(md);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, posOf(view, 'b'), posOf(view, 'c') + 1)));
    press(view, { key: 'ArrowDown', altKey: true });
    expect(crepe.getMarkdown()).toBe('- a\n- d\n- b\n- c\n');
    const { from, to } = view.state.selection;
    expect(view.state.doc.textBetween(from, to, '|')).toBe('b|c');
    undo(view.state, view.dispatch);
    expect(crepe.getMarkdown()).toBe(md);
  });

  it('只读预览不处理', async () => {
    const md = '- a\n- b\n';
    const { crepe, view } = await open(md, true);
    caret(view, posOf(view, 'b'));
    expect(press(view, { key: 'ArrowUp', altKey: true })).toBe(false);
    expect(crepe.getMarkdown()).toBe(md);
  });
});

describe('⌘Enter 切换任务勾选(B7)', () => {
  it('任务项里 ⌘Enter(此处 Ctrl)切换勾选;普通列表项 / 段落不处理', async () => {
    const { crepe, view } = await open('- [ ] task a\n- [x] task b\n\n* plain\n\npara\n');
    caret(view, posOf(view, 'task a'));
    expect(press(view, { key: 'Enter', ctrlKey: true })).toBe(true);
    caret(view, posOf(view, 'task b'));
    press(view, { key: 'Enter', ctrlKey: true });
    expect(crepe.getMarkdown()).toBe('- [x] task a\n- [ ] task b\n\n* plain\n\npara\n');
    caret(view, posOf(view, 'plain'));
    press(view, { key: 'Enter', ctrlKey: true });
    caret(view, posOf(view, 'para'));
    press(view, { key: 'Enter', ctrlKey: true });
    expect(crepe.getMarkdown()).toBe('- [x] task a\n- [ ] task b\n\n* plain\n\npara\n');
  });

  it('只读预览不改文件', async () => {
    const md = '- [ ] task a\n';
    const { crepe, view } = await open(md, true);
    caret(view, posOf(view, 'task'));
    press(view, { key: 'Enter', ctrlKey: true });
    expect(crepe.getMarkdown()).toBe(md);
  });
});
