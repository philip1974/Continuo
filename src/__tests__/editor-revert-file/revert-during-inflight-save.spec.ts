// @vitest-environment jsdom
// BDD: editor-revert-file / 还原与在途的保存:不留下「干净但与磁盘不同」的 tab(边界审计第 188 轮)
// 自动保存的磁盘比对读在途时执行「还原文件」:两次读都读到旧内容,保存随后把未保存内容写盘,还原再把 tab 换回旧内容并标干净
// → tab 干净、磁盘却是刚写的内容,无任何提示。还原前先等该 tab 进行中的保存结束(同关 tab / 改名前的做法)。
import { beforeEach, describe, expect, it } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { revertFile, saveFile } from '../../panels/Editor/editor-file-actions';
import { _resetSavedDiskStatsForTest } from '../../panels/Editor/saved-disk-stat';

const P = '/ws/dir/f.txt';
type Result = { ok: true; data: unknown } | { ok: false; code: string; message: string };

/** 有状态的磁盘:readFile 挂起、按到达顺序逐个放行;writeFile 立即落地。 */
function gatedDisk(initial: string) {
  let data = initial;
  let mtimeMs = 1000;
  const reads: (() => void)[] = [];
  const stat = () => ({ mtimeMs, size: data.length, ino: 7 });
  const fs = {
    readFile: () => new Promise<Result>((resolve) => {
      const seen = data;
      reads.push(() => resolve({ ok: true, data: seen }));
    }),
    stat: async (): Promise<Result> => ({ ok: true, data: stat() }),
    writeFile: async (_p: string, next: string): Promise<Result> => {
      data = next;
      mtimeMs += 1;
      return { ok: true, data: stat() };
    },
  };
  return { deps: { fs } as never, content: () => data, pendingReads: () => reads.length, releaseRead: () => reads.shift()?.() };
}

const turn = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const tab = () => useEditorStore.getState().tabs[0]!;

beforeEach(() => {
  _resetSavedDiskStatsForTest();
  useEditorStore.setState({ tabs: [createTab(P, 'O')], activeTabId: P });
});

describe('还原文件 × 在途的保存', () => {
  it('自动保存的比对读在途时还原 → 结束后 tab 不是「干净但与磁盘不同」', async () => {
    const disk = gatedDisk('O');
    useEditorStore.getState().updateContent(P, 'MINE');
    const saving = saveFile(P, disk.deps, { recreateMissing: false, onlyIfDirty: true });
    await turn();
    const reverting = revertFile(P, disk.deps);
    await turn();
    for (let i = 0; i < 6; i++) {
      disk.releaseRead();
      await turn();
    }
    await saving;
    expect((await reverting).ok).toBe(true);
    expect(disk.pendingReads()).toBe(0);
    const t = tab();
    expect(t.dirty || t.content === disk.content(), `tab=${t.content} dirty=${t.dirty} disk=${disk.content()}`).toBe(true);
  });

  it('对照:没有在途保存时还原 → tab 换成磁盘内容、不脏,不写盘', async () => {
    const disk = gatedDisk('O');
    useEditorStore.getState().updateContent(P, 'MINE');
    const reverting = revertFile(P, disk.deps);
    await turn();
    disk.releaseRead();
    expect((await reverting).ok).toBe(true);
    expect(tab().content).toBe('O');
    expect(tab().dirty).toBe(false);
    expect(disk.content()).toBe('O');
  });
});
