// 重构守卫:Explorer 批量移动/复制收口到 transferEntriesInto(此前 onDropItems / root-drop / onPaste
// 三处内联副本;P2-BB 部分成功刷新、R7 剪贴板 prune、A134-A136 reject 反馈的行为化契约)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  transferEntriesInto,
  type BatchTransferDeps,
  type OverwriteChoice,
} from '../../panels/Explorer/batch-transfer';
import { isDestInsideSource } from '../../panels/Explorer/path-utils';
import { makeNamePicker } from '../../panels/Explorer/FolderTree';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';

type Result = { ok: true; data: undefined } | { ok: false; code: string; message: string };
const OK: Result = { ok: true, data: undefined };
const fail = (code: string): Result => ({ ok: false, code, message: `${code} msg` });

function makeDeps(over: {
  move?: (src: string, dest: string) => Promise<Result>;
  copy?: (src: string, dest: string) => Promise<Result>;
  trash?: (path: string) => Promise<Result>;
  picker?: BatchTransferDeps['makeUniqueDestPicker'];
  overwrite?: OverwriteChoice;
} = {}) {
  const events: string[] = [];
  const deps = {
    fs: {
      move: vi.fn(over.move ?? (async (src: string, dest: string) => (events.push(`move:${src}->${dest}`), OK))),
      copy: vi.fn(over.copy ?? (async () => OK)),
      trash: vi.fn(over.trash ?? (async (p: string) => (events.push(`trash:${p}`), OK))),
    },
    confirmOverwrite: vi.fn(async (names: readonly string[]) => {
      events.push(`overwrite?${names.join(',')}`);
      return over.overwrite ?? 'cancel';
    }),
    makeUniqueDestPicker: vi.fn(
      over.picker ?? (async (destDir: string) => (name: string) => `${destDir}/${name}`),
    ),
    refreshDir: vi.fn((dir: string) => void events.push(`refresh:${dir}`)),
    refreshReplaced: vi.fn((p: string) => void events.push(`refreshReplaced:${p}`)),
    onMoved: vi.fn((src: string, dest: string) => void events.push(`moved:${src}->${dest}`)),
    onItemFailed: vi.fn((src: string, code: string) => void events.push(`failed:${src}:${code}`)),
    onException: vi.fn(() => void events.push('exception')),
    confirmMoveOverUnsaved: vi.fn(async () => (events.push('unsaved?'), true)),
    onWorkStart: vi.fn(() => void events.push('work')),
  };
  return { deps: deps as unknown as BatchTransferDeps, spies: deps, events };
}

