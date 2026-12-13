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
