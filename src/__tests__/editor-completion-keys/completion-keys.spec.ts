// @vitest-environment jsdom
// BDD: editor-completion-keys —— 补全列表开着时 Tab 接受补全(VSCode acceptSelectedSuggestion 主键 Tab);没开时 Tab 照旧缩进。
// 真实 codeEditorBasicSetup + 编辑器同款 Tab 缩进键表(CodeEditor)。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView, keymap, runScopeHandlers } from '@codemirror/view';
import { javascript } from '@codemirror/lang-javascript';
import { completionStatus, startCompletion } from '@codemirror/autocomplete';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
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

function editor(doc: string): EditorView {
  view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.cursor(doc.length),
      extensions: [codeEditorBasicSetup, keymap.of([{ key: 'Tab', run: indentLines, shift: outdentLines }]), javascript()],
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

  it('列表没开时 Tab 照旧缩进', () => {
    const v = editor('const a = 1;\nx');
    expect(tab(v)).toBe(true);
    expect(v.state.doc.toString()).not.toBe('const a = 1;\nx');
    expect(v.state.doc.line(2).text.trim()).toBe('x');
  });
});