describe('transferEntriesInto — move', () => {
  it('全部成功:逐项 move + onMoved,刷新目标与源父目录', async () => {
    const { deps, spies } = makeDeps();
    await transferEntriesInto('move', ['/a/x.txt', '/b/y.txt'], '/dest', deps);

    expect(spies.makeUniqueDestPicker).toHaveBeenCalledTimes(1);
    expect(spies.fs.move.mock.calls).toEqual([
      ['/a/x.txt', '/dest/x.txt'],
      ['/b/y.txt', '/dest/y.txt'],
    ]);
    expect(spies.onMoved.mock.calls).toEqual([
      ['/a/x.txt', '/dest/x.txt'],
      ['/b/y.txt', '/dest/y.txt'],
    ]);
    expect(spies.refreshDir.mock.calls.map((c) => c[0]).sort()).toEqual(['/a', '/b', '/dest']);
    expect(spies.onItemFailed).not.toHaveBeenCalled();
    expect(spies.onException).not.toHaveBeenCalled();
  });

  it('中途失败:中止其余项,但已成功项仍刷新 + onMoved(P2-BB / R7)', async () => {
    const { deps, spies } = makeDeps({
      move: async (src) => (src === '/b/y.txt' ? fail('EACCES') : OK),
    });
    await transferEntriesInto('move', ['/a/x.txt', '/b/y.txt', '/c/z.txt'], '/dest', deps);

    expect(spies.fs.move).toHaveBeenCalledTimes(2); // 第三项不再尝试
    expect(spies.onItemFailed).toHaveBeenCalledWith('/b/y.txt', 'EACCES', 'EACCES msg');
    // 失败项 /b/y.txt 的源父目录也刷新(可能已部分落盘),但不回报为已移走
    expect(spies.refreshDir.mock.calls.map((c) => c[0]).sort()).toEqual(['/a', '/b', '/dest']);
    expect(spies.onMoved.mock.calls).toEqual([['/a/x.txt', '/dest/x.txt']]);
  });

  it('首项即失败:不 onMoved;仍刷新目标与该项源父目录(失败可能已部分落盘)', async () => {
    const { deps, spies } = makeDeps({ move: async () => fail('EPERM') });
    await transferEntriesInto('move', ['/a/x.txt'], '/dest', deps);
    expect(spies.refreshDir.mock.calls.map((c) => c[0]).sort()).toEqual(['/a', '/dest']);
    expect(spies.onMoved).not.toHaveBeenCalled();
  });

  it('move reject:onException,不抛;已成功项仍刷新 + onMoved(A134/A136)', async () => {
    const { deps, spies } = makeDeps({
      move: async (src) => {
        if (src === '/b/y.txt') throw new Error('ipc down');
        return OK;
      },
    });
    await expect(
      transferEntriesInto('move', ['/a/x.txt', '/b/y.txt'], '/dest', deps),
    ).resolves.toBeUndefined();
    expect(spies.onException).toHaveBeenCalledTimes(1);
    expect(spies.refreshDir.mock.calls.map((c) => c[0]).sort()).toEqual(['/a', '/dest']);
    expect(spies.onMoved.mock.calls).toEqual([['/a/x.txt', '/dest/x.txt']]);
  });

  it('目标名探测 reject:onException,不调 fs', async () => {
    const { deps, spies } = makeDeps({
      picker: async () => {
        throw new Error('listDir failed');
      },
    });
    await transferEntriesInto('move', ['/a/x.txt'], '/dest', deps);
    expect(spies.onException).toHaveBeenCalledTimes(1);
    expect(spies.fs.move).not.toHaveBeenCalled();
    expect(spies.refreshDir).not.toHaveBeenCalled();
  });

  it('已在目标目录的源跳过(拖到原父目录 / 剪切后粘贴回原目录都是 no-op)', async () => {
    const { deps, spies } = makeDeps();
    await transferEntriesInto('move', ['/dest/x.txt', '/a/y.txt'], '/dest', deps);
    expect(spies.fs.move.mock.calls).toEqual([['/a/y.txt', '/dest/y.txt']]);
    expect(spies.onMoved.mock.calls).toEqual([['/a/y.txt', '/dest/y.txt']]);
  });
});

