// BDD:改名 / 移动到「已删除但未保存」tab 的路径不产生重复 tab、不静默丢未保存修改。见同目录 README。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createTab,
  editorGroupsOf,
  getStateAfterRenamingPath,
  groupTabsOf,
  rewriteMovedPath,
  unsavedTabsReplacedByMoves,
  useEditorStore,
  type EditorTab,
} from '../../stores/editor.store';
import { transferEntriesInto, type BatchTransferDeps } from '../../panels/Explorer/batch-transfer';
import { dirtyTabsInBatch, nextBatchCloseStep } from '../../panels/Editor/tab-batch-close';

const A = '/w/src/a.ts';
const B = '/w/src/b.ts';

function reset(): void {
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    stickyTabs: new Map(),
    previewTabs: new Map(),
    viewRefs: new Map(),
  });
}

const st = () => useEditorStore.getState();

function open(path: string, content: string, groupId?: string): void {
  st().openTab(createTab(path, content), groupId === undefined ? undefined : { groupId });
}

/** 审计 A 的前置:b.ts 有未保存修改且已删除,a.ts 打开着(干净)。 */
function auditSetup(): void {
  open(B, 'export const b = 2;\n');
  st().updateContent(B, 'export const b = 2; // B-EDIT\n');
  st().markPathsDeleted([B]);
  open(A, 'export const a = 1;\n');
}

/** 规则 1:tab id 唯一、组内 id 唯一且都在 tabs 里、活动 tab 在组里。 */
function expectInvariant(): void {
  const s = st();
  const ids = s.tabs.map((t) => t.id);
  expect(new Set(ids).size, `tabs 有重复 id: ${ids.join(', ')}`).toBe(ids.length);
  const all = new Set(ids);
  for (const g of editorGroupsOf(s)) {
    expect(new Set(g.tabIds).size, `组 ${g.id} 有重复 id: ${g.tabIds.join(', ')}`).toBe(g.tabIds.length);
    for (const id of g.tabIds) expect(all.has(id)).toBe(true);
    if (g.activeTabId !== null) expect(g.tabIds).toContain(g.activeTabId);
  }
}

beforeEach(reset);

describe('规则 2:改名到已有 tab 的路径 —— 移入者接替,不重复', () => {
  it('审计 A:a.ts 改名为 b.ts(b.ts 已删除且未保存)→ 只剩一个 b.ts tab,内容是 a 的,活动', () => {
    auditSetup();
    st().renamePath(A, B);
    expectInvariant();
    const s = st();
    expect(s.tabs.map((t) => t.id)).toEqual([B]);
    expect(s.tabs[0]!.content).toBe('export const a = 1;\n');
    expect(s.tabs[0]!.dirty).toBe(false);
    expect(s.tabs[0]!.orphaned).toBeUndefined();
    expect(s.activeTabId).toBe(B);
  });

  it('多组:目标 tab 与移入 tab 同在一组、又各在别的组 → 每组都不重复,文档只剩一份', () => {
    auditSetup();
    expect(st().splitGroup('editor', 'editor:2', A)).toBe(true);
    open(B, 'ignored', 'editor:2');
    st().renamePath(A, B);
    expectInvariant();
    const s = st();
    expect(s.tabs.map((t) => t.id)).toEqual([B]);
    expect(groupTabsOf(s, 'editor').map((t) => t.id)).toEqual([B]);
    expect(groupTabsOf(s, 'editor:2').map((t) => t.id)).toEqual([B]);
    expect(s.tabs[0]!.content).toBe('export const a = 1;\n');
  });

  it('文件夹改名:其下移入的 tab 顶掉新文件夹下同名的旧 tab,其余不动', () => {
    open('/w/lib/x.ts', 'old x');
    open('/w/lib/y.ts', 'old y');
    open('/w/src/x.ts', 'new x');
    const r = getStateAfterRenamingPath(st().tabs, '/w/lib/x.ts', '/w/src', '/w/lib');
    expect(r.tabs.map((t) => [t.id, t.content])).toEqual([
      ['/w/lib/y.ts', 'old y'],
      ['/w/lib/x.ts', 'new x'],
    ]);
    expect(r.activeTabId).toBe('/w/lib/x.ts');
  });

  it('被顶掉的 tab 的固定记录不转给移入者', () => {
    auditSetup();
    st().pinEditor(B);
    st().renamePath(A, B);
    expectInvariant();
    expect(st().stickyTabs.get('editor') ?? []).toEqual([]);
  });
});

