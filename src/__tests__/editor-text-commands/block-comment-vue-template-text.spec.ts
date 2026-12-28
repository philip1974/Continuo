// @vitest-environment jsdom
// BDD: editor-text-commands / ⇧⌥A 在 .vue 模板里的文字上加 HTML 块注释:`<template>⏎<div>a</div>⏎</template>` 选中 `a` → `<div><!-- a --></div>`,
//   再按一次还原。VSCode(Vue 模板的 blockComment 是 `<!-- -->`)照常加。此前注释符取得到(与 ⌘/ 同一套退回外层节点的取法),但
//   找不到包住选区的注释时交给 CodeMirror blockComment,它只在选区起点取语言数据(lang-vue 模板文字处没有)→ 无反应。
//  (边界审计第 302 轮,既有)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState, type Extension } from '@codemirror/state';
import { forceParsing } from '@codemirror/language';
import { languageDescriptionFor, pickLanguage } from '@/panels/Editor/CodeEditor';
import { toggleBlockCommentAtCursor } from '../../panels/Editor/codemirror-comment-commands';

const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((v) => v.destroy()));

describe('⇧⌥A .vue 模板里的文字', () => {
  it('选中模板里的文字 → 包进 <!-- -->,再按一次还原', async () => {
    await languageDescriptionFor('a.vue', '')?.load();
    const doc = '<template>\n<div>a</div>\n</template>\n';
    const at = doc.indexOf('a<');
    const view = new EditorView({
      state: EditorState.create({
        doc,
        selection: EditorSelection.create([EditorSelection.range(at, at + 1)]),
        extensions: [pickLanguage('a.vue', undefined, '') as Extension],
      }),
      parent: document.body,
    });
    forceParsing(view, doc.length, 5000);
    views.push(view);
    toggleBlockCommentAtCursor(view);
    expect(view.state.doc.toString()).toBe('<template>\n<div><!-- a --></div>\n</template>\n');
    forceParsing(view, view.state.doc.length, 5000);
    toggleBlockCommentAtCursor(view);
    expect(view.state.doc.toString()).toBe(doc);
  });
});