// 粘贴入口此前缺拖动入口已有的两道判定(拖动靠 canDrop + 调用方传 skipSameParent),现收进漏斗本身。
describe('transferEntriesInto — 目标与源的相对位置(粘贴 / 拖动共用)', () => {
  // 模拟 listDir 快照:existing[dir] 中已有的名字 → 加 ` copy`(真实 picker 见 makeNamePicker)。
  const pickerWith = (existing: Record<string, string[]>): BatchTransferDeps['makeUniqueDestPicker'] =>
    async (dir) => (name) =>
      (existing[dir] ?? []).includes(name) ? `${dir}/${name} copy` : `${dir}/${name}`;

  it('剪切 X/a.ts 后粘贴回 X:no-op,不改名成 `a copy.ts`、不提示错误、不刷新', async () => {
    const { deps, spies } = makeDeps({ picker: pickerWith({ '/X': ['a.ts'] }) });
    await transferEntriesInto('move', ['/X/a.ts'], '/X', deps);
    expect(spies.fs.move).not.toHaveBeenCalled();
    expect(spies.onMoved).not.toHaveBeenCalled();
    expect(spies.onItemFailed).not.toHaveBeenCalled();
    expect(spies.onException).not.toHaveBeenCalled();
    expect(spies.refreshDir).not.toHaveBeenCalled();
  });

  it('复制文件夹 A 后粘贴到 A 自身 → 在父目录生成 `A copy`(VSCode 同款)', async () => {
    const { deps, spies } = makeDeps({ picker: pickerWith({ '/r': ['A'] }) });
    await transferEntriesInto('copy', ['/r/A'], '/r/A', deps);
    expect(spies.fs.copy.mock.calls).toEqual([['/r/A', '/r/A copy']]);
    expect(spies.refreshDir.mock.calls.map((c) => c[0])).toContain('/r');
    expect(spies.onItemFailed).not.toHaveBeenCalled();
  });

  it('复制文件夹 A 后粘贴到其子目录 A/B → 明确错误(FS_MOVE_INTO_SELF,VSCode 同款),整批不触发 fs', async () => {
    const { deps, spies } = makeDeps({ picker: pickerWith({ '/r': ['A'] }) });
    await transferEntriesInto('copy', ['/r/A', '/s/y.txt'], '/r/A/B', deps);
    expect(spies.fs.copy).not.toHaveBeenCalled();
    expect(spies.onItemFailed.mock.calls[0]?.slice(0, 2)).toEqual(['/r/A', 'FS_MOVE_INTO_SELF']);
    expect(spies.refreshDir).not.toHaveBeenCalled();
  });

  it('剪切文件夹 A 后粘贴到 A/B → 明确错误(FS_MOVE_INTO_SELF),不触发 fs、不刷新', async () => {
    const { deps, spies } = makeDeps();
    await transferEntriesInto('move', ['/r/A'], '/r/A/B', deps);
    expect(spies.fs.move).not.toHaveBeenCalled();
    expect(spies.onMoved).not.toHaveBeenCalled();
    expect(spies.onItemFailed).toHaveBeenCalledTimes(1);
    expect(spies.onItemFailed.mock.calls[0]?.slice(0, 2)).toEqual(['/r/A', 'FS_MOVE_INTO_SELF']);
    expect(spies.refreshDir).not.toHaveBeenCalled();
  });

  // 切换 root 后剪贴板仍持有旧 root 下的目录,恰等于新 root:其父目录在工作区外 → 不改投,按粘贴到自身报错(不在树外
  // 静默写出副本;VSCode 中 root 元素无 parent 同样失败)。
  it('复制的目录恰是当前工作区根,粘贴到根 → FS_MOVE_INTO_SELF,不写到工作区外', async () => {
    const { deps, spies } = makeDeps({ picker: pickerWith({ '/ws': ['A'] }) });
    await transferEntriesInto('copy', ['/ws/A'], '/ws/A', { ...deps, root: '/ws/A' });
    expect(spies.fs.copy).not.toHaveBeenCalled();
    expect(spies.onItemFailed.mock.calls[0]?.slice(0, 2)).toEqual(['/ws/A', 'FS_MOVE_INTO_SELF']);
  });

  // 第 100 轮:复制 A 后焦点在 A 里的文件上按 ⌘V(目标目录 = A,取自该文件)—— 此前当成「粘贴到 A 自身」改投父目录,生成 `A copy`;
  // VSCode:焦点项在被粘贴项内部 → 「要粘贴的文件是目标文件夹的上级」
  it.each(['copy', 'move'] as const)('%s:目标目录取自源内的文件 → FS_MOVE_INTO_SELF,不改投', async (kind) => {
    const { deps, spies } = makeDeps({ picker: pickerWith({ '/r': ['A'] }) });
    await transferEntriesInto(kind, ['/r/A'], '/r/A', { ...deps, destFromChildFile: true });
    expect(spies.fs.copy).not.toHaveBeenCalled();
    expect(spies.fs.move).not.toHaveBeenCalled();
    expect(spies.onItemFailed.mock.calls[0]?.slice(0, 2)).toEqual(['/r/A', 'FS_MOVE_INTO_SELF']);
  });

  it('剪切文件夹 A 后粘贴到 A 自身 → 目标改投父目录即原处,no-op(VSCode 同款),不报错、不改名', async () => {
    const { deps, spies } = makeDeps();
    await transferEntriesInto('move', ['/r/A'], '/r/A', deps);
    expect(spies.fs.move).not.toHaveBeenCalled();
    expect(spies.onItemFailed).not.toHaveBeenCalled();
    expect(spies.onMoved).not.toHaveBeenCalled();
  });

  it('FS_MOVE_INTO_SELF 有三语本地化文案', () => {
    for (const dict of [en, zh, ko] as Record<string, string>[]) {
      expect(dict['errors.FS_MOVE_INTO_SELF']).toBeTruthy();
    }
  });

  it('拖动 canDrop 与漏斗共用同一判定 helper(isDestInsideSource)', () => {
    const read = (f: string) =>
      readFileSync(join(__dirname, '..', '..', 'panels', 'Explorer', f), 'utf-8');
    expect(read('tree-config.ts')).toMatch(/isDestInsideSource\(srcId, destDir\)/);
    expect(read('batch-transfer.ts')).toMatch(/isDestInsideSource\(src, dir\)/);
    expect(isDestInsideSource('/r/A', '/r/A')).toBe(true);
    expect(isDestInsideSource('/r/A', '/r/A/B')).toBe(true);
    expect(isDestInsideSource('/r/A', '/r/AB')).toBe(false);
    expect(isDestInsideSource('/r/A/B', '/r/A')).toBe(false);
  });
});

