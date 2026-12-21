// 文件夹经符号链接复制 / 移动到它自己里面(`L -> A/sub`,把 A 粘贴到 L)→ FS_MOVE_INTO_SELF,不写盘。
// 此前 renderer 只按路径字符串判、fs.cp 防自嵌套也不解析链接:一路复制出 A/sub/A/sub/… 直到路径超长(见同目录 README 第 6 条)。
import { mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copyEntry, moveEntry } from '../../../electron/main/ipc/fs/move-copy';

let ws: string;
beforeEach(async () => {
  ws = await realpath(await mkdtemp(join(tmpdir(), 'continuo-cp-self-')));
  await mkdir(join(ws, 'A', 'sub'), { recursive: true });
  await writeFile(join(ws, 'A', 'f.txt'), 'x');
  await symlink(join(ws, 'A', 'sub'), join(ws, 'L'), 'dir');
});
afterEach(async () => {
  await rm(ws, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')('经符号链接复制 / 移动到自身', () => {
  it('复制 A 到 L/A(L 指向 A/sub)→ FS_MOVE_INTO_SELF,A/sub 里什么都不多', async () => {
    await expect(copyEntry(join(ws, 'A'), join(ws, 'L', 'A'))).rejects.toMatchObject({ code: 'FS_MOVE_INTO_SELF' });
    expect(await readdir(join(ws, 'A', 'sub'))).toEqual([]);
  });

  it('移动同样拒绝;复制到链接指向的别处、复制单个文件 / 链接本身照常', async () => {
    await expect(moveEntry(join(ws, 'A'), join(ws, 'L', 'A'))).rejects.toMatchObject({ code: 'FS_MOVE_INTO_SELF' });
    await mkdir(join(ws, 'B'));
    await symlink(join(ws, 'B'), join(ws, 'LB'), 'dir');
    await copyEntry(join(ws, 'A'), join(ws, 'LB', 'A'));
    expect((await readdir(join(ws, 'B', 'A'))).sort()).toEqual(['f.txt', 'sub']);
    await copyEntry(join(ws, 'A', 'f.txt'), join(ws, 'L', 'f.txt'));
    await copyEntry(join(ws, 'L'), join(ws, 'A', 'sub', 'L2'));
    expect((await readdir(join(ws, 'A', 'sub'))).sort()).toEqual(['L2', 'f.txt']);
  });

  // 判定按两边的真实路径精确比较,不折叠大小写:大小写敏感的卷上 Proj 与 proj 是两个目录(本机卷不分大小写时 proj 即 Proj,
  // 本身就是放进自己里面,跳过)
  it.skipIf(process.platform === 'win32')('大小写敏感的卷:Proj 复制到 proj/x/Proj 照常(只差大小写的另一个目录)', async () => {
    await mkdir(join(ws, 'Proj'));
    await writeFile(join(ws, 'Proj', 'p.txt'), 'p');
    await mkdir(join(ws, 'proj', 'x'), { recursive: true }).catch(() => undefined);
    const caseSensitive = (await readdir(ws)).includes('proj');
    if (!caseSensitive) return;
    await copyEntry(join(ws, 'Proj'), join(ws, 'proj', 'x', 'Proj'));
    expect(await readdir(join(ws, 'proj', 'x', 'Proj'))).toEqual(['p.txt']);
  });
});
