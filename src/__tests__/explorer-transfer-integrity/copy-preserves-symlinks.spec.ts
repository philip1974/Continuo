// 复制 / 跨盘移动文件夹时符号链接原样保留(对齐 VSCode `Promises.copy(..., { preserveSymlinks: true })` + `doCopySymlink`)。
//
// 根因:copyEntry / moveEntry 的 EXDEV 回退调 fs.cp 未传 verbatimSymlinks —— Node 默认把相对链接改写成指向「源」里
// 对应位置的绝对路径:复制 proj 得到的 `proj copy/cfg` 指向 `proj/v2/config`,编辑副本悄悄改掉原件;跨盘移动随后删源,
// 链接全部悬空。修:verbatimSymlinks 原样复制链接文本;绝对目标落在被复制文件夹内的链接改指到副本内对应位置
//(VSCode doCopySymlink 的特例),跨盘移动沿用同一复制(与同盘 rename 一样保留链接,而不是 VSCode 的解引用复制)。
import { chmod, lstat, mkdir, mkdtemp, readFile, readlink, realpath, rm as realRm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, rename: vi.fn(actual.rename), symlink: vi.fn(actual.symlink) };
});

const fsp = await import('node:fs/promises');
const { copyEntry, moveEntry } = await import('../../../electron/main/ipc/fs/move-copy');

// 链接文本:Windows 上 Node 建链接时把 `/` 存成 `\`(readlink 读回 `v2\config`),原样保留即读回同一文本
const CFG_LINK_TEXT = join('v2', 'config');

let ws: string;
let proj: string;
beforeEach(async () => {
  ws = await realpath(await mkdtemp(join(tmpdir(), 'continuo-cp-links-')));
  proj = join(ws, 'proj');
  await mkdir(join(proj, 'v2'), { recursive: true });
  await writeFile(join(proj, 'v2', 'config'), 'ORIGINAL');
  await symlink('v2', join(proj, 'current'));
  await symlink('v2/config', join(proj, 'cfg'));
});
afterEach(async () => {
  vi.mocked(fsp.rename).mockReset();
  await realRm(ws, { recursive: true, force: true });
});

function exdev(): NodeJS.ErrnoException {
  return Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
}

