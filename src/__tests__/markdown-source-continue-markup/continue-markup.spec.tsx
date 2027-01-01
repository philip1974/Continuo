// @vitest-environment jsdom
// Markdown 源码模式回车续写列表 / 引用标记;脚注定义里的列表 / 引用不续写(普通回车)。行为见同目录 README。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { runScopeHandlers, type EditorView } from '@codemirror/view';
import { EditorSelection } from '@codemirror/state';
import { forceParsing } from '@codemirror/language';

vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { createTab, useEditorStore } from '../../stores/editor.store';

let seq = 0;
afterEach(() => {
  // 先清 tab:卸载时不存视图快照(jsdom 无布局)
  useEditorStore.setState({ tabs: [] });
  cleanup();
});

/** 源码模式打开 doc(`|` = 光标),按一次键,返回结果文本(`|` = 光标)。 */
function press(doc: string, key: 'Enter' | 'Backspace'): string {
  const at = doc.indexOf('|');
  const text = doc.slice(0, at) + doc.slice(at + 1);
  const path = `/w/c${seq++}.md`;
  useEditorStore.getState().openTab(createTab(path, text));
  render(<CodeEditor tabId={path} value={text} fileName="c.md" forceLanguage="markdown" />);
  const view = useEditorStore.getState().viewRefs.get(path) as EditorView;
  forceParsing(view, view.state.doc.length, 5000);
  view.dispatch({ selection: EditorSelection.cursor(at) });
  act(() => {
    expect(runScopeHandlers(view, new KeyboardEvent('keydown', { key }), 'editor')).toBe(true);
  });
  const out = view.state.doc.toString();
  const head = view.state.selection.main.head;
  return out.slice(0, head) + '|' + out.slice(head);
}

describe('脚注定义里的列表 / 引用:回车不续写标记(普通回车,沿用本行缩进)', () => {
  it('第 349 轮真机复现:脚注续行里的列表项行尾回车 → 新行保持脚注的 4 列缩进,不出第 0 列的 `- `', () => {
    expect(press('# A\n\nText[^1].\n\n[^1]: Note:\n\n    - first|\n\nEnd\n', 'Enter')).toBe(
      '# A\n\nText[^1].\n\n[^1]: Note:\n\n    - first\n    |\n\nEnd\n',
    );
  });

  it.each([
    ['无序列表', '[^1]: - a|', '[^1]: - a\n|'],
    ['引用', '[^1]: > q|', '[^1]: > q\n|'],
    ['有序列表', '[^1]: 1. a|', '[^1]: 1. a\n|'],
    ['列表(定义本身在列表项里)', '- [^1]: - a|', '- [^1]: - a\n|'],
  ])('定义首行的%s → 不续写', (_name, doc, want) => {
    expect(press(doc, 'Enter')).toBe(want);
  });

  it('脚注里的空列表项回车 → 不删标记与脚注缩进(普通回车)', () => {
    expect(press('[^1]: Note:\n\n    - |', 'Enter')).toBe('[^1]: Note:\n\n    - \n    |');
  });
});

// lang-markdown 6.5.0 拿「本行在项标记宽度之后有没有字」判空列表项,没看本行是不是标记行:列表项的续行(懒续行 / 缩进不到
// 标记宽度的续行)比标记短时被当成空项,行首到光标整段删掉;稍长的又被当成「已降级」,新行丢了本行的缩进 / 引用标记。
describe('列表项续行(不是标记行)上回车:普通换行并沿用本行的缩进 / 引用标记,不删本行文字', () => {
  it.each([
    ['- a\nb|', '- a\nb\n|'],
    ['1. item\nok|', '1. item\nok\n|'],
    ['10. item\nyes|', '10. item\nyes\n|'],
    ['-   a\nxyz|', '-   a\nxyz\n|'],
    ['- [ ] buy\n  milk|', '- [ ] buy\n  milk\n  |'],
    ['- a\n  - b\n  cd|', '- a\n  - b\n  cd\n  |'],
    ['- a\n  - b\n  好的|\n- c', '- a\n  - b\n  好的\n  |\n- c'],
    ['> - a\n> b|', '> - a\n> b\n> |'],
    ['- [ ] a\n  **b**|', '- [ ] a\n  **b**\n  |'],
    ['- [ ] buy\n  mi|lk', '- [ ] buy\n  mi\n  |lk'],
    // 只由数字 / 标点组成、长度够到正文列的续行(上游先判「正文列之后没字」= 空项,照样删)
    ['- a\n42|', '- a\n42\n|'],
    ['- a\n--|', '- a\n--\n|'],
    ['- a\nb\n42|', '- a\nb\n42\n|'],
    ['10. item\n2024|', '10. item\n2024\n|'],
    ['> - a\n> 12|', '> - a\n> 12\n> |'],
    // 内层项的标记行 lang-markdown 认不出(标记后是制表符 / 只有标记):按外层项判断
    ['- a\n  -\tb\nc|', '- a\n  -\tb\nc\n|'],
    ['- a\n  -\n    b\nc|', '- a\n  -\n    b\nc\n|'],
    ['- a\n  -\tb\n42|', '- a\n  -\tb\n42\n|'],
    // 任务框后两个空格:正文列是 7
    ['- [ ]  a\n      b|', '- [ ]  a\n      b\n      |'],
  ])('%j → %j', (doc, want) => {
    expect(press(doc, 'Enter')).toBe(want);
  });

  it('够缩进的续行、标记行、空列表项照旧(lang-markdown 原样)', () => {
    expect(press('- a\n  text|', 'Enter')).toBe('- a\n  text\n  |');
    expect(press('- a\n  - b|', 'Enter')).toBe('- a\n  - b\n  - |');
    expect(press('- a\n- |', 'Enter')).toBe('- a\n\n- |');
    expect(press('- a\n  - |', 'Enter')).toBe('- a\n- |');
    expect(press('1. a\n2. b|', 'Enter')).toBe('1. a\n2. b\n3. |');
  });
});

describe('其余位置照常续写(lang-markdown insertNewlineContinueMarkup)', () => {
  it.each([
    ['无序列表', '- a|', '- a\n- |'],
    ['引用', '> q|', '> q\n> |'],
    ['有序列表(序号加一)', '1. a|', '1. a\n2. |'],
    ['嵌套列表', '- a\n  - b|', '- a\n  - b\n  - |'],
    ['空列表项删标记', '- |', '|'],
    ['列表项里的脚注定义(段落)续写外层列表', '- [^1]: x|', '- [^1]: x\n- |'],
    ['引用里的脚注定义(段落)续写外层引用', '> [^1]: x|', '> [^1]: x\n> |'],
  ])('%s', (_name, doc, want) => {
    expect(press(doc, 'Enter')).toBe(want);
  });

  it('脚注定义的段落里回车 → 普通回车', () => {
    expect(press('[^1]: x|', 'Enter')).toBe('[^1]: x\n|');
  });
});

describe('退格删一层标记(lang-markdown deleteMarkupBackward),脚注里保留续行缩进', () => {
  it.each([
    ['定义首行的列表标记', '[^1]: - |', '[^1]: |'],
    ['定义首行的引用标记', '[^1]: > |', '[^1]: |'],
    ['续行里的列表标记', '[^1]: Note:\n\n    - |', '[^1]: Note:\n\n    |'],
    ['续行里的引用标记', '[^1]: Note:\n\n    > a\n    > |', '[^1]: Note:\n\n    > a\n    |'],
    ['普通列表', '- |', '|'],
  ])('%s', (_name, doc, want) => {
    expect(press(doc, 'Backspace')).toBe(want);
  });
});
