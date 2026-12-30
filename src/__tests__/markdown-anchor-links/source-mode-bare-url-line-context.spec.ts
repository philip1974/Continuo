// @vitest-environment jsdom
// BDD: markdown-anchor-links / 源码模式 ⌘ 单击段落续行里的裸链接:续行在全文里是段落文字(缩进 ≥ 4 / 制表符的续行不能打断段落成缩进代码,
//   `[y]: 地址` 形状的续行不能打断段落成引用定义),编辑 / 预览模式的 remark-gfm 与 VSCode 编辑器都把其中的网址当链接,⌘ 单击应打开。
//   现状:gfmBareUrlAt 只把所在行单独拿去解析,单独看这一行成了缩进代码 / 引用定义 → 返回 null,⌘ 单击毫无反应。(边界审计第 375 轮)
import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { ensureSyntaxTree } from '@codemirror/language';
import { pickLanguage } from '@/panels/Editor/CodeEditor';
import { markdownLinkHrefAt } from '@/panels/Editor/codemirror-markdown-links';

function hrefAt(doc: string, needle: string): string | null {
  const state = EditorState.create({ doc, extensions: pickLanguage('x.md', 'markdown') });
  ensureSyntaxTree(state, doc.length, 5000);
  return markdownLinkHrefAt(state, doc.indexOf(needle) + 1);
}

describe('源码模式 ⌘ 单击段落续行里的裸链接(真实源码模式语言配置)', () => {
  it('缩进 4 空格的段落续行', () => {
    expect(hrefAt('hello\n    https://a.com/x\n', 'a.com')).toBe('https://a.com/x');
  });
  it('制表符缩进的段落续行', () => {
    expect(hrefAt('hello\n\twww.a.com\n', 'a.com')).toBe('http://www.a.com');
  });
  it('列表项里缩进的段落', () => {
    expect(hrefAt('- item\n\n    https://a.com/x\n', 'a.com')).toBe('https://a.com/x');
  });
  it('引用块里缩进的段落续行', () => {
    expect(hrefAt('> para\n>     https://a.com/x\n', 'a.com')).toBe('https://a.com/x');
  });
  it('形如引用定义的段落续行', () => {
    expect(hrefAt('para\n[y]: www.a.com\n', 'a.com')).toBe('http://www.a.com');
  });
});
