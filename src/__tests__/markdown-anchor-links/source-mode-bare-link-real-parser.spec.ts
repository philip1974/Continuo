// @vitest-environment jsdom
// BDD: markdown-anchor-links / 源码模式(CodeEditor 实际挂的 Markdown 语言:pickLanguage(..., 'markdown'))⌘ 单击 GFM 裸链接
//   `https://a.com/x`、`www.example.com/a`、裸邮箱 `foo@bar.com`、无定义的 `[https://a.com/x]`,应打开与编辑 / 预览模式同一地址。
//   期望:分别打开 `https://a.com/x` / `http://www.example.com/a` / `mailto:foo@bar.com` / `https://a.com/x`
//  (codemirror-markdown-links 与 source-mode-bare-www-email-link 规范声明的行为)。
//   实际:源码模式的解析器基底是 CommonMark、没有 GFM 自动链接扩展,语法树里没有裸 URL 节点,⌘ 单击什么都不打开;既有规范用
//   markdownLanguage(GFM)建状态,与真实编辑器配置不同而假绿。
//   依据:VSCode 编辑器里识别出的网址(含 Markdown 文件)均可 ⌘ 单击打开。(边界审计第 373 轮)
import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { ensureSyntaxTree } from '@codemirror/language';
import { pickLanguage } from '../../../src/panels/Editor/CodeEditor';
import { markdownLinkHrefAt } from '../../../src/panels/Editor/codemirror-markdown-links';
import { resolveLink } from '../../../src/panels/Editor/link-resolve';

function clickTarget(doc: string, needle: string) {
  const state = EditorState.create({ doc, extensions: pickLanguage('doc.md', 'markdown') });
  ensureSyntaxTree(state, doc.length, 5000);
  const href = markdownLinkHrefAt(state, doc.indexOf(needle) + 1);
  return href === null ? null : resolveLink(href, '/ws/doc.md', '/ws');
}

describe('源码模式真实解析器下的裸链接', () => {
  it.each([
    ['see https://a.com/x here\n', 'a.com', 'https://a.com/x'],
    ['see www.example.com/a here\n', 'example', 'http://www.example.com/a'],
    ['mail foo@bar.com now\n', 'bar', 'mailto:foo@bar.com'],
    ['x [https://a.com/x] y\n', 'a.com', 'https://a.com/x'],
    // 结尾引号不收进地址(remark-gfm / cmark-gfm 同)
    ['say "https://a.com/x" ok\n', 'a.com', 'https://a.com/x'],
  ])('%j 打开 %s', (doc, needle, url) => {
    expect(clickTarget(doc, needle)).toEqual({ kind: 'external', url });
  });

  it('对照:显式链接在同一配置下可打开(配置本身有效)', () => {
    expect(clickTarget('[t](https://a.com/x)\n', 'a.com')).toEqual({ kind: 'external', url: 'https://a.com/x' });
  });
});
