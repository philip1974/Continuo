// 图片 tab 另存为的主进程一侧:fs:copy 带 overwrite → 按字节复制文件、覆盖已有目标(覆盖已由保存对话框确认);
// 目标是原文件本身(经链接)→ 不动。资源管理器复制不带 overwrite,已存在仍报 FS_EEXIST(见 49-polish-bugfixes/move-copy-no-overwrite)。
// Ported from VSCode mediaPreviewSaveAs.saveMediaFileAs(fileService.copy(resource, target, true))。行为见同目录 README。
import { readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { copyEntry } from '../../../electron/main/ipc/fs/move-copy';
import { setupTempDirs } from '../_helpers/tmp-dir';

const tmpDirs = setupTempDirs();
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2, 3, 255]);

describe('fs:copy overwrite(图片 tab 另存为)', () => {
  it('目标已存在 → 按字节覆盖成原文件内容', async () => {
    const d = await tmpDirs.make('continuo-saveas-img-');
    const src = join(d, 'q.png');
    const dst = join(d, 'other.png');
    await writeFile(src, PNG);
    await writeFile(dst, 'OLD-IMAGE');
    await copyEntry(src, dst, { overwrite: true });
    expect(Buffer.compare(await readFile(dst), PNG)).toBe(0);
    expect(Buffer.compare(await readFile(src), PNG)).toBe(0);
  });

  it('目标不存在 → 新建', async () => {
    const d = await tmpDirs.make('continuo-saveas-img-');
    const src = join(d, 'q.png');
    await writeFile(src, PNG);
    await copyEntry(src, join(d, 'new.png'), { overwrite: true });
    expect(Buffer.compare(await readFile(join(d, 'new.png')), PNG)).toBe(0);
  });

  it('目标经符号链接就是原文件 → 原文件不动', async () => {
    const d = await tmpDirs.make('continuo-saveas-img-');
    const src = join(d, 'q.png');
    await writeFile(src, PNG);
    await symlink(src, join(d, 'alias.png'));
    await copyEntry(src, join(d, 'alias.png'), { overwrite: true });
    expect(Buffer.compare(await readFile(src), PNG)).toBe(0);
  });

  it('原文件不存在 → FS_NOT_FOUND', async () => {
    const d = await tmpDirs.make('continuo-saveas-img-');
    await expect(copyEntry(join(d, 'missing.png'), join(d, 'x.png'), { overwrite: true })).rejects.toMatchObject({
      code: 'FS_NOT_FOUND',
    });
  });
});
