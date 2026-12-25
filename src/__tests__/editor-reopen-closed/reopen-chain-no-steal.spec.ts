// @vitest-environment jsdom
// BDD: editor-reopen-closed / 连锁重开不抢走用户在读盘期间选的文件(边界审计第 184 轮)
// ⇧⌘T 的栈顶条目读盘在途时用户又打开 / 切到别的文件,而栈顶这条最终打不开(已删除 / 已被用户自己打开)→ 连锁重开的
// 下一条不应抢走激活(同「读盘期间用户又切到别的文件 → 只在后台插回,不抢激活」)。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { beginUserActivation, createTab, groupTabsOf, useEditorStore } from '../../stores/editor.store';
import { reopenClosedEditor } from '../../panels/Editor/reopen-closed-editor';
import { clearRecentlyClosedEditors } from '../../panels/Editor/recently-closed-editors';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';

const A = '/w/a.ts';
const B = '/w/b.ts';
const X = '/w/x.ts';

const st = () => useEditorStore.getState();
const open = (path: string): void => st().openTab(createTab(path, `disk ${path}`));
/** 用户从资源管理器 / 快速打开选了一个文件(openFileByPath:发起时计入用户激活代际,openTab 本身不计)。 */
const userOpen = (path: string): void => {
  beginUserActivation();
  open(path);
};
const ids = (): string[] => groupTabsOf(st(), 'editor').map((t) => t.id);
const turn = (): Promise<void> => Promise.resolve();

type ReadResult = { ok: true; data: string } | { ok: false; code: string; message: string };

/** 逐次放行的磁盘:每次 readFile 挂起,release(i, 结果) 放行第 i 次。 */
function gatedDisk() {
  const waiting: ((r: ReadResult) => void)[] = [];
  const readFile = vi.fn((_p: string) => new Promise<ReadResult>((resolve) => waiting.push(resolve)));
  return { deps: { readFile, fs: { readFile, writeFile: vi.fn() } } as never, readFile, release: (i: number, r: ReadResult) => waiting[i]!(r) };
}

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

describe('⇧⌘T 连锁重开下一条时不抢用户在读盘期间选的文件', () => {
  it('栈顶条目已被删除(读盘慢)、期间用户打开了 X → 下一条只在后台插回,X 仍是活动 tab', async () => {
    open(A);
    open(B);
    st().closeTab(B);
    await turn();
    st().closeTab(A);
    await turn();
    const disk = gatedDisk();
    const reopening = reopenClosedEditor(disk.deps);
    await vi.waitFor(() => expect(disk.readFile).toHaveBeenCalledTimes(1));
    userOpen(X); // 用户在读盘期间打开了 X
    disk.release(0, { ok: false, code: 'FS_ENOENT', message: 'not found' });
    await vi.waitFor(() => expect(disk.readFile).toHaveBeenCalledTimes(2));
    disk.release(1, { ok: true, data: 'disk b' });
    expect(await reopening).toBe(true);
    expect(ids()).toContain(B);
    expect(st().activeTabId).toBe(X);
  });

  it('栈顶条目在读盘期间被用户自己打开 → 下一条只在后台插回,用户打开的那个仍是活动 tab', async () => {
    open(A);
    open(B);
    open(X);
    st().closeTab(B);
    await turn();
    st().closeTab(A);
    await turn();
    const disk = gatedDisk();
    const reopening = reopenClosedEditor(disk.deps);
    await vi.waitFor(() => expect(disk.readFile).toHaveBeenCalledTimes(1));
    userOpen(A); // 用户等不及,自己从资源管理器打开了 A
    disk.release(0, { ok: true, data: 'disk a' });
    await vi.waitFor(() => expect(disk.readFile).toHaveBeenCalledTimes(2));
    disk.release(1, { ok: true, data: 'disk b' });
    await reopening;
    expect(st().tabs.filter((t) => t.id === A)).toHaveLength(1);
    expect(st().activeTabId).toBe(A);
  });
});