// 第一百零六轮 B 组:移动遇同名此前由 picker 悄悄改名成 `a copy.ts`(移动确认框写「将 a.ts 移到 src」却得到 `a copy.ts`)。
// VSCode doHandleExplorerDropOnMove:FILE_MOVE_CONFLICT → getMultipleFilesOverwriteConfirm → 替换(overwrite)/ 取消。
describe('transferEntriesInto — move 遇同名:问是否替换,不改名(规则 1a)', () => {
  // listDir 快照 + 同批预留(同真实 makeNamePicker):已占用 → ` copy`、` copy 2`…
  const reservingPicker = (existing: Record<string, string[]>): BatchTransferDeps['makeUniqueDestPicker'] =>
    async (dir) => {
      const taken = new Set(existing[dir] ?? []);
      return (name) => {
        for (let i = 0; ; i += 1) {
          const c = i === 0 ? name : i === 1 ? `${name} copy` : `${name} copy ${i}`;
          if (!taken.has(c)) {
            taken.add(c);
            return `${dir}/${c}`;
          }
        }
      };
    };

  // 目标文件夹是指向源所在目录的符号链接:同名项即源自身。此前问替换、把源自身移进废纸篓,随后移动报不存在
  it('目标文件夹就是源所在目录(符号链接):跳过该项,不问替换、不进废纸篓;同批其它项照常', async () => {
    const { deps, spies, events } = makeDeps({ picker: reservingPicker({ '/r/current': ['app.js'] }), overwrite: 'replace' });
    // 源文件也在盘上(移动前先探测同批全部源)
    const inoOf: Record<string, number> = {
      '/r/releases/v2': 7,
      '/r/current': 7,
      '/r/other': 9,
      '/r/releases/v2/app.js': 10,
      '/r/other/app.js': 11,
      '/r/other/b.js': 12,
    };
    (spies.fs as Record<string, unknown>).stat = vi.fn(async (p: string) =>
      p in inoOf ? { ok: true, data: { ino: inoOf[p], dev: 1, mtimeMs: 0, size: 0 } } : fail('FS_NOT_FOUND'),
    );
    await transferEntriesInto('move', ['/r/releases/v2/app.js', '/r/other/b.js'], '/r/current', deps);
    expect(spies.confirmOverwrite).not.toHaveBeenCalled();
    expect(spies.fs.trash).not.toHaveBeenCalled();
    expect(events.filter((e) => e.startsWith('move:'))).toEqual(['move:/r/other/b.js->/r/current/b.js']);
  });

  // 同批另有同名源:跳过的源仍占着这个名字 → 同直接拖到真实目录(同名项是同批源,不提供替换,交给 fs 报已存在),不把它换进废纸篓
  it.each([
    [['/r/releases/v2/app.js', '/r/other/app.js']],
    [['/r/other/app.js', '/r/releases/v2/app.js']],
  ])('目标是源所在目录的符号链接、同批另有同名源(%j):不问替换、不把跳过的源移进废纸篓', async (srcs) => {
    const { deps, spies, events } = makeDeps({ picker: reservingPicker({ '/r/current': ['app.js'] }), overwrite: 'replace' });
    // 源文件也在盘上(移动前先探测同批全部源)
    const inoOf: Record<string, number> = {
      '/r/releases/v2': 7,
      '/r/current': 7,
      '/r/other': 9,
      '/r/releases/v2/app.js': 10,
      '/r/other/app.js': 11,
      '/r/other/b.js': 12,
    };
    (spies.fs as Record<string, unknown>).stat = vi.fn(async (p: string) =>
      p in inoOf ? { ok: true, data: { ino: inoOf[p], dev: 1, mtimeMs: 0, size: 0 } } : fail('FS_NOT_FOUND'),
    );
    await transferEntriesInto('move', srcs, '/r/current', deps);
    expect(spies.confirmOverwrite).not.toHaveBeenCalled();
    expect(spies.fs.trash).not.toHaveBeenCalled();
    expect(events.filter((e) => e.startsWith('move:'))).toEqual(['move:/r/other/app.js->/r/current/app.js']);
  });

  // 第 89 轮:探测原名是否被占时 picker 把算出的 `x copy.ts` 预留了,同批里真叫 `x copy.ts` 的源被判成已占用
  it('同批里另一项恰好叫前一项的 ` copy` 名、目标目录里并没有它 → 只问真正同名的那一项', async () => {
    const picker: BatchTransferDeps['makeUniqueDestPicker'] = async (dir) =>
      makeNamePicker(dir, new Set(dir === '/r/b' ? ['x.ts'] : []));
    const { deps, spies, events } = makeDeps({ picker, overwrite: 'replace' });
    await transferEntriesInto('move', ['/r/a/x.ts', '/r/a/x copy.ts'], '/r/b', deps);
    expect(spies.confirmOverwrite.mock.calls).toEqual([[['x.ts'], false]]);
    expect(events.filter((e) => e.startsWith('trash:'))).toEqual(['trash:/r/b/x.ts']);
    expect(events.filter((e) => e.startsWith('move:'))).toEqual([
      'move:/r/a/x.ts->/r/b/x.ts',
      'move:/r/a/x copy.ts->/r/b/x copy.ts',
    ]);
  });

  // 第 90 轮:同批同名的第二个 x.ts 改名落在 `x copy.ts`,后面真叫 `x copy.ts` 的源此前把它当成已有项「替换」进废纸篓
  it.each([[['x.ts']], [[]]])('占着原名的是同批前面一项改名后的落点 → 不顶掉它、不为它提问,换个名字(目标目录已有 %j)', async (existing) => {
    const picker: BatchTransferDeps['makeUniqueDestPicker'] = async (dir) => makeNamePicker(dir, new Set(dir === '/d' ? existing : []));
    const { deps, spies, events } = makeDeps({ picker, overwrite: 'replace' });
    await transferEntriesInto('move', ['/a/x.ts', '/b/x.ts', '/a/x copy.ts'], '/d', deps);
    expect(spies.confirmOverwrite.mock.calls).toEqual(existing.length > 0 ? [[['x.ts'], false]] : []);
    expect(events.filter((e) => e.startsWith('trash:'))).toEqual(existing.length > 0 ? ['trash:/d/x.ts'] : []);
    expect(events.filter((e) => e.startsWith('move:'))).toEqual([
      'move:/a/x.ts->/d/x.ts',
      'move:/b/x.ts->/d/x copy.ts',
      'move:/a/x copy.ts->/d/x copy 2.ts',
    ]);
  });

  it('同上,文件夹:改名不拆扩展名(pkg.v1 copy → pkg.v1 copy 2,不是 pkg copy.v1 copy)', async () => {
    const picker: BatchTransferDeps['makeUniqueDestPicker'] = async (dir) => makeNamePicker(dir, new Set());
    const { deps, events } = makeDeps({ picker });
    await transferEntriesInto('move', ['/p/pkg.v1', '/q/pkg.v1', '/s/pkg.v1 copy'], '/d', { ...deps, isDirectory: async () => true });
    expect(events.filter((e) => e.startsWith('move:'))).toEqual([
      'move:/p/pkg.v1->/d/pkg.v1',
      'move:/q/pkg.v1->/d/pkg.v1 copy',
      'move:/s/pkg.v1 copy->/d/pkg.v1 copy 2',
    ]);
  });

  it('与目标目录已有项同名 → 问一次(不提供跳过);替换 → 先把目标移到废纸篓再按原名移动,不改名', async () => {
    const { deps, spies, events } = makeDeps({ picker: reservingPicker({ '/src': ['a.ts'] }), overwrite: 'replace' });
    await transferEntriesInto('move', ['/a.ts', '/b.ts'], '/src', deps);
    expect(spies.confirmOverwrite.mock.calls).toEqual([[['a.ts'], false]]);
    expect(events.filter((e) => !e.startsWith('refresh') && !e.startsWith('moved'))).toEqual([
      'overwrite?a.ts',
      'unsaved?',
      // 第 192 轮:写盘阶段(进度条)从两道确认之后算起
      'work',
      'trash:/src/a.ts',
      'move:/a.ts->/src/a.ts',
      'move:/b.ts->/src/b.ts',
    ]);
    expect(spies.onMoved.mock.calls).toEqual([
      ['/a.ts', '/src/a.ts'],
      ['/b.ts', '/src/b.ts'],
    ]);
  });

  // 第 144 轮:替换同名文件夹后目标目录的列表不变(仍是 lib),只刷新目标目录看不出内容换了;watcher 对被替换目录自身的事件
  // 可能被合并成「仅内容变化」而丢掉(Linux 的 inotify 还跟着旧 inode 进了废纸篓)→ 树一直显示原子项。由操作本身负责刷新。
  // 第 145 轮:在移入之前交出被替换的路径(移入成功后 onMoved 把移入项的展开状态带过来,不能再被作废)。
  it('替换 → 被替换的目标进废纸篓后、移入之前交出该路径(refreshReplaced)', async () => {
    const { deps, spies, events } = makeDeps({ picker: reservingPicker({ '/src': ['lib'] }), overwrite: 'replace' });
    await transferEntriesInto('move', ['/lib', '/b.ts'], '/src', deps);
    expect(spies.refreshReplaced.mock.calls).toEqual([['/src/lib']]);
    expect(events).toContain('refreshReplaced:/src/lib');
    expect(events.indexOf('refreshReplaced:/src/lib')).toBeLessThan(events.indexOf('moved:/lib->/src/lib'));
  });

  it('替换:目标已进废纸篓但移动失败 → 同样刷新被替换的路径(树不留已不存在的原子项)', async () => {
    const { deps, spies } = makeDeps({
      picker: reservingPicker({ '/src': ['lib'] }),
      overwrite: 'replace',
      move: async () => fail('FS_IO'),
    });
    await transferEntriesInto('move', ['/lib'], '/src', deps);
    expect(spies.refreshReplaced.mock.calls).toEqual([['/src/lib']]);
  });

  it('不替换(无同名)→ 不刷新任何被替换路径', async () => {
    const { deps, spies } = makeDeps({ picker: reservingPicker({}), overwrite: 'replace' });
    await transferEntriesInto('move', ['/lib'], '/src', deps);
    expect(spies.refreshReplaced).not.toHaveBeenCalled();
  });

  it('取消 → 整批不动:不进废纸篓、不移动、不问未保存、不刷新', async () => {
    const { deps, spies } = makeDeps({ picker: reservingPicker({ '/src': ['a.ts'] }), overwrite: 'cancel' });
    await transferEntriesInto('move', ['/a.ts', '/b.ts'], '/src', deps);
    expect(spies.confirmOverwrite).toHaveBeenCalledTimes(1);
    expect(spies.fs.trash).not.toHaveBeenCalled();
    expect(spies.fs.move).not.toHaveBeenCalled();
    expect(spies.confirmMoveOverUnsaved).not.toHaveBeenCalled();
    expect(spies.refreshDir).not.toHaveBeenCalled();
    expect(spies.onMoved).not.toHaveBeenCalled();
    expect(spies.onWorkStart).not.toHaveBeenCalled();
  });

  it('多项同名 → 一个确认框列出全部冲突名', async () => {
    const { deps, spies } = makeDeps({ picker: reservingPicker({ '/d': ['a.ts', 'F'] }), overwrite: 'replace' });
    await transferEntriesInto('move', ['/x/a.ts', '/x/F', '/x/c.ts'], '/d', deps);
    expect(spies.confirmOverwrite.mock.calls).toEqual([[['a.ts', 'F'], false]]);
    expect(spies.fs.trash.mock.calls).toEqual([['/d/a.ts'], ['/d/F']]);
    expect(spies.fs.move.mock.calls).toEqual([
      ['/x/a.ts', '/d/a.ts'],
      ['/x/F', '/d/F'],
      ['/x/c.ts', '/d/c.ts'],
    ]);
  });

  it('目标进废纸篓失败 → 报该项失败、不移动它与其后各项(不永久删除);已不存在当成功照常移动', async () => {
    const { deps, spies } = makeDeps({
      picker: reservingPicker({ '/d': ['a.ts', 'b.ts'] }),
      overwrite: 'replace',
      trash: async (p) => (p === '/d/a.ts' ? fail('FS_NOT_FOUND') : fail('FS_TRASH_FAILED')),
    });
    await transferEntriesInto('move', ['/x/a.ts', '/x/b.ts', '/x/c.ts'], '/d', deps);
    expect(spies.fs.move.mock.calls).toEqual([['/x/a.ts', '/d/a.ts']]);
    expect(spies.onItemFailed).toHaveBeenCalledWith('/x/b.ts', 'FS_TRASH_FAILED', 'FS_TRASH_FAILED msg');
    expect(spies.onMoved.mock.calls).toEqual([['/x/a.ts', '/d/a.ts']]);
    expect(spies.refreshDir.mock.calls.map((c) => c[0])).toContain('/d');
  });

  it('同批两个同名源:后一个不顶掉先移入的那个(仍取不重名名字),不为它提问', async () => {
    const { deps, spies } = makeDeps({ picker: reservingPicker({}), overwrite: 'replace' });
    await transferEntriesInto('move', ['/x/a.ts', '/y/a.ts'], '/d', deps);
    expect(spies.confirmOverwrite).not.toHaveBeenCalled();
    expect(spies.fs.trash).not.toHaveBeenCalled();
    expect(spies.fs.move.mock.calls).toEqual([
      ['/x/a.ts', '/d/a.ts'],
      ['/y/a.ts', '/d/a.ts copy'],
    ]);
  });

  it('同名的目标正是源的上级(把 /r/A/A 移到 /r)→ 不提供替换(否则源随目标进废纸篓),按原名移动由 fs 报已存在', async () => {
    const { deps, spies } = makeDeps({
      picker: reservingPicker({ '/r': ['A'] }),
      overwrite: 'replace',
      move: async () => fail('FS_EEXIST'),
    });
    await transferEntriesInto('move', ['/r/A/A'], '/r', deps);
    expect(spies.confirmOverwrite).not.toHaveBeenCalled();
    expect(spies.fs.trash).not.toHaveBeenCalled();
    expect(spies.fs.move.mock.calls).toEqual([['/r/A/A', '/r/A']]);
    expect(spies.onItemFailed.mock.calls[0]?.slice(0, 2)).toEqual(['/r/A/A', 'FS_EEXIST']);
  });

  it('同名的目标是同批另一个源的上级(/r/0lib/A 与 /r/A/f.ts 同拖到 /r)→ 同样不提供替换(否则 /r/A 连同 f.ts 进废纸篓,随后移错 / 找不到 f.ts)', async () => {
    const { deps, spies } = makeDeps({
      picker: reservingPicker({ '/r': ['0lib', 'A'] }),
      overwrite: 'replace',
      move: async () => fail('FS_EEXIST'),
    });
    await transferEntriesInto('move', ['/r/0lib/A', '/r/A/f.ts'], '/r', deps);
    expect(spies.confirmOverwrite).not.toHaveBeenCalled();
    expect(spies.fs.trash).not.toHaveBeenCalled();
    expect(spies.fs.move.mock.calls).toEqual([['/r/0lib/A', '/r/A']]);
    expect(spies.onItemFailed.mock.calls[0]?.slice(0, 2)).toEqual(['/r/0lib/A', 'FS_EEXIST']);
  });

  it('复制遇同名仍自动改名(`a copy.ts`),不问', async () => {
    const { deps, spies } = makeDeps({ picker: reservingPicker({ '/src': ['a.ts'] }), overwrite: 'replace' });
    await transferEntriesInto('copy', ['/a.ts'], '/src', deps);
    expect(spies.confirmOverwrite).not.toHaveBeenCalled();
    expect(spies.fs.trash).not.toHaveBeenCalled();
    expect(spies.fs.copy.mock.calls).toEqual([['/a.ts', '/src/a.ts copy']]);
  });
});

