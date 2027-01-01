// @vitest-environment jsdom
// BDD: editor-text-commands / 转到括号(editor.action.jumpToBracket,⇧⌘\)在多光标时耗时不随「光标数 × 文件长度」增长。
// 场景:1 万行 JS(函数 / if / 数组字面量反复出现,约 16 万字符),⇧⌘L 等加出 1000 个(多光标上限)分布全文的光标,按 ⇧⌘\。
// 期望:每个光标各自跳到包住它的括号(与只有这一个光标时落点相同),一次命令 < 500ms CPU。VSCode 依据:
// BracketMatchingController.jumpToBracket 对每个选区调 matchBracket / findEnclosingBrackets / findNextBracket,走括号对树
//(bracketPairsTree,增量维护),每个光标只看所在位置附近的节点,不重扫全文。
// 现状:bracketJumpTarget 对每个光标重新扫描前后各 10 万字符(codeBrackets + nonCodeRanges)再配对,1000 个光标 × 约 16 万字符,
// 约 6 秒(2 万行约 10 秒)。(边界审计第 348 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
import { forceParsing } from '@codemirror/language';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { codeEditorTextCommands, jumpToBracket } from '../../panels/Editor/codemirror-text-commands';
import { pickLanguage } from '../../panels/Editor/CodeEditor';
import { cpuMs } from '../_helpers/cpu-time';

// jsdom 没有 Range.getClientRects:大文档下 CodeMirror 量文字尺寸会调它(视图挂在 document 上,IntersectionObserver 回调里触发)
(Range.prototype as { getClientRects?: unknown }).getClientRects ??= () => [];

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
  document.body.innerHTML = '';
});

function mount(doc: string, cursors: readonly number[]): EditorView {
  const state = EditorState.create({
    doc,
    selection: EditorSelection.create(cursors.map((c) => EditorSelection.cursor(c))),
    extensions: [codeEditorBasicSetup, codeEditorTextCommands(), pickLanguage('a.js'), EditorState.allowMultipleSelections.of(true)],
  });
  const view = new EditorView({ parent: document.body.appendChild(document.createElement('div')), state });
  forceParsing(view, doc.length, 20_000);
  views.push(view);
  return view;
}

describe('多光标转到括号在大文件里也不卡', () => {
  it('1 万行 JS、1000 个光标 ⇧⌘\\:各自跳到包住它的括号,< 500ms', { timeout: 60_000 }, () => {
    const block = ['function f(a, b) {', '  if (a) {', '    return [a, b, "x"];', '  }', '}'];
    const lines: string[] = [];
    while (lines.length < 10_000) lines.push(...block);
    const doc = lines.join('\n');
    const probe = EditorState.create({ doc }).doc;
    const cursors: number[] = [];
    // 每个光标在所在行第 4 列(行首缩进后),均匀分布全文
    for (let i = 0; i < 1000; i++) {
      const line = probe.line(2 + Math.floor((i * (probe.lines - 3)) / 1000));
      cursors.push(line.from + Math.min(4, line.length));
    }
    const view = mount(doc, cursors);
    expect(view.state.selection.ranges.length).toBe(1000);
    // 落点同只有一个光标时(取开头几个对照)
    const single = cursors.slice(0, 3).map((c) => {
      const v = mount(doc, [c]);
      jumpToBracket(v);
      return v.state.selection.main.head;
    });
    const ms = cpuMs(() => void jumpToBracket(view));
    expect(view.state.selection.ranges.slice(0, 3).map((r) => r.head)).toEqual(single);
    expect(ms).toBeLessThan(500);
  });
});
