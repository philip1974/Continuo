// BDD: code-editor-language / 深嵌套文档建语法树栈溢出后编辑器仍可编辑(边界审计第 154 轮)
// @vitest-environment jsdom
// 背景:@lezer/common buildTree 的 takeNode 递归到 2500 层(CutOff.Depth),实测需要约 850–950KB 栈(V8 默认 984KB;
// `node --stack-size=850` 下 3 次全溢出、900 下 3 次 1 次溢出)。余量不到一成,调用点稍深 / 尚未优化编译时就抛 RangeError。
// 这里先占掉一部分栈让溢出稳定发生(模拟余量被吃掉),断言的是「溢出之后」:解析失败不应让之后的每次编辑都抛错。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { forceParsing, language } from '@codemirror/language';

vi.mock('@/plugins/settings/values-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/plugins/settings/values-store')>()),
  useSettingValue: (_k: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('@/stores/editor.store', () => ({
  useEditorStore: Object.assign(() => undefined, {
    getState: () => ({ registerView: () => {}, unregisterView: () => {} }),
  }),
  editorGroupsOf: () => [],
}));

import { CodeEditor } from '../../panels/Editor/CodeEditor';

afterEach(() => cleanup());

/** 本线程还能递归多少层(同一个函数)。 */
function stackDepth(): number {
  let depth = 0;
  const dive = (): void => {
    depth++;
    dive();
  };
  try {
    dive();
  } catch {
    /* 到底 */
  }
  return depth;
}

/** 先占掉 frames 层栈再执行 fn。 */
function withStackUsed<T>(frames: number, fn: () => T): T {
  const dive = (left: number): T => (left === 0 ? fn() : dive(left - 1));
  return dive(frames);
}

describe('深嵌套 JSON:建语法树栈溢出之后编辑器仍可编辑', () => {
  it('3000 层 `[`(每层一行,12KB)在栈余量不足时解析 → 不抛到调用方,之后输入照常生效', async () => {
    const depth = 3000;
    const doc = '[\n'.repeat(depth) + ']\n'.repeat(depth);
    const r = render(<CodeEditor tabId="deep" value={doc} fileName="deep.json" onChange={() => {}} />);
    const view = EditorView.findFromDOM(r.container.querySelector<HTMLElement>('.cm-editor')!)!;
    await vi.waitFor(() => expect(view.state.facet(language)).not.toBeNull(), { timeout: 5000 });

    // 「全部折叠」(codemirror-text-commands parsedToEnd)就是这样把整篇解析完的
    const used = Math.floor(stackDepth() * 0.4);
    let parseError: unknown = null;
    try {
      withStackUsed(used, () => forceParsing(view, view.state.doc.length, 10_000));
    } catch (err) {
      parseError = err;
    }
    expect.soft(parseError).toBeNull();

    // 溢出之后:输入必须照常生效(现在每次 dispatch 都抛 TypeError,文档不变)
    const before = view.state.doc.length;
    let editError: unknown = null;
    try {
      view.dispatch({ changes: { from: 0, insert: ' ' }, userEvent: 'input.type' });
    } catch (err) {
      editError = err;
    }
    expect.soft(editError).toBeNull();
    expect(view.state.doc.length).toBe(before + 1);
  }, 30_000);
});
