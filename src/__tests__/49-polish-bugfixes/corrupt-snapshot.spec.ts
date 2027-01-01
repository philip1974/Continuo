// 损坏留证 helper(electron/main/lib/corrupt-snapshot.ts)的并发与特殊文件(边界审计第 112 轮复审)。
import { execFileSync } from 'node:child_process';
import { closeSync, constants, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { preserveCorruptSnapshot } from '../../../electron/main/lib/corrupt-snapshot';
import { setupTempDirs } from '../_helpers/tmp-dir';

const tmpDirs = setupTempDirs();

describe('preserveCorruptSnapshot', () => {
  it('并发留同一份(与 .corrupt 不同)→ .corrupt.latest 完整落盘,无残留临时文件', async () => {
    const dir = await tmpDirs.make('corrupt-snap-');
    const file = join(dir, 'f.json');
    writeFileSync(`${file}.corrupt`, 'first');
    const raw = 'x'.repeat(1 << 20);
    await Promise.all(Array.from({ length: 8 }, () => preserveCorruptSnapshot(file, raw)));
    expect(readFileSync(`${file}.corrupt.latest`, 'utf-8')).toBe(raw);
    expect(readdirSync(dir).sort()).toEqual(['f.json.corrupt', 'f.json.corrupt.latest']);
  });

  it('首次损坏时并发留同一份 → 只有 .corrupt,不多留一份相同的 .latest;崩溃残留的临时文件下次自愈', async () => {
    const dir = await tmpDirs.make('corrupt-snap-');
    const file = join(dir, 'f.json');
    const raw = 'y'.repeat(1 << 20);
    await Promise.all(Array.from({ length: 4 }, () => preserveCorruptSnapshot(file, raw)));
    expect(readdirSync(dir)).toEqual(['f.json.corrupt']);
    // 上次在写临时文件与改名之间崩溃留下的
    writeFileSync(`${file}.corrupt.latest.tmp`, 'half');
    await preserveCorruptSnapshot(file, 'other');
    expect(readdirSync(dir).sort()).toEqual(['f.json.corrupt', 'f.json.corrupt.latest']);
    expect(readFileSync(`${file}.corrupt.latest`, 'utf-8')).toBe('other');
  });

  it.skipIf(process.platform === 'win32')('已有的快照是 FIFO → 不阻塞,按「不同」处理', async () => {
    const dir = await tmpDirs.make('corrupt-snap-');
    const file = join(dir, 'f.json');
    execFileSync('mkfifo', [`${file}.corrupt`]);
    const done = preserveCorruptSnapshot(file, 'second').then(() => 'done');
    const result = await Promise.race([done, new Promise((r) => setTimeout(() => r('pending'), 1500))]);
    if (result === 'pending') {
      // 解除阻塞,免得挂住测试进程
      closeSync(openSync(`${file}.corrupt`, constants.O_RDWR | constants.O_NONBLOCK));
      await done;
    }
    expect(result).toBe('done');
    expect(readFileSync(`${file}.corrupt.latest`, 'utf-8')).toBe('second');
  });
});
