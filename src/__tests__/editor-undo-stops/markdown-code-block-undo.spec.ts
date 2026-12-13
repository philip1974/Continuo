// @vitest-environment jsdom
// BDD: editor-undo-stops —— Markdown 编辑模式代码块(Crepe 自建 CodeMirror)的撤销 / 重做只走 ProseMirror 历史(第 335 轮 B 组):
// 撤销到头后再 ⌘Z 无操作、重做栈保留;撤销 / 重做后光标回到被撤销的修改处;⌘U 只撤销光标。真实 Crepe(不 mock)。
// 见 editor-undo-stops/README.md。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { editorViewCtx } from '@milkdown/kit/core';
import type { EditorView as PmView } from '@milkdown/kit/prose/view';
import { TextSelection } from '@milkdown/kit/prose/state';
import { undo } from '@milkdown/kit/prose/history';
import { markdownCodeBlockTheme } from '@/panels/Editor/code-editor-theme';
import { configureCodeBlockOptions, type CodeBlockEditorOptions } from '@/panels/Editor/milkdown-code-block-options';

const editors: Crepe[] = [];
let now = 1_000_000;

beforeEach(() => {
  // jsdom 没有 Range.getClientRects(Crepe 虚拟光标在 ProseMirror 选区变化时量光标)
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
  // 撤销分组按时间(ProseMirror / CodeMirror 都取 Date.now()):由测试推进
  now = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
});

