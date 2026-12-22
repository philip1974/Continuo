// @vitest-environment jsdom
// 真实 Crepe:Markdown 编辑模式的撤销栈不限步数(VSCode undoRedoService 无上限;prosemirror-history 默认只留 100 步)。见同目录 README。
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Crepe } from '@milkdown/crepe';
import { closeHistory, undo } from '@milkdown/kit/prose/history';
import type { EditorView } from '@milkdown/kit/prose/view';
import { configureUnlimitedUndo } from '@/panels/Editor/milkdown-undo-depth';

beforeAll(() => {
  const rect = (): DOMRect => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) });
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = rect;
});

const editors: Crepe[] = [];
afterEach(async () => {
  for (const crepe of editors.splice(0)) await crepe.destroy();
  document.body.innerHTML = '';
});

describe('Markdown 编辑模式撤销栈不限步数', () => {
  it('150 步互相独立的编辑全部能撤回原文', async () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const crepe = new Crepe({ root, defaultValue: 'a', features: { [Crepe.Feature.ImageBlock]: false, [Crepe.Feature.Latex]: false } });
    configureUnlimitedUndo(crepe);
    editors.push(crepe);
    await crepe.create();
    const view = crepe.editor.ctx.get<EditorView, 'editorView'>('editorView');
    const original = view.state.doc.textContent;
    for (let i = 0; i < 150; i++) view.dispatch(closeHistory(view.state.tr.insertText('x', 1)));
    expect(view.state.doc.textContent).toBe('x'.repeat(150) + original);
    let n = 0;
    while (undo(view.state, view.dispatch)) n++;
    expect(n).toBe(150);
    expect(view.state.doc.textContent).toBe(original);
  });
});
