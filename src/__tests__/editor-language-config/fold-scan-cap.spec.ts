// BDD: editor-language-config / 缩进折叠对一行的范围计算不扫到文档末尾(边界审计第 167 轮)
import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { foldable } from '@codemirror/language';
import { markerAndIndentFolding } from '../../panels/Editor/codemirror-language-config';

describe('缩进折叠:视口里一行的折叠范围计算不随文档总行数线性增长', () => {
  it('首行有内容、其后 800 万空行:foldable(首行) 不应阻塞(现约 1.8 秒;折叠 gutter 每次按键 / 滚动都对视口各行调用)', () => {
    const state = EditorState.create({ doc: 'x\n' + '\n'.repeat(8_000_000), extensions: [markerAndIndentFolding] });
    const start = performance.now();
    foldable(state, 0, 1);
    expect(performance.now() - start).toBeLessThan(300);
  }, 60_000);

  it('顶层键之下 550 万行更深缩进(60MB,YAML / 纯文本):foldable(顶层键行) 不应阻塞(现约 1.3 秒)', () => {
    const state = EditorState.create({ doc: 'a:\n' + '  k: 12345\n'.repeat(5_500_000), extensions: [markerAndIndentFolding] });
    const start = performance.now();
    foldable(state, 0, 2);
    expect(performance.now() - start).toBeLessThan(300);
  }, 60_000);
});


describe('缩进折叠:上限内照常', () => {
  it('4 万行的块照常可折叠;超过 5 万行的块不可折叠', () => {
    const fold = (lines: number) => {
      const state = EditorState.create({ doc: `a:\n${'  k: 1\n'.repeat(lines)}b:\n`, extensions: [markerAndIndentFolding] });
      return foldable(state, 0, 2);
    };
    expect(fold(40_000)).toMatchObject({ from: 2 });
    expect(fold(60_000)).toBeNull();
  }, 60_000);
});
