// @vitest-environment jsdom
// 当前行高亮与折叠控件(对齐 VSCode 默认:renderLineHighlight 'line'、showFoldingControls 'mouseover')。见同目录 README.md。
// 真实计算样式见 tests/e2e/editor-current-line-fold-controls.spec.ts。
import { basicSetup } from 'codemirror';
import { EditorSelection, EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { foldEffect, unfoldEffect } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { afterEach, describe, expect, it } from 'vitest';
import { codeEditorTheme, markdownCodeBlockTheme } from '../../panels/Editor/code-editor-theme';
import { foldClosedGutterClass } from '../../panels/Editor/codemirror-fold-controls';

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) {
    v.dom.remove();
    v.destroy();
  }
});

const DOC = 'function f() {\n  return 1;\n}\nconst a = 2;\n';

function mount(theme: Extension, doc = DOC): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [basicSetup, javascript(), theme, EditorState.allowMultipleSelections.of(true)],
    }),
  });
  views.push(view);
  return view;
}

/** 当前文档里 CodeMirror 注入的全部样式文本。 */
function injectedCss(): string {
  const fromTags = [...document.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n');
  const adopted = (document.adoptedStyleSheets ?? [])
    .flatMap((sheet) => [...sheet.cssRules].map((r) => r.cssText))
    .join('\n');
  return `${fromTags}\n${adopted}`;
}

const gated = (view: EditorView) => view.dom.classList.contains('cm-selectionNotEmpty');

describe('当前行:所有选区为空时才画内容区底色(VSCode currentLineHighlight _shouldRenderInContent)', () => {
  for (const [name, theme] of [
    ['代码编辑器(暗)', codeEditorTheme('dark')],
    ['代码编辑器(亮)', codeEditorTheme('light')],
    ['Markdown 代码块', markdownCodeBlockTheme],
  ] as const) {
    it(`${name}:空选区不带 cm-selectionNotEmpty;任一选区非空即带(多光标里只一个非空也算);收回空选区后去掉`, () => {
      const view = mount(theme);
      expect(gated(view)).toBe(false);
      view.dispatch({ selection: EditorSelection.single(0, 8) });
      expect(gated(view)).toBe(true);
      // 当前行号仍随光标标出(行号栏不受选区影响)
      expect(view.dom.querySelector('.cm-activeLineGutter')).not.toBeNull();
      view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(0), EditorSelection.range(20, 25)]) });
      expect(gated(view)).toBe(true);
      view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(0), EditorSelection.cursor(20)]) });
      expect(gated(view)).toBe(false);
    });
  }

  it('样式:带 cm-selectionNotEmpty 时当前行底透明(调试执行行除外);行号栏当前行不画底色、只换行号色', () => {
    mount(codeEditorTheme('dark'));
    const css = injectedCss();
    expect(css).toMatch(/\.cm-selectionNotEmpty \.cm-activeLine:not\(\.cm-debug-exec-line\)\s*\{\s*background-color: transparent/);
    const gutter = /\.cm-activeLineGutter\s*\{([^}]*)\}/g;
    const bodies = [...css.matchAll(gutter)].map((m) => m[1]!).filter((b) => b.includes('--md-on-surface-variant'));
    expect(bodies.length).toBeGreaterThan(0); // 亮 / 暗各注入一份
    for (const b of bodies) expect(b).toMatch(/background-color: transparent/);
    expect(css).not.toMatch(/\.cm-activeLineGutter\s*\{[^}]*--md-state-hover/);
  });
});

describe('折叠控件:展开态只在鼠标停在行号栏时显示,已折叠的一直显示(VSCode showFoldingControls 默认 mouseover)', () => {
  const foldMarkerOf = (view: EditorView, line: number) =>
    view.dom.querySelectorAll<HTMLElement>('.cm-foldGutter .cm-gutterElement')[line] ?? null;

  it('折起的行的 gutter 元素带 cm-foldClosed,展开后去掉;编辑后随行移动', () => {
    const view = mount(codeEditorTheme('dark'));
    // 第 0 个 gutter 元素是测宽用的 spacer;第 1 个 = 第 1 行
    expect(view.dom.querySelector('.cm-foldClosed')).toBeNull();
    const range = { from: DOC.indexOf('{') + 1, to: DOC.indexOf('}') };
    view.dispatch({ effects: foldEffect.of(range) });
    expect(foldMarkerOf(view, 1)!.classList.contains('cm-foldClosed')).toBe(true);
    expect(view.dom.querySelectorAll('.cm-foldGutter .cm-foldClosed')).toHaveLength(1);
    // 文首插入一行:标记跟着折叠移到第 2 行
    view.dispatch({ changes: { from: 0, insert: '// x\n' } });
    expect(foldMarkerOf(view, 2)!.classList.contains('cm-foldClosed')).toBe(true);
    expect(view.dom.querySelectorAll('.cm-foldGutter .cm-foldClosed')).toHaveLength(1);
    view.dispatch({ effects: unfoldEffect.of({ from: range.from + 5, to: range.to + 5 }) });
    expect(view.dom.querySelector('.cm-foldClosed')).toBeNull();
  });

  it('大量嵌套折叠一次倒序加入(全部折叠的做法):每个折叠头行都标出,不因遍历顺序出错', () => {
    const classes = Array.from({ length: 300 }, (_, i) => `class C${i} {\n  m() {\n    x();\n  }\n}\n`).join('');
    const view = mount(codeEditorTheme('dark'), classes);
    const ranges: { from: number; to: number }[] = [];
    for (let i = 0; i < 300; i++) {
      const line = 1 + i * 5;
      const head = view.state.doc.line(line);
      const inner = view.state.doc.line(line + 1);
      ranges.push({ from: head.to, to: view.state.doc.line(line + 4).from });
      ranges.push({ from: inner.to, to: view.state.doc.line(line + 3).to - 1 });
    }
    view.dispatch({ effects: ranges.map((r) => foldEffect.of(r)).reverse() });
    // 每个类头与方法头各一个
    let n = 0;
    for (let it = view.state.field(foldClosedGutterClass).iter(); it.value; it.next()) n++;
    expect(n).toBe(600);
  });

  it('样式:标记默认透明(0.5s 渐变,减少动态效果时不渐变),行号栏悬停或已折叠时不透明', () => {
    mount(codeEditorTheme('light'));
    const css = injectedCss();
    expect(css).toMatch(/\.cm-foldGutter \.cm-gutterElement > span\s*\{\s*opacity: 0;\s*transition: opacity 0\.5s/);
    expect(css).toMatch(
      /\.cm-gutters:hover \.cm-foldGutter \.cm-gutterElement > span,\s*\S+ \.cm-foldGutter \.cm-gutterElement\.cm-foldClosed > span\s*\{\s*opacity: 1/,
    );
    expect(css).toMatch(/prefers-reduced-motion: reduce[^{]*\{[^{]*\.cm-foldGutter \.cm-gutterElement > span\s*\{\s*transition: none/);
  });
});
