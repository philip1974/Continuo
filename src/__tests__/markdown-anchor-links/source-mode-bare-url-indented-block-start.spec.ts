// @vitest-environment jsdom
// BDD: markdown-anchor-links / 源码模式 ⌘ 单击缩进 ≥ 4 的段落续行里的裸链接,续行文字以 `<div>` / ``` ``` ``` / `~~~` / `<!--` 开头:
//   缩进 ≥ 4 的行不能开 HTML 块 / 围栏代码,也不能打断段落,在全文里仍是段落文字 —— 编辑 / 预览模式的 remark-gfm 与 VSCode 编辑器
//   都把其中的网址当链接,⌘ 单击应打开。现状:gfmBareUrlAt 单行解析前把行首缩进整个剥掉,剩下的 `<div> https://…` 在垫行 `x` 之后
//   成了能打断段落的 HTML 块 / 围栏代码开头,网址不再是 URL → 返回 null,⌘ 单击毫无反应(d4cf95e60 修缩进续行时漏掉的同族)。(边界审计第 376 轮)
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

describe('源码模式 ⌘ 单击缩进续行里的裸链接(续行像块开头)', () => {
  it.each([
    ['<div> 开头', 'hello\n    <div> https://a.com/x\n'],
    ['``` 开头', 'hello\n    ``` https://a.com/x\n'],
    ['~~~ 开头', 'hello\n    ~~~ https://a.com/x\n'],
    ['<!-- 开头', 'hello\n    <!-- https://a.com/x\n'],
    ['字面 > 后接 <div>', 'hello\n    > <div> https://a.com/x\n'],
  ])('%s', (_name, doc) => {
    expect(hrefAt(doc, 'a.com')).toBe('https://a.com/x');
  });
});
