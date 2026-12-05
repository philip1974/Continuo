// @vitest-environment jsdom
// BDD: editor-snippet-multicursor —— 多光标接受语言片段补全(JS / TS `while` `function`、Python `def` 等)在每个前缀相同的光标处
// 都展开,跳转位跨所有插入处同步(VSCode SnippetSession.createEditsAndSnippetsFromSelections)。真实 codeEditorBasicSetup +
// 编辑器同款语言扩展。见同目录 README。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { undo } from '@codemirror/commands';
import { ensureSyntaxTree } from '@codemirror/language';
import {
  acceptCompletion,
  completionStatus,
  nextSnippetField,
  selectedCompletion,
  startCompletion,
} from '@codemirror/autocomplete';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';
import { languageDescriptionFor, loadedLanguage, pickLanguage } from '@/panels/Editor/CodeEditor';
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

/** `|` 标各光标(第一个为主光标);语言同 CodeEditor。 */
async function editor(fileName: string, marked: string): Promise<EditorView> {
  const parts = marked.split('|');
  const cursors: number[] = [];
  let pos = 0;
  for (const p of parts.slice(0, -1)) cursors.push((pos += p.length));
  const desc = languageDescriptionFor(fileName);
  const lang = desc ? loadedLanguage(fileName, await desc.load()) : pickLanguage(fileName);
  view = new EditorView({
    state: EditorState.create({
      doc: parts.join(''),
      selection: EditorSelection.create(cursors.map((c) => EditorSelection.cursor(c))),
      extensions: [codeEditorBasicSetup, lang],
    }),
    parent: document.body,
  });
  ensureSyntaxTree(view.state, view.state.doc.length, 5000);
  return view;
}

/** 在各光标处键入。 */
function type(v: EditorView, text: string): void {
  v.dispatch(v.state.replaceSelection(text), { userEvent: 'input.type' });
}

/** 弹出补全、选中 label 项并接受(回车)。 */
async function accept(v: EditorView, label: string): Promise<void> {
  startCompletion(v);
  await vi.waitFor(() => expect(completionStatus(v.state)).toBe('active'));
  await vi.waitFor(() => expect(selectedCompletion(v.state)?.label).toBe(label));
  await vi.waitFor(() => expect(acceptCompletion(v)).toBe(true)); // 弹出后 75ms(interactionDelay)才接受
}

const text = (v: EditorView): string => v.state.doc.toString();
/** 各选区(按文档顺序)选中的文字与光标位置。 */
const selections = (v: EditorView): { from: number; to: number; text: string }[] =>
  v.state.selection.ranges.map((r) => ({ from: r.from, to: r.to, text: v.state.sliceDoc(r.from, r.to) }));

describe('多光标接受片段补全(第 309 轮 B 组)', () => {
  it('两处 whi 接受 while → 两处都展开,两个光标都在条件跳转位;一次 ⌘Z 一起撤回', async () => {
    const v = await editor('m.js', 'const alphaBeta = 1;\n|\n|\n');
    type(v, 'whi');
    await accept(v, 'while');
    expect(text(v)).toBe('const alphaBeta = 1;\nwhile () {\n  \n}\nwhile () {\n  \n}\n');
    const cond1 = 'const alphaBeta = 1;\nwhile ('.length;
    const cond2 = 'const alphaBeta = 1;\nwhile () {\n  \n}\nwhile ('.length;
    expect(selections(v)).toEqual([
      { from: cond1, to: cond1, text: '' },
      { from: cond2, to: cond2, text: '' },
    ]);
    expect(v.state.selection.mainIndex).toBe(0);
    undo(v);
    expect(text(v)).toBe('const alphaBeta = 1;\nwhi\nwhi\n');
  });

  it('跳转位跨光标同步:条件处输入两处同步,Tab 后两个光标都到循环体', async () => {
    const v = await editor('m.js', 'const alphaBeta = 1;\n|\n|\n');
    type(v, 'whi');
    await accept(v, 'while');
    type(v, 'ok');
    expect(text(v)).toBe('const alphaBeta = 1;\nwhile (ok) {\n  \n}\nwhile (ok) {\n  \n}\n');
    expect(nextSnippetField(v)).toBe(true);
    type(v, 'x');
    expect(text(v)).toBe('const alphaBeta = 1;\nwhile (ok) {\n  x\n}\nwhile (ok) {\n  x\n}\n');
    expect(v.state.selection.ranges).toHaveLength(2);
  });

  it('带名字的跳转位:function 两处都选中 name,输入替换两处,Tab 两处都选中 params', async () => {
    const v = await editor('m.js', '|\n|\n');
    type(v, 'fun');
    await accept(v, 'function');
    expect(text(v)).toBe('function name(params) {\n  \n}\nfunction name(params) {\n  \n}\n');
    expect(selections(v).map((s) => s.text)).toEqual(['name', 'name']);
    type(v, 'go');
    expect(nextSnippetField(v)).toBe(true);
    expect(selections(v).map((s) => s.text)).toEqual(['params', 'params']);
    type(v, 'a');
    expect(text(v)).toBe('function go(a) {\n  \n}\nfunction go(a) {\n  \n}\n');
  });

  it('各处按自己所在行缩进(Python def,第二处在缩进块里)', async () => {
    const v = await editor('m.py', '|\nif x:\n    |\n');
    type(v, 'de');
    await accept(v, 'def');
    // 缩进单位取默认两个空格(测试未配置 indentUnit)
    expect(text(v)).toBe('def name(params):\n  \nif x:\n    def name(params):\n      \n');
    expect(selections(v).map((s) => s.text)).toEqual(['name', 'name']);
  });

  it('前缀与主光标不同的光标处不替换(同 insertCompletionText):只在主光标处展开', async () => {
    const v = await editor('m.js', 'const alphaBeta = 1;\nwhi|\nwha|\n');
    await accept(v, 'while');
    expect(text(v)).toBe('const alphaBeta = 1;\nwhile () {\n  \n}\nwha\n');
  });

  it('1000 个光标(多光标上限)接受片段补全耗时与光标数近线性(第 310 轮:原实现每处合成其余全部修改,1000 光标约 60s)', async () => {
    const n = 1000;
    const v = await editor('m.js', 'const alphaBeta = 1;\n' + '|\n'.repeat(n));
    type(v, 'whi');
    startCompletion(v);
    await vi.waitFor(() => expect(completionStatus(v.state)).toBe('active'));
    await vi.waitFor(() => expect(selectedCompletion(v.state)?.label).toBe('while'));
    await new Promise((r) => setTimeout(r, 100)); // 过 interactionDelay(75ms)
    const t0 = performance.now();
    expect(acceptCompletion(v)).toBe(true);
    const elapsed = performance.now() - t0;
    expect(text(v)).toBe('const alphaBeta = 1;\n' + 'while () {\n  \n}\n'.repeat(n));
    expect(v.state.selection.ranges).toHaveLength(n);
    expect(elapsed).toBeLessThan(1500);
  }, 120_000);

  it('单光标行为不变', async () => {
    const v = await editor('m.js', 'const alphaBeta = 1;\nwhi|\n');
    await accept(v, 'while');
    expect(text(v)).toBe('const alphaBeta = 1;\nwhile () {\n  \n}\n');
    expect(v.state.selection.ranges).toHaveLength(1);
    type(v, 'ok');
    expect(nextSnippetField(v)).toBe(true);
    type(v, 'x');
    expect(text(v)).toBe('const alphaBeta = 1;\nwhile (ok) {\n  x\n}\n');
  });
});
