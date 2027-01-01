// @vitest-environment jsdom
// BDD: editor-text-commands / ⇧⌥A 在 .vue 没挂解析器的外语言块(pug 模板、<i18n> 的 JSON)里与开始标签同一行的代码上:不套 HTML 注释
//   `<!-- -->`。`<template lang="pug">div a</template>` 选中 `div`、`<i18n>{ "a": 1,⏎"b": 2 }⏎</i18n>` 选中 `"a"` → 文档不变、命令不处理。
//   VSCode 按选区起点的语言取 blockComment(pug / jade 只有行注释 `//-`,JSON 是 `/* */`),都不会是 `<!-- -->`;同一个块里另起一行的
//   代码本就不动(commentTokensAt 遇到顶层非 HTML 块返回 undefined)。commentTokensAt 先按行首首个非空白处(开始标签 `<`)取到 HTML
//   符号,此前 CodeMirror 在选区起点取不到语言数据而不动;第 302 轮「CodeMirror 不动而已取到符号时加一层」后加成 `<!-- div -->`。
//  (边界审计第 303 轮,1d2ff9d7c 回归)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState, type Extension } from '@codemirror/state';
import { forceParsing } from '@codemirror/language';
import { languageDescriptionFor, pickLanguage } from '@/panels/Editor/CodeEditor';
import { toggleBlockCommentAtCursor } from '../../panels/Editor/codemirror-comment-commands';

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((v) => v.destroy()));

function press(doc: string, from: number, to: number) {
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.create([EditorSelection.range(from, to)]),
      extensions: [pickLanguage('a.vue', undefined, '') as Extension],
    }),
    parent: document.body,
  });
  forceParsing(view, doc.length, 5000);
  views.push(view);
  return { handled: toggleBlockCommentAtCursor(view), doc: view.state.doc.toString() };
}

describe('⇧⌥A .vue 外语言块与开始标签同一行', () => {
  it('pug 模板:不加 <!-- -->', async () => {
    await languageDescriptionFor('a.vue', '')?.load();
    const doc = '<template lang="pug">div a</template>\n';
    const at = doc.indexOf('div');
    expect(press(doc, at, at + 3)).toEqual({ handled: false, doc });
  });

  it('<i18n> 的 JSON:不加 <!-- -->', async () => {
    await languageDescriptionFor('a.vue', '')?.load();
    const doc = '<i18n>{ "a": 1,\n"b": 2 }\n</i18n>\n';
    const at = doc.indexOf('"a"');
    expect(press(doc, at, at + 3)).toEqual({ handled: false, doc });
  });
});
