// @vitest-environment jsdom
// BDD: editor-close-brackets-multicursor / 多光标输入右引号 / 右括号跳过各自自动补上的那个(VSCode autoClosingOvertype 按光标判定)。
// 跑在 vitest 的 codemirror-patched project(@codemirror/* inline,经构建期补丁 scripts/vite-codemirror-close-brackets.ts)。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { codeEditorBasicSetup } from '../../panels/Editor/codemirror-basic-setup';
import { pickLanguage } from '../../panels/Editor/CodeEditor';
import { patchCloseBracketsState } from '../../../scripts/vite-codemirror-close-brackets';

const ROOT = path.resolve(__dirname, '../../..');

let view: EditorView | null = null;
beforeAll(() => {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList; // jsdom 无此方法(CodeMirror 测量要用)
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => {
  view?.destroy();
  view = null;
});

/** `|` 标光标(可多个);在光标处依次「键入」text 的每个字符(走输入处理器,同真实键入)。 */
function typeIn(doc: string, text: string): string {
  const cursors: number[] = [];
  const plain = doc.replace(/\|/g, (_m, at: number) => {
    cursors.push(at - cursors.length);
    return '';
  });
  view?.destroy();
  view = new EditorView({
    state: EditorState.create({
      doc: plain,
      selection: EditorSelection.create(cursors.map((c) => EditorSelection.cursor(c))),
      extensions: [codeEditorBasicSetup, pickLanguage('a.ts'), EditorState.allowMultipleSelections.of(true)],
    }),
    parent: document.body,
  });
  for (const ch of text) {
    const v = view;
    const { from, to } = v.state.selection.main;
    const typed = () => v.state.update(v.state.replaceSelection(ch), { userEvent: 'input.type' });
    if (!v.state.facet(EditorView.inputHandler).some((h) => h(v, from, to, ch, typed))) v.dispatch(typed());
  }
  let out = view.state.doc.toString();
  for (const r of [...view.state.selection.ranges].sort((a, b) => b.head - a.head)) out = `${out.slice(0, r.head)}|${out.slice(r.head)}`;
  return out;
}

describe('多光标:右引号 / 右括号跳过各自自动补上的那个', () => {
  it('两行行尾各一光标输入 "x"; → 两行都是 "x";(第九十八轮审计 B 组)', () => {
    expect(typeIn('const a = |\nconst b = |\n', '"x";')).toBe('const a = "x";|\nconst b = "x";|\n');
  });

  it('括号同理:输入 (x); → 两行都是 (x);', () => {
    expect(typeIn('a = |\nb = |\n', '(x);')).toBe('a = (x);|\nb = (x);|\n');
  });

  it('同一行两个光标也各自跳过', () => {
    expect(typeIn('f(|, |)', '"x"')).toBe('f("x"|, "x"|)');
  });

  it('单光标照旧;用户自己写的引号前输入 " 不跳过', () => {
    expect(typeIn('const a = |\n', '"x";')).toBe('const a = "x";|\n');
    expect(typeIn('const a = "x|"\n', '"')).not.toBe('const a = "x"|\n');
  });
});

describe('补丁接线', () => {
  it('锚点对不上直接报错(不静默失效)', () => {
    expect(() => patchCloseBracketsState('export {}')).toThrow(/锚点命中 0 次/);
  });

  it('renderer 构建、dev 预打包、vitest project 与 CI 单测入口都包含它', () => {
    const config = readFileSync(path.join(ROOT, 'electron.vite.config.ts'), 'utf-8');
    const renderer = config.slice(config.indexOf('renderer:'));
    expect(renderer).toMatch(/codemirrorCloseBracketsPlugin\(\)/);
    expect(renderer).toMatch(/esbuildOptions:\s*\{\s*plugins:\s*\[[^\]]*codemirrorCloseBracketsEsbuildPlugin\(\)/);
    const workspace = readFileSync(path.join(ROOT, 'vitest.config.ts'), 'utf-8');
    expect(workspace).toMatch(/plugins:\s*\[[^\]]*codemirrorCloseBracketsPlugin\(\)[^\]]*\][\s\S]*?name:\s*'codemirror-patched'/);
    const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf-8')) as { scripts: Record<string, string> };
    expect(pkg.scripts['test:unit']).toMatch(/--project codemirror-patched/);
    const ci = readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf-8');
    const whole = ci.split('\n').filter((l) => /vitest run --project unit\b/.test(l) && !/\ssrc\//.test(l));
    expect(whole.length).toBeGreaterThan(0);
    for (const line of whole) expect(line).toMatch(/--project codemirror-patched/);
  });
});
