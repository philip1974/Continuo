// @vitest-environment jsdom
// BDD: editor-text-commands / Markdown 代码块(Crepe 自建 CodeMirror,basicSetup + markdownCodeBlockTheme)里按 ⇧⌘K 删除行,
// 光标留在删除处那一行的**原来的列**(同代码编辑器的 deleteLines):`abcdef⏎xy|` 删末行 → `ab|cdef`;选区 `ab[c⏎d]ef⏎ghi`
// (光标端在第 2 行第 1 列)→ `g|hi`。现状仍是 Crepe 键表的 CodeMirror deleteLine:删末行落到上一行行尾(`abcdef|`)、
// 删多行后按视觉位置落到 `ghi|`。
// 依据:microsoft/vscode src/vs/editor/contrib/linesOperations/browser/linesOperations.ts DeleteLinesAction(cursorState 用
// op.positionColumn,删末行时 startLineNumber - 1 那一行);代码块的 ⌥↑ / ⌥↓ / ⇧⌥↑ / ⇧⌥↓ / ⌘⌫ / ⌘⌦ 已换成代码编辑器同一组命令
// (codemirror-line-operations.ts replaceBasicSetupLineKeys),⇧⌘K 漏了。(边界审计第 342 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { EditorSelection } from '@codemirror/state';
import { markdownCodeBlockTheme } from '@/panels/Editor/code-editor-theme';
import { configureCodeBlockOptions, type CodeBlockEditorOptions } from '@/panels/Editor/milkdown-code-block-options';

const editors: Crepe[] = [];

beforeEach(() => {
  // jsdom 没有 Range.getClientRects(Crepe 虚拟光标在 ProseMirror 选区变化时量光标)
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});

afterEach(async () => {
  for (const crepe of editors.splice(0)) await crepe.destroy();
  document.body.innerHTML = '';
});

const OPTIONS: CodeBlockEditorOptions = {
  cursor: { style: 'line', width: 0, blinking: 'blink' },
  indent: { tabSize: 4, insertSpaces: true },
};

async function tick(): Promise<void> {
  for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
}

/** 与 MilkdownEditor 相同:主题走 CodeMirror 特性配置,代码块配置经 configureCodeBlockOptions。 */
async function openCodeBlock(code: string): Promise<EditorView> {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const crepe = new Crepe({
    root,
    defaultValue: '```js\n' + code + '\n```\n',
    features: { [Crepe.Feature.ImageBlock]: false },
    featureConfigs: { [Crepe.Feature.CodeMirror]: { theme: markdownCodeBlockTheme } },
  });
  configureCodeBlockOptions(crepe, () => OPTIONS);
  editors.push(crepe);
  await crepe.create();
  await tick();
  const el = root.querySelector<HTMLElement>('.milkdown-code-block .cm-editor');
  const cm = el && EditorView.findFromDOM(el);
  if (!cm) throw new Error('代码块没有 CodeMirror');
  return cm;
}

/** ⇧⌘K(jsdom 的 navigator.platform 不是 mac:Mod = Ctrl)。 */
function deleteLineKey(cm: EditorView): boolean {
  const init = { key: 'K', keyCode: 75, ctrlKey: true, shiftKey: true };
  return runScopeHandlers(cm, new KeyboardEvent('keydown', init), 'editor');
}

describe('Markdown 代码块 ⇧⌘K 删除行保留原列', () => {
  it('`abcdef⏎xy|` 删末行 → 光标在第 1 行第 2 列(`ab|cdef`)', async () => {
    const cm = await openCodeBlock('abcdef\nxy');
    cm.dispatch({ selection: EditorSelection.cursor(9) });
    expect(deleteLineKey(cm)).toBe(true);
    expect(cm.state.doc.toString()).toBe('abcdef');
    expect(cm.state.selection.main.head).toBe(2);
  });

  it('选区 2→5(光标端在第 2 行第 1 列)删掉前两行 → 光标在 `g|hi`(第 1 列)', async () => {
    const cm = await openCodeBlock('abc\ndef\nghi');
    cm.dispatch({ selection: EditorSelection.single(2, 5) });
    expect(deleteLineKey(cm)).toBe(true);
    expect(cm.state.doc.toString()).toBe('ghi');
    expect(cm.state.selection.main.head).toBe(1);
  });
});
