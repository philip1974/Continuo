// @vitest-environment jsdom
// BDD: markdown-large-file / 较大 Markdown 一律以源码模式打开,源码模式的语法解析不能随「同一段落里的裸网址个数」平方增长:
//   1 MB 的一整段(逐行一个网址、中间没有空行,如粘贴的链接清单 / 日志)此前(CommonMark 基底,没有 GFM 裸链接)解析约 0.15 s;
//   源码模式加入 lezer GFM Autolink 后,每个 `www.` / `https://` 都回扫本段此前全部行内片段(hasOpenLink),1 MB 约 8 s、2.5 MB 约 54 s,
//   界面线程整段同步解析期间冻结,段内每次按键重解析同样耗时。VSCode 的 Markdown 源码视图(TextMate 逐行 + 编辑器链接检测按可见行)
//   不随段落里的网址数平方变慢。期望:与此前同量级(这里给 2 s 的宽松上限)。(边界审计第 374 轮)
import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { ensureSyntaxTree } from '@codemirror/language';
import { pickLanguage } from '../../../src/panels/Editor/CodeEditor';

describe('源码模式:整段裸网址的解析耗时', () => {
  it('1 MB 一整段逐行网址,源码模式解析到文末 < 2 s', () => {
    const doc = Array.from({ length: 24_000 }, (_, i) => `https://example.com/p${i} www.e${i}.org`).join('\n');
    expect(doc.length).toBeGreaterThan(900_000);
    const started = performance.now();
    const state = EditorState.create({ doc, extensions: pickLanguage('notes.md', 'markdown') });
    const tree = ensureSyntaxTree(state, doc.length, 120_000);
    const elapsed = performance.now() - started;
    expect(tree?.length).toBe(doc.length);
    expect(elapsed).toBeLessThan(2000);
  }, 120_000);
});
