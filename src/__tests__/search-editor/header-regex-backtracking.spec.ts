// BDD: search-editor / 打开 .code-search 文件:文件头里嵌套量词的正则不在界面线程重算高亮(边界审计第 150 轮)
import { describe, expect, it } from 'vitest';
import {
  hasNestedQuantifier,
  parseSearchEditorContent,
  searchEditorMatchRanges,
} from '../../panels/SearchEditor/search-editor-serialization';

describe('搜索编辑器:文件头的正则查询', () => {
  it('回溯型正则(`(a+)+$`)对结果行:立即返回、不高亮', () => {
    const content = `# Query: (a+)+$\n# Flags: RegExp\n\nsrc/a.ts:\n  1: ${'a'.repeat(27)}b\n`;
    const parsed = parseSearchEditorContent(content);
    const t0 = performance.now();
    expect(searchEditorMatchRanges(parsed.text, parsed.config)).toEqual([]);
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  it('普通正则照常高亮;非正则查询里的括号与量词字符不受影响', () => {
    const regex = parseSearchEditorContent('# Query: fo+[0-9]\n# Flags: RegExp\n\nsrc/a.ts:\n  1: xfoo1y\n');
    expect(searchEditorMatchRanges(regex.text, regex.config)).toHaveLength(1);
    const literal = parseSearchEditorContent('# Query: (a+)+\n\nsrc/a.ts:\n  1: x(a+)+y\n');
    expect(searchEditorMatchRanges(literal.text, literal.config)).toHaveLength(1);
  });

  it('嵌套量词的判定', () => {
    for (const p of ['(a+)+$', '(a|aa)*b', '(\\w*)*', '((a+)b)+', '(?:a{1,}){2,}', '(a*)+', '(.*a){20}']) {
      expect(hasNestedQuantifier(p), p).toBe(true);
    }
    for (const p of ['a+b*', '(abc)+', '(a+)b', '\\(a+\\)+', '[(a+)]+', '(a|b)c', 'foo\\d{2,}', '(a)(b)+']) {
      expect(hasNestedQuantifier(p), p).toBe(false);
    }
  });
});
