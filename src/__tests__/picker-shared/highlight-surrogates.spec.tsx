// @vitest-environment jsdom
// BDD: picker-shared / 命中高亮不切开代理对。模糊匹配按 UTF-16 码元(同 VSCode fuzzyScorer),查询 `😀` 的高位代理可命中前一个
// emoji 的高位代理;此前高亮按码元切 <mark>,把 😃 / 😀 劈成孤立代理,显示成乱码。高亮段扩到完整码点。
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { highlightMatches } from '../../plugins/picker/highlight-matches';

const marks = (node: ReturnType<typeof highlightMatches>): { marked: string[]; text: string } => {
  const { container } = render(<div>{node}</div>);
  return { marked: [...container.querySelectorAll('mark')].map((m) => m.textContent ?? ''), text: container.textContent ?? '' };
};

describe('命中高亮与代理对', () => {
  it('命中下标落在代理对一半 → 高亮整个 emoji,文本不变', () => {
    const label = '\u{1F603} notes \u{1F600}';
    const r = marks(highlightMatches(label, [0, 10]));
    expect(r.text).toBe(label);
    expect(r.marked).toEqual(['\u{1F603}', '\u{1F600}']);
  });

  it('相邻两段扩展后重叠 → 合成不重复的文本', () => {
    const label = '\u{1F603}\u{1F600}.md';
    const r = marks(highlightMatches(label, [0, 3]));
    expect(r.text).toBe(label);
    expect(r.marked.join('')).toBe('\u{1F603}\u{1F600}');
  });

  it('普通字符照旧', () => {
    expect(marks(highlightMatches('abc', [1])).marked).toEqual(['b']);
  });
});
