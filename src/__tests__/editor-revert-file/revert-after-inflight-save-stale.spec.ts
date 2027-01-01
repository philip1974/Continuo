// @vitest-environment jsdom
// BDD: editor-revert-file / 还原等在途保存之后:按最新的 tab 读盘,等待期间的输入不丢(边界审计第 189 轮)
// 还原先等该 tab 在途的保存结束,但之后仍用等待之前取的 tab 与等待之后才取的「发起时内容」:
// 1) 在途的是「通过编码保存」→ 保存把磁盘与 tab 的编码都换了,还原仍按旧编码读盘 → tab 换成乱码并标干净(或读盘失败);
// 2) 等待期间用户又输入 → 这些输入被当成「发起时的修改」一并丢弃(没有在途保存时,读盘期间的输入会让还原不套用)。
import { beforeEach, describe, expect, it } from 'vitest';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { revertFile, saveFile } from '../../panels/Editor/editor-file-actions';
import { _resetSavedDiskStatsForTest } from '../../panels/Editor/saved-disk-stat';

const P = '/ws/dir/f.txt';
type Result =
  | { ok: true; data: unknown; encoding?: string }
  | { ok: false; code: string; message: string };
type EncodingOpt = { encoding?: string };

/**
 * 有状态、带编码的磁盘:readFile 挂起、按到达顺序逐个放行(内容取到达那一刻的);按与磁盘不同的编码读 → 乱码,不指定编码而磁盘
 * 不是 UTF-8 → 读盘失败(同主进程的自动识别)。writeFile 可挂起。
 */
function gatedDisk(initial: string, initialEncoding = 'utf8') {
  let text = initial;
  let encoding = initialEncoding;
  let holdWrites = false;
  const reads: (() => void)[] = [];
  const writes: (() => void)[] = [];
  const decode = (o?: EncodingOpt): Result => {
    if (o?.encoding !== undefined) {
      return { ok: true, data: o.encoding === encoding ? text : `mojibake(${text})`, encoding: o.encoding };
    }
    return encoding === 'utf8' ? { ok: true, data: text } : { ok: false, code: 'FS_NOT_UTF8', message: 'not utf8' };
  };
  const fs = {
    readFile: (_p: string, o?: EncodingOpt) =>
      new Promise<Result>((resolve) => {
        const seen = decode(o);
        reads.push(() => resolve(seen));
      }),
    writeFile: async (_p: string, next: string, o?: EncodingOpt): Promise<Result> => {
      if (holdWrites) await new Promise<void>((resolve) => writes.push(resolve));
      text = next;
      encoding = o?.encoding ?? 'utf8';
      return { ok: true, data: undefined };
    },
  };
  return {
    deps: { fs } as never,
    content: () => text,
    holdWrites: () => {
      holdWrites = true;
    },
    pendingWrites: () => writes.length,
    releaseRead: () => reads.shift()?.(),
    releaseWrite: () => writes.shift()?.(),
  };
}

const turn = async (): Promise<void> => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};
const tab = () => useEditorStore.getState().tabs[0]!;
const releaseAllReads = async (disk: { releaseRead: () => void }): Promise<void> => {
  for (let i = 0; i < 6; i++) {
    disk.releaseRead();
    await turn();
  }
};

beforeEach(() => {
  _resetSavedDiskStatsForTest();
  useEditorStore.setState({ tabs: [createTab(P, 'O')], activeTabId: P });
});

describe('还原文件 × 在途的保存:等待之后的状态', () => {
  it('「通过编码保存」在途时还原 → 按保存后的编码读盘,tab 不变成乱码', async () => {
    const disk = gatedDisk('O', 'gbk');
    useEditorStore.setState({ tabs: [{ ...createTab(P, 'O'), encoding: 'gbk', encodingPinned: true }], activeTabId: P });
    useEditorStore.getState().updateContent(P, 'MINE');
    const saving = saveFile(P, disk.deps, { encoding: 'utf8' });
    await turn();
    const reverting = revertFile(P, disk.deps);
    await turn();
    await releaseAllReads(disk);
    expect((await saving).ok).toBe(true);
    expect((await reverting).ok).toBe(true);
    expect(disk.content()).toBe('MINE');
    expect(tab().content).toBe('MINE');
  });

  it('UTF-8 的 tab「通过编码保存」成 GBK 在途时还原 → 不报读盘失败', async () => {
    const disk = gatedDisk('O');
    useEditorStore.getState().updateContent(P, 'MINE');
    const saving = saveFile(P, disk.deps, { encoding: 'gbk' });
    await turn();
    const reverting = revertFile(P, disk.deps);
    await turn();
    await releaseAllReads(disk);
    expect((await saving).ok).toBe(true);
    expect(await reverting).toEqual({ ok: true, data: undefined });
    expect(tab().content).toBe('MINE');
  });

  it('等在途的写盘期间又输入 → 这些输入不被还原丢掉', async () => {
    const disk = gatedDisk('O');
    disk.holdWrites();
    useEditorStore.getState().updateContent(P, 'MINE');
    const saving = saveFile(P, disk.deps, { recreateMissing: false, onlyIfDirty: true });
    await turn();
    disk.releaseRead();
    await turn();
    expect(disk.pendingWrites()).toBe(1);
    const reverting = revertFile(P, disk.deps);
    await turn();
    useEditorStore.getState().updateContent(P, 'MINE+typed');
    disk.releaseWrite();
    await turn();
    await releaseAllReads(disk);
    await saving;
    expect((await reverting).ok).toBe(true);
    expect(tab().content).toBe('MINE+typed');
    expect(tab().dirty).toBe(true);
  });

  it('对照:没有在途保存,还原读盘期间输入 → 输入保留、仍脏', async () => {
    const disk = gatedDisk('O');
    useEditorStore.getState().updateContent(P, 'MINE');
    const reverting = revertFile(P, disk.deps);
    await turn();
    useEditorStore.getState().updateContent(P, 'MINE+typed');
    await releaseAllReads(disk);
    expect((await reverting).ok).toBe(true);
    expect(tab().content).toBe('MINE+typed');
    expect(tab().dirty).toBe(true);
  });
});
