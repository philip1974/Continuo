// @vitest-environment jsdom
// BDD: editor-focus-on-open / 带位置打开 Markdown 文件 a.md:10(Markdown 预览 / 编辑模式,在文件中查找结果 / 链接 / 转到定义都经 openFileInEditor),
// 读盘期间用户切到 x.ts(更晚的用户选择)→ a.md 只在后台加入,这次打开就此作废。随后用户自己点 a.md 的 tab、Markdown 视图就绪:不该再按旧请求
// 跳到第 10 行(VSCode 被取代的 openEditor 不再应用 selection;与代码编辑器分支同一行为)。(边界审计第 233 轮)
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  reads: [] as { path: string; resolve: (r: unknown) => void }[],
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
import { __resetMarkdownRevealForTest, registerMarkdownReveal } from '@/panels/Editor/markdown-reveal-registry';

const A = '/work/a.md';
const X = '/work/x.ts';
const tick = () => new Promise((r) => setTimeout(r, 0));
const st = () => useEditorStore.getState();

beforeEach(() => {
  vi.clearAllMocks();
  h.reads.length = 0;
  __resetMarkdownRevealForTest();
  const x = createTab(X, 'x');
  useEditorStore.setState({
    tabs: [x],
    activeTabId: X,
    groups: [{ id: 'editor', tabIds: [X], activeTabId: X }],
    activeGroupId: 'editor',
    mode: 'preview',
    viewRefs: new Map(),
  });
});

describe('Markdown 带位置打开被超越后,用户手动切回该 tab', () => {
  it('不再按旧请求跳行', async () => {
    const opening = openFileInEditor(A, { line: 10 }, { preview: false });
    await tick();
    expect(h.reads.map((r) => r.path)).toEqual([A]);
    st().switchTab(X);
    h.reads[0]!.resolve({ ok: true, data: 'x\n'.repeat(40), encoding: 'utf8' });
    await waitFor(() => expect(st().tabs.map((t) => t.id)).toContain(A));
    expect(st().activeTabId).toBe(X);
    // 用户点 a.md 的 tab,Markdown 视图就绪
    st().switchTab(A);
    const reveal = vi.fn(() => 'applied' as const);
    registerMarkdownReveal(A, reveal, 'editor');
    await opening;
    expect(reveal).not.toHaveBeenCalled();
  });
});
