// @vitest-environment jsdom
// BDD:资源管理器选中项跟随活动编辑器(VSCode explorer.autoReveal)。见同目录 README.md。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';
import { useEditorStore } from '../../stores/editor.store';

const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  scrolledTo: [] as number[],
  aligns: [] as (string | undefined)[],
  viewportAtScroll: [] as number[],
  virtualizer: null as { scrollOffset: number | null } | null,
  // 目录 → 挂起其 listDir 直到调用返回的 release(模拟慢盘 / 网络盘上逐级展开父目录)
  gates: new Map<string, Promise<void>>(),
}));

const fsTree = new Map<string, FileEntry[]>();
const dir = (path: string): FileEntry => ({ path, name: path.split('/').pop()!, isDirectory: true });
const file = (path: string): FileEntry => ({ path, name: path.split('/').pop()!, isDirectory: false });

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => {
        await h.gates.get(p);
        return { ok: true, data: fsTree.get(p) ?? [] };
      }),
      reveal: vi.fn(),
      watchDir: vi.fn(async () => ({ ok: true })),
      unwatchDir: vi.fn(async () => ({ ok: true })),
      onDirChanged: vi.fn(() => vi.fn()),
      onWatchLost: vi.fn(() => vi.fn()),
      onRootPresenceChanged: vi.fn(() => vi.fn()),
    },
    terminal: { create: vi.fn() },
  },
}));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: (opts: { count: number }) => {
    const v = {
      // 视口尺寸(库经 ResizeObserver 更新;侧栏隐藏期间为 0)
      scrollRect: { width: 0, height: 0 },
      getTotalSize: () => opts.count * 28,
      getVirtualItems: () =>
        Array.from({ length: opts.count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
      // 库记下的滚动位置(经 scroll 事件更新;mock 不派发 scroll 事件)
      scrollOffset: 0 as number | null,
      scrollToIndex: (i: number, o?: { align?: string }) => {
        h.scrolledTo.push(i);
        h.aligns.push(o?.align);
        h.viewportAtScroll.push(v.scrollRect.height);
        // 同库:同步设滚动容器的 scrollTop(居中 = 行顶 − (视口 − 行高) / 2,这里用固定值标记「已滚动」)
        const sc = document.querySelector<HTMLElement>('[role="tree"]')?.parentElement;
        if (sc) sc.scrollTop = 42;
        h.virtualizer = v;
      },
    };
    return v;
  },
}));
vi.mock('@/panels/Editor/useEditorFile', () => ({
  useEditorFile: () => ({ openFileByPath: vi.fn(async () => ({ ok: true })) }),
}));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (key: string, fallback: unknown) => (key in h.settings ? h.settings[key] : fallback),
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { FolderTree } from '../../panels/Explorer/FolderTree';
import { ExplorerVisibleContext } from '../../panels/Explorer/visibility';
import { requestExplorer, __resetExplorerRequestsForTest } from '../../panels/Explorer/explorer-requests';
import { EXPLORER_AUTO_REVEAL } from '../../plugins/settings/core-setting-specs';

const row = (p: string) => document.querySelector<HTMLElement>(`[title="${p}"]`);
const selected = (p: string) => row(p)?.getAttribute('aria-selected') === 'true';

function openInEditor(path: string): void {
  act(() => {
    useEditorStore.setState({
      tabs: [{ id: path, filePath: path, content: '', originalContent: '', dirty: false }],
      activeTabId: path,
    });
  });
}

async function mount() {
  const r = render(
    <>
      <button type="button" data-testid="outside">outside</button>
      <FolderTree root="/work" />
    </>,
  );
  await waitFor(() => expect(row('/work/top.ts')).not.toBeNull());
  return r;
}

