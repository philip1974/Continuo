// @vitest-environment jsdom
// BDD: editor-focus-on-open / 带位置打开 a.ts:10(搜索编辑器 / 终端链接 / 调试栈帧 / 转到定义都经 openFileInEditor),读盘期间用户切到 x.ts(更晚的用户
// 选择)→ a.ts 只在后台加入,这次打开就此作废(VSCode 被取代的 openEditor 不再应用 selection / 聚焦)。随后用户自己点 a.ts 的 tab:
// 不该再被旧请求跳到第 10 行并把焦点拉进编辑器。此前定位只在等视图时按「目标此刻是活动 tab」复核,用户手动切回也算通过。(边界审计第 232 轮)
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorView } from '@codemirror/view';

const h = vi.hoisted(() => ({
  reads: [] as { path: string; resolve: (r: unknown) => void }[],
  scrollToLine: vi.fn((..._args: unknown[]) => 'applied' as const),
}));
vi.mock('@/panels/Editor/scrollToLine', () => ({ scrollToLine: h.scrollToLine }));
vi.mock('@/panels/Editor/editor-engine-loaders', async (orig) => ({
  ...(await orig<object>()),
  preloadCodeEditorEngine: vi.fn(async () => undefined),
}));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: vi.fn((path: string) => new Promise((resolve) => h.reads.push({ path, resolve }))),
      writeFile: vi.fn(),
    },
  },
}));

import { openFileInEditor } from '@/plugins/co-app';
import { createTab, useEditorStore } from '@/stores/editor.store';

const A = '/work/a.ts';
const X = '/work/x.ts';
const tick = () => new Promise((r) => setTimeout(r, 0));
const fakeView = () => ({ state: { doc: { lines: 40 } } }) as unknown as EditorView;
const st = () => useEditorStore.getState();

beforeEach(() => {
  vi.clearAllMocks();
  h.reads.length = 0;
  const x = createTab(X, 'x');
  useEditorStore.setState({
    tabs: [x],
    activeTabId: X,
    groups: [{ id: 'editor', tabIds: [X], activeTabId: X }],
    activeGroupId: 'editor',
    viewRefs: new Map(),
  });
});

describe('带位置打开被超越后,用户手动切回该 tab', () => {
  it('不再按旧请求跳行 / 聚焦', async () => {
    const opening = openFileInEditor(A, { line: 10 }, { preview: false });
    await tick();
    expect(h.reads.map((r) => r.path)).toEqual([A]);
    st().switchTab(X);
    h.reads[0]!.resolve({ ok: true, data: 'x\n'.repeat(40), encoding: 'utf8' });
    await tick();
    await tick();
    expect(st().activeTabId).toBe(X);
    expect(st().tabs.map((t) => t.id)).toContain(A);
    // 用户点 a.ts 的 tab,视图挂上
    st().switchTab(A);
    st().registerView(A, fakeView());
    await opening;
    expect(h.scrollToLine).not.toHaveBeenCalled();
  });
});
