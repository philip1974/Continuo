// BDD: code-editor-language / 嵌套极深的 JSON 格式化不抛错(边界审计第 164 轮)
// @vitest-environment jsdom
// BDD: code-editor-language / 嵌套极深的 JSON(1.7 万层,34KB)格式化文档不抛错(边界审计第 164 轮 A 线)
// 现状:json-format.ts formatJson 每个 token 前写 `indent.repeat(level)`,输出长度 ≈ 缩进宽 × 层数²;1.7 万层 × 2 空格 ≈ 5.8 亿
// 字符,超过 V8 字符串上限 → `out += sep` 抛 RangeError: Invalid string length,formatDocument 命令直接抛出(没有任何提示)。
import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { json } from '@codemirror/lang-json';
import { formatDocument } from '../../panels/Editor/codemirror-language-commands';
import { formatJson } from '../../panels/Editor/json-format';

const src = `${'['.repeat(17_000)}1${']'.repeat(17_000)}`;

describe('格式化文档:嵌套极深的 JSON', () => {
  it('formatJson 不抛错', () => {
    expect(() => formatJson(src, '  ')).not.toThrow();
  });
  it('formatDocument 不抛错,文档不被破坏', () => {
    const view = new EditorView({ parent: document.body, state: EditorState.create({ doc: src, extensions: [json()] }) });
    try {
      expect(() => formatDocument(view)).not.toThrow();
      expect(view.state.doc.length).toBeGreaterThanOrEqual(src.length);
    } finally {
      view.destroy();
    }
  });
});
