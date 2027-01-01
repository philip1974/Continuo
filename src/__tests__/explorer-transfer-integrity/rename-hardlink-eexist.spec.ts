// 改名到同 inode 的另一硬链接 → FS_EEXIST(不得误判成「改名到自身」)。
//
// 根因:renameEntry / plugin-fs:rename 只比 ino+dev 判「同一 entry」。a.txt 与 b.txt 是硬链接时
// 同 inode → 绕过 FS_EEXIST;POSIX rename 对同 inode 两链接是 no-op 却返回成功(用户以为改名了)。
// 修:仅当同 inode **且**两名字只差大小写 / Unicode 规范化(大小写不敏感盘上 File.txt→file.txt)
// 才放行,否则 FS_EEXIST。
import { existsSync } from 'node:fs';
import { link, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renameEntry } from '../../../electron/main/ipc/fs/rename';
import { isCaseOrNormalizationOnlyRename } from '../../../electron/main/ipc/fs/path-utils';
import { isRenameOntoSelf } from '../../../electron/main/ipc/fs/path-utils';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'rename-hardlink-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('renameEntry — 硬链接', () => {
  // 大小写敏感的卷上 foo.txt 与 Foo.txt 互为硬链接:同 inode 且只差大小写,但目标名原样在磁盘上 → 另一个名字,FS_EEXIST
  //(此前当成改名到自身:rename no-op 返回成功,两个名字都还在)。本机卷不分大小写时建不出第二个名字,跳过
  it('foo.txt → Foo.txt(大小写敏感的卷上互为硬链接)→ FS_EEXIST;只差大小写的普通改名照常', async () => {
    const foo = path.join(dir, 'foo.txt');
    await writeFile(foo, 'x');
    const caseSensitive = await link(foo, path.join(dir, 'Foo.txt')).then(() => true, () => false);
    if (caseSensitive) {
      await expect(renameEntry(foo, 'Foo.txt')).rejects.toMatchObject({ code: 'FS_EEXIST' });
      expect((await readdir(dir)).sort()).toEqual(['Foo.txt', 'foo.txt']);
      // 以下按 NFC 写去找磁盘上的 NFD 名:只在查找不分规范化形式的卷(APFS)上成立;ext4 等按字节区分,NFC 名根本不存在
      const nfdProbe = path.join(dir, 'probe-e\u0301');
      await writeFile(nfdProbe, '');
      if (!existsSync(path.join(dir, 'probe-\u00e9'))) return;
      // 磁盘上的源名是 NFD、调用方按 NFC 写(APFS 查找不分规范化形式)→ 同样是两个名字
      const nfd = path.join(dir, 'e\u0301crit');
      await writeFile(nfd, 'y');
      await link(nfd, path.join(dir, '\u00c9crit'));
      await expect(renameEntry(path.join(dir, '\u00e9crit'), '\u00c9crit')).rejects.toMatchObject({ code: 'FS_EEXIST' });
      // 两个名字都是 NFD、调用方按 NFC 写(macOS 输入法)→ 同样是两个名字
      const caf = path.join(dir, 'cafe\u0301.txt');
      await writeFile(caf, 'z');
      await link(caf, path.join(dir, 'Cafe\u0301.txt'));
      await expect(renameEntry(path.join(dir, 'caf\u00e9.txt'), 'Caf\u00e9.txt')).rejects.toMatchObject({ code: 'FS_EEXIST' });
    } else {
      expect(await renameEntry(foo, 'Foo.txt')).toBe(path.join(dir, 'Foo.txt'));
      expect(await readdir(dir)).toEqual(['Foo.txt']);
      // 源拼写已过期(磁盘上是 Foo.txt,调用方仍按 foo.txt / 别的写法):目标即磁盘拼写 → 改名到自身,照常成功
      expect(await renameEntry(path.join(dir, 'FOO.txt'), 'Foo.txt')).toBe(path.join(dir, 'Foo.txt'));
      expect(await readdir(dir)).toEqual(['Foo.txt']);
      // 只差规范化(NFD → NFC)的改名:同一个目录项,照常
      const nfd = path.join(dir, 'cafe\u0301');
      await writeFile(nfd, 'n');
      expect(await renameEntry(nfd, 'caf\u00e9')).toBe(path.join(dir, 'caf\u00e9'));
    }
  });

  it('a.txt → b.txt(b.txt 是 a.txt 的硬链接)→ FS_EEXIST,两链接都保留', async () => {
    const a = path.join(dir, 'a.txt');
    await writeFile(a, 'AAA');
    await link(a, path.join(dir, 'b.txt'));

    await expect(renameEntry(a, 'b.txt')).rejects.toMatchObject({ code: 'FS_EEXIST' });
    expect((await readdir(dir)).sort()).toEqual(['a.txt', 'b.txt']);
  });

  it('改回同名(同 inode 且名字相同)→ 仍放行', async () => {
    const a = path.join(dir, 'a.txt');
    await writeFile(a, 'AAA');
    await expect(renameEntry(a, 'a.txt')).resolves.toBe(a);
  });
});

describe('isCaseOrNormalizationOnlyRename', () => {
  it('仅大小写不同 → true', () => {
    expect(isCaseOrNormalizationOnlyRename('/d/File.txt', '/d/file.txt')).toBe(true);
  });
  it('仅 Unicode 规范化不同(NFD é vs NFC é)→ true', () => {
    expect(isCaseOrNormalizationOnlyRename('/d/e\u0301.txt', '/d/\u00e9.txt')).toBe(true);
  });
  it('不同名字 → false', () => {
    expect(isCaseOrNormalizationOnlyRename('/d/a.txt', '/d/b.txt')).toBe(false);
  });
});

describe('isCaseOrNormalizationOnlyRename — 只比 basename', () => {
  // 两个调用方(renameEntry / plugin-fs:rename)都已保证同父目录;父目录表示差异(如 macOS
  // realpath 后的 /private/var vs /var)不应影响判断。
  it('父目录表示不同但 basename 仅大小写不同 → true', async () => {
    const canonical = await realpath(dir);
    expect(isCaseOrNormalizationOnlyRename(path.join(canonical, 'A'), path.join(dir, 'a'))).toBe(
      true,
    );
  });
});

// Explorer 改名与插件 fs.rename 共用的「改名到自身」判定(此前两份手写)。
describe('isRenameOntoSelf', () => {
  const st = (ino: number, dev = 1) => ({ ino, dev });
  it('同 dev+inode 且名字只差大小写 / 规范化 → true', () => {
    expect(isRenameOntoSelf(st(5), st(5), '/d/File.txt', '/d/file.txt')).toBe(true);
  });
  it('同 inode 的不同硬链接(名字不同)/ inode 不同 / dev 不同 / 源 stat 缺失 → false', () => {
    expect(isRenameOntoSelf(st(5), st(5), '/d/a.txt', '/d/b.txt')).toBe(false);
    expect(isRenameOntoSelf(st(5), st(6), '/d/File.txt', '/d/file.txt')).toBe(false);
    expect(isRenameOntoSelf(st(5, 1), st(5, 2), '/d/File.txt', '/d/file.txt')).toBe(false);
    expect(isRenameOntoSelf(null, st(5), '/d/File.txt', '/d/file.txt')).toBe(false);
  });
});

