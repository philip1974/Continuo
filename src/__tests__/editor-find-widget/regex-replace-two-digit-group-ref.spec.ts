// @vitest-environment jsdom
// BDD: 编辑器查找控件 / 正则替换文本的捕获组引用最多两位数字:`$100` 是第 10 组 + 字面 `0`,即使正则有 100 个以上捕获组
// (VSCode replacePattern.ts parseReplaceString 只在 `$n` 后再看一位数字组成 `$nn`,第三位起是普通字符;JS String.replace 同样
// 只认两位)。此前按最长可用前缀取组,`$100` 在有 ≥ 100 个组时引用了第 100 组。(边界审计第 339 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { SearchQuery, setSearchQuery } from '@codemirror/search';
import { codeMirrorFind, openFindPanel, replaceAllMatches } from '../../panels/Editor/codemirror-find';

let view: EditorView | null = null;
afterEach(() => {
  view?.destroy();
  view = null;
  document.body.innerHTML = '';
});

function replaceAll(doc: string, search: string, replace: string): string {
  const parent = document.createElement('div');
  document.body.append(parent);
  view = new EditorView({ state: EditorState.create({ doc, extensions: [codeMirrorFind] }), parent });
  openFindPanel(view);
  view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search, replace, regexp: true, caseSensitive: true, literal: true })) });
  replaceAllMatches(view);
  return view.state.doc.toString();
}

// 第 i 个字符(从 1 起)是第 i 组的内容:U+4E00 + (i - 1)
const chars = Array.from({ length: 101 }, (_, i) => String.fromCharCode(0x4e00 + i));
const doc = chars.join('');
const search = chars.map((c) => `(${c})`).join('');

describe('正则替换的 $nn 最多两位(VSCode parseReplaceString)', () => {
  it('101 个捕获组时 `$100` = 第 10 组 + 字面 0', () => {
    expect(replaceAll(doc, search, '[$100]')).toBe(`[${chars[9]}0]`);
  });

  it('101 个捕获组时 `$101` = 第 10 组 + 字面 1,`$99` 仍是第 99 组', () => {
    expect(replaceAll(doc, search, '$101|$99')).toBe(`${chars[9]}1|${chars[98]}`);
  });
});
