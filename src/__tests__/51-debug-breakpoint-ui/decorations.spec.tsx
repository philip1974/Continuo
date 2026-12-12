// @vitest-environment jsdom
// topic-51 Phase 3 Op1/Op2:CodeMirror debug decorations stay internal to renderer.

import { EditorState, StateEffect, type Extension } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import { basicSetup } from 'codemirror';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';

let lineNumbersSetting = true;

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (key: string, fallback: unknown) =>
    key === 'editor.lineNumbers' ? lineNumbersSetting : fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));

const views = new Map<string, unknown>();
vi.mock('@/stores/editor.store', () => ({
  useEditorStore: Object.assign(() => undefined, {
    getState: () => ({
      registerView: (id: string, v: unknown) => views.set(id, v),
      unregisterView: (id: string, expected: unknown) => {
        if (views.get(id) === expected) views.delete(id);
      },
    }),
  }),
  editorGroupsOf: () => [], // editor-focus-registry 卸载时查 tab 是否仍在组里
}));

import { CodeEditor } from '../../panels/Editor/CodeEditor';
import {
  debugDecorationsExtension,
  setDebugDecorations,
} from '../../panels/Editor/decorations/debug-decorations';

beforeAll(() => {
  if (!Range.prototype.getClientRects) {
    Object.defineProperty(Range.prototype, 'getClientRects', {
      value: () => [],
    });
  }
});

function createView(extensions: Extension[] = []) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const view = new EditorView({
    state: EditorState.create({
      doc: 'one\ntwo\nthree\n',
      extensions: [basicSetup, ...extensions],
    }),
    parent,
  });
  return { parent, view };
}

afterEach(() => {
  cleanup();
  views.clear();
  lineNumbersSetting = true;
  document.body.replaceChildren();
});

