// BDD: editor-save-during-rename —— 保存写盘进行中改名 / 移动:完成后按 tab 现在的 id / 路径记保存结果。见同目录 README。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findEditorFileTabById } from '@/panels/Editor/editor-tab-lookup';
import { saveFile, type EditorFileDeps } from '@/panels/Editor/editor-file-actions';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { getSavedDiskStat } from '@/panels/Editor/saved-disk-stat';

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

function deps(write: (path: string, content: string) => Promise<R>): EditorFileDeps {
  return {
    fs: {
      readFile: vi.fn(async (p: string) => (disk.has(p) ? ok(disk.get(p)) : { ok: false, code: 'FS_NOT_FOUND', message: 'x' })),
      writeFile: vi.fn(write),
    } as unknown as EditorFileDeps['fs'],
  };
}

function move(from: string, to: string): void {
  disk.set(to, disk.get(from)!);
  disk.delete(from);
  useEditorStore.getState().renamePath(from, to);
}

describe('保存写盘进行中改名', () => {
  it('写盘完成后新路径的 tab 变干净、基线是写入内容;下次保存不误报磁盘已更改', async () => {
    open('/w/a.md', 'v1');
    useEditorStore.getState().updateContent('/w/a.md', 'v2');
    let finish!: (r: R) => void;
    const writes: string[] = [];
    const pending = saveFile(
      '/w/a.md',
      deps((p, c) => {
        writes.push(p);
        return new Promise<R>((resolve) => {
          finish = (r) => {
            // 原地写经文件句柄落到改名后的同一文件
            disk.set('/w/b.md', c);
            resolve(r);
          };
        });
      }),
    );
    await vi.waitFor(() => expect(writes).toHaveLength(1));
    move('/w/a.md', '/w/b.md');
    finish(ok({ mtimeMs: 1.5, size: 2, ino: 1 }));
    expect(await pending).toEqual({ ok: true, data: undefined });
    const tab = findEditorFileTabById(useEditorStore.getState().tabs, '/w/b.md')!;
    expect({ dirty: tab.dirty, original: tab.originalContent }).toEqual({ dirty: false, original: 'v2' });
    expect(getSavedDiskStat('/w/a.md')).toBeUndefined();
    expect(getSavedDiskStat('/w/b.md')).toBeDefined();

    useEditorStore.getState().updateContent('/w/b.md', 'v3');
    const again = await saveFile('/w/b.md', deps(async (p, c) => (disk.set(p, c), ok(undefined))));
    expect(again).toEqual({ ok: true, data: undefined });
    expect(disk.get('/w/b.md')).toBe('v3');
  });

  it('改名之后在旧路径新开的同名文件:它自己的保存照常记在旧路径', async () => {
    open('/w/c.md', 'x');
    move('/w/c.md', '/w/d.md');
    open('/w/c.md', 'new');
    useEditorStore.getState().updateContent('/w/c.md', 'new2');
    expect(await saveFile('/w/c.md', deps(async (p, c) => (disk.set(p, c), ok(undefined))))).toEqual({ ok: true, data: undefined });
    const c = findEditorFileTabById(useEditorStore.getState().tabs, '/w/c.md')!;
    expect(c.dirty).toBe(false);
    expect(findEditorFileTabById(useEditorStore.getState().tabs, '/w/d.md')!.originalContent).toBe('x');
  });
});
