// BDD: editor-language-config / 视口里上百行都是超大块的祖先时折叠范围计算合计不超过 1 秒(边界审计第 168 轮)
// BDD: editor-language-config / 视口里各行的折叠范围计算合计不应阻塞(每行各扫满 5 万行上限的阶梯形缩进)
import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { foldable } from '@codemirror/language';
import { markerAndIndentFolding } from '../../panels/Editor/codemirror-language-config';

describe('缩进折叠:视口内多行都是超大块的祖先', () => {
  it('150 行逐行多缩一格 + 其下 6 万行更深:对这 150 行各问一次折叠范围合计不应 ≥ 1 秒(现约 4 秒;其下换成空行约 1.4 秒)', () => {
    let stair = '';
    for (let i = 0; i < 150; i++) stair += `${' '.repeat(i)}x\n`;
    const state = EditorState.create({ doc: stair + `${' '.repeat(150)}y\n`.repeat(60_000), extensions: [markerAndIndentFolding] });
    const start = performance.now();
    for (let n = 1; n <= 150; n++) {
      const line = state.doc.line(n);
      foldable(state, line.from, line.to);
    }
    expect(performance.now() - start).toBeLessThan(1000);
  }, 60_000);
});
