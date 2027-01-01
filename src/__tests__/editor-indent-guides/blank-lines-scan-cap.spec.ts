// BDD: editor-indent-guides / 空白行很多的文档里算一屏参考线不扫到文档尽头(边界审计第 166 轮)
import { it, expect } from 'vitest';
import { Text } from '@codemirror/state';
import { linesIndentGuides } from '../../panels/Editor/codemirror-editor-guides';

it('空白行很多的文档:算一屏参考线不随文档行数线性变慢', () => {
  const n = 8_000_000; // 8 MB,只有换行
  const doc = Text.of(new Array<string>(n).fill(''));
  const t0 = performance.now();
  const levels = linesIndentGuides(doc, n / 2, n / 2 + 50, 4, 4, false);
  const ms = performance.now() - t0;
  expect(levels).toHaveLength(51);
  expect(ms).toBeLessThan(1000);
}, 100000);


it('上限内照常:空白行取上下最近内容行的缩进', () => {
  const doc = Text.of(['    a', ...new Array<string>(5000).fill(''), '    b']);
  expect(linesIndentGuides(doc, 2500, 2500, 4, 4, false)).toEqual([1]);
});
