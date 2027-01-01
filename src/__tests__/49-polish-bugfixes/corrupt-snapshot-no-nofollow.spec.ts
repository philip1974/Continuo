// 损坏留证在没有 O_NOFOLLOW 的平台(Windows)上不跟随符号链接(electron/main/lib/corrupt-snapshot.ts)。
// 此前「已留过同一份」的比较靠 O_NOFOLLOW 不跟随链接;Windows 没有这个常量 → open 跟随 `.corrupt` 链接、读到链接目标,
// 目标内容恰与这次的损坏原文相同时判成「已留过」,真正的损坏原文不留证(CI Windows:plugin-symlink-escape)。
// 这里去掉 O_NOFOLLOW 在本机模拟该平台。
import { readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { setupTempDirs } from '../_helpers/tmp-dir';

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>();
  const constants = { ...real.constants, O_NOFOLLOW: undefined };
  return { ...real, constants, default: { ...real, constants } };
});

const { preserveCorruptSnapshot } = await import('../../../electron/main/lib/corrupt-snapshot');

const tmpDirs = setupTempDirs();

describe('preserveCorruptSnapshot · 平台没有 O_NOFOLLOW', () => {
  it.skipIf(process.platform === 'win32')('已有的 .corrupt 是指向同内容文件的链接 → 不算「已留过」,写 .corrupt.latest', async () => {
    const dir = await tmpDirs.make('corrupt-nofollow-');
    const file = join(dir, 'data.json');
    writeFileSync(join(dir, 'same.txt'), 'ATTACKER-CONTROLLED');
    symlinkSync(join(dir, 'same.txt'), `${file}.corrupt`);
    await preserveCorruptSnapshot(file, 'ATTACKER-CONTROLLED');
    expect(readFileSync(`${file}.corrupt.latest`, 'utf-8')).toBe('ATTACKER-CONTROLLED');
  });

  it('已有的 .corrupt 是同内容的普通文件 → 照常判「已留过」,不多留 .latest', async () => {
    const dir = await tmpDirs.make('corrupt-nofollow-');
    const file = join(dir, 'data.json');
    writeFileSync(`${file}.corrupt`, 'same');
    await preserveCorruptSnapshot(file, 'same');
    expect(() => readFileSync(`${file}.corrupt.latest`)).toThrow();
  });
});
