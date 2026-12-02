// @vitest-environment jsdom
// Markdown 代码块(Crepe 每块一个 CodeMirror)的「当前行」只在该块获焦且可编辑时画;只读预览不画;普通代码编辑器不受影响。
// 见同目录 README.md。真实计算样式见 tests/e2e/markdown-editor-style.spec.ts。
import { basicSetup } from 'codemirror';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it } from 'vitest';
import { codeEditorTheme, markdownCodeBlockTheme } from '../../panels/Editor/code-editor-theme';

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) {
    v.dom.remove();
    v.destroy();
  }
});

function mount(theme: unknown, readOnly = false) {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const ro = new Compartment();
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: 'const a = 1;\nconst b = 2;\n',
      extensions: [basicSetup, theme as never, ro.of(EditorState.readOnly.of(readOnly))],
    }),
  });
  views.push(view);
  return { view, ro };
}

/** CodeMirror 的焦点变化在 focus / blur 事件后稍迟才更新编辑器属性。 */
const settle = () => new Promise((r) => setTimeout(r, 50));
const hidden = (view: EditorView) => view.dom.classList.contains('cm-noActiveLine');

describe('Markdown 代码块的当前行', () => {
  it('未获焦的代码块不画当前行(编辑器根带 cm-noActiveLine)', () => {
    const { view } = mount(markdownCodeBlockTheme);
    expect(view.dom.querySelector('.cm-activeLine')).not.toBeNull(); // basicSetup 照常标出
    expect(hidden(view)).toBe(true);
  });

  it('获焦后画,失焦后不画(与 cm-focused 同步更新)', async () => {
    const { view } = mount(markdownCodeBlockTheme);
    view.focus();
    expect(view.hasFocus).toBe(true);
    await settle();
    expect(view.dom.classList.contains('cm-focused')).toBe(true);
    expect(hidden(view)).toBe(false);
    view.contentDOM.blur();
    await settle();
    expect(view.dom.classList.contains('cm-focused')).toBe(false);
    expect(hidden(view)).toBe(true);
  });

  it('只读(预览)即使获焦也不画;切回可编辑后照常', async () => {
    const { view, ro } = mount(markdownCodeBlockTheme, true);
    view.focus();
    await settle();
    expect(view.dom.classList.contains('cm-focused')).toBe(true);
    expect(hidden(view)).toBe(true);
    view.dispatch({ effects: ro.reconfigure(EditorState.readOnly.of(false)) });
    expect(hidden(view)).toBe(false);
  });

  it('普通代码编辑器失焦也画(VSCode renderLineHighlightOnlyWhenFocus 默认 false)', () => {
    for (const resolved of ['dark', 'light'] as const) {
      const { view } = mount(codeEditorTheme(resolved));
      expect(view.hasFocus).toBe(false);
      expect(hidden(view)).toBe(false);
    }
  });
});