describe('topic51 Phase3 Op1/Op2 · debug decorations', () => {
  it('sets and clears breakpoint gutter markers plus exec-line decoration', () => {
    const { view } = createView([debugDecorationsExtension()]);

    setDebugDecorations(view, { breakpointLines: [2], execLine: 3 });

    expect(view.dom.querySelector('.cm-breakpoint-gutter')).toBeTruthy();
    expect(view.dom.querySelector('.cm-debug-breakpoint-marker')).toBeTruthy();
    expect(view.dom.querySelector('.cm-debug-exec-line')).toBeTruthy();

    setDebugDecorations(view, { breakpointLines: [], execLine: null });

    expect(view.dom.querySelector('.cm-debug-breakpoint-marker')).toBeNull();
    expect(view.dom.querySelector('.cm-debug-exec-line')).toBeNull();
  });

  it('keeps breakpoint gutter separate from CodeMirror line numbers', () => {
    const { view } = createView([lineNumbers(), debugDecorationsExtension()]);

    setDebugDecorations(view, { breakpointLines: [1], execLine: null });

    expect(view.dom.querySelector('.cm-lineNumbers')).toBeTruthy();
    expect(view.dom.querySelector('.cm-breakpoint-gutter')).toBeTruthy();
    expect(view.dom.querySelector('.cm-debug-breakpoint-marker')).toBeTruthy();
  });

  // VSCode 编辑器左侧从外到内:glyph margin(断点 / 执行箭头)→ 行号 → 折叠控件(贴正文)。
  it('CodeEditor 的 gutter 顺序:断点列 → 行号 → 折叠', () => {
    render(<CodeEditor tabId="t1" value="one\ntwo\nthree\n" fileName="a.ts" />);
    const view = views.get('t1') as EditorView;

    setDebugDecorations(view, { breakpointLines: [1], execLine: null });

    const order = [...view.dom.querySelectorAll('.cm-gutters > .cm-gutter')].map((g) =>
      g.classList.contains('cm-breakpoint-gutter')
        ? 'breakpoint'
        : g.classList.contains('cm-lineNumbers')
          ? 'lineNumbers'
          : g.classList.contains('cm-foldGutter')
            ? 'fold'
            : g.className,
    );
    expect(order).toEqual(['breakpoint', 'lineNumbers', 'fold']);
    const breakpointGutter = view.dom.querySelector('.cm-breakpoint-gutter') as HTMLElement;
    expect(breakpointGutter.querySelector('.cm-debug-breakpoint-marker')).toBeTruthy();
  });

  // VSCode editor.lineNumbers: off 只隐藏行号;折叠控件(editor.folding)与断点所在的 glyph margin(editor.glyphMargin)是独立选项,照常显示。
  it('CodeEditor 关闭行号时只隐藏行号 gutter,折叠与断点 gutter 照常显示', () => {
    lineNumbersSetting = false;
    render(<CodeEditor tabId="t1" value="one\ntwo\nthree\n" fileName="a.ts" />);
    const view = views.get('t1') as EditorView;

    setDebugDecorations(view, { breakpointLines: [1], execLine: null });

    const lineNumberGutter = view.dom.querySelector('.cm-lineNumbers') as HTMLElement;
    const foldGutter = view.dom.querySelector('.cm-foldGutter') as HTMLElement;
    const breakpointGutter = view.dom.querySelector('.cm-breakpoint-gutter') as HTMLElement;

    expect(lineNumberGutter).toBeTruthy();
    expect(foldGutter).toBeTruthy();
    expect(breakpointGutter).toBeTruthy();
    expect(getComputedStyle(lineNumberGutter).display).toBe('none');
    expect(getComputedStyle(foldGutter).display).not.toBe('none');
    expect(getComputedStyle(breakpointGutter).display).not.toBe('none');
    expect(view.dom.querySelector('.cm-debug-breakpoint-marker')).toBeTruthy();
  });

  // 回归:CodeMirror 在编辑器属性变化(获得焦点的 cm-focused、断点 gutter 的 cm-breakpoints-allowed 等)时整串重写 .cm-editor 的
  // class,手动 classList 加的类会被抹掉 → 行号又出现。隐藏行号须经 EditorView.editorAttributes 声明。
  it('关闭行号后编辑器属性变化(焦点 / 其它扩展改 class)不会让行号重新出现', () => {
    lineNumbersSetting = false;
    render(<CodeEditor tabId="t1" value="one\ntwo\nthree\n" fileName="a.ts" />);
    const view = views.get('t1') as EditorView;
    const lineNumberGutter = (): HTMLElement => view.dom.querySelector('.cm-lineNumbers') as HTMLElement;
    expect(getComputedStyle(lineNumberGutter()).display).toBe('none');

    view.dispatch({ effects: StateEffect.appendConfig.of(EditorView.editorAttributes.of({ class: 'cm-test-attr' })) });

    expect(view.dom.classList.contains('cm-test-attr')).toBe(true);
    expect(getComputedStyle(lineNumberGutter()).display).toBe('none');
  });

  it('行号设置开 / 关切换随即生效(不重建编辑器)', () => {
    lineNumbersSetting = false;
    const { rerender } = render(<CodeEditor tabId="t1" value="one\ntwo\nthree\n" fileName="a.ts" />);
    const view = views.get('t1') as EditorView;
    const lineNumberGutter = (): HTMLElement => view.dom.querySelector('.cm-lineNumbers') as HTMLElement;
    expect(getComputedStyle(lineNumberGutter()).display).toBe('none');

    lineNumbersSetting = true;
    rerender(<CodeEditor tabId="t1" value="one\ntwo\nthree\n" fileName="a.ts" />);
    expect(views.get('t1')).toBe(view);
    expect(getComputedStyle(lineNumberGutter()).display).not.toBe('none');

    lineNumbersSetting = false;
    rerender(<CodeEditor tabId="t1" value="one\ntwo\nthree\n" fileName="a.ts" />);
    expect(getComputedStyle(lineNumberGutter()).display).toBe('none');
  });

  // VSCode:执行行黄底(editor.stackFrameHighlightBackground)+ glyph margin 黄色箭头;光标在执行行上时当前行背景不盖住它。
  // 同一行断点 + 执行行:组合标记(箭头里嵌红点,VSCode codicon-debug-breakpoint.codicon-debug-stackframe),不是箭头叠在红点上把它盖住。
  it('执行行在断点 gutter 显示箭头(与断点同一行时为组合标记),清除后箭头消失', () => {
    const { view } = createView([debugDecorationsExtension()]);
    setDebugDecorations(view, { breakpointLines: [2], execLine: 2 });
    const cell = view.dom.querySelector('.cm-breakpoint-gutter .cm-debug-exec-marker')?.parentElement;
    expect(cell).toBeTruthy();
    expect(cell!.querySelector('.cm-debug-exec-on-breakpoint')).toBeTruthy();
    expect(cell!.querySelector('.cm-debug-breakpoint-marker')).toBeNull();
    setDebugDecorations(view, { breakpointLines: [2], execLine: null });
    expect(view.dom.querySelector('.cm-debug-exec-marker')).toBeNull();
    expect(view.dom.querySelector('.cm-debug-breakpoint-marker')).toBeTruthy();
  });

  it('执行行背景的选择器优先级高于编辑器主题的当前行(.cm-activeLine)背景', () => {
    /** 去掉 :where(…)(优先级 0;当前行底色的条件包在里面,见 code-editor-theme)。 */
    const withoutWhere = (sel: string): string => {
      let out = sel;
      for (let i = out.indexOf(':where('); i >= 0; i = out.indexOf(':where(')) {
        let depth = 0;
        let j = i + ':where'.length;
        do {
          if (out[j] === '(') depth++;
          if (out[j] === ')') depth--;
          j++;
        } while (depth > 0 && j < out.length);
        out = out.slice(0, i) + out.slice(j);
      }
      return out;
    };
    render(<CodeEditor tabId="t1" value="one\ntwo\nthree\n" fileName="a.ts" />);
    const view = views.get('t1') as EditorView;
    setDebugDecorations(view, { breakpointLines: [], execLine: 1 });
    const line = view.dom.querySelector('.cm-line.cm-debug-exec-line')!;
    expect(line.classList.contains('cm-activeLine')).toBe(true); // 光标默认在第 1 行
    const rules = [...document.querySelectorAll('style')].flatMap((el) => [...(el.sheet?.cssRules ?? [])]);
    const bgSpecificity = (cls: string): number =>
      Math.max(
        ...rules
          .filter((r): r is CSSStyleRule => r instanceof CSSStyleRule && r.style.backgroundColor !== '')
          .flatMap((r) => r.selectorText.split(','))
          .filter((sel) => sel.includes(cls) && line.matches(sel.trim()))
          .map((sel) => (withoutWhere(sel).match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+/g) ?? []).length),
      );
    expect(bgSpecificity('cm-debug-exec-line')).toBeGreaterThan(bgSpecificity('cm-activeLine'));
  });
});
