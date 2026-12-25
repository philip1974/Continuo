// @vitest-environment jsdom
// BDD: editor-reopen-closed / 三次及以上读盘重叠的 ⇧⌘T:最后按下且有结果的那次活动(边界审计第 188 轮)
// 边界审计第 188 轮 A 线:第一次 ⇧⌘T 读完占下代际之后、第二次还在读盘时按下第三次 —— 第三次按键时记下的代际是第一次占下的那个,
// 第二次随后读完(合法地)再占一个;第三次读完时只认「按键时的代际相同」的更早占位 → 被当成「期间另有用户选择」,只在后台插回。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTab, groupTabsOf, useEditorStore } from '../../stores/editor.store';
import { reopenClosedEditor } from '../../panels/Editor/reopen-closed-editor';
import { clearRecentlyClosedEditors } from '../../panels/Editor/recently-closed-editors';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';

const KEEP = '/w/keep.ts';
const P1 = '/w/p1.ts';
const P2 = '/w/p2.ts';
const P3 = '/w/p3.ts';
const P4 = '/w/p4.ts';

const st = () => useEditorStore.getState();
const open = (path: string): void => st().openTab(createTab(path, `disk ${path}`));
const ids = (): string[] => groupTabsOf(st(), 'editor').map((t) => t.id);
const turn = (): Promise<void> => Promise.resolve();

type ReadResult = { ok: true; data: string } | { ok: false; code: string; message: string };
const GONE: ReadResult = { ok: false, code: 'FS_NOT_FOUND', message: 'not found' };
const OK: ReadResult = { ok: true, data: 'disk' };

/** 按路径放行的磁盘:readFile 挂起,release(path, 结果) 放行该路径的读盘。 */
function gatedDisk() {
  const waiting = new Map<string, (r: ReadResult) => void>();
  const readFile = vi.fn((p: string) => new Promise<ReadResult>((resolve) => waiting.set(p, resolve)));
  const reading = (p: string): Promise<void> => vi.waitFor(() => expect(waiting.has(p)).toBe(true));
  const release = (p: string, r: ReadResult): void => {
    waiting.get(p)!(r);
    waiting.delete(p);
  };
  return { deps: { readFile, fs: { readFile, writeFile: vi.fn() } } as never, reading, release };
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

/** KEEP 开着;依次(各自一批)关闭 paths,栈顶是最后一个。 */
async function closedOneByOne(paths: string[]): Promise<void> {
  open(KEEP);
  for (const p of paths) open(p);
  for (const p of paths) {
    st().closeTab(p);
    await turn();
    await turn();
  }
  st().switchTab(KEEP);
}

describe('三次 ⇧⌘T 读盘重叠', () => {
  it('第一次读完之后、第二次还在读盘时按第三次;第二次、第三次依次读完 → 第三次重开的文件活动', async () => {
    await closedOneByOne([P3, P2, P1]); // 栈顶 P1
    const disk = gatedDisk();
    const first = reopenClosedEditor(disk.deps);
    await disk.reading(P1);
    const second = reopenClosedEditor(disk.deps);
    await disk.reading(P2);
    disk.release(P1, OK);
    expect(await first).toBe(true);
    const third = reopenClosedEditor(disk.deps);
    await disk.reading(P3);
    disk.release(P2, OK);
    expect(await second).toBe(true);
    disk.release(P3, OK);
    expect(await third).toBe(true);
    expect(ids()).toEqual(expect.arrayContaining([P1, P2, P3]));
    expect(st().activeTabId).toBe(P3);
  });

  it('同上,但第三次先于第二次读完 → 仍是第三次重开的文件活动', async () => {
    await closedOneByOne([P3, P2, P1]);
    const disk = gatedDisk();
    const first = reopenClosedEditor(disk.deps);
    await disk.reading(P1);
    const second = reopenClosedEditor(disk.deps);
    await disk.reading(P2);
    disk.release(P1, OK);
    expect(await first).toBe(true);
    const third = reopenClosedEditor(disk.deps);
    await disk.reading(P3);
    disk.release(P3, OK);
    expect(await third).toBe(true);
    disk.release(P2, OK);
    expect(await second).toBe(true);
    expect(st().activeTabId).toBe(P3);
  });

  it('第二次的栈顶条目读不到、改读下一条期间按第三次(第一次已读完)→ 第三次重开的文件活动', async () => {
    await closedOneByOne([P4, P3, P2, P1]); // 栈顶 P1;P2 已被删除
    const disk = gatedDisk();
    const first = reopenClosedEditor(disk.deps);
    await disk.reading(P1);
    const second = reopenClosedEditor(disk.deps);
    await disk.reading(P2);
    disk.release(P1, OK);
    expect(await first).toBe(true);
    disk.release(P2, GONE);
    await disk.reading(P3); // 第二次接着读 P3
    const third = reopenClosedEditor(disk.deps);
    await disk.reading(P4);
    disk.release(P3, OK);
    expect(await second).toBe(true);
    disk.release(P4, OK);
    expect(await third).toBe(true);
    expect(st().activeTabId).toBe(P4);
  });

  it('第一次读完之后用户切到别的 tab,更早按下的第二次随后读完 → 只在后台插回', async () => {
    await closedOneByOne([P2, P1]);
    const disk = gatedDisk();
    const first = reopenClosedEditor(disk.deps);
    await disk.reading(P1);
    const second = reopenClosedEditor(disk.deps);
    await disk.reading(P2);
    disk.release(P1, OK);
    expect(await first).toBe(true);
    st().switchTab(KEEP);
    disk.release(P2, OK);
    expect(await second).toBe(true);
    expect(ids()).toContain(P2);
    expect(st().activeTabId).toBe(KEEP);
  });
});
