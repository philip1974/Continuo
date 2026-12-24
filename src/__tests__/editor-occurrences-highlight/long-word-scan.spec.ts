// @vitest-environment jsdom
// BDD: editor-occurrences-highlight / 超长的无分隔「单词」不做光标处单词高亮,光标移动不随行长阻塞(边界审计第 167 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { wordOccurrencesHighlight } from '../../panels/Editor/codemirror-editor-guides';

let view: EditorView | undefined;
afterEach(() => {
  view?.destroy();
  view = undefined;
  document.body.replaceChildren();
});

describe('光标处单词高亮:超长的无分隔行上移动光标不随行长线性阻塞', () => {
  it('单行 20MB 十六进制串(整行是一个「单词」):一次光标移动不应阻塞(现约 1 秒以上)', async () => {
    const parent = document.body.appendChild(document.createElement('div'));
    view = new EditorView({ parent, doc: '0123456789abcdef'.repeat(1_250_000), extensions: [wordOccurrencesHighlight] });
    view.focus();
    // 获焦后经 focusin 的定时器才开始画光标处单词高亮
    await new Promise((r) => setTimeout(r, 20));
    const start = performance.now();
    view.dispatch({ selection: EditorSelection.cursor(10_000_000) });
    expect(performance.now() - start).toBeLessThan(300);
  }, 60_000);
});
