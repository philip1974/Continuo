// @vitest-environment jsdom
// BDD: editor-completion-keys —— 补全列表开着时 Tab 接受补全(VSCode acceptSelectedSuggestion 主键 Tab);没开时 Tab 照旧缩进。
// 真实 codeEditorBasicSetup + 编辑器同款 Tab 缩进键表(CodeEditor)。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView, keymap, runScopeHandlers } from '@codemirror/view';
import { javascript } from '@codemirror/lang-javascript';
import { completionStatus, startCompletion } from '@codemirror/autocomplete';
import { basicSetup } from 'codemirror';
import { defaultKeymap, indentWithTab } from '@codemirror/commands';
import { codeEditorBasicSetup, withCodeBlockBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { toggleTabFocusMode } from '@/panels/Editor/codemirror-tab-focus-mode';
import { indentLines, outdentLines } from '@/panels/Editor/codemirror-shift-command';
import { useSettingsValuesStore } from '@/plugins/settings/values-store';

let view: EditorView | null = null;
beforeEach(() => {
  useSettingsValuesStore.setState({ values: {} });
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => {
  view?.destroy();
  view = null;
});

const CODE_EDITOR = [codeEditorBasicSetup, keymap.of([{ key: 'Tab', run: indentLines, shift: outdentLines }])];

function editor(doc: string, extensions: readonly unknown[] = CODE_EDITOR): EditorView {
  view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.cursor(doc.length),
      extensions: [...(extensions as never[]), javascript()],
    }),
    parent: document.body,
  });
  return view;
}

const tab = (v: EditorView): boolean => runScopeHandlers(v, new KeyboardEvent('keydown', { key: 'Tab' }), 'editor');

describe('补全列表开着时 Tab', () => {
  it('接受选中的补全项(不缩进、不只是关掉列表)', async () => {
    const v = editor('const alphaBeta = 1;\nalp');
    startCompletion(v);
    await vi.waitFor(() => expect(completionStatus(v.state)).toBe('active'));
    await new Promise((r) => setTimeout(r, 120)); // 弹出后 75ms(interactionDelay)才接受
    expect(tab(v)).toBe(true);
    expect(v.state.doc.toString()).toBe('const alphaBeta = 1;\nalphaBeta');
    expect(completionStatus(v.state)).toBeNull();
  });

  // 第 99 轮:CodeMirror 默认弹出后 75ms 内不接受(回车落成换行);VSCode 没有这个时间窗
  it('列表刚出现就按 Tab → 立即接受', async () => {
    const v = editor('const alphaBeta = 1;\nalp');
    startCompletion(v);
    await vi.waitFor(() => expect(completionStatus(v.state)).toBe('active'));
    expect(tab(v)).toBe(true);
    expect(v.state.doc.toString()).toBe('const alphaBeta = 1;\nalphaBeta');
  });

  it('列表没开时 Tab 照旧缩进', () => {
    const v = editor('const a = 1;\nx');
    expect(tab(v)).toBe(true);
    expect(v.state.doc.toString()).not.toBe('const a = 1;\nx');
    expect(v.state.doc.line(2).text.trim()).toBe('x');
  });
});

async function openCompletion(v: EditorView): Promise<void> {
  startCompletion(v);
  await vi.waitFor(() => expect(completionStatus(v.state)).toBe('active'));
  await new Promise((r) => setTimeout(r, 120)); // 弹出后 75ms(interactionDelay)才接受
}

describe('其它入口', () => {
  it('Markdown 代码块(Crepe 的 indentWithTab 键表 + 代码块 basicSetup):Tab 接受补全', async () => {
    const v = editor('const alphaBeta = 1;\nalp', withCodeBlockBasicSetup([keymap.of(defaultKeymap.concat(indentWithTab)), basicSetup]));
    await openCompletion(v);
    expect(tab(v)).toBe(true);
    expect(v.state.doc.toString()).toBe('const alphaBeta = 1;\nalphaBeta');
  });

  // VSCode acceptSelectedSuggestion 的 when 不含 !editorTabMovesFocus:Tab 移动焦点模式下补全开着仍接受
  it('「Tab 移动焦点」常驻开着:真实 Tab keydown 接受补全;列表没开时照旧交给浏览器移出焦点', async () => {
    const v = editor('const alphaBeta = 1;\nalp');
    toggleTabFocusMode(v);
    const press = (): KeyboardEvent => {
      const e = new KeyboardEvent('keydown', { key: 'Tab', keyCode: 9, bubbles: true, cancelable: true });
      v.contentDOM.dispatchEvent(e);
      return e;
    };
    await openCompletion(v);
    expect(press().defaultPrevented).toBe(true);
    expect(v.state.doc.toString()).toBe('const alphaBeta = 1;\nalphaBeta');
    expect(press().defaultPrevented).toBe(false);
    expect(v.state.doc.toString()).toBe('const alphaBeta = 1;\nalphaBeta');
  });
});

