// 编辑器 ⌘S 保存已有文件 = 原地写(同 VSCode):硬链接 / 扩展属性(Finder 标签、user.note)/ 权限位 / 符号链接保存后保持;
// 只读目录(555)里的可写文件可保存;小卷写满时保存失败、原文件完整;APFS 克隆文件(写时复制)磁盘将满时保存失败、原文件逐字节不变。
// BDD: src/__tests__/save-in-place/
import { execFileSync } from 'node:child_process';
import { chmod, link, lstat, mkdir, mkdtemp, readdir, readFile, readlink, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { editorTab, openWorkspaceFile } from './helpers/editor';

const DELETED = /[(（](Deleted|已删除|삭제됨)[)）]/;

test.skip(process.platform !== 'darwin', 'xattr / hdiutil 仅 macOS;其它平台由单测覆盖');

/** dmg 建 / 挂在哪:CONTINUO_E2E_DMG_DIR(本机跑时指定隔离目录),缺省系统临时目录。 */
const DMG_DIR = process.env.CONTINUO_E2E_DMG_DIR ?? tmpdir();

async function appendAndSave(window: Page, marker: string): Promise<void> {
  const editor = window.locator('.cm-content').first();
  await editor.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type(`\n// ${marker}`);
  await window.keyboard.press('ControlOrMeta+s');
}

test('⌘S 保存后硬链接 / 扩展属性 / 权限位 / inode 保持', async ({ window, workspaceRoot }) => {
  const a = path.join(workspaceRoot, 'src/a.ts');
  const other = path.join(workspaceRoot, 'a-hardlink.ts');
  await link(a, other);
  await chmod(a, 0o755);
  execFileSync('xattr', ['-w', 'user.note', 'keep me', a]);
  execFileSync('xattr', ['-w', 'com.apple.metadata:_kMDItemUserTags', '("Red\n6")', a]);
  const ino = (await stat(a)).ino;

  await openWorkspaceFile(window, ['src', 'a.ts']);
  await appendAndSave(window, 'in-place-1');
  await expect.poll(() => readFile(a, 'utf8'), { timeout: 5_000 }).toContain('in-place-1');

  expect(await readFile(other, 'utf8')).toContain('in-place-1');
  expect((await stat(a)).ino).toBe(ino);
  expect((await stat(a)).nlink).toBe(2);
  expect((await stat(a)).mode & 0o777).toBe(0o755);
  expect(execFileSync('xattr', ['-p', 'user.note', a], { encoding: 'utf-8' }).trim()).toBe('keep me');
  expect(execFileSync('xattr', ['-p', 'com.apple.metadata:_kMDItemUserTags', a], { encoding: 'utf-8' })).toContain('Red');
});

test('符号链接:保存写到目标,链接仍是链接', async ({ window, workspaceRoot }) => {
  const target = path.join(workspaceRoot, 'src/b.ts');
  const linkPath = path.join(workspaceRoot, 'b-link.ts');
  await symlink(target, linkPath);
  const ino = (await stat(target)).ino;

  await openWorkspaceFile(window, ['b-link.ts']);
  await appendAndSave(window, 'via-link');
  await expect.poll(() => readFile(target, 'utf8'), { timeout: 5_000 }).toContain('via-link');
  expect((await lstat(linkPath)).isSymbolicLink()).toBe(true);
  expect((await stat(target)).ino).toBe(ino);
});

// 第一百二十轮 B 组:断链(目标被外部删除)⌘S 此前把链接本身换成普通文件、目标不重建;VSCode 跟随链接在目标处新建。
test('经符号链接打开的文件,目标被删后 ⌘S → 在目标处重建,链接仍是链接', async ({ window, workspaceRoot }) => {
  const real = path.join(workspaceRoot, 'real');
  const target = path.join(real, 't.ts');
  const linkPath = path.join(workspaceRoot, 'l.ts');
  await mkdir(real);
  await writeFile(target, 'export const t = 1;\n');
  await symlink('real/t.ts', linkPath);

  await openWorkspaceFile(window, ['l.ts']);
  const editor = window.locator('.cm-content').first();
  await editor.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type('// dangling');
  await unlink(target);
  // 目标被删:tab 保留并显示「(已删除)」(外部同步按链接目标匹配)
  const tab = editorTab(window, /l\.ts/);
  await expect(tab).toContainText(DELETED, { timeout: 10_000 });
  await window.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => readFile(target, 'utf8').catch(() => ''), { timeout: 5_000 }).toContain('// dangling');
  expect((await lstat(linkPath)).isSymbolicLink()).toBe(true);
  expect(await readlink(linkPath)).toBe('real/t.ts');
  expect((await lstat(target)).isFile()).toBe(true);
  await expect(tab).not.toContainText(DELETED);
  await expect(window.getByText(/保存失败|Failed to save|저장 실패/)).toHaveCount(0);
});

