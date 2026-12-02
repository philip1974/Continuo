// @vitest-environment jsdom
// BDD: editor-occurrences-highlight —— 光标停在词内(无选区)高亮该词的其它出现处(VSCode editor.occurrencesHighlight 默认
// singleFile,无语言服务时按文本兜底)。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { basicSetup } from 'codemirror';

vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

import { CodeEditor } from '../../panels/Editor/CodeEditor';
import { markdownCodeBlockTheme } from '../../panels/Editor/code-editor-theme';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { codeEditorFind, openFindPanel } from '../../panels/Editor/codemirror-find';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { useSettingsValuesStore } from '../../plugins/settings/values-store';
import { useIndentationStore } from '../../panels/Editor/editor-indentation';
import { EDITOR_OCCURRENCES_HIGHLIGHT } from '../../plugins/settings/core-setting-specs';
import { bootCorePlugins, shutdownCorePlugins } from '../../core-plugins';
import { coApp } from '../../plugins/co-app';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';

beforeEach(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'source' });
  useSettingsValuesStore.setState({ values: {} });
  useIndentationStore.setState({ byTab: new Map() });
});
afterEach(() => {
  useEditorStore.setState({ tabs: [] });
  cleanup();
});

function open(p: string, content: string, forceLanguage?: 'markdown'): EditorView {
  useEditorStore.getState().openTab(createTab(p, content));
  render(<CodeEditor tabId={p} value={content} fileName={p.slice(p.lastIndexOf('/') + 1)} forceLanguage={forceLanguage} />);
  return useEditorStore.getState().viewRefs.get(p) as EditorView;
}

/** 高亮的文字(按文档顺序);main = 光标处那一个。 */
function highlighted(view: EditorView): { text: string; main: boolean }[] {
  return [...view.contentDOM.querySelectorAll('.cm-selectionMatch')].map((el) => ({
    text: el.textContent ?? '',
    main: el.classList.contains('cm-selectionMatch-main'),
  }));
}

const cursor = (view: EditorView, pos: number) => act(() => view.dispatch({ selection: EditorSelection.cursor(pos) }));

const SRC = 'const foo = 1;\nfoo + foo;\nfood + Foo + foo_bar;\n';

