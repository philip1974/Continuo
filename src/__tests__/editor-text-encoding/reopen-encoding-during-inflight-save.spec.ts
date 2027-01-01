// @vitest-environment jsdom
// BDD: editor-text-encoding / 通过编码重新打开先等在途的保存(边界审计第 190 轮)
// 该 tab 的保存(比对读 / 写盘)在途时「通过编码重新打开」:重新打开读到写盘前的旧内容,保存随后把未保存内容写盘,
// 重新打开再把 tab 换回旧内容并标干净 → tab 干净、磁盘却是刚写的内容,无任何提示(还原文件已先等在途保存,这里没等)。
import { beforeEach, describe, expect, it } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { reopenWithEncoding, saveFile } from '../../panels/Editor/editor-file-actions';
import { _resetSavedDiskStatsForTest } from '../../panels/Editor/saved-disk-stat';

const P = '/ws/dir/f.txt';
type Result = { ok: true; data: unknown; encoding?: string } | { ok: false; code: string; message: string };

/** 有状态的磁盘:readFile 在到达时取样、挂起后按到达顺序逐个放行;writeFile 立即落地。 */
function gatedDisk(initial: string) {
  let data = initial;
  const reads: (() => void)[] = [];
  const fs = {
    readFile: (_p: string, opts?: { encoding?: string }) =>
      new Promise<Result>((resolve) => {
        const seen = data;
        reads.push(() => resolve({ ok: true, data: seen, ...(opts?.encoding ? { encoding: opts.encoding } : {}) }));
      }),
    writeFile: async (_p: string, next: string): Promise<Result> => {
      data = next;
      return { ok: true, data: undefined };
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
  useEditorStore.setState({ tabs: [createTab(P, 'O')], activeTabId: P, mode: 'source' });
});

describe('通过编码重新打开 × 在途的保存', () => {
  it.each([
    ['自动保存', { recreateMissing: false, onlyIfDirty: true }],
    ['显式保存', undefined],
  ])('%s的比对读在途时重新打开 → 结束后 tab 不是「干净但与磁盘不同」', async (_kind, opts) => {
    const disk = gatedDisk('O');
    useEditorStore.getState().updateContent(P, 'MINE');
    const saving = saveFile(P, disk.deps, opts);
    await turn();
    const reopening = reopenWithEncoding(P, 'gbk', disk.deps);
    await turn();
    for (let i = 0; i < 6; i++) {
      disk.releaseRead();
      await turn();
    }
    await saving;
    expect((await reopening).ok).toBe(true);
    expect(disk.pendingReads()).toBe(0);
    const t = tab();
    expect(t.dirty || t.content === disk.content(), `tab=${t.content} dirty=${t.dirty} disk=${disk.content()}`).toBe(true);
  });

  it('对照:没有在途保存时重新打开 → tab 换成磁盘内容、不脏、编码为所选,不写盘', async () => {
    const disk = gatedDisk('O');
    useEditorStore.getState().updateContent(P, 'MINE');
    const reopening = reopenWithEncoding(P, 'gbk', disk.deps);
    await turn();
    disk.releaseRead();
    expect((await reopening).ok).toBe(true);
    expect({ content: tab().content, dirty: tab().dirty, encoding: tab().encoding }).toEqual({ content: 'O', dirty: false, encoding: 'gbk' });
    expect(disk.content()).toBe('O');
  });
});
