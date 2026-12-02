// 图片 tab 另存为的主进程一侧:fs:copy 带 overwrite → 按字节复制文件、覆盖已有目标(覆盖已由保存对话框确认);
// 目标是原文件本身(经链接)→ 不动。资源管理器复制不带 overwrite,已存在仍报 FS_EEXIST(见 49-polish-bugfixes/move-copy-no-overwrite)。
// 目标只读(目录可写)→ 先删目标再复制(VSCode 覆盖即先删);目标是符号链接 → 写穿,不删链接(链接目标只读照常报错)。
// Ported from VSCode mediaPreviewSaveAs.saveMediaFileAs(fileService.copy(resource, target, true))。行为见同目录 README。
import { chmod, lstat, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { copyEntry } from '../../../electron/main/ipc/fs/move-copy';
import { setupTempDirs } from '../_helpers/tmp-dir';

// copyFile 包一层 spy(行为照旧):「目标就是原文件 → 不复制」要能与 macOS copyFile 自身对同一文件不动区分开。
// failNext:下一次 copyFile 以该错误码失败(模拟 Windows CopyFileW 对隐藏 / ACL 拒写的目标失败,而 access(W_OK) 只看只读属性)。
const copySpy = vi.hoisted(() => ({ calls: [] as string[][], failNext: null as string | null }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    copyFile: (...args: Parameters<typeof actual.copyFile>) => {
      copySpy.calls.push([String(args[0]), String(args[1])]);
      const code = copySpy.failNext;
      if (code !== null) {
        copySpy.failNext = null;
        return Promise.reject(Object.assign(new Error(code), { code }));
      }
      return actual.copyFile(...args);
    },
  };
});

const tmpDirs = setupTempDirs();
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2, 3, 255]);

beforeEach(() => {
  copySpy.calls.length = 0;
  copySpy.failNext = null;
});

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

  it('目标经符号链接就是原文件 → 不复制(不调用 copyFile),原文件不动', async () => {
    const d = await tmpDirs.make('continuo-saveas-img-');
    const src = join(d, 'q.png');
    await writeFile(src, PNG);
    await symlink(src, join(d, 'alias.png'));
    await copyEntry(src, join(d, 'alias.png'), { overwrite: true });
    expect(copySpy.calls).toEqual([]);
    expect(Buffer.compare(await readFile(src), PNG)).toBe(0);
  });

  // 第 166 轮:此前原地 copyFile 打不开只读目标 → 「拒绝访问」。VSCode fileService.copy(..., overwrite) 目标存在即先删再复制。
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    '目标只读、所在目录可写 → 先删目标再复制,成功',
    async () => {
      const d = await tmpDirs.make('continuo-saveas-img-');
      const src = join(d, 'q.png');
      const dst = join(d, 'ro.png');
      await writeFile(src, PNG);
      await writeFile(dst, 'OLD');
      await chmod(dst, 0o444);
      await copyEntry(src, dst, { overwrite: true });
      expect(Buffer.compare(await readFile(dst), PNG)).toBe(0);
    },
  );

  // 第 167 轮:拒绝访问出在读原文件时(目标可写)也删了目标 → 第二次复制仍失败,目标丢失。
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    '原文件读不了、目标可写 → 报拒绝访问,目标不删、内容不变',
    async () => {
      const d = await tmpDirs.make('continuo-saveas-img-');
      const src = join(d, 'q.png');
      const dst = join(d, 'keep.png');
      await writeFile(src, PNG);
      await writeFile(dst, 'IMPORTANT');
      await chmod(src, 0o000);
      try {
        await expect(copyEntry(src, dst, { overwrite: true })).rejects.toMatchObject({ code: 'FS_DENIED' });
        expect(await readFile(dst, 'utf8')).toBe('IMPORTANT');
      } finally {
        await chmod(src, 0o644);
      }
    },
  );

  // 第 168 轮:删目标前曾用 access(dest, W_OK) 判目标可写;Windows 上它只看只读属性,隐藏属性 / ACL 拒写的已有目标被判可写 → 报拒绝访问。
  it('原文件可读、目标「看起来可写」但复制拒绝访问(Windows 隐藏 / ACL)→ 删掉目标再复制,成功', async () => {
    const d = await tmpDirs.make('continuo-saveas-img-');
    const src = join(d, 'q.png');
    const dst = join(d, 'hidden.png');
    await writeFile(src, PNG);
    await writeFile(dst, 'OLD-IMAGE');
    copySpy.failNext = 'EPERM';
    await copyEntry(src, dst, { overwrite: true });
    expect(Buffer.compare(await readFile(dst), PNG)).toBe(0);
    expect(copySpy.calls).toHaveLength(2);
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    '原文件读不了、目标也只读 → 报拒绝访问,目标不删、内容不变',
    async () => {
      const d = await tmpDirs.make('continuo-saveas-img-');
      const src = join(d, 'q.png');
      const dst = join(d, 'ro.png');
      await writeFile(src, PNG);
      await writeFile(dst, 'IMPORTANT');
      await chmod(src, 0o000);
      await chmod(dst, 0o444);
      try {
        await expect(copyEntry(src, dst, { overwrite: true })).rejects.toMatchObject({ code: 'FS_DENIED' });
        expect(await readFile(dst, 'utf8')).toBe('IMPORTANT');
      } finally {
        await chmod(src, 0o644);
      }
    },
  );

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    '目标是指向只读文件的符号链接 → 写穿口径不删链接,照常报拒绝访问,链接与其目标都不变',
    async () => {
      const d = await tmpDirs.make('continuo-saveas-img-');
      const src = join(d, 'q.png');
      const real = join(d, 'real.png');
      const link = join(d, 'link.png');
      await writeFile(src, PNG);
      await writeFile(real, 'OLD');
      await chmod(real, 0o444);
      await symlink(real, link);
      await expect(copyEntry(src, link, { overwrite: true })).rejects.toMatchObject({ code: 'FS_DENIED' });
      expect((await lstat(link)).isSymbolicLink()).toBe(true);
      expect(await readFile(real, 'utf8')).toBe('OLD');
    },
  );

  it('原文件不存在 → FS_NOT_FOUND', async () => {
    const d = await tmpDirs.make('continuo-saveas-img-');
    await expect(copyEntry(join(d, 'missing.png'), join(d, 'x.png'), { overwrite: true })).rejects.toMatchObject({
      code: 'FS_NOT_FOUND',
    });
  });
});
