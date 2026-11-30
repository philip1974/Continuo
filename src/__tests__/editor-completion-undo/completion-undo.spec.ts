// @vitest-environment jsdom
// BDD: editor-completion-undo —— 接受补全 / Emmet 展开前后断开撤销(VSCode SuggestController 插入前后 pushUndoStop;Emmet 经
// insertSnippet 同样)。真实 codeEditorBasicSetup(自动补全 + 撤销历史)+ 编辑器同款语言扩展。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { undo } from '@codemirror/commands';
import { ensureSyntaxTree } from '@codemirror/language';
import { acceptCompletion, completionStatus, startCompletion } from '@codemirror/autocomplete';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { languageDescriptionFor, loadedLanguage, pickLanguage } from '@/panels/Editor/CodeEditor';
import { expandEmmetAbbreviation, loadEmmetCore } from '@/panels/Editor/codemirror-emmet';
import { useSettingsValuesStore } from '@/plugins/settings/values-store';

let view: EditorView | null = null;

beforeEach(async () => {
  useSettingsValuesStore.setState({ values: {} });
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  await loadEmmetCore();
});
afterEach(() => {
  view?.destroy();
  view = null;
});

/** `|` 标光标;语言同 CodeEditor(含 Emmet)。 */
async function editor(fileName: string, marked: string): Promise<EditorView> {
  const at = marked.indexOf('|');
  const desc = languageDescriptionFor(fileName);
  const lang = desc ? loadedLanguage(fileName, await desc.load()) : pickLanguage(fileName);
  view = new EditorView({
    state: EditorState.create({
      doc: marked.replace('|', ''),
      selection: EditorSelection.cursor(at),
      extensions: [codeEditorBasicSetup, lang],
    }),
    parent: document.body,
  });
  ensureSyntaxTree(view.state, view.state.doc.length, 5000);
  return view;
}

/** 紧接着(500ms 内)在光标处键入。 */
function type(v: EditorView, text: string): void {
  v.dispatch(v.state.replaceSelection(text), { userEvent: 'input.type' });
}

const text = (v: EditorView): string => v.state.doc.toString();

describe('接受补全前后断开撤销', () => {
  it('补全 alphaBeta 后紧接着输入 ( → ⌘Z 先撤 (,再撤补全回到 alp(第九十八轮审计 B 组)', async () => {
    const v = await editor('a.ts', 'const alphaBeta = 1;\nal|');
    type(v, 'p'); // 补全前的输入
    startCompletion(v);
    await vi.waitFor(() => expect(completionStatus(v.state)).toBe('active'));
    await vi.waitFor(() => expect(acceptCompletion(v)).toBe(true)); // 弹出后 75ms(interactionDelay)才接受
    expect(text(v)).toBe('const alphaBeta = 1;\nalphaBeta');
    type(v, '(');
    undo(v);
    expect(text(v)).toBe('const alphaBeta = 1;\nalphaBeta');
    undo(v);
    expect(text(v)).toBe('const alphaBeta = 1;\nalp');
  });
});

describe('Emmet 展开前后断开撤销', () => {
  it('补全项接受(回车)后紧接着输入 → ⌘Z 先撤输入,再撤展开', async () => {
    const v = await editor('a.html', '<p>di|</p>');
    type(v, 'v');
    startCompletion(v);
    await vi.waitFor(() => expect(completionStatus(v.state)).toBe('active'));
    await vi.waitFor(() => expect(acceptCompletion(v)).toBe(true)); // 弹出后 75ms(interactionDelay)才接受
    expect(text(v)).toBe('<p><div></div></p>');
    type(v, 'x');
    undo(v);
    expect(text(v)).toBe('<p><div></div></p>');
    undo(v);
    expect(text(v)).toBe('<p>div</p>');
  });

  it('命令「Emmet: 展开缩写」:之前的输入、展开、之后的输入各自一步', async () => {
    const v = await editor('a.html', '<p>|</p>');
    type(v, 'abc');
    expect(expandEmmetAbbreviation(v)).toBe(true);
    expect(text(v)).toBe('<p><abc></abc></p>');
    type(v, 'x');
    expect(text(v)).toBe('<p><abc>x</abc></p>');
    undo(v);
    expect(text(v)).toBe('<p><abc></abc></p>');
    undo(v);
    expect(text(v)).toBe('<p>abc</p>');
    undo(v);
    expect(text(v)).toBe('<p></p>');
  });

  it('命令多处展开同样:展开与之后的输入各自一步', async () => {
    const v = await editor('a.html', 'b\n<p>|</p>');
    type(v, 'b');
    v.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(6)]) });
    expect(text(v)).toBe('b\n<p>b</p>');
    expect(expandEmmetAbbreviation(v)).toBe(true);
    const expanded = text(v);
    expect(expanded).toBe('<b></b>\n<p><b></b></p>');
    type(v, 'x');
    undo(v);
    expect(text(v)).toBe(expanded);
    undo(v);
    expect(text(v)).toBe('b\n<p>b</p>');
  });
});
