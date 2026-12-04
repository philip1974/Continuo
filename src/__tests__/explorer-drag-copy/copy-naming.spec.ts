// BDD:复制 / 粘贴遇同名时的副本命名(README 规则 2a)—— 同 VSCode findValidPasteFileTarget + incrementFileName('simple'):
// 已是「x copy.ts」的再复制得「x copy 2.ts」(不叠成「x copy copy.ts」);文件夹不拆扩展名(「pkg.v1 copy」)。
import { describe, expect, it, vi } from 'vitest';
import { incrementFileName } from '../../panels/Explorer/increment-file-name';
import { makeNamePicker } from '../../panels/Explorer/FolderTree';
import { transferEntriesInto } from '../../panels/Explorer/batch-transfer';
import { pinNavigatorPlatform } from '../_helpers/navigator-platform';

pinNavigatorPlatform('MacIntel');

describe('incrementFileName(simple)', () => {
  it.each([
    ['a.txt', false, 'a copy.txt'],
    ['a copy.txt', false, 'a copy 2.txt'],
    ['a copy 5.txt', false, 'a copy 6.txt'],
    ['a copy 0.txt', false, 'a copy.txt'],
    ['README', false, 'README copy'],
    ['.env', false, '.env copy'],
    ['.eslintrc.json', false, '.eslintrc copy.json'],
    ['x.tar.gz', false, 'x.tar copy.gz'],
    ['pkg.v1', true, 'pkg.v1 copy'],
    ['pkg.v1 copy', true, 'pkg.v1 copy 2'],
    ['dir copy 9', true, 'dir copy 10'],
    ['copy', false, 'copy copy'],
  ])('%s(文件夹 %s)→ %s', (name, isFolder, expected) => {
    expect(incrementFileName(name, isFolder)).toBe(expected);
  });
});

describe('makeNamePicker:按 incrementFileName 逐个找不重名的', () => {
  it('同目录已有 x copy.ts,再复制 x copy.ts → x copy 2.ts', () => {
    const pick = makeNamePicker('/d', new Set(['x.ts', 'x copy.ts']));
    expect(pick('x copy.ts', false)).toBe('/d/x copy 2.ts');
  });

  it('文件夹 pkg.v1 → pkg.v1 copy → pkg.v1 copy 2', () => {
    const pick = makeNamePicker('/d', new Set(['pkg.v1']));
    expect(pick('pkg.v1', true)).toBe('/d/pkg.v1 copy');
    expect(pick('pkg.v1', true)).toBe('/d/pkg.v1 copy 2');
  });

  it('文件 pkg.v1 仍按扩展名拆:pkg copy.v1', () => {
    const pick = makeNamePicker('/d', new Set(['pkg.v1']));
    expect(pick('pkg.v1', false)).toBe('/d/pkg copy.v1');
  });
});

describe('transferEntriesInto copy:按源是不是文件夹命名', () => {
  const OK = { ok: true as const, data: undefined };
  function run(srcs: string[], destDir: string, existing: string[], dirs: string[]) {
    const copy = vi.fn(async () => OK);
    const done = transferEntriesInto('copy', srcs, destDir, {
      fs: { move: vi.fn(async () => OK), copy, trash: vi.fn(async () => OK) },
      makeUniqueDestPicker: async (dir) => makeNamePicker(dir, new Set(existing)),
      isDirectory: async (p) => dirs.includes(p),
      refreshDir: vi.fn(),
      refreshReplaced: vi.fn(),
      onMoved: vi.fn(),
      onItemFailed: vi.fn(),
      onException: vi.fn(),
      confirmMoveOverUnsaved: vi.fn(async () => true),
      confirmOverwrite: vi.fn(async () => 'cancel' as const),
    });
    return done.then(() => copy.mock.calls);
  }

  it('复制粘贴文件夹 pkg.v1 到同目录 → pkg.v1 copy', async () => {
    expect(await run(['/ws/pkg.v1'], '/ws', ['pkg.v1'], ['/ws/pkg.v1'])).toEqual([['/ws/pkg.v1', '/ws/pkg.v1 copy']]);
  });

  it('复制粘贴文件 x copy.ts 到同目录 → x copy 2.ts', async () => {
    expect(await run(['/ws/x copy.ts'], '/ws', ['x.ts', 'x copy.ts'], [])).toEqual([
      ['/ws/x copy.ts', '/ws/x copy 2.ts'],
    ]);
  });
});

// 第 278 轮:移动遇同批同名(不能顶掉同批刚移入的)也经 picker 改名,同样按源是不是文件夹命名;无需改名的移动不读源目录。
describe('transferEntriesInto move:同批同名改名按源是不是文件夹', () => {
  const OK = { ok: true as const, data: undefined };
  function run(srcs: string[], destDir: string, existing: string[], dirs: string[]) {
    const move = vi.fn(async () => OK);
    const isDirectory = vi.fn(async (p: string) => dirs.includes(p));
    const done = transferEntriesInto('move', srcs, destDir, {
      fs: { move, copy: vi.fn(async () => OK), trash: vi.fn(async () => OK) },
      makeUniqueDestPicker: async (dir) => makeNamePicker(dir, new Set(existing)),
      isDirectory,
      refreshDir: vi.fn(),
      refreshReplaced: vi.fn(),
      onMoved: vi.fn(),
      onItemFailed: vi.fn(),
      onException: vi.fn(),
      confirmMoveOverUnsaved: vi.fn(async () => true),
      confirmOverwrite: vi.fn(async () => 'cancel' as const),
    });
    return done.then(() => ({ moves: move.mock.calls, probed: isDirectory.mock.calls.map((c) => c[0]) }));
  }

  it('同时移动 /r/a/pkg.v1/ 与 /r/b/pkg.v1/ 到 /r/c → 第二项 pkg.v1 copy(不拆扩展名)', async () => {
    const { moves } = await run(['/r/a/pkg.v1', '/r/b/pkg.v1'], '/r/c', [], ['/r/a/pkg.v1', '/r/b/pkg.v1']);
    expect(moves).toEqual([
      ['/r/a/pkg.v1', '/r/c/pkg.v1'],
      ['/r/b/pkg.v1', '/r/c/pkg.v1 copy'],
    ]);
  });

  it('同批同名的文件仍拆扩展名(pkg copy.v1);不需改名的项不判断是不是文件夹', async () => {
    const { moves, probed } = await run(['/r/a/pkg.v1', '/r/b/pkg.v1', '/r/a/x.ts'], '/r/c', [], []);
    expect(moves).toEqual([
      ['/r/a/pkg.v1', '/r/c/pkg.v1'],
      ['/r/b/pkg.v1', '/r/c/pkg copy.v1'],
      ['/r/a/x.ts', '/r/c/x.ts'],
    ]);
    expect(probed).toEqual(['/r/b/pkg.v1']);
  });
});