describe('copyEntry — 符号链接原样保留', () => {
  it('复制文件夹:相对链接文本不变,编辑副本不影响原件', async () => {
    const copy = join(ws, 'proj copy');
    await copyEntry(proj, copy);

    expect(await readlink(join(copy, 'current'))).toBe('v2');
    expect(await readlink(join(copy, 'cfg'))).toBe(CFG_LINK_TEXT);
    await writeFile(join(copy, 'cfg'), 'EDITED');
    expect(await readFile(join(copy, 'v2', 'config'), 'utf8')).toBe('EDITED');
    expect(await readFile(join(proj, 'v2', 'config'), 'utf8')).toBe('ORIGINAL');
  });

  it('绝对目标在被复制文件夹内 → 改指到副本内对应位置', async () => {
    await symlink(join(proj, 'v2', 'config'), join(proj, 'abs'));
    await symlink(proj, join(proj, 'self'));
    const copy = join(ws, 'proj copy');
    await copyEntry(proj, copy);

    expect(await readlink(join(copy, 'abs'))).toBe(join(copy, 'v2', 'config'));
    expect(await readlink(join(copy, 'self'))).toBe(copy);
    await writeFile(join(copy, 'abs'), 'EDITED');
    expect(await readFile(join(proj, 'v2', 'config'), 'utf8')).toBe('ORIGINAL');
  });

  // fs.cp 复制完每个目录后把权限恢复成源目录的:此前改指的链接等整棵树复制完才建,只读子目录里建不了 → 整个复制失败、留下半截副本
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('改指的链接在只读子文件夹里 → 照样复制成功', async () => {
    const ro = join(proj, 'ro');
    await mkdir(ro);
    await writeFile(join(ro, 'g.txt'), 'G');
    await symlink(join(ro, 'g.txt'), join(ro, 'link'));
    await chmod(ro, 0o555);
    const copy = join(ws, 'proj copy');
    try {
      await copyEntry(proj, copy);
      expect(await readlink(join(copy, 'ro', 'link'))).toBe(join(copy, 'ro', 'g.txt'));
    } finally {
      await chmod(ro, 0o755);
      await chmod(join(copy, 'ro'), 0o755).catch(() => undefined);
    }
  });

  // Windows 上 symlink 不传类型时按目标此刻是否是目录定:改指的链接当场建,副本里的目标目录可能还没复制出来 → 建成文件链接、
  // 打不开。类型按源链接指向的东西显式传
  it('链接(改指的、相对的、悬空的)显式按源目标传链接类型(目录 → dir,其余 → file)', async () => {
    await symlink(join(proj, 'v2'), join(proj, 'a-dir'));
    await symlink(join(proj, 'v2', 'config'), join(proj, 'a-file'));
    await symlink(join('..', 'v2'), join(proj, 'v2', 'rel-dir'));
    await symlink('missing', join(proj, 'dangling'));
    vi.mocked(fsp.symlink).mockClear();
    await copyEntry(proj, join(ws, 'proj copy'));
    const types = Object.fromEntries(vi.mocked(fsp.symlink).mock.calls.map(([, p, t]) => [String(p).split(/[\\/]/).pop(), t]));
    expect(types).toEqual({ 'a-dir': 'dir', 'a-file': 'file', 'rel-dir': 'dir', current: 'dir', cfg: 'file', dangling: 'file' });
    expect(await readlink(join(ws, 'proj copy', 'v2', 'rel-dir'))).toBe(join('..', 'v2'));
  });

  it('绝对目标在被复制文件夹外 / 悬空链接 → 原样保留', async () => {
    const outside = join(ws, 'shared.txt');
    await writeFile(outside, 'SHARED');
    await symlink(outside, join(proj, 'out'));
    await symlink('missing', join(proj, 'dangling'));
    const copy = join(ws, 'proj copy');
    await copyEntry(proj, copy);

    expect(await readlink(join(copy, 'out'))).toBe(outside);
    expect(await readlink(join(copy, 'dangling'))).toBe('missing');
  });

  // macOS / Windows 文件系统默认不区分大小写(VSCode `isEqualOrParent(..., !isLinux)` 同口径):只差大小写的绝对目标
  // 同样落在被复制文件夹内,须改指到副本,否则编辑副本经链接改到原件。
  const caseInsensitiveFs = process.platform !== 'linux';

  it.skipIf(!caseInsensitiveFs)('链接目标与源路径只差大小写(链接写 PROJ)→ 同样改指到副本', async () => {
    await symlink(join(ws, 'PROJ', 'v2', 'config'), join(proj, 'abs'));
    const copy = join(ws, 'proj copy');
    await copyEntry(proj, copy);

    expect(await readlink(join(copy, 'abs'))).toBe(join(copy, 'v2', 'config'));
    await writeFile(join(copy, 'abs'), 'EDITED');
    expect(await readFile(join(proj, 'v2', 'config'), 'utf8')).toBe('ORIGINAL');
  });

  it.skipIf(!caseInsensitiveFs)('源路径只差大小写(按 PROJ 复制、链接写 proj)→ 同样改指到副本', async () => {
    await symlink(join(proj, 'v2', 'config'), join(proj, 'abs'));
    const copy = join(ws, 'proj copy');
    await copyEntry(join(ws, 'PROJ'), copy);

    expect(await readlink(join(copy, 'abs'))).toBe(join(copy, 'v2', 'config'));
    await writeFile(join(copy, 'abs'), 'EDITED');
    expect(await readFile(join(proj, 'v2', 'config'), 'utf8')).toBe('ORIGINAL');
  });

  // Windows 上 fs.cp 建链接不传类型:目标在新位置不存在时建成文件链接(同上)
  it('单独复制一个指向目录的链接 → 显式按目录链接建', async () => {
    vi.mocked(fsp.symlink).mockClear();
    await copyEntry(join(proj, 'current'), join(ws, 'current copy'));
    expect(vi.mocked(fsp.symlink).mock.calls.map(([t, , type]) => [t, type])).toEqual([['v2', 'dir']]);
  });

  it('单独复制一个链接 → 复制链接本身,目标文本原样', async () => {
    const dest = join(ws, 'cfg-link');
    await copyEntry(join(proj, 'cfg'), dest);
    expect((await lstat(dest)).isSymbolicLink()).toBe(true);
    expect(await readlink(dest)).toBe(CFG_LINK_TEXT);
  });

  it('目标已存在 → FS_EEXIST(防覆盖不因保留链接而失效)', async () => {
    await mkdir(join(ws, 'proj copy'));
    await expect(copyEntry(proj, join(ws, 'proj copy'))).rejects.toMatchObject({ code: 'FS_EEXIST' });
  });
});

describe('moveEntry — 跨盘(EXDEV)回退保留链接', () => {
  it('移动后相对链接仍可用、内容在新位置,源已删除', async () => {
    await symlink(join(proj, 'v2'), join(proj, 'abs'));
    vi.mocked(fsp.rename).mockRejectedValueOnce(exdev());
    const dest = join(ws, 'moved');
    await moveEntry(proj, dest);

    expect(await readlink(join(dest, 'current'))).toBe('v2');
    expect(await readlink(join(dest, 'cfg'))).toBe(CFG_LINK_TEXT);
    expect(await readlink(join(dest, 'abs'))).toBe(join(dest, 'v2'));
    expect(await readFile(join(dest, 'cfg'), 'utf8')).toBe('ORIGINAL');
    expect(await readFile(join(dest, 'abs', 'config'), 'utf8')).toBe('ORIGINAL');
    await expect(lstat(proj)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