describe('规则 3:unsavedTabsReplacedByMoves', () => {
  const tab = (path: string, dirty: boolean): EditorTab => ({ ...createTab(path, path), dirty });

  it('目标上有未保存的 tab 且有移入者 → 返回它;目标 tab 干净 → 不算', () => {
    expect(unsavedTabsReplacedByMoves([tab(A, false), tab(B, true)], [{ from: A, to: B }]).map((t) => t.id)).toEqual([B]);
    expect(unsavedTabsReplacedByMoves([tab(A, false), tab(B, false)], [{ from: A, to: B }])).toEqual([]);
  });

  it('源没打开(没有移入者)→ 目标 tab 不被顶掉', () => {
    expect(unsavedTabsReplacedByMoves([tab(B, true)], [{ from: A, to: B }])).toEqual([]);
  });

  it('移入者自己有未保存修改不算被顶掉;按顺序模拟多步(撤销批量移动)', () => {
    expect(unsavedTabsReplacedByMoves([tab(A, true)], [{ from: A, to: B }])).toEqual([]);
    const tabs = [tab('/w/x.ts', false), tab('/w/d/y.ts', true)];
    // 第一步 x → d/x,第二步 d → e:第二步不顶掉任何 tab;再把 x 挪到 e/y.ts 才顶掉(此时 d/y.ts 已在 e/y.ts)
    expect(
      unsavedTabsReplacedByMoves(tabs, [
        { from: '/w/x.ts', to: '/w/d/x.ts' },
        { from: '/w/d', to: '/w/e' },
        { from: '/w/e/x.ts', to: '/w/e/y.ts' },
      ]).map((t) => t.filePath),
    ).toEqual(['/w/e/y.ts']);
  });
});

// ── 规则 1 属性测试:随机操作序列(固定种子,可复现)──────────────

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 含只差大小写的路径(规则 7:非 Linux 平台判定下大小写不同也算同一目标;Windows 上改名的路径匹配也不计大小写,
// 同一文件以不同大小写开着的两个 tab 会一起移到同一个新路径)
const FILES = ['/w/a.ts', '/w/b.ts', '/w/B.ts', '/w/c.md', '/w/d/a.ts', '/w/d/b.ts', '/w/D/b.ts', '/w/e/a.ts', '/w/e/b.ts'];
const DIRS = ['/w/d', '/w/D', '/w/e', '/w/f'];
const GROUPS = ['editor', 'editor:2', 'editor:3'];

// 平台判定(navigator.platform):'' = 默认(不属于任何平台)、Windows、macOS、Linux
const PLATFORMS = ['', 'Win32', 'MacIntel', 'Linux x86_64'];

describe.each(PLATFORMS)('规则 1:任何路径操作后 tab id 不重复(属性测试,platform=%j)', (platform) => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'platform', { value: platform, configurable: true });
    return () => {
      delete (navigator as { platform?: string }).platform;
    };
  });
  for (let seed = 1; seed <= 60; seed++) {
    it(`随机序列 seed=${seed}`, () => {
      reset();
      const rnd = mulberry32(seed);
      const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
      const openIds = (): string[] => st().tabs.map((t) => t.id);
      const log: string[] = [];
      for (let step = 0; step < 40; step++) {
        const op = Math.floor(rnd() * 10);
        const groupIds = editorGroupsOf(st()).map((g) => g.id);
        if (op === 0 || openIds().length === 0) {
          const p = pick(FILES);
          const g = pick(groupIds);
          log.push(`open ${p} @${g}`);
          open(p, `content of ${p}`, g);
        } else if (op === 1) {
          const id = pick(openIds());
          log.push(`edit ${id}`);
          st().updateContent(id, `edited ${step}`);
        } else if (op === 2) {
          const p = pick([...FILES, ...DIRS]);
          log.push(`delete-mark ${p}`);
          st().markPathsDeleted([p]);
        } else if (op === 3) {
          const p = pick([...FILES, ...DIRS]);
          log.push(`remove ${p}`);
          st().removePaths([p]);
        } else if (op === 4 || op === 5) {
          const dir = rnd() < 0.3;
          const from = dir ? pick(DIRS) : pick(FILES);
          const to = dir ? pick(DIRS) : pick(FILES);
          if (from === to) continue;
          // 预测:这次改名会丢掉的未保存内容恰好是 unsavedTabsReplacedByMoves 给出的(规则 3)
          const before = st().tabs;
          const predicted = unsavedTabsReplacedByMoves(before, [{ from, to }]).map((t) => t.id).sort();
          log.push(`rename ${from} -> ${to}`);
          st().renamePath(from, to);
          const after = st().tabs;
          const lost = before
            .filter((t) => t.dirty)
            .filter((t) => {
              const at = rewriteMovedPath(t.filePath, from, to) ?? t.id;
              return !after.some((x) => x.id === at && x.content === t.content);
            })
            .map((t) => t.id)
            .sort();
          expect(lost, log.join('\n')).toEqual(predicted);
        } else if (op === 6) {
          const id = pick(openIds());
          const to = pick(FILES);
          log.push(`save-as ${id} -> ${to}`);
          st().retargetTab(id, to);
        } else if (op === 7) {
          const src = pick(groupIds);
          const ng = GROUPS.find((g) => !groupIds.includes(g));
          if (ng === undefined) continue;
          log.push(`split ${src} -> ${ng}`);
          st().splitGroup(src, ng);
        } else if (op === 8) {
          const from = pick(groupIds);
          const own = groupTabsOf(st(), from);
          if (own.length === 0) continue;
          const id = pick(own).id;
          const to = pick(groupIds);
          log.push(`move-tab ${id} ${from} -> ${to}`);
          st().moveTab(id, from, to);
        } else {
          const g = pick(groupIds);
          const own = groupTabsOf(st(), g);
          if (own.length === 0) continue;
          const id = pick(own).id;
          log.push(`close ${id} @${g}`);
          st().closeTab(id, g);
        }
        try {
          expectInvariant();
        } catch (err) {
          throw new Error(`${(err as Error).message}\n操作序列:\n${log.join('\n')}`);
        }
      }
    });
  }
});

