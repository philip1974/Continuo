// @vitest-environment jsdom
// BDD: markdown-anchor-links / 源码模式(CodeEditor 实际的 Markdown 语言配置:CommonMark 基底 + SOURCE_MODE_MARKDOWN_EXTENSIONS)里
//   ⌘ 单击 GFM 裸链接 `https://example.com/a`、`www.example.com/a`、裸邮箱 `foo@bar.com` 应打开对应外链(同编辑 / 预览模式的 remark-gfm;
//   VSCode 源码编辑器里裸网址同样可 ⌘ 单击打开)。现状:源码模式解析器不含 GFM Autolink,语法树里没有 URL 节点,markdownLinkHrefAt 返回 null,
//   ⌘ 单击毫无反应;同目录 source-mode-bare-www-email-link.spec.ts 用的是 GFM 基底(markdownLanguage),与真实编辑器不同,因而没测出来。(边界审计第 373 轮)
import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { ensureSyntaxTree } from '@codemirror/language';
import { markdown } from '@codemirror/lang-markdown';
import { markdownLinkHrefAt } from '@/panels/Editor/codemirror-markdown-links';
import { SOURCE_MODE_MARKDOWN_EXTENSIONS } from '@/panels/Editor/markdown-fragment';
import { resolveLink } from '@/panels/Editor/link-resolve';

// 与 CodeEditor markdownWithFrontmatter 里的 markdown(...) 调用同参
function sourceModeState(doc: string): EditorState {
  const state = EditorState.create({
    doc,
    extensions: markdown({ completeHTMLTags: false, addKeymap: false, extensions: SOURCE_MODE_MARKDOWN_EXTENSIONS }),
  });
  ensureSyntaxTree(state, doc.length, 5000);
  return state;
}

function clickTarget(doc: string, needle: string) {
  const href = markdownLinkHrefAt(sourceModeState(doc), doc.indexOf(needle) + 1);
  return href === null ? null : resolveLink(href, '/w/notes/cur.md', '/w');
}

describe('源码模式 ⌘ 单击裸链接(真实源码模式解析配置)', () => {
  it('裸 https 网址 → 外链', () => {
    expect(clickTarget('see https://example.com/a now\n', 'example')).toEqual({ kind: 'external', url: 'https://example.com/a' });
  });
  it('裸 www. 网址 → 补 http:// 的外链', () => {
    expect(clickTarget('see www.example.com/a now\n', 'example')).toEqual({ kind: 'external', url: 'http://www.example.com/a' });
  });
  it('裸邮箱 → mailto:', () => {
    expect(clickTarget('mail foo@bar.com now\n', 'bar')).toEqual({ kind: 'external', url: 'mailto:foo@bar.com' });
  });
});
