// BDD: code-editor-language / .log:一行近 2 万个连字符的分词不回溯(边界审计第 151 轮)
import { describe, expect, it } from 'vitest';
import { tokenizeLogLine } from '@/panels/Editor/codemirror-log-language';

describe('.log 分词:连字符长串', () => {
  it.each([
    ['全是 `-`', '-'.repeat(19999)],
    ['`a-` 重复', 'a-'.repeat(9999)],
  ])('%s(长行保护阈值之下):100ms 内', (_name, line) => {
    const t0 = performance.now();
    tokenizeLogLine(line);
    expect(performance.now() - t0).toBeLessThan(100);
  });

  it('带连字符的点分名字照常整体识别', () => {
    expect(tokenizeLogLine('load my-pkg.sub-mod.Name ok')).toContainEqual(['my-pkg.sub-mod.Name', 'constant']);
  });
});