// 第一百二十一轮 A 组:断链目标 ../t.ts 此前按字面路径折叠 `..`,链接所在目录经符号链接到达时 ⌘S 静默覆盖工作区里无关的 t.ts。
test('经符号链接目录打开的断链 ../t.ts,⌘S → 在真实位置新建,字面位置的无关文件字节不变', async ({ window, workspaceRoot }) => {
  const deep = path.join(workspaceRoot, 'other', 'deep');
  const target = path.join(deep, 't.ts');
  const unrelated = path.join(workspaceRoot, 't.ts');
  await mkdir(path.join(deep, 'sub2'), { recursive: true });
  await symlink(path.join(deep, 'sub2'), path.join(workspaceRoot, 'sub'));
  await symlink('../t.ts', path.join(deep, 'sub2', 'f.ts'));
  await writeFile(target, 'export const t = 1;\n');
  await writeFile(unrelated, 'UNRELATED ORIGINAL\n');

  await openWorkspaceFile(window, ['sub', 'f.ts']);
  const editor = window.locator('.cm-content').first();
  await editor.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type('// dangling');
  await unlink(target);
  const tab = editorTab(window, /f\.ts/);
  await expect(tab).toContainText(DELETED, { timeout: 10_000 });
  await window.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => readFile(target, 'utf8').catch(() => ''), { timeout: 5_000 }).toContain('// dangling');
  expect(await readFile(unrelated, 'utf8')).toBe('UNRELATED ORIGINAL\n');
  expect(await readlink(path.join(deep, 'sub2', 'f.ts'))).toBe('../t.ts');
  await expect(window.getByText(/保存失败|Failed to save|저장 실패/)).toHaveCount(0);
});

test('只读目录(555)里的可写文件可以保存', async ({ window, workspaceRoot }) => {
  const dir = path.join(workspaceRoot, 'src');
  const a = path.join(dir, 'a.ts');
  await openWorkspaceFile(window, ['src', 'a.ts']);
  await chmod(dir, 0o555);
  try {
    await appendAndSave(window, 'ro-dir');
    await expect.poll(() => readFile(a, 'utf8'), { timeout: 5_000 }).toContain('ro-dir');
  } finally {
    await chmod(dir, 0o755);
  }
});

test.describe('小卷写满', () => {
  // hdiutil create / attach 在负载下要几秒,夹具计入用例超时。
  test.describe.configure({ timeout: 90_000 });
  // 工作区放在 2MB 的 dmg 卷上:见下方 workspaceRoot 覆盖。
  let scratch = '';
  test.use({
    // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
    workspaceRoot: async ({}, use) => {
      scratch = await mkdtemp(path.join(DMG_DIR, 'ui121b-vol-'));
      const dmg = path.join(scratch, 'v.dmg');
      const mnt = path.join(scratch, 'mnt');
      execFileSync('hdiutil', ['create', '-size', '2m', '-fs', 'HFS+', '-volname', 'UIFULL', '-layout', 'NONE', dmg], {
        stdio: 'ignore',
      });
      execFileSync('hdiutil', ['attach', dmg, '-mountpoint', mnt, '-nobrowse'], { stdio: 'ignore' });
      try {
        await writeFile(path.join(mnt, 'big.txt'), `# big\n${'x'.repeat(100_000)}\n`);
        await use(mnt);
      } finally {
        try {
          execFileSync('hdiutil', ['detach', mnt, '-force'], { stdio: 'ignore' });
        } catch {
          /* */
        }
        await rm(scratch, { recursive: true, force: true });
      }
    },
  });

  test('保存超出剩余空间 → 保存失败提示,原文件逐字节不变', async ({ window, workspaceRoot }) => {
    const big = path.join(workspaceRoot, 'big.txt');
    await openWorkspaceFile(window, ['big.txt']);
    // 填满卷:只留约 40KB
    const free = Number(execFileSync('df', ['-k', workspaceRoot], { encoding: 'utf-8' }).trim().split('\n').pop()!.split(/\s+/)[3]);
    await writeFile(path.join(workspaceRoot, 'filler.bin'), Buffer.alloc(Math.max(0, free - 40) * 1024));
    const before = await readFile(big);

    const tabId = await window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId());
    await window.evaluate(
      ({ tabId, content }) => globalThis.__continuoTest!.setEditorContent(tabId as string, content),
      { tabId, content: `# big\n${'y'.repeat(1_500_000)}\n` },
    );
    await window.locator('.cm-content').first().click();
    await window.keyboard.press('ControlOrMeta+s');
    await expect(window.locator('.toast').filter({ hasText: /(磁盘空间不足|Not enough disk space|디스크 공간이 부족)/ })).toBeVisible({ timeout: 10_000 });
    expect((await readFile(big)).equals(before)).toBe(true);
  });
});

