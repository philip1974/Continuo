// BDD: editor-save-during-rename —— 资源管理器改名 / 移动前先等其下已打开文件进行中的保存。见同目录 README。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findEditorFileTabById } from '@/panels/Editor/editor-tab-lookup';
import { saveFile, type EditorFileDeps } from '@/panels/Editor/editor-file-actions';
import { renameItem } from '@/panels/Explorer/mutate-actions';
import { createTab, useEditorStore } from '@/stores/editor.store';
import type { MutateDeps } from '@/panels/Explorer/mutate-actions';

type R = { ok: true; data: unknown } | { ok: false; code: string; message: string };
const ok = (data: unknown): R => ({ ok: true, data });

let disk: Map<string, string>;
beforeEach(() => {
  disk = new Map();
  useEditorStore.setState({ tabs: [], activeTabId: null });
});

function open(path: string, content: string): void {
  disk.set(path, content);
  useEditorStore.getState().openTab(createTab(path, content));
}

const saveDeps = (write: (path: string, content: string) => Promise<R>): EditorFileDeps => ({
  fs: {
    readFile: vi.fn(async (p: string) => (disk.has(p) ? ok(disk.get(p)) : { ok: false, code: 'FS_NOT_FOUND', message: 'x' })),
    writeFile: vi.fn(write),
  } as unknown as EditorFileDeps['fs'],
});

const renames: string[] = [];
const mutateDeps = {
  fs: {
    rename: vi.fn(async (from: string, name: string) => {
      const to = `${from.slice(0, from.lastIndexOf('/') + 1)}${name}`;
      renames.push(to);
      for (const [p, c] of [...disk]) {
        if (p === from || p.startsWith(`${from}/`)) {
          disk.delete(p);
          disk.set(to + p.slice(from.length), c);
        }
      }
      return ok(to);
    }),
  },
} as unknown as MutateDeps;
const tree = { invalidateChildrenIds: vi.fn() };

describe('保存写盘进行中改名', () => {
  it.each([
    ['文件', '/w/a.md', '/w/a.md', 'b.md', '/w/b.md'],
    ['上级文件夹', '/w/d/a.md', '/w/d', 'e', '/w/e/a.md'],
  ])('改名%s:等写完再动盘,之后新路径的 tab 干净、基线是写入内容', async (_kind, file, target, newName, moved) => {
    renames.length = 0;
    open(file, 'v1');
    useEditorStore.getState().updateContent(file, 'v2');
    let finish!: () => void;
    const saving = saveFile(
      file,
      saveDeps((p, c) => new Promise<R>((resolve) => (finish = () => (disk.set(p, c), resolve(ok({ mtimeMs: 2, size: 2, ino: 1 })))))),
    );
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    const renaming = renameItem(target, newName, mutateDeps, tree);
    await Promise.resolve();
    await Promise.resolve();
    expect(renames).toEqual([]); // 写盘未完:还没改名
    finish();
    expect(await saving).toEqual({ ok: true, data: undefined });
    const r = await renaming;
    expect(r.ok).toBe(true);
    useEditorStore.getState().renamePath(target, r.ok ? r.newPath : '');
    const tab = findEditorFileTabById(useEditorStore.getState().tabs, moved)!;
    expect({ dirty: tab.dirty, original: tab.originalContent }).toEqual({ dirty: false, original: 'v2' });
    expect(disk.get(moved)).toBe('v2');
  });

  it('没有进行中的保存:立即改名', async () => {
    renames.length = 0;
    open('/w/x.md', 'x');
    const r = await renameItem('/w/x.md', 'y.md', mutateDeps, tree);
    expect(r.ok).toBe(true);
    expect(renames).toEqual(['/w/y.md']);
  });
});
