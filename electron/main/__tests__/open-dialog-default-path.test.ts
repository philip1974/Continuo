// 打开对话框的默认位置:renderer 按窗口算好的候选(VSCode defaultFilePath / defaultFolderPath)存在且为绝对路径 → 原样;
// 否则主目录(不再记全进程共享的「上次所选位置」)。
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { resolveOpenDialogDefaultPath } from '../lib/open-dialog-default-path';

const HOME = path.join(path.sep, 'home', 'me');
const DIR = path.join(path.sep, 'work', 'proj');

describe('resolveOpenDialogDefaultPath', () => {
  it('存在的绝对路径 → 原样', async () => {
    const exists = vi.fn(async () => true);
    await expect(resolveOpenDialogDefaultPath(DIR, HOME, exists)).resolves.toBe(DIR);
    expect(exists).toHaveBeenCalledWith(DIR);
  });

  it('没给 / 不存在 / 相对路径 → 主目录', async () => {
    await expect(resolveOpenDialogDefaultPath(undefined, HOME, async () => true)).resolves.toBe(HOME);
    await expect(resolveOpenDialogDefaultPath(DIR, HOME, async () => false)).resolves.toBe(HOME);
    const exists = vi.fn(async () => true);
    await expect(resolveOpenDialogDefaultPath('rel/dir', HOME, exists)).resolves.toBe(HOME);
    expect(exists).not.toHaveBeenCalled();
  });

  it('默认按真实文件系统判断存在', async () => {
    await expect(resolveOpenDialogDefaultPath(process.cwd(), HOME)).resolves.toBe(process.cwd());
    await expect(resolveOpenDialogDefaultPath(path.join(process.cwd(), 'no-such-dir-ui710'), HOME)).resolves.toBe(HOME);
  });
});