describe('光标处单词的其它出现处', () => {
  it('默认开:光标在词内(无选区)→ 同一个词的每个出现处都高亮(含光标处),区分大小写、全词匹配', () => {
    const view = open('/w/a.ts', SRC);
    cursor(view, SRC.indexOf('foo') + 1);
    expect(highlighted(view)).toEqual([
      { text: 'foo', main: true },
      { text: 'foo', main: false },
      { text: 'foo', main: false },
    ]);
  });

  it('光标紧挨词尾也算在词上;光标不在词上(空白 / 标点之间)→ 不高亮', () => {
    const view = open('/w/a.ts', SRC);
    cursor(view, SRC.indexOf('foo') + 3);
    expect(highlighted(view)).toHaveLength(3);
    cursor(view, SRC.indexOf(' = ') + 1);
    expect(highlighted(view)).toEqual([]);
  });

  it('多光标不高亮(VSCode 只看单一选区)', () => {
    const view = open('/w/a.ts', SRC);
    act(() =>
      view.dispatch({
        selection: EditorSelection.create([EditorSelection.cursor(7), EditorSelection.cursor(16)]),
      }),
    );
    expect(highlighted(view)).toEqual([]);
  });

  it('Markdown 源码模式同样生效', () => {
    const md = 'alpha beta\n\nbeta gamma\n';
    const view = open('/w/n.md', md, 'markdown');
    cursor(view, md.indexOf('beta') + 1);
    expect(highlighted(view).map((h) => h.text)).toEqual(['beta', 'beta']);
  });

  it('设置 off → 光标处单词不高亮,有选区时的相同文本高亮照旧;改回 singleFile 恢复(同一个视图)', () => {
    const view = open('/w/a.ts', SRC);
    act(() => useSettingsValuesStore.getState().setValue(EDITOR_OCCURRENCES_HIGHLIGHT.id, 'off'));
    cursor(view, SRC.indexOf('foo') + 1);
    expect(highlighted(view)).toEqual([]);
    act(() => view.dispatch({ selection: EditorSelection.single(SRC.indexOf('foo'), SRC.indexOf('foo') + 3) }));
    expect(highlighted(view).length).toBeGreaterThan(0);
    act(() => useSettingsValuesStore.getState().setValue(EDITOR_OCCURRENCES_HIGHLIGHT.id, 'singleFile'));
    expect(useEditorStore.getState().viewRefs.get('/w/a.ts')).toBe(view);
    cursor(view, SRC.indexOf('foo') + 1);
    expect(highlighted(view)).toHaveLength(3);
  });

  it('改设置即时生效,不必先移光标:关掉 → 已有的高亮立即消失;打开 → 立即出现;光标不动', () => {
    const view = open('/w/a.ts', SRC);
    const at = SRC.indexOf('foo') + 1;
    cursor(view, at);
    expect(highlighted(view)).toHaveLength(3);
    act(() => useSettingsValuesStore.getState().setValue(EDITOR_OCCURRENCES_HIGHLIGHT.id, 'off'));
    expect(highlighted(view)).toEqual([]);
    act(() => useSettingsValuesStore.getState().setValue(EDITOR_OCCURRENCES_HIGHLIGHT.id, 'singleFile'));
    expect(highlighted(view)).toHaveLength(3);
    expect(view.state.selection.main.head).toBe(at);
  });

  it('按原文匹配,不做 Unicode 规范化(VSCode wordHighlighter / selectionHighlighter 经 model.findMatches):光标在 cafe 不高亮 café;选中 e 不高亮 é', () => {
    const src = 'e café cafe ΟΔΟΣ\n';
    const view = open('/w/u.ts', src);
    cursor(view, src.indexOf('cafe') + 1);
    expect(highlighted(view)).toEqual([{ text: 'cafe', main: true }]);
    act(() => view.dispatch({ selection: EditorSelection.single(0, 1) }));
    expect(highlighted(view).map((h) => h.text)).toEqual(['e']);
    expect(view.contentDOM.querySelector('.cm-selectionMatch')?.parentElement?.textContent).toContain('cafe');
    // 选区高亮区分大小写(同 CodeMirror 原行为):选中 Σ 不高亮 σ / ς
    act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'Σ σ ς Σ\n' } }));
    act(() => view.dispatch({ selection: EditorSelection.single(0, 1) }));
    expect(highlighted(view).map((h) => h.text)).toEqual(['Σ']);
  });

  it('Markdown 代码块(Crepe 的 basicSetup)与搜索编辑器的结果视图同样按原文:选中 e 不高亮 é', () => {
    const view = new EditorView({
      state: EditorState.create({
        doc: 'e café e\n',
        selection: EditorSelection.single(0, 1),
        extensions: [basicSetup, markdownCodeBlockTheme],
      }),
      parent: document.body,
    });
    try {
      expect(highlighted(view).map((h) => h.text)).toEqual(['e']);
    } finally {
      view.destroy();
    }
    const results = new EditorView({
      state: EditorState.create({ doc: 'e café e\n', selection: EditorSelection.single(0, 1), extensions: [codeEditorBasicSetup] }),
      parent: document.body,
    });
    try {
      expect(highlighted(results).map((h) => h.text)).toEqual(['e']);
    } finally {
      results.destroy();
    }
  });

  // 第 136 轮 A2:查找高亮须在外层(同 CodeMirror 原 Prec.low(searchHighlighter)),`.cm-searchMatch .cm-selectionMatch`
  // 的去底色 / 去轮廓规则才生效 —— 否则 Markdown 代码块里两层底色(高对比下点线 + 虚线两层轮廓)。
  it.each([
    ['Markdown 代码块(Crepe 顺序 basicSetup → markdownCodeBlockTheme)', [basicSetup, markdownCodeBlockTheme]],
    ['CodeEditor(codeEditorBasicSetup → codeEditorFind)', [codeEditorBasicSetup, codeEditorFind]],
    ['CodeEditor(codeEditorFind → codeEditorBasicSetup)', [codeEditorFind, codeEditorBasicSetup]],
  ])('查找词与选区相同:选区相同文本高亮嵌在查找高亮里(不叠底色)——%s', (_name, extensions) => {
    const view = new EditorView({
      state: EditorState.create({ doc: 'foo bar foo baz foo\n', selection: EditorSelection.single(0, 3), extensions }),
      parent: document.body,
    });
    try {
      act(() => void openFindPanel(view));
      const q = (sel: string) => [...view.contentDOM.querySelectorAll(sel)].map((el) => el.textContent);
      expect(q('.cm-searchMatch')).toEqual(['foo', 'foo', 'foo']);
      expect(q('.cm-searchMatch > .cm-selectionMatch')).toEqual(['foo', 'foo']);
      expect(q('.cm-selectionMatch .cm-searchMatch')).toEqual([]);
      // 嵌在查找高亮里的选区高亮:去底色,也去轮廓(强制颜色下 .cm-selectionMatch 的点线)
      const css = [...document.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n');
      expect(css).toMatch(/\.cm-searchMatch \.cm-selectionMatch \{[^}]*background-color: transparent;[^}]*outline: none/);
    } finally {
      view.destroy();
    }
  });

  it('设置项:editor.occurrencesHighlight,下拉 off / singleFile,默认 singleFile,编辑器 → 外观;三语文案', () => {
    expect(EDITOR_OCCURRENCES_HIGHLIGHT).toMatchObject({
      id: 'editor.occurrencesHighlight',
      category: 'editor',
      group: 'appearance',
      type: 'select',
      default: 'singleFile',
    });
    expect(EDITOR_OCCURRENCES_HIGHLIGHT.enum?.map((e) => e.value)).toEqual(['off', 'singleFile']);
    bootCorePlugins();
    try {
      expect(coApp.settingItems.get('editor.occurrencesHighlight')).toBeTruthy();
    } finally {
      shutdownCorePlugins();
    }
    for (const k of [
      'settings.editor.occurrences_highlight',
      'settings.editor.occurrences_highlight.desc',
      'settings.editor.occurrences_highlight.off',
      'settings.editor.occurrences_highlight.single_file',
    ] as const) {
      for (const cat of [en, zh, ko]) expect(cat[k]).toBeTruthy();
    }
  });
});
