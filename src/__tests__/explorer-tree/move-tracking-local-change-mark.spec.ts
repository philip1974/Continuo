// BDD: explorer-tree / 本地改动标记(move-tracking 的 localChangeMark / changedSince / whenQuiet):经包装 fs 发起的写盘类操作
// (移动 / 复制 / 新建 / 删除 / 写入)开始与结束都使之前取的标记过时,在途期间也算改动过;只读操作不算。没有在途操作时 whenQuiet
// 立即调用,否则在最后一个结束时调用。资源管理器据此丢弃读取期间本应用改动过磁盘的目录列表、改动结束后补读一次。(边界审计第 294 轮)
import { describe, expect, it } from 'vitest';
import type { FsApi } from '../../lib/fs/api';
import { createMoveTracker } from '../../panels/Explorer/move-tracking';

function gate() {
  let release!: () => void;
  const p = new Promise<{ ok: true; data: undefined }>((res) => {
    release = () => res({ ok: true, data: undefined });
  });
  return { p, release };
}

describe('explorer-tree / move-tracking 本地改动标记', () => {
  it('写盘类操作在途与结束都算改动,只读操作不算;whenQuiet 在最后一个结束时调用', async () => {
    const g1 = gate();
    const g2 = gate();
    const queue = [g1, g2];
    const real = {
      copy: () => queue.shift()!.p,
      createDir: () => queue.shift()!.p,
      listDir: async () => ({ ok: true, data: [] }),
    } as unknown as FsApi;
    const t = createMoveTracker(
      () => real,
      () => undefined,
    );
    const m0 = t.localChangeMark();
    await t.fs.listDir('/w');
    expect(t.changedSince(m0)).toBe(false);
    const quiet: string[] = [];
    t.whenQuiet(() => quiet.push('idle'));
    expect(quiet).toEqual(['idle']);

    const m1 = t.localChangeMark();
    const c = t.fs.copy('/a', '/b');
    const d = t.fs.createDir('/w', 'x');
    expect(t.changedSince(m1)).toBe(true);
    t.whenQuiet(() => quiet.push('done'));
    g1.release();
    await c;
    expect(quiet).toEqual(['idle']);
    const m2 = t.localChangeMark();
    expect(t.changedSince(m2)).toBe(true); // 仍有在途
    g2.release();
    await d;
    expect(quiet).toEqual(['idle', 'done']);
    expect(t.changedSince(m2)).toBe(true); // 期间结束过一个
    const m3 = t.localChangeMark();
    expect(t.changedSince(m3)).toBe(false);
  });
});
