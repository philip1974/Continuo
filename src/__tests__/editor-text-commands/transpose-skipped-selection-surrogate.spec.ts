// @vitest-environment jsdom
// BDD: editor-text-commands / mac ⌃T 对调字符时未对调的选区(有选区的跳过)不落在代理对中间:`😀x` 选中 😀、行尾再加一个光标,⌃T →
// `x😀`,选区照原样留下就是 0→2,终点落在 😀 的两个代理之间(选中 `x` + 半个 emoji,接着删除 / 打字留下孤立代理)。期望同 VSCode:
// 无编辑的光标沿用原选区(CommandExecutor 对无编辑的光标取 selectionsBefore),设回时 TextModel.validatePosition
// (StringOffsetValidationType.SurrogatePairs)把落在代理对中间的位置退到代理对之前 → 选区 0→1(选中 `x`)。(边界审计第 298 轮)
import { afterEach, describe, expect, it } from 'vitest';
import { EditorView, keymap } from '@codemirror/view';
import { EditorSelection, EditorState, type SelectionRange } from '@codemirror/state';
import { codeEditorBasicSetup } from '@/panels/Editor/codemirror-basic-setup';

const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
});

function mount(doc: string, ranges: readonly SelectionRange[]): EditorView {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.create(ranges),
      extensions: [codeEditorBasicSetup, EditorState.allowMultipleSelections.of(true)],
    }),
    parent,
  });
  views.push(view);
  return view;
}

function ctrlT(): (v: EditorView) => boolean {
  const b = EditorState.create({ extensions: codeEditorBasicSetup })
    .facet(keymap)
    .flat()
    .find((k) => k.mac === 'Ctrl-t');
  expect(b?.run).toBeDefined();
  return b!.run!;
}

const hasLoneSurrogate = (s: string): boolean => /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(s);

describe('mac ⌃T:跳过的选区不落在代理对中间', () => {
  it('`😀x` 选中 😀 + 行尾光标 ⌃T → `x😀`,原选区退到 0→1(选中 `x`),选中文字不含半个 emoji', () => {
    const v = mount('😀x', [EditorSelection.range(0, 2), EditorSelection.cursor(3)]);
    ctrlT()(v);
    expect(v.state.doc.toString()).toBe('x😀');
    const first = v.state.selection.ranges[0]!;
    expect(hasLoneSurrogate(v.state.sliceDoc(first.from, first.to))).toBe(false);
    expect(v.state.selection.ranges.map((r) => [r.anchor, r.head])).toEqual([
      [0, 1],
      [3, 3],
    ]);
  });
});
