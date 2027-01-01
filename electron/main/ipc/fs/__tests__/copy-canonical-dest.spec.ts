// BDD: explorer-transfer-integrity / 递归复制用规范落点(不在源内留中间目录);覆盖复制的源须是普通文件(边界审计第 150 轮)
import { readdirSync } from 'node:fs';
import { mkdtemp, mkdir, realpath, rm as realRm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const copyFileCalls: string[] = [];
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const copyFile: typeof actual.copyFile = async (src) => {
    copyFileCalls.push(String(src));
  };
  return { ...actual, copyFile };
});
const { copyEntry } = await import('../move-copy');

let tmp = '';
beforeEach(async () => {
  copyFileCalls.length = 0;
  tmp = await realpath(await mkdtemp(path.join(os.tmpdir(), 'co-cp-')));
  await mkdir(path.join(tmp, 'A', 'sub'), { recursive: true });
  await mkdir(path.join(tmp, 'B'));
  await writeFile(path.join(tmp, 'A', 'f.txt'), 'x');
  await symlink('A', path.join(tmp, 'K'));
});
afterEach(async () => {
  await realRm(tmp, { recursive: true, force: true });
});

describe('文件夹复制:目标路径经源内不存在的段再 `..` 出来', () => {
  it.each(['K/nope/../../B/copy', 'A/nope/../../B/copy'])('复制 A 到 %s → 源 A 内不应多出空目录 nope', async (dest) => {
    await copyEntry(path.join(tmp, 'A'), `${tmp}/${dest}`).catch(() => undefined);
    expect(readdirSync(path.join(tmp, 'A')).sort()).toEqual(['f.txt', 'sub']);
  });
  // `/../..${tmp}` 只在 POSIX 路径上是「越过根再回到 tmp」(Windows 上 tmp 带盘符,拼出来不是合法路径)
  it.skipIf(process.platform === 'win32')('对照:`..` 越过根、目标在源外 → 成功', async () => {
    await copyEntry(path.join(tmp, 'A'), `/../..${tmp}/B/copy`);
    expect(readdirSync(path.join(tmp, 'B', 'copy')).sort()).toEqual(['f.txt', 'sub']);
  });
});

describe.skipIf(process.platform === 'win32')('覆盖复制(另存为图片 tab):源不是普通文件', () => {
  it('源是指向字符设备的链接 → 报错,不把它交给 copyFile', async () => {
    const src = path.join(tmp, 'img.png');
    await symlink('/dev/null', src);
    await expect(copyEntry(src, path.join(tmp, 'out.png'), { overwrite: true })).rejects.toMatchObject({
      code: expect.stringMatching(/^FS_/),
    });
    expect(copyFileCalls).toEqual([]);
  });
  it('对照:源是普通文件 → 交给 copyFile', async () => {
    await copyEntry(path.join(tmp, 'A', 'f.txt'), path.join(tmp, 'out.txt'), { overwrite: true });
    expect(copyFileCalls).toEqual([path.join(tmp, 'A', 'f.txt')]);
  });
});
