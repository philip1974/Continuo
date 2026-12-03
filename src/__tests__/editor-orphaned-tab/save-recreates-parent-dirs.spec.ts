// 手动保存时文件所在目录已被删除:照 VSCode fileService.writeFile(目标不存在 → mkdirp(dirname))逐级重建父目录再写。
// 范围:只在发送窗口工作区根之下重建(根自身消失不重建);工作区外只对本窗口打开过的文件重建;目标经符号链接到达(含断链)不重建。
// 行为见同目录 README「手动保存」。
import { mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordingReadFileHandler, recordingWriteFileHandler } from '../../../electron/main/ipc/fs.ipc';
import { atomicWriteFile } from '../../../electron/main/ipc/fs/atomic-write';
import { _reset as resetFiles } from '../../../electron/main/services/window-editor-documents.service';
import { _reset as resetRoots, setWorkspaceRoot } from '../../../electron/main/services/window-workspace-roots.service';
import { setupTempDirs } from '../_helpers/tmp-dir';

vi.mock('electron', () => ({
  app: { on: vi.fn() },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  dialog: {},
  shell: {},
}));

const tmp = setupTempDirs();
const WIN = 3;

afterEach(() => {
  resetFiles();
  resetRoots();
});

async function codeOf(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (err) {
    return (err as { code?: string }).code;
  }
  return 'resolved';
}

describe('atomicWriteFile · createParentsWithin', () => {
  it('父目录链不存在 → 逐级创建后写入', async () => {
    const root = await tmp.make('continuo-mkdirp-');
    const f = join(root, 'gone', 'deep', 'g.ts');
    await atomicWriteFile(f, 'saved', { createParentsWithin: root });
    expect(await readFile(f, 'utf8')).toBe('saved');
    expect(await readdir(join(root, 'gone', 'deep'))).toEqual(['g.ts']);
  });

  it('不给 createParentsWithin → 仍报 FS_NOT_FOUND,不建目录', async () => {
    const root = await tmp.make('continuo-mkdirp-');
    expect(await codeOf(atomicWriteFile(join(root, 'gone', 'g.ts'), 'x'))).toBe('FS_NOT_FOUND');
    expect(await readdir(root)).toEqual([]);
  });

  it('需要创建边界目录本身(根已消失)→ FS_NOT_FOUND,不建任何目录', async () => {
    const parent = await tmp.make('continuo-mkdirp-');
    const root = join(parent, 'ws');
    expect(await codeOf(atomicWriteFile(join(root, 'gone', 'g.ts'), 'x', { createParentsWithin: root }))).toBe(
      'FS_NOT_FOUND',
    );
    expect(await readdir(parent)).toEqual([]);
  });

  it('目标在边界之外 → FS_NOT_FOUND,不建目录', async () => {
    const root = await tmp.make('continuo-mkdirp-');
    const other = await tmp.make('continuo-mkdirp-other-');
    expect(await codeOf(atomicWriteFile(join(other, 'gone', 'g.ts'), 'x', { createParentsWithin: root }))).toBe(
      'FS_NOT_FOUND',
    );
    expect(await readdir(other)).toEqual([]);
  });

  it('断链符号链接的目标目录不存在 → 仍报 FS_NOT_FOUND(第 120 轮),不建目录、链接不变', async () => {
    const root = await tmp.make('continuo-mkdirp-');
    await symlink('gone/t.ts', join(root, 'l.ts'));
    expect(await codeOf(atomicWriteFile(join(root, 'l.ts'), 'x', { createParentsWithin: root }))).toBe('FS_NOT_FOUND');
    expect(await readdir(root)).toEqual(['l.ts']);
  });

  it('父路径中的一级是断链符号链接 → 报错,不穿过它在链接目标处建目录', async () => {
    const root = await tmp.make('continuo-mkdirp-');
    const elsewhere = await tmp.make('continuo-mkdirp-else-');
    await symlink(join(elsewhere, 'missing'), join(root, 'gone'));
    expect(await codeOf(atomicWriteFile(join(root, 'gone', 'g.ts'), 'x', { createParentsWithin: root }))).not.toBe(
      'resolved',
    );
    expect(await readdir(elsewhere)).toEqual([]);
  });

  it('同一缺失目录下两个文件并发保存 → 都写入成功', async () => {
    const root = await tmp.make('continuo-mkdirp-');
    await Promise.all([
      atomicWriteFile(join(root, 'gone', 'a.ts'), 'A', { createParentsWithin: root }),
      atomicWriteFile(join(root, 'gone', 'b.ts'), 'B', { createParentsWithin: root }),
    ]);
    expect(await readFile(join(root, 'gone', 'a.ts'), 'utf8')).toBe('A');
    expect(await readFile(join(root, 'gone', 'b.ts'), 'utf8')).toBe('B');
  });
});

describe('fs:write-file(编辑器保存)· 父目录已被删除', () => {
  it('工作区内:打开过的文件所在目录被删 → 重建目录并保存', async () => {
    const ws = await tmp.make('continuo-ws-');
    await mkdir(join(ws, 'gone'));
    const f = join(ws, 'gone', 'g.ts');
    await writeFile(f, 'old');
    setWorkspaceRoot(WIN, ws);
    await recordingReadFileHandler({ path: f }, WIN);
    await rm(join(ws, 'gone'), { recursive: true });
    await recordingWriteFileHandler({ path: f, content: 'edited' }, WIN);
    expect(await readFile(f, 'utf8')).toBe('edited');
  });

  it('工作区根自身已消失 → 不重建,报 FS_NOT_FOUND', async () => {
    const parent = await tmp.make('continuo-ws-parent-');
    const ws = join(parent, 'ws');
    await mkdir(join(ws, 'gone'), { recursive: true });
    const f = join(ws, 'gone', 'g.ts');
    await writeFile(f, 'old');
    setWorkspaceRoot(WIN, ws);
    await recordingReadFileHandler({ path: f }, WIN);
    await rm(ws, { recursive: true });
    expect(await codeOf(recordingWriteFileHandler({ path: f, content: 'edited' }, WIN))).toBe('FS_NOT_FOUND');
    expect(await readdir(parent)).toEqual([]);
  });

  it('工作区外:本窗口打开过的文件 → 重建;未打开过的路径 → 不建目录,报 FS_NOT_FOUND', async () => {
    const ws = await tmp.make('continuo-ws-');
    const out = await tmp.make('continuo-out-');
    setWorkspaceRoot(WIN, ws);
    await mkdir(join(out, 'opened'));
    const opened = join(out, 'opened', 'o.ts');
    await writeFile(opened, 'old');
    await recordingReadFileHandler({ path: opened }, WIN);
    await rm(join(out, 'opened'), { recursive: true });
    await recordingWriteFileHandler({ path: opened, content: 'edited' }, WIN);
    expect(await readFile(opened, 'utf8')).toBe('edited');

    expect(await codeOf(recordingWriteFileHandler({ path: join(out, 'never', 'n.ts'), content: 'x' }, WIN))).toBe(
      'FS_NOT_FOUND',
    );
    expect(await readdir(out)).toEqual(['opened']);
  });

  it('发送方不是窗口 → 不重建', async () => {
    const ws = await tmp.make('continuo-ws-');
    expect(await codeOf(recordingWriteFileHandler({ path: join(ws, 'gone', 'g.ts'), content: 'x' }, null))).toBe(
      'FS_NOT_FOUND',
    );
    expect(await readdir(ws)).toEqual([]);
  });
});
