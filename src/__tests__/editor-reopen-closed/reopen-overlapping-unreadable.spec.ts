// @vitest-environment jsdom
// BDD: editor-reopen-closed / 读盘重叠的两次 ⇧⌘T:什么都没重开的不算用户选择,后按的那次优先(边界审计第 187 轮)
// 边界审计第 187 轮 A 线:两次 ⇧⌘T 的读盘重叠、其中读不到的那次在「另一次还在读盘」时失败 ——
// (1) 两次都什么也没重开,但先失败的那次没撤回代际 → 用户此前点开、读盘在途的文件读完不激活(预览打开则被放弃);
// (2) 后一次什么也没重开并撤回了代际,前一次随后读到的文件却只在后台插回(读盘前算的「不是最新」被沿用)。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTab, groupTabsOf, useEditorStore } from '../../stores/editor.store';
import { reopenClosedEditor } from '../../panels/Editor/reopen-closed-editor';
import { clearRecentlyClosedEditors } from '../../panels/Editor/recently-closed-editors';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';
import { openFileByPath } from '../../panels/Editor/editor-file-actions';

const KEEP = '/w/keep.ts';
const P1 = '/w/p1.ts';
const P2 = '/w/p2.ts';
const P3 = '/w/p3.ts';
const X = '/w/x.ts';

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

describe('两次 ⇧⌘T 读盘重叠且有读不到的条目', () => {
  for (const preview of [false, true]) {
    it(`用户${preview ? '预览' : ''}打开 X(读盘在途)后连按两次 ⇧⌘T,栈里两条都已被删除 → X 读完仍成为活动 tab`, async () => {
      await closedOneByOne([P2, P1]); // 栈顶 P1
      const disk = gatedDisk();
      const opening = openFileByPath(X, disk.deps, preview ? { preview: true } : undefined);
      await disk.reading(X);
      const first = reopenClosedEditor(disk.deps);
      await disk.reading(P1);
      const second = reopenClosedEditor(disk.deps);
      await disk.reading(P2);
      disk.release(P1, GONE); // 先按的那次先失败(此时后按的那次还在读盘)
      expect(await first).toBe(false);
      disk.release(P2, GONE);
      expect(await second).toBe(false);
      disk.release(X, OK);
      await opening;
      expect(ids()).toContain(X);
      expect(st().activeTabId).toBe(X);
    });
  }

  it('连按两次 ⇧⌘T:后一次的条目读不到(什么都没重开),前一次跳过读不到的栈顶后读到的文件 → 被激活', async () => {
    await closedOneByOne([P3, P2, P1]); // 栈顶 P1;P1、P2 已被删除,P3 还在
    const disk = gatedDisk();
    const first = reopenClosedEditor(disk.deps);
    await disk.reading(P1);
    const second = reopenClosedEditor(disk.deps);
    await disk.reading(P2);
    disk.release(P1, GONE);
    await disk.reading(P3); // 前一次接着读 P3
    disk.release(P2, GONE);
    expect(await second).toBe(false);
    disk.release(P3, OK);
    expect(await first).toBe(true);
    expect(ids()).toContain(P3);
    expect(st().activeTabId).toBe(P3);
  });
});