describe('规则 4:批量移动(剪切粘贴 / 拖动)写盘前确认', () => {
  function makeDeps(confirm: boolean) {
    const deps = {
      fs: { move: vi.fn(async () => ({ ok: true as const, data: undefined })), copy: vi.fn(async () => ({ ok: true as const, data: undefined })) },
      makeUniqueDestPicker: vi.fn(async (destDir: string) => (name: string) => `${destDir}/${name}`),
      refreshDir: vi.fn(),
      onMoved: vi.fn(),
      onItemFailed: vi.fn(),
      onException: vi.fn(),
      confirmMoveOverUnsaved: vi.fn(async () => confirm),
    };
    return { deps: deps as unknown as BatchTransferDeps, spies: deps };
  }

  it('整批定名后、任何 move 之前交出全部「源 → 目标」;取消 → 不写盘、不清理、不刷新', async () => {
    const { deps, spies } = makeDeps(false);
    await transferEntriesInto('move', ['/w/lib/b.ts', '/w/lib/c.ts'], '/w/src', deps);
    expect(spies.confirmMoveOverUnsaved).toHaveBeenCalledWith([
      { from: '/w/lib/b.ts', to: '/w/src/b.ts' },
      { from: '/w/lib/c.ts', to: '/w/src/c.ts' },
    ]);
    expect(spies.fs.move).not.toHaveBeenCalled();
    expect(spies.onMoved).not.toHaveBeenCalled();
    expect(spies.refreshDir).not.toHaveBeenCalled();
  });

  it('确认 → 照常移动;复制不询问', async () => {
    const moved = makeDeps(true);
    await transferEntriesInto('move', ['/w/lib/b.ts'], '/w/src', moved.deps);
    expect(moved.spies.fs.move).toHaveBeenCalledWith('/w/lib/b.ts', '/w/src/b.ts');
    expect(moved.spies.onMoved).toHaveBeenCalledWith('/w/lib/b.ts', '/w/src/b.ts');

    const copied = makeDeps(false);
    await transferEntriesInto('copy', ['/w/lib/b.ts'], '/w/src', copied.deps);
    expect(copied.spies.confirmMoveOverUnsaved).not.toHaveBeenCalled();
    expect(copied.spies.fs.copy).toHaveBeenCalledTimes(1);
  });
});

describe('规则 5:关闭确认按将被关掉的 tab 判定(同 id 任一脏即脏)', () => {
  const tabs = [
    { id: B, filePath: B, dirty: true },
    { id: B, filePath: B, dirty: false },
  ];
  it('同 id 一脏一净 → 仍需确认', () => {
    expect(nextBatchCloseStep(tabs, { rest: [B], closeIds: [B] })).toMatchObject({ kind: 'confirm', tab: { id: B, dirty: true } });
    expect(nextBatchCloseStep([...tabs].reverse(), { rest: [B], closeIds: [B] })).toMatchObject({ kind: 'confirm' });
    expect(dirtyTabsInBatch([...tabs].reverse(), { rest: [B], closeIds: [B] })).toEqual([{ id: B, filePath: B }]);
  });
});