test.describe('APFS 克隆文件(写时复制)磁盘将满', () => {
  test.describe.configure({ timeout: 90_000 });
  // 20 MB APFS dmg:约 2 MB 的源码文件 + `cp -c` 克隆(共享块),卷填到只剩约 1.1 MB。覆盖克隆文件要新空间,
  // 修前删一行保存后原文件末尾变 NUL、变长保存后原文件尾部接上新内容。
  let scratch = '';
  const ORIGINAL = Array.from({ length: 60_000 }, (_, i) => `line ${i} some source code here;\n`).join('');
  test.use({
    // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
    workspaceRoot: async ({}, use) => {
      scratch = await mkdtemp(path.join(DMG_DIR, 'ui127a-cow-'));
      const dmg = path.join(scratch, 'v.dmg');
      const mnt = path.join(scratch, 'mnt');
      execFileSync('hdiutil', ['create', '-size', '20m', '-fs', 'APFS', '-volname', 'UICOW', dmg], { stdio: 'ignore' });
      execFileSync('hdiutil', ['attach', dmg, '-mountpoint', mnt, '-nobrowse'], { stdio: 'ignore' });
      try {
        await writeFile(path.join(mnt, 'src.txt'), ORIGINAL);
        execFileSync('cp', ['-c', path.join(mnt, 'src.txt'), path.join(mnt, 'f.txt')]);
        await use(mnt);
      } finally {
        try {
          execFileSync('hdiutil', ['detach', mnt, '-force'], { stdio: 'ignore' });
        } catch {
          /* */
        }
        await rm(scratch, { recursive: true, force: true });
      }
    },
  });

  async function fillLeavingKb(root: string, leaveKb: number): Promise<void> {
    const free = Number(execFileSync('df', ['-k', root], { encoding: 'utf-8' }).trim().split('\n').pop()!.split(/\s+/)[3]);
    try {
      execFileSync('dd', ['if=/dev/zero', `of=${path.join(root, 'filler.bin')}`, 'bs=1k', `count=${Math.max(0, free - leaveKb)}`], {
        stdio: 'ignore',
      });
    } catch {
      /* 写满即停 */
    }
  }

  for (const [name, next] of [
    ['删掉第 6 行', () => { const l = ORIGINAL.split('\n'); l.splice(5, 1); return l.join('\n'); }],
    ['开头改一字、末尾加 20 KB', () => `X${ORIGINAL.slice(1)}${'c'.repeat(20 * 1024)}`],
  ] as const) {
    test(`${name}后 ⌘S → 提示磁盘空间不足,克隆文件逐字节不变`, async ({ window, workspaceRoot }) => {
      const f = path.join(workspaceRoot, 'f.txt');
      await openWorkspaceFile(window, ['f.txt']);
      await fillLeavingKb(workspaceRoot, 1100);
      const before = await readFile(f);
      expect(before.equals(Buffer.from(ORIGINAL))).toBe(true);

      const tabId = await window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId());
      await window.evaluate(
        ({ tabId, content }) => globalThis.__continuoTest!.setEditorContent(tabId as string, content),
        { tabId, content: next() },
      );
      await window.locator('.cm-content').first().click();
      await window.keyboard.press('ControlOrMeta+s');
      await expect(window.locator('.toast').filter({ hasText: /(磁盘空间不足|Not enough disk space|디스크 공간이 부족)/ })).toBeVisible({ timeout: 10_000 });
      const after = await readFile(f);
      expect(after.length).toBe(before.length);
      expect(after.includes(0)).toBe(false);
      expect(after.equals(before)).toBe(true);
    });
  }

  // 回归(第四十八轮 A1):卷剩约 5.4 MB 时旧预检(2 × 内容 + 1 MiB ≈ 5.2 MB)放行、写入必然失败,旧回滚的 fsync 也 ENOSPC →
  // 误报「原文件可能已损坏」并写恢复副本(实际原文件完好),重复保存提示叠成 ×2。
  // 第四十九轮 A1 起预检不过改走 tmp + rename(只要新内容本身的空间):实测这里通常保存成功;空间仍不够则「原文件未改动」。
  // 两种结果都可以,但必须与界面一致,且绝不出现「可能已损坏」、恢复副本或第三种内容。
  for (const [name, next] of [
    ['删掉第 6 行', () => { const l = ORIGINAL.split('\n'); l.splice(5, 1); return l.join('\n'); }],
    ['末尾加一行', () => `${ORIGINAL}one more line;\n`],
    ['同长替换', () => `X${ORIGINAL.slice(1)}`],
  ] as const) {
    test(`卷剩约 5.4 MB:${name}后 ⌘S → 保存成功或「原文件未改动」、不写恢复副本;失败时再按 ⌘S 仍只一条提示`, async ({ window, workspaceRoot, userDataDir }) => {
      const f = path.join(workspaceRoot, 'f.txt');
      await openWorkspaceFile(window, ['f.txt']);
      await fillLeavingKb(workspaceRoot, 5400);
      const before = await readFile(f);
      const content = next();

      const tabId = await window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId());
      await window.evaluate(
        ({ tabId, content }) => globalThis.__continuoTest!.setEditorContent(tabId as string, content),
        { tabId, content },
      );
      await window.locator('.cm-content').first().click();
      await window.keyboard.press('ControlOrMeta+s');
      await expectSavedOrUnchanged(window, f, before, content);
      expect(await readdir(path.join(userDataDir, 'save-recovery')).catch(() => [])).toEqual([]);
      expect(await readdir(path.join(tmpdir(), 'continuo-save-recovery')).catch(() => [])).toEqual([]);
    });
  }
});

