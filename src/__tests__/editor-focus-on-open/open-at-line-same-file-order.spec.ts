// @vitest-environment jsdom
// BDD: editor-focus-on-open / 同一文件连点两条不同行(搜索结果、问题、终端链接…):两次读盘乱序返回时最终定位仍是后点的那条(边界审计第 139 轮)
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
const lines = () => h.scrollToLine.mock.calls.map((c) => c[1]);

beforeEach(() => {
  vi.clearAllMocks();
  h.reads.length = 0;
  useEditorStore.setState({ tabs: [], activeTabId: null, mode: 'source', viewRefs: new Map() } as never);
});

describe('同一文件连点两条不同行', () => {
  for (const preview of [true, false]) {
    for (const reversed of [false, true]) {
      it(`preview=${preview} 读盘${reversed ? '乱序' : '顺序'}返回 → 最终定位是后点的那条`, async () => {
        const p1 = openFileInEditor(A, { line: 10 }, { preview });
        const p2 = openFileInEditor(A, { line: 20 }, { preview });
        await tick();
        expect(h.reads.length).toBe(2);
        const order = reversed ? [1, 0] : [0, 1];
        for (const i of order) {
          h.reads[i]!.resolve(ok('x\n'.repeat(30)));
          await tick();
        }
        expect(useEditorStore.getState().tabs.map((t) => t.id)).toEqual([A]);
        expect(useEditorStore.getState().activeTabId).toBe(A);
        useEditorStore.getState().registerView(A, fakeView());
        await Promise.all([p1, p2]);
        expect(lines()[lines().length - 1]).toBe(20);
      });
    }
  }
});

