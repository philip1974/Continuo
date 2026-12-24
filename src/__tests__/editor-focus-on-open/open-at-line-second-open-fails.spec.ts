// @vitest-environment jsdom
// BDD: editor-focus-on-open / 第 140 轮复审:同一文件连点两条带位置的结果,后一次打开失败 → 先点的那条仍应定位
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
const ok = (data: string): FsReadFileResult => ({ ok: true, data, encoding: 'utf8' });
const tick = () => new Promise((r) => setTimeout(r, 0));
const fakeView = () => ({ state: {} }) as unknown as EditorView;

beforeEach(() => {
  vi.clearAllMocks();
  h.reads.length = 0;
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'source', viewRefs: new Map() } as never);
});

describe('同一文件连点两条,后一次打开失败', () => {
  it('第一次读盘成功、第二次读盘失败 → 落到第一次的行(不是两次都不定位)', async () => {
    const p1 = openFileInEditor(A, { line: 10 });
    const p2 = openFileInEditor(A, { line: 20 });
    await tick();
    expect(h.reads.length).toBe(2);
    h.reads[0]!.resolve(ok('x\n'.repeat(30)));
    await tick();
    h.reads[1]!.resolve({ ok: false, code: 'FS_DENIED', message: 'denied' });
    await tick();
    useEditorStore.getState().registerView(A, fakeView());
    const [r1, r2] = await Promise.all([p1, p2]);
    expect({
      secondOk: r2.ok,
      firstApplied: r1.ok && r1.lineApplied,
      lines: h.scrollToLine.mock.calls.map((c) => c[1]),
    }).toEqual({ secondOk: false, firstApplied: true, lines: [10] });
  });
});
