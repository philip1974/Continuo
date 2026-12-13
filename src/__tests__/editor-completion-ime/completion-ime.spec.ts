// @vitest-environment jsdom
// BDD: editor-completion-ime —— 输入法组字期间不弹出 / 不更新补全,组字结束后按普通键入重查(VSCode SuggestModel:组字中不因
// 光标 / 内容变化触发或重新过滤,compositionend 后触发快速建议或重新过滤)。真实 codeEditorBasicSetup + 编辑器同款语言扩展。
// 见同目录 README。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { ensureSyntaxTree } from '@codemirror/language';
import { completionStatus, currentCompletions } from '@codemirror/autocomplete';
import { basicSetup } from 'codemirror';
import { codeEditorBasicSetup, withCodeBlockBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { languageDescriptionFor, loadedLanguage, pickLanguage } from '@/panels/Editor/CodeEditor';
import { loadEmmetCore } from '@/panels/Editor/codemirror-emmet';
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

/** 在光标前把最近 `replace` 个字符换成 `text`(组字中途改写拼音 / 上屏同样是替换组字区)。 */
function edit(v: EditorView, text: string, replace: number, userEvent: string): void {
  const head = v.state.selection.main.head;
  v.dispatch({
    changes: { from: head - replace, to: head, insert: text },
    selection: { anchor: head - replace + text.length },
    userEvent,
  });
}

const compositionStart = (v: EditorView): boolean => v.contentDOM.dispatchEvent(new Event('compositionstart'));
const compositionEnd = (v: EditorView): boolean => v.contentDOM.dispatchEvent(new Event('compositionend'));
const settle = (ms = 150): Promise<void> => new Promise((r) => setTimeout(r, ms));
const labels = (v: EditorView): string[] => currentCompletions(v.state).map((c) => c.label);

describe('输入法组字期间不弹补全(第 288 轮 B 组)', () => {
  it('空行组字 n → ni:组字期间不弹出;上屏「你」后不弹(没有匹配)', async () => {
    const v = await editor('d.js', 'const nihao = 1;\n|');
    compositionStart(v);
    edit(v, 'n', 0, 'input.type.compose.start');
    await settle();
    expect(completionStatus(v.state)).toBeNull();
    edit(v, 'ni', 1, 'input.type.compose');
    await settle();
    expect(completionStatus(v.state)).toBeNull();
    edit(v, '你', 2, 'input.type.compose');
    compositionEnd(v);
    await settle();
    expect(completionStatus(v.state)).toBeNull();
    expect(v.state.doc.line(2).text).toBe('你');
  });

  it('组字结束(上屏为字母 ni)后按普通键入重查 → 弹出 nihao;之后普通键入照常', async () => {
    const v = await editor('d.js', 'const nihao = 1;\n|');
    compositionStart(v);
    edit(v, 'n', 0, 'input.type.compose.start');
    edit(v, 'ni', 1, 'input.type.compose');
    await settle();
    expect(completionStatus(v.state)).toBeNull();
    compositionEnd(v);
    await settle();
    expect(completionStatus(v.state)).toBe('active');
    expect(labels(v)).toContain('nihao');
    edit(v, 'h', 0, 'input.type');
    await settle();
    expect(completionStatus(v.state)).toBe('active');
    expect(labels(v)).toContain('nihao');
  });

  it('组字前列表已开:组字中途关闭(不随拼音更新),组字结束后重查', async () => {
    const v = await editor('d.js', 'const nihao = 1;\n|');
    edit(v, 'n', 0, 'input.type');
    await settle();
    expect(completionStatus(v.state)).toBe('active');
    compositionStart(v);
    edit(v, 'i', 0, 'input.type.compose.start');
    await settle();
    expect(completionStatus(v.state)).toBeNull();
    compositionEnd(v);
    await settle();
    expect(completionStatus(v.state)).toBe('active');
    expect(labels(v)).toContain('nihao');
  });

  it('没有组字(只有 compositionstart / compositionend)→ 不弹', async () => {
    const v = await editor('d.js', 'const nihao = 1;\nn|');
    compositionStart(v);
    compositionEnd(v);
    await settle();
    expect(completionStatus(v.state)).toBeNull();
  });

  it('Markdown 预览代码块(Crepe 的 basicSetup 换成 withCodeBlockBasicSetup 的版本)同样:组字期间不弹', async () => {
    const lang = pickLanguage('d.js');
    const doc = 'const nihao = 1;\n';
    view = new EditorView({
      state: EditorState.create({ doc, selection: EditorSelection.cursor(doc.length), extensions: [...withCodeBlockBasicSetup([basicSetup]), lang] }),
      parent: document.body,
    });
    const v = view;
    ensureSyntaxTree(v.state, v.state.doc.length, 5000);
    compositionStart(v);
    edit(v, 'n', 0, 'input.type.compose.start');
    edit(v, 'ni', 1, 'input.type.compose');
    await settle();
    expect(completionStatus(v.state)).toBeNull();
    compositionEnd(v);
    await settle();
    expect(completionStatus(v.state)).toBe('active');
  });

  it('HTML 组字 ul → 组字期间不弹 Emmet 项;组字结束后重查弹出', async () => {
    const v = await editor('a.html', '|');
    compositionStart(v);
    edit(v, 'u', 0, 'input.type.compose.start');
    edit(v, 'ul', 1, 'input.type.compose');
    await settle();
    expect(completionStatus(v.state)).toBeNull();
    compositionEnd(v);
    await settle();
    expect(completionStatus(v.state)).toBe('active');
    expect(labels(v)).toContain('ul');
  });
});
