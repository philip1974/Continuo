// BDD: code-editor-language / 格式化结果过大的 JSON 不抛错(边界审计第 165 轮)
// 边界审计第 165 轮 A 线:JSON_FORMAT_MAX_DEPTH 只限层数;深处元素多时输出 ≈ 缩进宽 × 层数 × 元素数,仍超字符串长度上限。
import { describe, expect, it } from 'vitest';
import { formatJson } from '../../panels/Editor/json-format';

describe('JSON 格式化:不超过 1000 层但深处元素很多', () => {
  it('999 层、最里层 14 万个元素(282KB):不抛 RangeError', () => {
    const src = `${'['.repeat(999)}${'1,'.repeat(140_000)}1${']'.repeat(999)}`;
    expect(() => formatJson(src, '    ')).not.toThrow();
  }, 120_000);
});
