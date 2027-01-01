// @vitest-environment jsdom
// BDD: markdown-anchor-links / 源码模式 ⌘ 单击 GFM 裸链接 `www.example.com/a` 与裸邮箱 `foo@bar.com`:应与编辑 / 预览模式同一地址
//   (GFM 自动链接字面量:www. → `http://www.…`,邮箱 → `mailto:…`,见 editor-markdown-autolink-edit),走外链出口;
//   此前源码模式把文字原样当地址,resolveLink 当成相对路径,去打开工作区里名叫 `www.example.com/a` / `foo@bar.com` 的文件
//   (VSCode:不会把 Markdown 里识别成网址的文字当本地文件打开)。(边界审计第 372 轮)
import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { ensureSyntaxTree } from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { markdownLinkHrefAt } from '@/panels/Editor/codemirror-markdown-links';
import { resolveLink } from '@/panels/Editor/link-resolve';

function clickTarget(doc: string, needle: string) {
  const state = EditorState.create({ doc, extensions: markdown({ base: markdownLanguage }) });
  ensureSyntaxTree(state, doc.length, 5000);
  const href = markdownLinkHrefAt(state, doc.indexOf(needle) + 1);
  return href === null ? null : resolveLink(href, '/ws/doc.md', '/ws');
}

describe('源码模式裸 www / 邮箱链接', () => {
  it('www. 裸链接按 http:// 外链打开,不当本地文件', () => {
    expect(clickTarget('see www.example.com/a here\n', 'example')).toEqual({
      kind: 'external',
      url: 'http://www.example.com/a',
    });
  });
  it('裸邮箱按 mailto: 打开,不当本地文件', () => {
    expect(clickTarget('mail foo@bar.com now\n', 'bar')).toEqual({ kind: 'external', url: 'mailto:foo@bar.com' });
  });
});