beforeEach(() => {
  h.settings = {};
  h.scrolledTo = [];
  h.aligns = [];
  h.viewportAtScroll = [];
  h.gates.clear();
  fsTree.clear();
  fsTree.set('/work', [dir('/work/node_modules'), dir('/work/src'), file('/work/top.ts')]);
  fsTree.set('/work/src', [dir('/work/src/deep'), file('/work/src/a.ts')]);
  fsTree.set('/work/src/deep', [file('/work/src/deep/b.ts')]);
  fsTree.set('/work/node_modules', [dir('/work/node_modules/pkg')]);
  fsTree.set('/work/node_modules/pkg', [file('/work/node_modules/pkg/index.js')]);
  useExplorerStore.setState({ expandedPaths: new Set() });
  useEditorStore.setState({ tabs: [], activeTabId: null });
});
afterEach(() => {
  cleanup();
  __resetExplorerRequestsForTest();
});

describe('资源管理器跟随活动编辑器(explorer.autoReveal,默认开)', () => {
  it('设置项:explorer.autoReveal,布尔,默认开(VSCode 同)', () => {
    expect(EXPLORER_AUTO_REVEAL.id).toBe('explorer.autoReveal');
    expect(EXPLORER_AUTO_REVEAL.type).toBe('boolean');
    expect(EXPLORER_AUTO_REVEAL.default).toBe(true);
  });

  it('活动编辑器换成深层文件(⌘P / 终端链接打开)→ 逐级展开父目录,选中该文件并设为树焦点项,滚动入视野', async () => {
    await mount();
    const outside = document.querySelector<HTMLElement>('[data-testid="outside"]')!;
    outside.focus();
    openInEditor('/work/src/deep/b.ts');
    await waitFor(() => expect(row('/work/src/deep/b.ts')).not.toBeNull());
    expect(row('/work/src')!.getAttribute('aria-expanded')).toBe('true');
    expect(row('/work/src/deep')!.getAttribute('aria-expanded')).toBe('true');
    await waitFor(() => expect(selected('/work/src/deep/b.ts')).toBe(true));
    expect(row('/work/src/deep/b.ts')!.getAttribute('tabindex')).toBe('0');
    expect(h.scrolledTo.length).toBeGreaterThan(0);
    // 不抢焦点:DOM 焦点留在原处(VSCode autoReveal 只改选中 / 焦点项)
    expect(document.activeElement).toBe(outside);
  });

  // 第 345 轮:拖动移动已打开的文件并确认后,DOM 焦点在松手行、跟随把树焦点 / 选中拉到移动后的项 → ↑ / F2 作用在不同项上。
  it('DOM 焦点正停在树的某一行上(如拖放后的松手行)→ 跟随后 DOM 焦点随树焦点项到活动文件行(树只有一个焦点状态)', async () => {
    await mount();
    act(() => row('/work/top.ts')!.focus());
    expect(document.activeElement).toBe(row('/work/top.ts'));
    openInEditor('/work/src/deep/b.ts');
    await waitFor(() => expect(selected('/work/src/deep/b.ts')).toBe(true));
    expect(row('/work/src/deep/b.ts')!.getAttribute('tabindex')).toBe('0');
    expect(document.activeElement).toBe(row('/work/src/deep/b.ts'));
  });

  // VSCode explorerView.selectResource:未完整可见 → tree.reveal(item, 0.5) 居中;已完整可见 → 不滚动
  const scroller = () => row('/work/top.ts')!.closest('[role="tree"]')!.parentElement!;
  it('目标行不完整可见 → 居中滚动(align center)', async () => {
    await mount();
    // 可视高 3 行;b.ts 展开后在第 4 行(node_modules / src / deep / b.ts)
    Object.defineProperty(scroller(), 'clientHeight', { value: 28 * 3, configurable: true });
    openInEditor('/work/src/deep/b.ts');
    await waitFor(() => expect(selected('/work/src/deep/b.ts')).toBe(true));
    expect(h.scrolledTo).toEqual([3]);
    expect(h.aligns).toEqual(['center']);
  });

  it('目标行已完整可见 → 不滚动', async () => {
    await mount();
    Object.defineProperty(scroller(), 'clientHeight', { value: 28 * 10, configurable: true });
    openInEditor('/work/top.ts');
    await waitFor(() => expect(selected('/work/top.ts')).toBe(true));
    await new Promise((r) => setTimeout(r, 20));
    expect(h.scrolledTo).toEqual([]);
  });

  it('切到另一文件 → 旧选中项取消,新文件选中', async () => {
    await mount();
    openInEditor('/work/top.ts');
    await waitFor(() => expect(selected('/work/top.ts')).toBe(true));
    openInEditor('/work/src/a.ts');
    await waitFor(() => expect(selected('/work/src/a.ts')).toBe(true));
    expect(selected('/work/top.ts')).toBe(false);
  });

  it('工作区外的文件 → 树不变', async () => {
    await mount();
    openInEditor('/work/top.ts');
    await waitFor(() => expect(selected('/work/top.ts')).toBe(true));
    openInEditor('/elsewhere/x.ts');
    await new Promise((r) => setTimeout(r, 50));
    expect(selected('/work/top.ts')).toBe(true);
  });

  it('node_modules 下的文件不跟随(VSCode explorer.autoRevealExclude 默认)', async () => {
    await mount();
    openInEditor('/work/node_modules/pkg/index.js');
    await new Promise((r) => setTimeout(r, 50));
    expect(row('/work/node_modules')!.getAttribute('aria-expanded')).toBe('false');
    expect(row('/work/node_modules/pkg/index.js')).toBeNull();
  });

  it('等待定位期间(父目录还在加载)用户在树里点了别的行 → 定位作废,加载完不抢回选中 / 焦点项', async () => {
    await mount();
    let release!: () => void;
    h.gates.set('/work/src/deep', new Promise<void>((r) => (release = r)));
    openInEditor('/work/src/deep/b.ts');
    await waitFor(() => expect(row('/work/src/deep')).not.toBeNull());
    // 用户点了一个目录(不换活动编辑器)
    act(() => {
      fireEvent.click(row('/work/node_modules')!);
    });
    await waitFor(() => expect(selected('/work/node_modules')).toBe(true));
    await act(async () => release());
    await waitFor(() => expect(row('/work/src/deep/b.ts')).not.toBeNull());
    await new Promise((r) => setTimeout(r, 50));
    expect(selected('/work/src/deep/b.ts')).toBe(false);
    expect(selected('/work/node_modules')).toBe(true);
    expect(row('/work/node_modules')!.getAttribute('tabindex')).toBe('0');
  });

  // 第 342 轮 A1:改名正在编辑的文件时点树里另一行(打开它),改名使活动编辑器先换成新路径、被点的文件随后才成为活动编辑器 →
  // 新路径的跟随定位在新项出现时兑现,把树的焦点 / 选中拉回改名后的项,与 DOM 焦点(被点的行)分离。
  it('等待定位期间活动编辑器换成了已选中的文件 → 原定位作废,加载完不把选中 / 焦点项拉到旧目标', async () => {
    await mount();
    act(() => {
      fireEvent.click(row('/work/top.ts')!);
    });
    await waitFor(() => expect(selected('/work/top.ts')).toBe(true));
    let release!: () => void;
    h.gates.set('/work/src/deep', new Promise<void>((r) => (release = r)));
    openInEditor('/work/src/deep/b.ts');
    await waitFor(() => expect(row('/work/src/deep')).not.toBeNull());
    openInEditor('/work/top.ts');
    await act(async () => release());
    await waitFor(() => expect(row('/work/src/deep/b.ts')).not.toBeNull());
    await new Promise((r) => setTimeout(r, 50));
    expect(selected('/work/src/deep/b.ts')).toBe(false);
    expect(selected('/work/top.ts')).toBe(true);
    expect(row('/work/top.ts')!.getAttribute('tabindex')).toBe('0');
  });

  describe('侧栏隐藏(VSCode selectResource 在 !isBodyVisible() 时返回)', () => {
    const tree = (visible: boolean) => (
      <ExplorerVisibleContext.Provider value={visible}>
        <FolderTree root="/work" />
      </ExplorerVisibleContext.Provider>
    );
    async function mountHidden() {
      const r = render(tree(false));
      await waitFor(() => expect(row('/work/top.ts')).not.toBeNull());
      // 显示后的视口:2 行高(b.ts 展开后在第 3 行,不完整可见 → 居中)
      Object.defineProperty(scroller(), 'clientHeight', { value: 28 * 2, configurable: true });
      Object.defineProperty(scroller(), 'offsetHeight', { value: 28 * 2, configurable: true });
      return r;
    }

    it('隐藏期间活动文件换了 → 不定位;再显示时按活动文件选中并居中(onDidChangeBodyVisibility → selectActiveFile(true))', async () => {
      const r = await mountHidden();
      openInEditor('/work/src/deep/b.ts');
      await new Promise((res) => setTimeout(res, 50));
      expect(h.scrolledTo).toEqual([]);
      expect(selected('/work/src/deep/b.ts')).toBe(false);
      r.rerender(tree(true));
      await waitFor(() => expect(selected('/work/src/deep/b.ts')).toBe(true));
      expect(h.scrolledTo).toEqual([3]);
      expect(h.aligns).toEqual(['center']);
      // 居中按显示后的视口高算(virtualizer 的视口尺寸先按滚动容器当前布局校正,不按隐藏时的 0)
      expect(h.viewportAtScroll).toEqual([56]);
    });

    it('「在资源管理器视图中显示」请求在侧栏显示前到达 → 等显示后再选中并居中', async () => {
      const r = await mountHidden();
      // jsdom 的 scrollTop 不可写:换成普通可写属性
      Object.defineProperty(scroller(), 'scrollTop', { value: 0, writable: true, configurable: true });
      act(() => requestExplorer({ kind: 'reveal', path: '/work/src/deep/b.ts' }));
      await waitFor(() => expect(row('/work/src/deep/b.ts')).not.toBeNull());
      await new Promise((res) => setTimeout(res, 50));
      expect(h.scrolledTo).toEqual([]);
      r.rerender(tree(true));
      await waitFor(() => expect(selected('/work/src/deep/b.ts')).toBe(true));
      expect(h.scrolledTo).toEqual([3]);
      expect(h.aligns).toEqual(['center']);
      expect(h.viewportAtScroll).toEqual([56]);
      // 库记下的滚动位置当场同步为居中后的位置:其后库聚焦定时器里的 scrollToItem(align 'auto')不按旧位置改滚到贴下沿
      expect(scroller().scrollTop).toBe(42);
      expect(h.virtualizer!.scrollOffset).toBe(42);
    });

    it('「在资源管理器视图中显示」显示侧栏的同时请求另一文件 → 选中请求的文件,不被跟随活动文件覆盖(VSCode reveal 期间 autoReveal=false)', async () => {
      // top.ts:行已在(请求当场完成);src/a.ts:须先展开父目录(请求挂起等待)
      for (const target of ['/work/top.ts', '/work/src/a.ts']) {
        h.scrolledTo = [];
        const r = await mountHidden();
        openInEditor('/work/src/deep/b.ts');
        // revealInExplorerView:同一事件里先显示侧栏、再发 reveal 请求
        act(() => {
          r.rerender(tree(true));
          requestExplorer({ kind: 'reveal', path: target });
        });
        await waitFor(() => expect(selected(target)).toBe(true));
        await new Promise((res) => setTimeout(res, 50));
        expect(selected(target)).toBe(true);
        expect(selected('/work/src/deep/b.ts')).toBe(false);
        cleanup();
        __resetExplorerRequestsForTest();
        useExplorerStore.setState({ expandedPaths: new Set() });
      }
    });
  });

  describe('「在资源管理器视图中显示」与跟随活动文件(VSCode REVEAL_IN_EXPLORER:select 期间 autoReveal=false,select 结束即恢复)', () => {
    it('目标已不存在 → 显示请求当场作废,随后打开的文件照常跟随(VSCode select 对不存在的资源立即返回)', async () => {
      await mount();
      act(() => requestExplorer({ kind: 'reveal', path: '/work/src/gone.ts' }));
      await new Promise((r) => setTimeout(r, 20));
      openInEditor('/work/top.ts');
      await waitFor(() => expect(selected('/work/top.ts')).toBe(true), { timeout: 200 });
    });

    it('等待显示期间换了活动文件、随后确认目标不存在 → 补做一次跟随,选中当前活动文件', async () => {
      await mount();
      let release!: () => void;
      h.gates.set('/work/src', new Promise<void>((r) => (release = r)));
      act(() => requestExplorer({ kind: 'reveal', path: '/work/src/gone.ts' }));
      openInEditor('/work/top.ts');
      await new Promise((r) => setTimeout(r, 30));
      expect(selected('/work/top.ts')).toBe(false);
      await act(async () => release());
      await waitFor(() => expect(selected('/work/top.ts')).toBe(true), { timeout: 200 });
    });

    it('目标存在但父目录加载慢、其间换了活动文件 → 仍以显示请求的目标为准,不改跟随活动文件', async () => {
      await mount();
      let release!: () => void;
      h.gates.set('/work/src/deep', new Promise<void>((r) => (release = r)));
      act(() => requestExplorer({ kind: 'reveal', path: '/work/src/deep/b.ts' }));
      openInEditor('/work/top.ts');
      await new Promise((r) => setTimeout(r, 30));
      await act(async () => release());
      await waitFor(() => expect(selected('/work/src/deep/b.ts')).toBe(true));
      await new Promise((r) => setTimeout(r, 50));
      expect(selected('/work/src/deep/b.ts')).toBe(true);
      expect(selected('/work/top.ts')).toBe(false);
    });

    it('等待显示期间换了活动文件、随后用户在树里点了别的项(请求因树内操作作废)→ 不补跟随,用户点的项保持选中', async () => {
      fsTree.set('/work', [...fsTree.get('/work')!, dir('/work/other')]);
      fsTree.set('/work/other', []);
      await mount();
      let release!: () => void;
      h.gates.set('/work/src/deep', new Promise<void>((r) => (release = r)));
      act(() => requestExplorer({ kind: 'reveal', path: '/work/src/deep/b.ts' }));
      openInEditor('/work/top.ts');
      await new Promise((r) => setTimeout(r, 30));
      act(() => {
        fireEvent.click(row('/work/other')!);
      });
      await waitFor(() => expect(selected('/work/other')).toBe(true));
      await act(async () => release());
      await waitFor(() => expect(row('/work/src/deep/b.ts')).not.toBeNull());
      await new Promise((r) => setTimeout(r, 50));
      expect(selected('/work/other')).toBe(true);
      expect(selected('/work/top.ts')).toBe(false);
      expect(selected('/work/src/deep/b.ts')).toBe(false);
    });

    it('目标在默认排除目录(node_modules 等,树里不列出)下 → 显示请求当场作废,随后打开的文件照常跟随', async () => {
      // 同 main list-dir 默认排除:根目录列表里没有 node_modules,但直接列 node_modules/pkg 仍能读到 index.js
      fsTree.set('/work', [dir('/work/src'), file('/work/top.ts')]);
      await mount();
      act(() => requestExplorer({ kind: 'reveal', path: '/work/node_modules/pkg/index.js' }));
      await new Promise((r) => setTimeout(r, 20));
      openInEditor('/work/top.ts');
      await waitFor(() => expect(selected('/work/top.ts')).toBe(true), { timeout: 200 });
    });
  });

  it('关掉 explorer.autoReveal → 不展开、不改选中', async () => {
    h.settings = { 'explorer.autoReveal': false };
    await mount();
    openInEditor('/work/src/a.ts');
    await new Promise((r) => setTimeout(r, 50));
    expect(row('/work/src')!.getAttribute('aria-expanded')).toBe('false');
    expect(row('/work/src/a.ts')).toBeNull();
  });
});
