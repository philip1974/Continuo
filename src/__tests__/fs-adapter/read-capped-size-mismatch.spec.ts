// 有界读不以 fstat 的大小为准:procfs 之类 st_size 报 0 却有内容的文件、fstat 之后还在追加的文件(正在写的日志),
// 此前只读「size + 1」字节就停,返回被截断的内容且不标 tooLarge —— 编辑器当作完整文本打开,保存即用截断内容覆盖原文件。
// 期望:一直读到 EOF;超过上限 → tooLarge。

import type { FileHandle } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { readBytesCappedFromHandle } from '../../../electron/main/lib/read-fh-capped';

/** fstat 报 reportedSize、实际内容是 content 的普通文件。 */
function fakeHandle(content: Buffer, reportedSize: number): FileHandle {
  return {
    stat: async () => ({ isFile: () => true, nlink: 1n, dev: 1n, ino: 1n, size: BigInt(reportedSize) }),
    read: async (buf: Buffer, offset: number, length: number, position: number) => {
      const n = Math.max(0, Math.min(length, content.length - position));
      content.copy(buf, offset, position, position + n);
      return { bytesRead: n, buffer: buf };
    },
  } as unknown as FileHandle;
}

describe('readBytesCappedFromHandle:实际内容与 fstat 大小不一致', () => {
  it('st_size 报 0 却有内容 → 读出全部内容', async () => {
    const content = Buffer.from('processor\t: 0\nvendor_id\t: GenuineIntel\n'.repeat(50));
    const r = await readBytesCappedFromHandle(fakeHandle(content, 0), '/proc/cpuinfo', 1 << 20);
    expect(r.tooLarge).toBe(false);
    expect(r.bytes?.toString()).toBe(content.toString());
  });

  it('fstat 之后变大 → 读到 EOF,不静默截断', async () => {
    const content = Buffer.from('x'.repeat(5000));
    const r = await readBytesCappedFromHandle(fakeHandle(content, 100), '/a.log', 1 << 20);
    expect(r.tooLarge).toBe(false);
    expect(r.bytes?.length).toBe(5000);
  });

  it('读的过程中超过上限 → tooLarge', async () => {
    const r = await readBytesCappedFromHandle(fakeHandle(Buffer.alloc(3000, 1), 0), '/a', 1000);
    expect(r).toMatchObject({ bytes: null, tooLarge: true });
  });

  it('大小一致时照常(恰好等于上限不算超)', async () => {
    const content = Buffer.alloc(1000, 2);
    const r = await readBytesCappedFromHandle(fakeHandle(content, 1000), '/a', 1000);
    expect(r).toMatchObject({ tooLarge: false, size: 1000 });
    expect(r.bytes?.equals(content)).toBe(true);
  });
});