const UNCHANGED_NOTICE = /(磁盘上的原文件未改动|The file on disk was not changed|원본 파일은 변경되지 않았습니다)/;
const DAMAGED_NOTICE = /(可能已损坏|may be damaged|손상되었을 수)/;

/**
 * 磁盘将满时的保存:要么成功(盘上 = 新内容,没有失败提示),要么「原文件未改动」(盘上逐字节 = 原内容,一条提示,再按 ⌘S 不叠加);
 * 绝不出现「可能已损坏」或第三种内容。
 */
async function expectSavedOrUnchanged(window: Page, f: string, before: Buffer, content: string): Promise<'saved' | 'unchanged'> {
  const notice = window.locator('.toast__message', { hasText: UNCHANGED_NOTICE });
  const saved = (): Promise<boolean> => readFile(f).then((b) => b.equals(Buffer.from(content)));
  await expect.poll(async () => (await saved()) || (await notice.count()) > 0, { timeout: 10_000 }).toBe(true);
  await window.waitForTimeout(500);
  await expect(window.locator('.toast__message', { hasText: DAMAGED_NOTICE })).toHaveCount(0);
  if (await saved()) {
    await expect(notice).toHaveCount(0);
    return 'saved';
  }
  expect((await readFile(f)).equals(before)).toBe(true);
  await expect(notice).toHaveCount(1);
  await window.keyboard.press('ControlOrMeta+s');
  await window.waitForTimeout(1_000);
  await expect(notice).toHaveCount(1);
  await expect(window.locator('.toast__count')).toHaveCount(0);
  expect((await readFile(f)).equals(before)).toBe(true);
  return 'unchanged';
}

