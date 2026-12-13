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
import { clearGroupFindStates, codeEditorFind, openFindPanel } from '../../panels/Editor/codemirror-find';
import { LiteralSearchQuery } from '../../panels/Editor/literal-search';
import { wordOccurrencesHighlight } from '../../panels/Editor/codemirror-editor-guides';
import { closeSearchPanel, SearchQuery, setSearchQuery } from '@codemirror/search';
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
  clearGroupFindStates();
});

function open(p: string, content: string, forceLanguage?: 'markdown'): EditorView {
  useEditorStore.getState().openTab(createTab(p, content));
  render(<CodeEditor tabId={p} value={content} fileName={p.slice(p.lastIndexOf('/') + 1)} forceLanguage={forceLanguage} />);
  return useEditorStore.getState().viewRefs.get(p) as EditorView;
}

/** 焦点变化的重算等焦点落定(setTimeout 0)后派发。 */
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 30)));

/** 打开并让编辑器获焦(光标处单词高亮只在拥有焦点的编辑器里显示)。 */
async function openFocused(p: string, content: string, forceLanguage?: 'markdown'): Promise<EditorView> {
  const view = open(p, content, forceLanguage);
  act(() => view.focus());
  await settle();
  return view;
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
  it('默认开:光标在词内(无选区)→ 同一个词的每个出现处都高亮(含光标处),区分大小写、全词匹配', async () => {
    const view = await openFocused('/w/a.ts', SRC);
    cursor(view, SRC.indexOf('foo') + 1);
    expect(highlighted(view)).toEqual([
      { text: 'foo', main: true },
      { text: 'foo', main: false },
      { text: 'foo', main: false },
    ]);
  });

  it('光标紧挨词尾也算在词上;光标不在词上(空白 / 标点之间)→ 不高亮', async () => {
    const view = await openFocused('/w/a.ts', SRC);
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

  it('Markdown 源码模式同样生效', async () => {
    const md = 'alpha beta\n\nbeta gamma\n';
    const view = await openFocused('/w/n.md', md, 'markdown');
    cursor(view, md.indexOf('beta') + 1);
    expect(highlighted(view).map((h) => h.text)).toEqual(['beta', 'beta']);
  });

  it('设置 off → 光标处单词不高亮,有选区时的相同文本高亮照旧;改回 singleFile 恢复(同一个视图)', async () => {
    const view = await openFocused('/w/a.ts', SRC);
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

  it('改设置即时生效,不必先移光标:关掉 → 已有的高亮立即消失;打开 → 立即出现;光标不动', async () => {
    const view = await openFocused('/w/a.ts', SRC);
    const at = SRC.indexOf('foo') + 1;
    cursor(view, at);
    expect(highlighted(view)).toHaveLength(3);
    act(() => useSettingsValuesStore.getState().setValue(EDITOR_OCCURRENCES_HIGHLIGHT.id, 'off'));
    expect(highlighted(view)).toEqual([]);
    act(() => useSettingsValuesStore.getState().setValue(EDITOR_OCCURRENCES_HIGHLIGHT.id, 'singleFile'));
    expect(highlighted(view)).toHaveLength(3);
    expect(view.state.selection.main.head).toBe(at);
  });

  it('按原文匹配,不做 Unicode 规范化(VSCode wordHighlighter / selectionHighlighter 经 model.findMatches):光标在 cafe 不高亮 café;选中 e 不高亮 é', async () => {
    const src = 'e café cafe ΟΔΟΣ\n';
    const view = await openFocused('/w/u.ts', src);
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

  // 与查找高亮重叠(第 136 轮 A2、第 137 轮 A1):VSCode SelectionHighlighter._createState 只在查找控件打开、查找词与选区文本
  // 相同(按查找的大小写选项比较、非正则;第 138 轮 A1:默认 selectedTextMatchMode=findOptions 下全词 / 大小写选项恒一致,全词查找
  // 同样不画)时不画选区高亮;其余情况两种高亮各画各的(wordHighlighter 不看查找状态)。
  describe.each([
    ['Markdown 代码块(Crepe 顺序 basicSetup → markdownCodeBlockTheme)', [basicSetup, markdownCodeBlockTheme]],
    ['CodeEditor(codeEditorBasicSetup → codeEditorFind)', [codeEditorBasicSetup, codeEditorFind, wordOccurrencesHighlight]],
    ['CodeEditor(codeEditorFind → codeEditorBasicSetup)', [wordOccurrencesHighlight, codeEditorFind, codeEditorBasicSetup]],
  ])('与查找高亮重叠 —— %s', (_name, extensions) => {
    const DOC = 'foo bar foobar xfoobar foo\n';
    let view: EditorView;
    beforeEach(() => {
      view = new EditorView({
        state: EditorState.create({ doc: DOC, selection: EditorSelection.single(0, 3), extensions }),
        parent: document.body,
      });
    });
    afterEach(() => view.destroy());

    const texts = (sel: string) => [...view.contentDOM.querySelectorAll(sel)].map((el) => el.textContent);
    /** 选区高亮看得见:有底色(没被 `.cm-searchMatch .cm-selectionMatch` 一类规则去掉)。 */
    const visible = () =>
      [...view.contentDOM.querySelectorAll<HTMLElement>('.cm-selectionMatch')].map(
        (el) => !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(getComputedStyle(el).backgroundColor),
      );
    const query = (search: string, opts: { caseSensitive?: boolean; wholeWord?: boolean; regexp?: boolean } = {}) =>
      act(() =>
        view.dispatch({
          effects: setSearchQuery.of(
            opts.regexp ? new SearchQuery({ search, ...opts, literal: true }) : new LiteralSearchQuery({ search, ...opts }),
          ),
        }),
      );
    const select = (from: number, to: number) => act(() => view.dispatch({ selection: EditorSelection.single(from, to) }));

    it('查找词与选区相同 → 只画查找高亮,不画选区高亮(Markdown 代码块不叠两层底色);关闭查找后选区高亮恢复', () => {
      act(() => void openFindPanel(view));
      expect(texts('.cm-searchMatch')).toEqual(['foo', 'foo', 'foo', 'foo']);
      expect(texts('.cm-selectionMatch')).toEqual([]);
      // 不区分大小写的查找(默认)下查找词与选区只差大小写:选区高亮的出现处都在查找匹配里,同样不画
      query('FOO');
      expect(texts('.cm-selectionMatch')).toEqual([]);
      act(() => void closeSearchPanel(view));
      expect(texts('.cm-selectionMatch')).toEqual(['foo', 'foo', 'foo']);
    });

    it('查找词与选区不同(选区文本在查找匹配里)→ 选区高亮照画且看得见', () => {
      act(() => void openFindPanel(view));
      query('foobar');
      select(0, 3);
      expect(view.contentDOM.querySelectorAll('.cm-searchMatch').length).toBeGreaterThan(0);
      expect(texts('.cm-selectionMatch')).toEqual(['foo', 'foo', 'foo']);
      expect(visible()).toEqual([true, true, true]);
    });

    it('部分重叠(查 oba、选 bar)→ 两个 foobar 里的 bar 整段高亮且看得见', () => {
      act(() => void openFindPanel(view));
      query('oba');
      select(4, 7);
      expect(texts('.cm-selectionMatch')).toEqual(['bar', 'bar']);
      expect(visible()).toEqual([true, true]);
    });

    it('全词查找、查找词与选区相同 → 同样不画(VSCode 默认 selectedTextMatchMode=findOptions,全词选项恒一致);区分大小写全词只差大小写 → 照画', () => {
      act(() => void openFindPanel(view));
      query('foo', { wholeWord: true });
      select(0, 3);
      expect(texts('.cm-selectionMatch')).toEqual([]);
      query('FOO', { wholeWord: true });
      expect(texts('.cm-selectionMatch')).toEqual([]);
      query('FOO', { wholeWord: true, caseSensitive: true });
      expect(texts('.cm-selectionMatch')).toEqual(['foo', 'foo', 'foo']);
    });

    it('查找词按选项与选区不同或正则 → 照画:区分大小写查 FOO、正则查 foo', () => {
      act(() => void openFindPanel(view));
      for (const [search, opts] of [
        ['FOO', { caseSensitive: true }],
        ['foo', { regexp: true }],
      ] as const) {
        query(search, opts);
        select(0, 3);
        expect(texts('.cm-selectionMatch'), `${search} ${JSON.stringify(opts)}`).toEqual(['foo', 'foo', 'foo']);
        expect(visible()).toEqual([true, true, true]);
      }
    });

    it('光标处单词高亮不看查找状态(查找词就是该词也照画)', async () => {
      if (!extensions.includes(wordOccurrencesHighlight)) return;
      act(() => view.focus());
      await settle();
      act(() => void openFindPanel(view));
      query('foo', { wholeWord: true });
      act(() => view.dispatch({ selection: EditorSelection.cursor(1) }));
      expect(texts('.cm-selectionMatch')).toEqual(['foo', 'foo']);
      expect(visible()).toEqual([true, true]);
    });
  });

  // VSCode wordHighlighter:onDidBlurEditorWidget 时焦点不在任何代码编辑器 → _stopAll;onDidFocusEditorText → 重算。
  // 选区相同文本高亮(SelectionHighlighter)不看焦点。
  describe('失焦(VSCode wordHighlighter onDidBlurEditorWidget / onDidFocusEditorText)', () => {
    const outsideButton = () => {
      const el = document.createElement('button');
      document.body.append(el);
      return el;
    };

    it('焦点移到编辑器之外 → 光标处单词高亮清除;回到编辑器 → 重新出现', async () => {
      const view = open('/w/a.ts', SRC);
      const outside = outsideButton();
      act(() => view.focus());
      cursor(view, SRC.indexOf('foo') + 1);
      await settle();
      expect(highlighted(view)).toHaveLength(3);
      act(() => outside.focus());
      await settle();
      expect(highlighted(view)).toEqual([]);
      act(() => view.focus());
      await settle();
      expect(highlighted(view)).toHaveLength(3);
      outside.remove();
    });

    // 第 311 轮 A1:VSCode 另一个编辑器正文获焦(onDidFocusEditorText → _run)先 _stopAll 清掉其它编辑器的单词高亮
    it('焦点移到另一个代码编辑器 → 清除;再到编辑器外仍不重现;回原编辑器重现', async () => {
      const view = open('/w/a.ts', SRC);
      const other = open('/w/b.ts', 'bar\n');
      const outside = outsideButton();
      act(() => view.focus());
      cursor(view, SRC.indexOf('foo') + 1);
      await settle();
      expect(highlighted(view)).toHaveLength(3);
      act(() => other.focus());
      await settle();
      expect(highlighted(view)).toEqual([]);
      act(() => outside.focus());
      await settle();
      expect(highlighted(view)).toEqual([]);
      act(() => view.focus());
      await settle();
      expect(highlighted(view)).toHaveLength(3);
      outside.remove();
    });

    // 第 311 轮 A1:查找框属于编辑器部件,焦点在其中保留;从查找框离开到编辑器外(onDidBlurEditorWidget)→ 清除
    it('焦点到本编辑器查找框 → 保留;再从查找框到编辑器外 → 清除', async () => {
      const view = open('/w/a.ts', SRC);
      const outside = outsideButton();
      act(() => view.focus());
      cursor(view, SRC.indexOf('foo') + 1);
      await settle();
      act(() => void openFindPanel(view));
      const input = view.dom.querySelector<HTMLInputElement>('.cm-search [name="search"]')!;
      act(() => input.focus());
      await settle();
      expect(document.activeElement).toBe(input);
      expect(highlighted(view)).toHaveLength(3);
      act(() => outside.focus());
      await settle();
      expect(highlighted(view)).toEqual([]);
      outside.remove();
    });

    // 第 312 轮 A1:新开 / 会话恢复时焦点不在其中的编辑器(资源管理器单击预览,焦点留在树)不画;获焦后照常出现
    it('新开时焦点在编辑器之外 → 光标处单词不高亮;获焦后出现', async () => {
      const outside = outsideButton();
      act(() => outside.focus());
      const at = SRC.indexOf('foo') + 1;
      useEditorStore.getState().openTab(createTab('/w/a.ts', SRC));
      render(<CodeEditor tabId="/w/a.ts" value={SRC} fileName="a.ts" />);
      const view = useEditorStore.getState().viewRefs.get('/w/a.ts') as EditorView;
      act(() => view.dispatch({ selection: EditorSelection.cursor(at) }));
      await settle();
      expect(document.activeElement).toBe(outside);
      expect(highlighted(view)).toEqual([]);
      act(() => view.focus());
      await settle();
      expect(highlighted(view)).toHaveLength(3);
      outside.remove();
    });

    // 第 328 轮:获焦后重画单词高亮把光标所在文本节点移进高亮 span,DOM 光标落到行首;CodeMirror 获焦 200ms 内把「内容开头」
    // 当作浏览器复位不记、又以为 DOM 选区没变不重写 → 随后读成用户把光标移到开头(无标题 `note` 另存为后接着输入成 `!note`)
    it('获焦后画出单词高亮,光标所在文本节点被包进高亮 → DOM 光标仍在原处,之后读回的选区不变', async () => {
      const outside = outsideButton();
      act(() => outside.focus());
      useEditorStore.getState().openTab(createTab('/w/note.txt', 'note'));
      render(<CodeEditor tabId="/w/note.txt" value="note" fileName="note.txt" />);
      const view = useEditorStore.getState().viewRefs.get('/w/note.txt') as EditorView;
      act(() => view.dispatch({ selection: EditorSelection.cursor(4) }));
      await settle();
      expect(highlighted(view)).toEqual([]);
      act(() => view.focus());
      await settle();
      expect(highlighted(view)).toEqual([{ text: 'note', main: true }]);
      const sel = document.getSelection()!;
      expect(view.posAtDOM(sel.focusNode!, sel.focusOffset)).toBe(4);
      // 观察器读回 DOM 选区(下一次 measure 前的 flush)
      act(() => view.requestMeasure());
      await settle();
      expect(view.state.selection.main.head).toBe(4);
      outside.remove();
    });

    it('选区相同文本高亮失焦保留', async () => {
      const view = open('/w/a.ts', SRC);
      const outside = outsideButton();
      act(() => view.focus());
      act(() => view.dispatch({ selection: EditorSelection.single(SRC.indexOf('foo'), SRC.indexOf('foo') + 3) }));
      await settle();
      const before = highlighted(view);
      expect(before.length).toBeGreaterThan(0);
      act(() => outside.focus());
      await settle();
      expect(highlighted(view)).toEqual(before);
      outside.remove();
    });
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
