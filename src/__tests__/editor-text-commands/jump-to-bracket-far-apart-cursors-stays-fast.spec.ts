// @vitest-environment jsdom
// BDD: editor-text-commands / 转到括号(⇧⌘\)只有两个相距很远的光标(大文件首尾各一个)时,耗时与只有一个光标时同阶,不随文件长度增长。
// 场景:约 1000 万字符的 JS(64 MiB 读取上限内可打开),文件开头与结尾各一个光标(⌘ 单击 / ⌘D 找到首尾两处),按 ⇧⌘\。
// 期望:两个光标各自跳到包住它的括号(与只有这一个光标时落点相同),一次命令 < 300ms CPU(单光标约 10ms)。VSCode 依据:
// BracketMatchingController.jumpToBracket 对每个选区走括号对树(bracketPairsTree),每个光标只看所在位置附近的节点,不读两光标之间的正文。
// 现状:bracketJumpTargets 把所有光标前后各 10 万字符的窗口取并集(第一个光标 - 10 万 → 最后一个光标 + 10 万)扫一次,
// 首尾两个光标 → 整个文件 1000 万字符全扫并配对,约 1.2 秒(改动前逐光标各扫 20 万字符约 14ms)。(边界审计第 349 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView } from '@codemirror/view';
import { EditorSelection, EditorState } from '@codemirror/state';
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
  views.push(view);
  return view;
}

describe('相距很远的两个光标转到括号不扫中间的正文', () => {
  it('1000 万字符 JS、首尾各一个光标 ⇧⌘\\:各自跳到包住它的括号,< 300ms', { timeout: 60_000 }, () => {
    const block = 'function f(a, b) {\n  if (a) {\n    return [a, b, "x"];\n  }\n}\n';
    const doc = block.repeat(Math.ceil(10_000_000 / block.length));
    // 开头与结尾的函数体里各一个光标(第 2 行行首缩进后)
    const first = block.indexOf('if');
    const last = doc.length - block.length + block.indexOf('if');
    const single = [first, last].map((c) => {
      const v = mount(doc, [c]);
      jumpToBracket(v);
      return v.state.selection.main.head;
    });
    const view = mount(doc, [first, last]);
    const ms = cpuMs(() => void jumpToBracket(view));
    expect(view.state.selection.ranges.map((r) => r.head)).toEqual(single);
    expect(ms).toBeLessThan(300);
  });
});
