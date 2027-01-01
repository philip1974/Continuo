// BDD: 编辑器保存覆盖已有文件 → 原地写(同一 inode),硬链接 / 扩展属性 / 权限位 / 符号链接 / 创建时间保持;
// 只读目录里的可写文件可保存。行为见同目录 README。被测:electron/main/ipc/fs/atomic-write.ts atomicWriteFile。
import { execFileSync } from 'node:child_process';
import { chmod, link, lstat, mkdir, readFile, readdir, readlink, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { atomicWriteFile } from '../../../electron/main/ipc/fs/atomic-write';
import { setupTempDirs } from '../_helpers/tmp-dir';

const tmp = setupTempDirs();
const posix = process.platform !== 'win32';
const darwin = process.platform === 'darwin';
const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

async function fileWith(content: string, name = 'doc.md'): Promise<string> {
  const f = join(await tmp.make('continuo-inplace-'), name);
  await writeFile(f, content);
  return f;
}

describe('编辑器保存已有文件:原地写', () => {
  it('同一 inode,内容更新;变长 / 变短都正确,目录里不留 tmp', async () => {
    const f = await fileWith('0123456789');
    const ino = (await stat(f)).ino;
    await atomicWriteFile(f, 'short');
    expect(await readFile(f, 'utf-8')).toBe('short');
    await atomicWriteFile(f, 'a much longer content than before');
    expect(await readFile(f, 'utf-8')).toBe('a much longer content than before');
    await atomicWriteFile(f, '');
    expect(await readFile(f, 'utf-8')).toBe('');
    await atomicWriteFile(f, new Uint8Array([1, 2, 3]));
    expect([...(await readFile(f))]).toEqual([1, 2, 3]);
    expect((await stat(f)).ino).toBe(ino);
    expect((await readdir(join(f, '..'))).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it.skipIf(!posix)('硬链接不被拆开:另一个名字同样看到新内容', async () => {
    const f = await fileWith('OLD');
    const other = join(f, '..', 'other-name.md');
    await link(f, other);
    await atomicWriteFile(f, 'NEW');
    expect(await readFile(other, 'utf-8')).toBe('NEW');
    expect((await stat(f)).ino).toBe((await stat(other)).ino);
    expect((await stat(f)).nlink).toBe(2);
  });

  // 只写权限(打不开读写)时退回 tmp + rename:硬链接此前被悄悄拆开,另一个名字仍是旧内容
  it.skipIf(!posix || isRoot)('只写权限的硬链接:报 FS_DENIED,不拆开、不写', async () => {
    const f = await fileWith('OLD');
    const other = join(f, '..', 'other-name.md');
    await link(f, other);
    await chmod(f, 0o200);
    try {
      await expect(atomicWriteFile(f, 'NEW')).rejects.toMatchObject({ code: 'FS_DENIED' });
      expect((await stat(f)).ino).toBe((await stat(other)).ino);
    } finally {
      await chmod(f, 0o600);
    }
    expect(await readFile(other, 'utf-8')).toBe('OLD');
  });

  // 用户确认覆盖只读文件时先加属主写位;拒绝保存后此前权限位停留在解锁后的值(0000 → 0200)
  it.skipIf(!posix || isRoot)('确认覆盖的无权限硬链接:拒绝保存后权限位还原', async () => {
    const f = await fileWith('OLD');
    await link(f, join(f, '..', 'other-name.md'));
    await chmod(f, 0o000);
    try {
      await expect(atomicWriteFile(f, 'NEW', { overwriteReadonly: true })).rejects.toMatchObject({ code: 'FS_DENIED' });
      expect((await stat(f)).mode & 0o777).toBe(0o000);
    } finally {
      await chmod(f, 0o600);
    }
    expect(await readFile(f, 'utf-8')).toBe('OLD');
  });

  it.skipIf(!darwin)('扩展属性(Finder 标签 / user.note)保存后仍在', async () => {
    const f = await fileWith('OLD');
    execFileSync('xattr', ['-w', 'user.note', 'keep me', f]);
    execFileSync('xattr', ['-w', 'com.apple.metadata:_kMDItemUserTags', '("Red\n6")', f]);
    await atomicWriteFile(f, 'NEW');
    expect(execFileSync('xattr', ['-p', 'user.note', f], { encoding: 'utf-8' }).trim()).toBe('keep me');
    expect(execFileSync('xattr', ['-p', 'com.apple.metadata:_kMDItemUserTags', f], { encoding: 'utf-8' })).toContain(
      'Red',
    );
  });

  it.skipIf(!darwin)('创建时间不变', async () => {
    const f = await fileWith('OLD');
    const past = new Date('2020-01-02T03:04:05Z');
    await utimes(f, past, past); // macOS:mtime 早于 birthtime 时 birthtime 跟着回拨
    const born = (await stat(f)).birthtimeMs;
    await atomicWriteFile(f, 'NEW');
    expect((await stat(f)).birthtimeMs).toBe(born);
  });

  it.skipIf(!posix)('权限位(0755 脚本)保持', async () => {
    const f = await fileWith('#!/bin/sh\n', 'run.sh');
    await chmod(f, 0o755);
    await atomicWriteFile(f, '#!/bin/sh\necho hi\n');
    expect((await stat(f)).mode & 0o777).toBe(0o755);
  });

  it.skipIf(!posix)('符号链接:写到目标,链接仍是链接,目标 inode 不变', async () => {
    const target = await fileWith('original', 'target.md');
    const linkPath = join(target, '..', 'link.md');
    await symlink(target, linkPath);
    const ino = (await stat(target)).ino;
    await atomicWriteFile(linkPath, 'edited');
    expect((await lstat(linkPath)).isSymbolicLink()).toBe(true);
    expect(await readFile(target, 'utf-8')).toBe('edited');
    expect((await stat(target)).ino).toBe(ino);
  });

  // 第一百二十轮 B 组:断链(目标被删)此前用普通文件替换链接本身,目标不重建。VSCode doWriteFile 以 'w' 打开路径,跟随链接在目标处新建。
  describe.skipIf(!posix)('断链(目标不存在):在目标处新建,链接保持原样', () => {
    it('相对链接 → 按链接所在目录解析,在目标处新建;链接仍指向原相对目标', async () => {
      const dir = await tmp.make('continuo-inplace-');
      await mkdir(join(dir, 'real'));
      await symlink('real/t.ts', join(dir, 'l.ts'));
      await atomicWriteFile(join(dir, 'l.ts'), 'edited');
      expect((await lstat(join(dir, 'l.ts'))).isSymbolicLink()).toBe(true);
      expect(await readlink(join(dir, 'l.ts'))).toBe('real/t.ts');
      expect(await readFile(join(dir, 'real', 't.ts'), 'utf-8')).toBe('edited');
    });

    it('链式断链(a → b → 不存在的目标)→ 沿链在最终目标处新建,两个链接都不变', async () => {
      const dir = await tmp.make('continuo-inplace-');
      await mkdir(join(dir, 'real'));
      await symlink(join(dir, 'real', 't.ts'), join(dir, 'b.ts'));
      await symlink('b.ts', join(dir, 'a.ts'));
      await atomicWriteFile(join(dir, 'a.ts'), 'chained');
      expect(await readlink(join(dir, 'a.ts'))).toBe('b.ts');
      expect(await readlink(join(dir, 'b.ts'))).toBe(join(dir, 'real', 't.ts'));
      expect(await readFile(join(dir, 'real', 't.ts'), 'utf-8')).toBe('chained');
    });

    it('目标所在目录也不存在 → 报 FS_NOT_FOUND,链接不被替换,不建目录', async () => {
      const dir = await tmp.make('continuo-inplace-');
      await symlink('gone/t.ts', join(dir, 'l.ts'));
      await expect(atomicWriteFile(join(dir, 'l.ts'), 'x')).rejects.toMatchObject({ code: 'FS_NOT_FOUND' });
      expect(await readlink(join(dir, 'l.ts'))).toBe('gone/t.ts');
      expect(await readdir(dir)).toEqual(['l.ts']);
    });

    // 第一百二十一轮 A 组:相对目标里的 `..` 按链接所在目录的**真实**位置解析(同系统 / VSCode open(p,'w')),不按字面路径折叠。
    it('链接所在目录经符号链接到达、目标是 ../x → 在真实位置新建,字面位置的同名普通文件字节不变', async () => {
      const root = await tmp.make('continuo-inplace-');
      await mkdir(join(root, 'other', 'deep', 'sub2'), { recursive: true });
      await symlink(join(root, 'other', 'deep', 'sub2'), join(root, 'sub'));
      await symlink('../t.ts', join(root, 'other', 'deep', 'sub2', 'f.ts'));
      await writeFile(join(root, 't.ts'), 'UNRELATED ORIGINAL\n');
      await atomicWriteFile(join(root, 'sub', 'f.ts'), 'edited');
      expect(await readFile(join(root, 't.ts'), 'utf-8')).toBe('UNRELATED ORIGINAL\n');
      expect(await readFile(join(root, 'other', 'deep', 't.ts'), 'utf-8')).toBe('edited');
      expect(await readlink(join(root, 'other', 'deep', 'sub2', 'f.ts'))).toBe('../t.ts');
      expect((await readdir(root)).sort()).toEqual(['other', 'sub', 't.ts']);
    });

    it('目标路径的中间目录不存在(missing/../../out.txt)→ 报 FS_NOT_FOUND,不写', async () => {
      const root = await tmp.make('continuo-inplace-');
      await mkdir(join(root, 'a', 'b'), { recursive: true });
      await symlink('missing/../../out.txt', join(root, 'a', 'b', 'l'));
      await expect(atomicWriteFile(join(root, 'a', 'b', 'l'), 'x')).rejects.toMatchObject({ code: 'FS_NOT_FOUND' });
      expect(await readdir(join(root, 'a'))).toEqual(['b']);
      expect(await readdir(join(root, 'a', 'b'))).toEqual(['l']);
      expect(await readlink(join(root, 'a', 'b', 'l'))).toBe('missing/../../out.txt');
    });

    it('循环链接 → 报错,链接不被替换', async () => {
      const dir = await tmp.make('continuo-inplace-');
      await symlink('b.ts', join(dir, 'a.ts'));
      await symlink('a.ts', join(dir, 'b.ts'));
      await expect(atomicWriteFile(join(dir, 'a.ts'), 'x')).rejects.toBeTruthy();
      expect(await readlink(join(dir, 'a.ts'))).toBe('b.ts');
      expect(await readlink(join(dir, 'b.ts'))).toBe('a.ts');
      expect((await readdir(dir)).sort()).toEqual(['a.ts', 'b.ts']);
    });
  });

  it.skipIf(!posix || isRoot)('只读目录(555)里的可写文件(644)可以保存', async () => {
    const f = await fileWith('OLD');
    const dir = join(f, '..');
    await chmod(dir, 0o555);
    try {
      await atomicWriteFile(f, 'NEW');
      expect(await readFile(f, 'utf-8')).toBe('NEW');
    } finally {
      await chmod(dir, 0o755);
    }
  });

  it('返回写入内容的身份,与磁盘 stat 一致', async () => {
    const f = await fileWith('OLD');
    const r = await atomicWriteFile(f, 'NEW!');
    const st = await stat(f);
    if (process.platform === 'win32') return; // NTFS 关闭写句柄刷新 mtime → 可能 undefined(保守)
    expect(r).toEqual({ mtimeMs: st.mtimeMs, size: 4, ino: st.ino });
  });

  it('新建文件仍可创建(tmp + rename 路径)', async () => {
    const dir = await tmp.make('continuo-inplace-');
    await atomicWriteFile(join(dir, 'fresh.md'), 'hello');
    expect(await readFile(join(dir, 'fresh.md'), 'utf-8')).toBe('hello');
  });
});

// 第 100 轮:解析保存目标时的原始 Node 错误(界面显示英文原文加完整路径)映射成业务 code
describe('解析保存目标失败 → 业务 code,消息不带完整路径', () => {
  // Windows 上父路径是普通文件时系统报 ENOENT(没有 ENOTDIR)
  it.skipIf(process.platform === 'win32')('父路径是普通文件 → FS_NOT_DIRECTORY', async () => {
    const f = await fileWith('x', 'plain');
    const err = (await atomicWriteFile(join(f, 'child.md'), 'y').catch((e: unknown) => e)) as { code?: string; message?: string };
    expect(err.code).toBe('FS_NOT_DIRECTORY');
    expect(err.message).not.toContain(f);
  });

  it.skipIf(!posix)('循环链接 → FS_ 开头的 code', async () => {
    const dir = await tmp.make('continuo-inplace-');
    await symlink(join(dir, 'b'), join(dir, 'a'));
    await symlink(join(dir, 'a'), join(dir, 'b'));
    const err = (await atomicWriteFile(join(dir, 'a'), 'y').catch((e: unknown) => e)) as { code?: string; message?: string };
    expect(err.code).toMatch(/^FS_/);
    expect(err.message).not.toContain(dir);
  });
});
