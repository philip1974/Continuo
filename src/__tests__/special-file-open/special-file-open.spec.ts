// BDD: special-file-open / FIFO 与 socket 打开都报「不是文件」(FS_NOT_FILE)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readFile } from '../../../electron/main/ipc/fs/read-file';
import { statHandler } from '../../../electron/main/ipc/fs.ipc';
import { toFsStatResult } from '../../../electron/shared/fs-channels';
import { readEditorFile } from '@/panels/Editor/editor-image';

const posix = process.platform !== 'win32';
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'special-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('编辑器打开特殊文件', () => {
  it.skipIf(!posix)('FIFO → FS_NOT_FILE', async () => {
    const fifo = path.join(dir, 'p');
    execFileSync('mkfifo', [fifo]);
    await expect(readFile(fifo)).rejects.toMatchObject({ code: 'FS_NOT_FILE' });
  });

  it.skipIf(!posix)('Unix socket → FS_NOT_FILE(与 FIFO 一致,不是「文件 I/O 错误」)', async () => {
    const sock = path.join(dir, 's');
    const server = net.createServer();
    await new Promise<void>((resolve) => server.listen(sock, resolve));
    try {
      await expect(readFile(sock)).rejects.toMatchObject({ code: 'FS_NOT_FILE' });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  // 位图 tab 读盘只 stat:此前 stat 不分类型,起了位图扩展名的目录 / FIFO 开出「加载失败」的图片 tab(链接跟随也走不到「在资源管理器中显示」)
  it.skipIf(!posix)('起了位图扩展名的目录 / FIFO 按图片打开 → FS_NOT_FILE;普通图片照常', async () => {
    mkdirSync(path.join(dir, 'assets.png'));
    execFileSync('mkfifo', [path.join(dir, 'f.png')]);
    writeFileSync(path.join(dir, 'ok.png'), 'x');
    const fs = {
      readFile: () => Promise.reject(new Error('unused')),
      stat: async (p: string) => toFsStatResult({ ok: true, data: await statHandler({ path: p }) }),
    };
    for (const name of ['assets.png', 'f.png']) {
      expect(await readEditorFile(fs, path.join(dir, name))).toMatchObject({ ok: false, code: 'FS_NOT_FILE' });
    }
    expect(await readEditorFile(fs, path.join(dir, 'ok.png'))).toMatchObject({ ok: true });
  });
});
