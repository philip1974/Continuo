// @vitest-environment jsdom
// BDD: editor-reopen-closed / 条目都读不到的 ⇧⌘T 不算用户选择:在途的打开照常激活(边界审计第 186 轮)
// 边界审计第 186 轮 A 线:⇧⌘T 栈里的条目都读不到(什么都没重开,返回 false)时同样不应计入用户激活代际 ——
// 否则用户刚点开、读盘在途的文件读完后只在后台插回(预览打开则整个被放弃)。同「栈空 / 条目都已打开」(第 185 轮)。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTab, groupTabsOf, useEditorStore } from '../../stores/editor.store';
import { reopenClosedEditor } from '../../panels/Editor/reopen-closed-editor';
import { clearRecentlyClosedEditors } from '../../panels/Editor/recently-closed-editors';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';
import { openFileByPath } from '../../panels/Editor/editor-file-actions';

const A = '/w/a.ts';
const B = '/w/b.ts';
const X = '/w/x.ts';

const st = () => useEditorStore.getState();
const open = (path: string): void => st().openTab(createTab(path, `disk ${path}`));
const ids = (): string[] => groupTabsOf(st(), 'editor').map((t) => t.id);
const turn = (): Promise<void> => Promise.resolve();

type ReadResult = { ok: true; data: string } | { ok: false; code: string; message: string };

/** 逐次放行的磁盘:每次 readFile 挂起,release(i, 结果) 放行第 i 次。 */
function gatedDisk() {
  const waiting: ((r: ReadResult) => void)[] = [];
  const readFile = vi.fn((_p: string) => new Promise<ReadResult>((resolve) => waiting.push(resolve)));
  return { deps: { readFile, fs: { readFile, writeFile: vi.fn() } } as never, readFile, release: (i: number, r: ReadResult) => waiting[i]!(r) };
}

const GONE: ReadResult = { ok: false, code: 'FS_NOT_FOUND', message: 'not found' };

beforeEach(() => {
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    mode: 'source',
    viewRefs: new Map(),
  });
  clearRecentlyClosedEditors();
  clearEditorViewStates();
});

/** A 开着,B 关闭后在磁盘上被删(栈里只有读不到的 B)。 */
async function closedThenDeleted(): Promise<void> {
  open(A);
  open(B);
  st().closeTab(B);
  await turn();
}

describe('⇧⌘T 栈里的条目都读不到(什么都没重开)时,不让在途的打开失去激活', () => {
  it('用户打开 X(读盘在途)后按 ⇧⌘T,栈里唯一的条目已被删除 → X 读完仍成为活动 tab', async () => {
    await closedThenDeleted();
    const disk = gatedDisk();
    const opening = openFileByPath(X, disk.deps);
    await vi.waitFor(() => expect(disk.readFile).toHaveBeenCalledTimes(1));
    const reopening = reopenClosedEditor(disk.deps);
    await vi.waitFor(() => expect(disk.readFile).toHaveBeenCalledTimes(2));
    disk.release(1, GONE);
    expect(await reopening).toBe(false);
    disk.release(0, { ok: true, data: 'x' });
    await opening;
    // 现状:X 只在后台插回,活动 tab 仍是 A
    expect(st().activeTabId).toBe(X);
  });

  it('同上,X 以预览方式打开(资源管理器单击)→ X 读完仍被打开', async () => {
    await closedThenDeleted();
    const disk = gatedDisk();
    const opening = openFileByPath(X, disk.deps, { preview: true });
    await vi.waitFor(() => expect(disk.readFile).toHaveBeenCalledTimes(1));
    const reopening = reopenClosedEditor(disk.deps);
    await vi.waitFor(() => expect(disk.readFile).toHaveBeenCalledTimes(2));
    disk.release(1, GONE);
    expect(await reopening).toBe(false);
    disk.release(0, { ok: true, data: 'x' });
    await opening;
    // 现状:预览打开被「更晚的用户选择」超越 → 整个放弃,X 根本没打开
    expect(ids()).toContain(X);
    expect(st().activeTabId).toBe(X);
  });
});
