// BDD:同一手势里的第二下等第一下的结果(见同目录 README)。
import { describe, expect, it, vi } from 'vitest';
import { createClickOpenSequencer } from '../../panels/Explorer/click-open-sequencer';

describe('createClickOpenSequencer', () => {
  it('双击失败的文件:只尝试打开一次,两下都返回 false', async () => {
    const open = vi.fn(async () => false);
    const click = createClickOpenSequencer(open);
    const first = click('/w/a.bin', false);
    const second = click('/w/a.bin', true);
    expect(await first).toBe(false);
    expect(await second).toBe(false);
    expect(open.mock.calls.map((c) => c.slice(0, 2))).toEqual([['/w/a.bin', true]]);
  });

  it('第一下还在进行:第二下等它,不并发再读', async () => {
    let resolve!: (ok: boolean) => void;
    const open = vi.fn((_p: string, preview: boolean) => (preview ? new Promise<boolean>((r) => (resolve = r)) : Promise.resolve(true)));
    const click = createClickOpenSequencer(open);
    void click('/w/a.ts', false);
    const second = click('/w/a.ts', true);
    expect(open).toHaveBeenCalledTimes(1);
    resolve(true);
    expect(await second).toBe(true);
    expect(open.mock.calls.map((c) => c.slice(0, 2))).toEqual([
      ['/w/a.ts', true],
      ['/w/a.ts', false],
    ]);
  });

  it('双击成功的文件:预览打开后常驻打开', async () => {
    const open = vi.fn(async () => true);
    const click = createClickOpenSequencer(open);
    void click('/w/a.ts', false);
    expect(await click('/w/a.ts', true)).toBe(true);
    expect(open.mock.calls.map((c) => c.slice(0, 2))).toEqual([
      ['/w/a.ts', true],
      ['/w/a.ts', false],
    ]);
  });

  it('新手势照常再试(真正重复的操作照常提示)', async () => {
    const open = vi.fn(async () => false);
    const click = createClickOpenSequencer(open);
    await click('/w/a.bin', false);
    await click('/w/a.bin', true);
    await click('/w/a.bin', false);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('第二下落在另一个文件上 → 常驻打开那个文件', async () => {
    const open = vi.fn(async (p: string) => p !== '/w/a.bin');
    const click = createClickOpenSequencer(open);
    await click('/w/a.bin', false);
    expect(await click('/w/b.ts', true)).toBe(true);
    expect(open.mock.calls.map((c) => c.slice(0, 2))).toEqual([
      ['/w/a.bin', true],
      ['/w/b.ts', false],
    ]);
  });

  it('本手势第一下没经过它(chained = false,如 ⇧ 多选单击)→ 第二下不沿用更早手势的结果,直接常驻打开', async () => {
    const open = vi.fn(async (_p: string, preview: boolean) => !preview);
    const click = createClickOpenSequencer(open);
    expect(await click('/w/a.ts', false)).toBe(false);
    expect(await click('/w/a.ts', true, false)).toBe(true);
    expect(open.mock.calls.map((c) => c.slice(0, 2))).toEqual([
      ['/w/a.ts', true],
      ['/w/a.ts', false],
    ]);
  });

  it('三击(detail 3)沿用同一手势', async () => {
    const open = vi.fn(async () => false);
    const click = createClickOpenSequencer(open);
    void click('/w/a.bin', false);
    void click('/w/a.bin', true);
    await click('/w/a.bin', true);
    expect(open).toHaveBeenCalledTimes(1);
  });
});
