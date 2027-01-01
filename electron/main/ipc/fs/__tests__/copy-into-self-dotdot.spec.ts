// BDD: explorer-transfer-integrity / 文件夹复制到自身内部:目标路径含经符号链接的 `..` 时按系统的解析判定,不按字面折叠(边界审计第 148 轮)
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, mkdir, realpath, rm as realRm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ERROR_CODES } from '../../../../shared/error-codes';

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, rename: vi.fn(actual.rename) };
});
const fsp = await import('node:fs/promises');
const { copyEntry, moveEntry } = await import('../move-copy');

let tmp: string;
beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(os.tmpdir(), 'co-into-self-')));
  await mkdir(path.join(tmp, 'A', 'sub'), { recursive: true });
  await writeFile(path.join(tmp, 'A', 'f.txt'), 'x');
  await symlink(path.join(tmp, 'A', 'sub'), path.join(tmp, 'L'));
});
afterEach(async () => {
  vi.mocked(fsp.rename).mockReset();
  await realRm(tmp, { recursive: true, force: true });
});

describe('目标父目录不存在且路径含经符号链接的 `..`(系统按链接目标解析 `..`,落点在源内)', () => {
  it('copyEntry:L -> A/sub,把 A 复制到 L/../new/A → FS_MOVE_INTO_SELF,A 内不留东西', async () => {
    await expect(copyEntry(path.join(tmp, 'A'), `${tmp}/L/../new/A`)).rejects.toMatchObject({
      code: ERROR_CODES.FS_MOVE_INTO_SELF,
    });
    expect(readdirSync(path.join(tmp, 'A')).sort()).toEqual(['f.txt', 'sub']);
  });

  it('moveEntry 跨盘回退:同样拒绝,源完好、A 内不留东西', async () => {
    vi.mocked(fsp.rename).mockRejectedValue(Object.assign(new Error('EXDEV'), { code: 'EXDEV' }));
    await expect(moveEntry(path.join(tmp, 'A'), `${tmp}/L/../new/A`)).rejects.toMatchObject({
      code: ERROR_CODES.FS_MOVE_INTO_SELF,
    });
    expect(existsSync(path.join(tmp, 'A', 'f.txt'))).toBe(true);
    expect(readdirSync(path.join(tmp, 'A')).sort()).toEqual(['f.txt', 'sub']);
  });
});