describe('transferEntriesInto — copy', () => {
  it('复制不动源:不调 onMoved,只刷新目标目录', async () => {
    const { deps, spies } = makeDeps();
    await transferEntriesInto('copy', ['/a/x.txt', '/b/y.txt'], '/dest', deps);
    expect(spies.fs.copy).toHaveBeenCalledTimes(2);
    expect(spies.fs.move).not.toHaveBeenCalled();
    expect(spies.onMoved).not.toHaveBeenCalled();
    expect(spies.refreshDir.mock.calls).toEqual([['/dest']]);
  });

  it('中途失败:已复制项仍刷新目标目录', async () => {
    const { deps, spies } = makeDeps({
      copy: async (src) => (src === '/b/y.txt' ? fail('ENOSPC') : OK),
    });
    await transferEntriesInto('copy', ['/a/x.txt', '/b/y.txt'], '/dest', deps);
    expect(spies.onItemFailed).toHaveBeenCalledWith('/b/y.txt', 'ENOSPC', 'ENOSPC msg');
    expect(spies.refreshDir.mock.calls).toEqual([['/dest']]);
  });
});

describe('接线守卫:FolderTree 的批量入口都走共享实现', () => {
  const SRC = readFileSync(
    join(__dirname, '..', '..', 'panels', 'Explorer', 'FolderTree.tsx'),
    'utf-8',
  );

  it('三个移动/复制入口(onDropItems / root-drop / onPaste)经 runBatchTransfer 调 transferEntriesInto', () => {
    // runBatchTransfer 是组件内唯一的 transferEntriesInto 包装(注入 store / notify 依赖)。两个拖动入口先经
    // requestDragMove(拖放确认,explorer-confirm-drag-and-drop/),它直接调或确认后调 runBatchTransfer;onPaste 直接调;
    // 两个拖动入口按住 ⌥ / Ctrl 时改走 copyDraggedItems(复制,explorer-drag-copy/),它也直接调 runBatchTransfer。
    expect((SRC.match(/requestDragMove\(selectDraggedItemPaths\(/g) ?? []).length).toBe(2);
    expect((SRC.match(/copyDraggedItems\(/g) ?? []).length).toBe(2);
    expect((SRC.match(/void runBatchTransfer\(|await runBatchTransfer\(/g) ?? []).length).toBe(4);
    expect((SRC.match(/transferEntriesInto\(/g) ?? []).length).toBe(1);
  });

  it('两个外部文件 drop 入口(row / 空白)调 dropForeignFilesInto', () => {
    expect((SRC.match(/dropForeignFilesInto\(/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it('组件内不再内联 fs.move / fs.copy / performDrop', () => {
    expect(SRC).not.toMatch(/coApi\.fs\.move\(/);
    expect(SRC).not.toMatch(/coApi\.fs\.copy\(/);
    expect(SRC).not.toMatch(/performDrop\(/);
  });
});