// 第四十九轮 A1:大卷(536 GB 级 APFS)剩 40–256 MB 时保存任何已有文件都被拒绝(预检余量上限 256 MiB),VSCode 能存。
// 500 GB 稀疏 dmg,用 F_PREALLOCATE 占住块(只记账、不写数据,dmg 文件本身不变大;不能再 ftruncate —— 那会真写零)。
test.describe('大卷(500 GB 稀疏 APFS)将满', () => {
  test.describe.configure({ timeout: 120_000 });
  let scratch = '';
  test.use({
    // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
    workspaceRoot: async ({}, use) => {
      scratch = await mkdtemp(path.join(DMG_DIR, 'ui140a-big-'));
      const img = path.join(scratch, 'v.sparseimage');
      const mnt = path.join(scratch, 'mnt');
      execFileSync('hdiutil', ['create', '-type', 'SPARSE', '-size', '500g', '-fs', 'APFS', '-volname', 'UIBIG', img], { stdio: 'ignore' });
      execFileSync('hdiutil', ['attach', img, '-mountpoint', mnt, '-nobrowse'], { stdio: 'ignore' });
      try {
        await writeFile(path.join(mnt, 'note.txt'), 'hello note\nsecond ln\n');
        await writeFile(path.join(mnt, 'src.txt'), Array.from({ length: 60_000 }, (_, i) => `line ${i} some source code here;\n`).join(''));
        execFileSync('cp', ['-c', path.join(mnt, 'src.txt'), path.join(mnt, 'clone.txt')]);
        await use(mnt);
      } finally {
        try {
          execFileSync('hdiutil', ['detach', mnt, '-force'], { stdio: 'ignore' });
        } catch {
          /* */
        }
        await rm(scratch, { recursive: true, force: true });
      }
    },
  });

  /** 预分配占位文件直到 statfs 可用空间约为 leaveKb(先清掉上次的占位)。 */
  function preallocLeavingKb(root: string, leaveKb: number): void {
    const script = [
      'import os, sys, fcntl, struct',
      'd, leave = sys.argv[1], int(sys.argv[2]) * 1024',
      "for n in os.listdir(d):\n    if n.startswith('filler'): os.unlink(os.path.join(d, n))",
      'os.sync()',
      'def avail():\n    s = os.statvfs(d); return s.f_bavail * s.f_frsize',
      'i, cap = 0, 64 << 30',
      'while True:',
      '    need = avail() - leave',
      '    if need <= 64 * 1024: break',
      '    chunk = min(need, cap)',
      "    fd = os.open(os.path.join(d, 'filler%04d' % i), os.O_RDWR | os.O_CREAT, 0o644); i += 1",
      '    try: fcntl.fcntl(fd, 42, struct.pack("=Iiqqq", 4, 3, 0, chunk, 0))',
      '    except OSError: cap = chunk // 2',
      '    os.close(fd)',
      '    if cap < 64 * 1024: break',
    ].join('\n');
    execFileSync('python3', ['-I', '-c', script, root, String(leaveKb)], { stdio: 'ignore' });
  }

  async function editAndSave(window: Page, file: string, content: string): Promise<void> {
    await openWorkspaceFile(window, [file]);
    const tabId = await window.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId());
    await window.evaluate(
      ({ tabId, content }) => globalThis.__continuoTest!.setEditorContent(tabId as string, content),
      { tabId, content },
    );
    await window.locator('.cm-content').first().click();
    await window.keyboard.press('ControlOrMeta+s');
  }

  test('剩约 200 MB:23 字节的普通文件加一行 ⌘S → 保存成功(修前报「磁盘空间不足」)', async ({ window, workspaceRoot }) => {
    const f = path.join(workspaceRoot, 'note.txt');
    execFileSync('xattr', ['-w', 'user.note', 'keep me', f]);
    preallocLeavingKb(workspaceRoot, 200 * 1024);
    await editAndSave(window, 'note.txt', 'hello note\nsecond ln\none more line\n');
    await expect.poll(() => readFile(f, 'utf8'), { timeout: 10_000 }).toBe('hello note\nsecond ln\none more line\n');
    await expect(window.getByText(/(磁盘空间不足|Not enough disk space|디스크 공간이 부족)/)).toHaveCount(0);
    expect(execFileSync('xattr', ['-p', 'user.note', f], { encoding: 'utf-8' }).trim()).toBe('keep me');
  });

  test('剩约 44 MB(原地写预检不过的区间):普通文件 ⌘S → 保存成功或「原文件未改动」,扩展属性 / 权限位保留', async ({ window, workspaceRoot }) => {
    const f = path.join(workspaceRoot, 'note.txt');
    await chmod(f, 0o640);
    execFileSync('xattr', ['-w', 'user.note', 'keep me', f]);
    preallocLeavingKb(workspaceRoot, 44 * 1024);
    const before = await readFile(f);
    await editAndSave(window, 'note.txt', 'hello note\nsecond ln\none more line\n');
    if ((await expectSavedOrUnchanged(window, f, before, 'hello note\nsecond ln\none more line\n')) === 'saved') {
      expect((await stat(f)).mode & 0o777).toBe(0o640);
    }
    expect(execFileSync('xattr', ['-p', 'user.note', f], { encoding: 'utf-8' }).trim()).toBe('keep me');
    expect((await readdir(workspaceRoot)).filter((n) => n.endsWith('.continuo.tmp'))).toEqual([]);
  });

  test('剩约 44 MB:2 MB 克隆文件删一行 ⌘S → 保存成功或「原文件未改动」,绝不损坏', async ({ window, workspaceRoot }) => {
    const f = path.join(workspaceRoot, 'clone.txt');
    preallocLeavingKb(workspaceRoot, 44 * 1024);
    const before = await readFile(f);
    const l = before.toString('utf8').split('\n');
    l.splice(5, 1);
    await editAndSave(window, 'clone.txt', l.join('\n'));
    await expectSavedOrUnchanged(window, f, before, l.join('\n'));
    expect((await readdir(workspaceRoot)).filter((n) => n.endsWith('.continuo.tmp'))).toEqual([]);
  });
});
