// BDD: explorer-transfer-integrity / 文件夹复制到自身内部、目标父目录尚不存在且经别名(符号链接 / 大小写变体)到达 → 拒绝,不留自嵌套树(边界审计第 147 轮)
import { mkdtemp, mkdir, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ERROR_CODES } from '../../../../shared/error-codes';
import { copyEntry } from '../move-copy';

let tmp: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(os.tmpdir(), 'co-into-self-')));
  await mkdir(path.join(tmp, 'A'));
  await writeFile(path.join(tmp, 'A', 'f.txt'), 'x');
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe('copyEntry:目标在源内部(父目录尚不存在)', () => {
  it('经符号链接:L -> A,把 A 复制到 L/new/A → FS_MOVE_INTO_SELF,A 内不留东西', async () => {
    await symlink(path.join(tmp, 'A'), path.join(tmp, 'L'));
    await expect(copyEntry(path.join(tmp, 'A'), path.join(tmp, 'L', 'new', 'A'))).rejects.toMatchObject({
      code: ERROR_CODES.FS_MOVE_INTO_SELF,
    });
    expect(await readdir(path.join(tmp, 'A'))).toEqual(['f.txt']);
  });

  it.skipIf(process.platform === 'linux')('大小写变体:把 A 复制到 a/new/A → FS_MOVE_INTO_SELF,A 内不留东西', async () => {
    await expect(copyEntry(path.join(tmp, 'A'), path.join(tmp, 'a', 'new', 'A'))).rejects.toMatchObject({
      code: ERROR_CODES.FS_MOVE_INTO_SELF,
    });
    expect(await readdir(path.join(tmp, 'A'))).toEqual(['f.txt']);
  });
});
