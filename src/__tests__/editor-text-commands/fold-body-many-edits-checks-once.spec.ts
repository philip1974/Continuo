// @vitest-environment jsdom
// BDD: editor-text-commands / 一次事务里上千处改动都落在同一个折叠的内容里(全部替换)时,该折叠的区域只重算一次:不按改动处数
// 逐处重算(2 万行整段折起、1 万处替换:逐处重算约 0.9 秒,原先 33 毫秒)。(边界审计第 298 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { foldEffect, foldService, foldable, foldedRanges } from '@codemirror/language';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { codeEditorTextCommands } from '../../panels/Editor/codemirror-text-commands';
import { pickLanguage } from '../../panels/Editor/CodeEditor';

(Range.prototype as { getClientRects?: unknown }).getClientRects ??= () => [];
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

describe('editor-text-commands / 折叠内容里的大量改动只核对一次', () => {
  it('1000 处改动落在同一个折叠里:首行的区域只求一次,折叠照旧', () => {
    const doc = `head:\n${Array.from({ length: 1000 }, (_, i) => `    x${i} = 1`).join('\n')}\ntail\n`;
    let probes = 0;
    const view = new EditorView({
      parent: document.body.appendChild(document.createElement('div')),
      state: EditorState.create({
        doc,
        selection: EditorSelection.cursor(doc.length),
        extensions: [
          // 计数:每次求首行的可折叠区域(其它行不计)
          foldService.of((_s, lineStart) => {
            if (lineStart === 0) probes++;
            return null;
          }),
          codeEditorBasicSetup,
          codeEditorTextCommands(),
          pickLanguage('a.txt'),
        ],
      }),
    });
    views.push(view);
    const first = view.state.doc.line(1);
    const range = foldable(view.state, first.from, first.to)!;
    expect(range).not.toBeNull();
    view.dispatch({ effects: foldEffect.of(range) });
    probes = 0;
    const changes: { from: number; to: number; insert: string }[] = [];
    for (let n = 2; n <= view.state.doc.lines - 2; n++) {
      const line = view.state.doc.line(n);
      const at = line.text.indexOf('1');
      changes.push({ from: line.from + at, to: line.from + at + 1, insert: '2' });
    }
    view.dispatch({ changes });
    expect(probes).toBeLessThanOrEqual(2);
    const out: string[] = [];
    foldedRanges(view.state).between(0, view.state.doc.length, (f, t) => {
      out.push(`${view.state.doc.lineAt(f).number}-${view.state.doc.lineAt(t).number}`);
    });
    expect(out).toEqual(['1-1001']);
  });
});