afterEach(async () => {
  vi.restoreAllMocks();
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

async function open(markdown: string): Promise<{ pm: PmView; cm: EditorView }> {
  const root = document.createElement('div');
  document.body.appendChild(root);
  // 与 MilkdownEditor 相同:主题走 CodeMirror 特性配置,代码块配置经 configureCodeBlockOptions
  const crepe = new Crepe({
    root,
    defaultValue: markdown,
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
  const pm = crepe.editor.action((ctx) => ctx.get(editorViewCtx));
  return { pm, cm };
}

/** 在代码块里打字(同 CodeMirror 输入:Crepe 转发给 ProseMirror),之后停 0.8s(各成一步撤销)。 */
function type(cm: EditorView, at: number, text: string): void {
  cm.dispatch({ changes: { from: at, insert: text }, selection: { anchor: at + text.length }, userEvent: 'input.type' });
  now += 800;
}

function key(cm: EditorView, k: string, shiftKey = false): boolean {
  // jsdom 的 navigator.platform 不是 mac:Mod = Ctrl
  const init = { key: shiftKey ? k.toUpperCase() : k, keyCode: k.toUpperCase().charCodeAt(0), ctrlKey: true, shiftKey };
  return runScopeHandlers(cm, new KeyboardEvent('keydown', init), 'editor');
}

/** ProseMirror 里代码块的文字(写盘内容的来源)。 */
function pmCode(pm: PmView): string {
  let text = '';
  pm.state.doc.descendants((node) => {
    if (node.type.name === 'code_block') text = node.textContent;
    return node.type.name !== 'code_block';
  });
  return text;
}

const DOC = '# T\n\npara one\n\n```js\nabc\n```\n\ntail\n';

describe('Markdown 代码块撤销 / 重做只走 ProseMirror 历史', () => {
  it('撤销到头后再 ⌘Z 无操作(不插回已撤销的旧文本),⇧⌘Z / ⌃Y 照常重做;重做到头同样无操作', async () => {
    const { pm, cm } = await open(DOC);
    cm.focus();
    cm.dispatch({ selection: { anchor: 3 } });
    type(cm, 3, 'def');
    type(cm, 6, 'ghi');
    type(cm, 9, '\nxyz');
    expect(cm.state.doc.toString()).toBe('abcdefghi\nxyz');

    const seen: string[] = [];
    for (let i = 0; i < 6; i++) {
      expect(key(cm, 'z')).toBe(true);
      seen.push(cm.state.doc.toString());
      now += 800;
    }
    expect(seen).toEqual(['abcdefghi', 'abcdef', 'abc', 'abc', 'abc', 'abc']);
    expect(pmCode(pm)).toBe('abc');

    expect(key(cm, 'z', true)).toBe(true);
    expect(cm.state.doc.toString()).toBe('abcdef');
    expect(key(cm, 'y')).toBe(true);
    expect(cm.state.doc.toString()).toBe('abcdefghi');
    expect(key(cm, 'z', true)).toBe(true);
    expect(cm.state.doc.toString()).toBe('abcdefghi\nxyz');
    // 重做到头:无操作,按键仍被吞掉(不落到浏览器原生重做)
    expect(key(cm, 'z', true)).toBe(true);
    expect(key(cm, 'y')).toBe(true);
    expect(cm.state.doc.toString()).toBe('abcdefghi\nxyz');
    expect(pmCode(pm)).toBe('abcdefghi\nxyz');
  });

  it('代码块的 CodeMirror 不带自己的撤销历史', async () => {
    const { cm } = await open(DOC);
    const { historyField } = await import('@codemirror/commands');
    expect(cm.state.field(historyField, false)).toBeUndefined();
  });

  it('撤销后光标回到被撤销的修改处(此前只随文字平移);重做后同 ProseMirror 选区', async () => {
    const { pm, cm } = await open(DOC);
    cm.focus();
    cm.dispatch({ selection: { anchor: 0 } });
    type(cm, 0, 'ZZ');
    cm.dispatch({ selection: { anchor: 5 } }); // End
    expect(key(cm, 'z')).toBe(true);
    expect(cm.state.doc.toString()).toBe('abc');
    expect(cm.state.selection.main.head).toBe(0);
    expect(cm.hasFocus).toBe(true);
    const start = pm.state.selection.$from.start();
    expect(pm.state.selection.head - start).toBe(0);
    expect(key(cm, 'z', true)).toBe(true);
    expect(cm.state.doc.toString()).toBe('ZZabc');
    // 重做的光标同 Markdown 正文(prosemirror-history 恢复撤销前的选区),代码块与 ProseMirror 一致
    expect(cm.state.selection.main.head).toBe(pm.state.selection.head - start);
  });

  it('在代码块里撤销的是代码块外的修改:焦点与光标移到那处修改', async () => {
    const { pm, cm } = await open(DOC);
    // 在段落 para one 末尾打字
    let paraEnd = 0;
    pm.state.doc.descendants((node, pos) => {
      if (node.type.name === 'paragraph' && node.textContent === 'para one') paraEnd = pos + 1 + node.content.size;
      return node.isBlock;
    });
    pm.focus();
    pm.dispatch(pm.state.tr.setSelection(TextSelection.create(pm.state.doc, paraEnd)));
    pm.dispatch(pm.state.tr.insertText('!', paraEnd));
    now += 800;
    cm.focus();
    cm.dispatch({ selection: { anchor: 1 } });
    expect(key(cm, 'z')).toBe(true);
    expect(pm.state.doc.textBetween(0, pm.state.doc.content.size, '\n')).toContain('para one\n');
    expect(cm.hasFocus).toBe(false);
    expect(pm.hasFocus()).toBe(true);
    expect(pm.state.selection.head).toBe(paraEnd);
  });

  it('焦点在查找框时代码块里「替换 / 全部替换」写进文档(此前只改了 CodeMirror 显示),回到代码块 ⌘Z 撤回', async () => {
    const { pm, cm } = await open('# T\n\n```js\nabc\nabc\n```\n\ntail\n');
    cm.focus();
    cm.dispatch({ selection: { anchor: 0 } });
    // 焦点移到代码块外(查找框),替换命令照常带 userEvent 改 CodeMirror
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    expect(cm.hasFocus).toBe(false);
    cm.dispatch({ changes: { from: 1, to: 2, insert: 'Z' }, userEvent: 'input.replace' });
    expect(pmCode(pm)).toBe('aZc\nabc');
    now += 800;
    cm.dispatch({ changes: [{ from: 5, to: 6, insert: 'Z' }], userEvent: 'input.replace.all' });
    expect(pmCode(pm)).toBe('aZc\naZc');
    expect(cm.state.doc.toString()).toBe('aZc\naZc');
    now += 800;
    // 焦点仍在代码块外时 ProseMirror 撤销(菜单「撤销」):同步回 CodeMirror 的修改不再转发回去
    expect(undo(pm.state, pm.dispatch)).toBe(true);
    expect(pmCode(pm)).toBe('aZc\nabc');
    expect(cm.state.doc.toString()).toBe('aZc\nabc');
    cm.focus();
    expect(key(cm, 'z')).toBe(true);
    expect(cm.state.doc.toString()).toBe('abc\nabc');
    expect(pmCode(pm)).toBe('abc\nabc');
  });

  it('撤销把焦点所在的代码块整个删掉:焦点回到 ProseMirror(此前掉到 body,之后打字丢失)', async () => {
    // 末尾另有一个代码块(open 要求有代码块);被删的是段落 para 转成的代码块(文档里第一个)
    const { pm } = await open('# T\n\npara\n\n```\nq\n```\n');
    let paraPos = 0;
    pm.state.doc.descendants((node, pos) => {
      if (node.type.name === 'paragraph' && node.textContent === 'para') paraPos = pos;
      return node.isBlock && !node.isTextblock;
    });
    pm.focus();
    pm.dispatch(pm.state.tr.setSelection(TextSelection.create(pm.state.doc, paraPos + 5)));
    const tr = pm.state.tr.setBlockType(paraPos + 1, paraPos + 1, pm.state.schema.nodes.code_block!, { language: 'js' });
    pm.dispatch(tr.setSelection(TextSelection.create(tr.doc, paraPos + 1)));
    now += 800;
    await tick();
    const el = pm.dom.querySelector<HTMLElement>('.milkdown-code-block .cm-editor');
    const cm = el && EditorView.findFromDOM(el);
    if (!cm) throw new Error('代码块没有 CodeMirror');
    cm.focus();
    type(cm, 4, 'x');
    expect(key(cm, 'z')).toBe(true);
    expect(cm.state.doc.toString()).toBe('para');
    now += 800;
    expect(key(cm, 'z')).toBe(true);
    expect(pm.dom.querySelectorAll('.milkdown-code-block')).toHaveLength(1);
    expect(el.isConnected).toBe(false);
    expect(pm.hasFocus()).toBe(true);
    expect(pm.state.selection.$from.parent.textContent).toBe('para');
  });

  it('代码块里一次组字(中间拼音步骤间隔超过合并时间)只占一个撤销步骤', async () => {
    const { pm, cm } = await open(DOC);
    cm.focus();
    cm.dispatch({ selection: { anchor: 3 } });
    let text = '';
    for (const [i, next] of ['n', 'ni', 'nih', 'niha', 'nihao', '你好'].entries()) {
      cm.dispatch({
        changes: { from: 3, to: 3 + text.length, insert: next },
        selection: { anchor: 3 + next.length },
        userEvent: i === 0 ? 'input.type.compose.start' : 'input.type.compose',
      });
      text = next;
      now += 700;
    }
    expect(pmCode(pm)).toBe('abc你好');
    expect(key(cm, 'z')).toBe(true);
    expect(cm.state.doc.toString()).toBe('abc');
    expect(pmCode(pm)).toBe('abc');
  });

  it('⌘U 只撤销光标,不撤销文字(此前 CodeMirror undoSelection 连打的字一起撤、并写回文档)', async () => {
    const { pm, cm } = await open(DOC);
    cm.focus();
    cm.dispatch({ selection: { anchor: 3 } });
    type(cm, 3, 'def');
    cm.dispatch({ selection: { anchor: 0 }, userEvent: 'select' });
    expect(key(cm, 'u')).toBe(true);
    expect(cm.state.selection.main.head).toBe(6);
    expect(key(cm, 'u')).toBe(true);
    expect(cm.state.doc.toString()).toBe('abcdef');
    expect(pmCode(pm)).toBe('abcdef');
  });
});
