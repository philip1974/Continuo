// @vitest-environment jsdom
// BDD: editor-focus-on-open / 第 141 轮复审:同一文件两次带位置打开之间穿插了别的文件,先点的那次读盘最后返回 → 最终仍应落在后点的那行
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorView } from '@codemirror/view';
import type { FsReadFileResult } from '../../../electron/shared/fs-channels';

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
import { useEditorStore } from '@/stores/editor.store';

const A = '/work/a.ts';
const B = '/work/b.ts';
const ok = (data: string): FsReadFileResult => ({ ok: true, data, encoding: 'utf8' });
const tick = () => new Promise((r) => setTimeout(r, 0));
const fakeView = () => ({ state: {} }) as unknown as EditorView;

beforeEach(() => {
  vi.clearAllMocks();
  h.reads.length = 0;
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'source', viewRefs: new Map() } as never);
});

describe('同一文件连点两条,中间穿插别的文件', () => {
  it('A:10(读盘慢)→ B:5 → A:30;返回次序 A:30、B:5、A:10 → 最终在 A 的第 30 行', async () => {
    const p1 = openFileInEditor(A, { line: 10 }, { preview: true });
    const p2 = openFileInEditor(B, { line: 5 }, { preview: true });
    const p3 = openFileInEditor(A, { line: 30 }, { preview: true });
    await tick();
    expect(h.reads.map((r) => r.path)).toEqual([A, B, A]);
    for (const i of [2, 1, 0]) {
      h.reads[i]!.resolve(ok('x\n'.repeat(40)));
      await tick();
    }
    useEditorStore.getState().registerView(B, fakeView());
    useEditorStore.getState().registerView(A, fakeView());
    await Promise.all([p1, p2, p3]);
    const lines = h.scrollToLine.mock.calls.map((c) => c[1]);
    expect({ active: useEditorStore.getState().activeTabId, last: lines[lines.length - 1] }).toEqual({ active: A, last: 30 });
  });
});
