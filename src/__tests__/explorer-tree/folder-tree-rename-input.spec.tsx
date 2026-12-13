// @vitest-environment jsdom
// 行内重命名(对齐 VSCode Explorer):
//   - F2 进入重命名:文件预选主名(不含最后一个扩展名),目录 / 无扩展名 / 以点开头的文件全选
//   - 输入框失焦 = 提交(VSCode 失焦时按当前值完成重命名),不是放弃
//   - Esc 放弃(之后的失焦不再提交);Enter 提交只发一次重命名
//   - Enter 提交成功 → 焦点与选中留在改名后的项(VSCode);失败 → 焦点回原项;失焦提交不把焦点拉回树
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';
import { useExplorerStore } from '../../stores/explorer.store';

const h = vi.hoisted(() => ({
  openFileByPath: null as null | ((p: string) => Promise<{ ok: true }>),
  editorFile: null as null | { openFileByPath: (p: string) => Promise<{ ok: true }> },
}));

const entries: FileEntry[] = [
  { path: '/work/alpha', name: 'alpha', isDirectory: true },
  { path: '/work/beta.ts', name: 'beta.ts', isDirectory: false },
  { path: '/work/bravo.ts', name: 'bravo.ts', isDirectory: false },
  { path: '/work/charlie.ts', name: 'charlie.ts', isDirectory: false },
  { path: '/work/archive.tar.gz', name: 'archive.tar.gz', isDirectory: false },
  { path: '/work/Makefile', name: 'Makefile', isDirectory: false },
];
const initialTree = (): Map<string, FileEntry[]> => new Map<string, FileEntry[]>([
  ['/work', entries],
  ['/work/alpha', [{ path: '/work/alpha/inner.ts', name: 'inner.ts', isDirectory: false }]],
]);
const fsTree = initialTree();

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => ({ ok: true, data: fsTree.get(p) ?? [] })),
      move: vi.fn(async (_s: string, d: string) => ({ ok: true, data: d })),
      copy: vi.fn(async (_s: string, d: string) => ({ ok: true, data: d })),
      trash: vi.fn(async () => ({ ok: true, data: undefined })),
      // 成功:fsTree 里改名(随后父目录刷新能看到新项、旧项消失);失败由用例 mockResolvedValueOnce 覆盖
      rename: vi.fn(async (p: string, n: string) => {
        const newPath = `/work/${n}`;
        const list = fsTree.get('/work') ?? [];
        fsTree.set('/work', list.map((e) => (e.path === p ? { ...e, path: newPath, name: n } : e)));
        return { ok: true, data: newPath };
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
  useVirtualizer: (opts: { count: number }) => ({
    getTotalSize: () => opts.count * 28,
    getVirtualItems: () =>
      Array.from({ length: opts.count }, (_, i) => ({ index: i, start: i * 28, size: 28, key: i })),
    scrollToIndex: () => {},
  }),
}));
vi.mock('@/panels/Editor/useEditorFile', () => ({
  useEditorFile: () => h.editorFile,
}));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_key: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { coApi } from '@/lib/co-api';
import { FolderTree } from '../../panels/Explorer/FolderTree';
import { useExplorerClipboardStore } from '../../panels/Explorer/clipboard-store';

const row = (container: HTMLElement, p: string) =>
  container.querySelector(`[title="${p}"]`) as HTMLElement | null;

let originalPlatform: PropertyDescriptor | undefined;
function setPlatform(p: string): void {
  Object.defineProperty(window.navigator, 'platform', { value: p, configurable: true });
}

async function mount() {
  const r = render(<FolderTree root="/work" />);
  await waitFor(() => expect(row(r.container, '/work/beta.ts')).not.toBeNull());
  return r;
}

/** 单击某行(聚焦 + 选中),再在该行上按键。 */
async function focusRow(container: HTMLElement, p: string) {
  act(() => {
    fireEvent.click(row(container, p)!);
  });
  await waitFor(() => expect(row(container, p)!.getAttribute('tabindex')).toBe('0'));
}

function key(el: HTMLElement, init: KeyboardEventInit) {
  act(() => {
    fireEvent.keyDown(el, init);
  });
}
function keyUp(el: HTMLElement, init: KeyboardEventInit) {
  act(() => {
    fireEvent.keyUp(el, init);
  });
}

beforeEach(() => {
  originalPlatform = Object.getOwnPropertyDescriptor(window.navigator, 'platform');
  setPlatform('Win32');
  h.openFileByPath = vi.fn(async () => ({ ok: true as const }));
  h.editorFile = { openFileByPath: h.openFileByPath };
  vi.mocked(coApi.fs.trash).mockClear();
  vi.mocked(coApi.fs.rename).mockClear();
  vi.mocked(coApi.fs.copy).mockClear();
  fsTree.clear();
  for (const [k, v] of initialTree()) fsTree.set(k, v);
  useExplorerStore.setState({ expandedPaths: new Set() });
  useExplorerClipboardStore.setState({ kind: null, paths: [] });
});
afterEach(() => {
  cleanup();
  if (originalPlatform) Object.defineProperty(window.navigator, 'platform', originalPlatform);
  else delete (window.navigator as { platform?: string }).platform;
});

async function startRename(container: HTMLElement, p: string): Promise<HTMLInputElement> {
  await focusRow(container, p);
  key(row(container, p)!, { key: 'F2', code: 'F2' });
  keyUp(row(container, p)!, { key: 'F2', code: 'F2' });
  const input = await waitFor(() => {
    const el = container.querySelector('input');
    expect(el).not.toBeNull();
    return el!;
  });
  await waitFor(() => expect(document.activeElement).toBe(input));
  return input;
}

describe('FolderTree · F2 预选主名', () => {
  it.each([
    ['/work/beta.ts', 'beta.ts', 4],
    ['/work/archive.tar.gz', 'archive.tar.gz', 11],
    ['/work/Makefile', 'Makefile', 8],
    ['/work/alpha', 'alpha', 5],
  ])('%s → 选区 [0, %s 的主名末尾)', async (p, name, end) => {
    const { container } = await mount();
    const input = await startRename(container, p);
    expect(input.value).toBe(name);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(end);
  });
});

// VSCode listWidget / abstractTree onViewPointer、explorerView.onContextMenu:目标是可编辑元素 → 树不处理
describe('FolderTree · 重命名输入框里的点击 / 右键不归树', () => {
  /** 展开 alpha → 单击 inner.ts → ↑ 把焦点移到 alpha → F2。 */
  async function renameExpandedFolder(container: HTMLElement): Promise<HTMLInputElement> {
    await waitFor(() => expect(row(container, '/work/alpha/inner.ts')).not.toBeNull());
    await focusRow(container, '/work/alpha/inner.ts');
    key(row(container, '/work/alpha/inner.ts')!, { key: 'ArrowUp', code: 'ArrowUp' });
    keyUp(row(container, '/work/alpha/inner.ts')!, { key: 'ArrowUp', code: 'ArrowUp' });
    // 等库的 updateDomFocus(定时器轮询)把 DOM 焦点移到 alpha,免得它在输入框出现后才到、把焦点抢走(失焦提交)
    await waitFor(() => expect(document.activeElement).toBe(row(container, '/work/alpha')));
    key(row(container, '/work/alpha')!, { key: 'F2', code: 'F2' });
    keyUp(row(container, '/work/alpha')!, { key: 'F2', code: 'F2' });
    const input = await waitFor(() => {
      const el = container.querySelector('input');
      expect(el).not.toBeNull();
      return el!;
    });
    await waitFor(() => expect(document.activeElement).toBe(input));
    return input;
  }

  it('单击 / 双击 / ⌘(Ctrl)单击 / Shift+单击输入框 → 文件夹不折叠,选中与焦点不变', async () => {
    useExplorerStore.setState({ expandedPaths: new Set(['/work/alpha']) });
    const { container } = await mount();
    const input = await renameExpandedFolder(container);
    const selectedPaths = () =>
      [...container.querySelectorAll('[role="treeitem"][aria-selected="true"]')].map((el) => el.getAttribute('title'));
    const before = selectedPaths();
    for (const init of [{}, { detail: 2 }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
      act(() => {
        fireEvent.click(input, init);
      });
      expect(row(container, '/work/alpha')!.getAttribute('aria-expanded')).toBe('true');
      expect(row(container, '/work/alpha/inner.ts')).not.toBeNull();
      expect(selectedPaths()).toEqual(before);
      expect(row(container, '/work/alpha')!.getAttribute('tabindex')).toBe('0');
      expect(container.querySelector('input')).toBe(input);
    }
  });

  it('右键输入框 → 不打开资源管理器菜单(留给输入框的原生编辑菜单),仍在重命名', async () => {
    useExplorerStore.setState({ expandedPaths: new Set(['/work/alpha']) });
    const { container } = await mount();
    const input = await renameExpandedFolder(container);
    const contextMenu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    act(() => {
      input.dispatchEvent(contextMenu);
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(contextMenu.defaultPrevented).toBe(false);
    expect(container.querySelector('input')).toBe(input);
  });
});

describe('FolderTree · 重命名失焦提交', () => {
  it('改名后失焦 → 按输入值重命名', async () => {
    const { container } = await mount();
    const input = await startRename(container, '/work/beta.ts');
    act(() => {
      fireEvent.change(input, { target: { value: 'gamma.ts' } });
    });
    act(() => {
      fireEvent.blur(input);
    });
    await waitFor(() => expect(coApi.fs.rename).toHaveBeenCalledWith('/work/beta.ts', 'gamma.ts'));
    await waitFor(() => expect(container.querySelector('input')).toBeNull());
  });

  it('点到树外别处(焦点移走)→ 提交,且焦点不被拉回树内', async () => {
    const { container } = await mount();
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    try {
      const input = await startRename(container, '/work/beta.ts');
      act(() => {
        fireEvent.change(input, { target: { value: 'gamma.ts' } });
      });
      act(() => {
        outside.focus();
      });
      await waitFor(() => expect(coApi.fs.rename).toHaveBeenCalledWith('/work/beta.ts', 'gamma.ts'));
      await new Promise((r) => setTimeout(r, 50));
      expect(document.activeElement).toBe(outside);
    } finally {
      outside.remove();
    }
  });

  it('Esc 放弃:不重命名(随后的失焦也不提交)', async () => {
    const { container } = await mount();
    const input = await startRename(container, '/work/beta.ts');
    act(() => {
      fireEvent.change(input, { target: { value: 'gamma.ts' } });
    });
    key(input, { key: 'Escape', code: 'Escape' });
    act(() => {
      fireEvent.blur(input);
    });
    await waitFor(() => expect(container.querySelector('input')).toBeNull());
    await new Promise((r) => setTimeout(r, 20));
    expect(coApi.fs.rename).not.toHaveBeenCalled();
  });

  it('Enter 提交只发一次重命名(随后的失焦不重复提交)', async () => {
    const { container } = await mount();
    const input = await startRename(container, '/work/beta.ts');
    act(() => {
      fireEvent.change(input, { target: { value: 'gamma.ts' } });
    });
    key(input, { key: 'Enter', code: 'Enter' });
    act(() => {
      fireEvent.blur(input);
    });
    await waitFor(() => expect(coApi.fs.rename).toHaveBeenCalledWith('/work/beta.ts', 'gamma.ts'));
    await new Promise((r) => setTimeout(r, 20));
    expect(coApi.fs.rename).toHaveBeenCalledTimes(1);
  });
});

describe('FolderTree · 重命名后的焦点(VSCode:焦点与选中留在改名后的项)', () => {
  it('Enter 提交成功 → DOM 焦点与选中落在改名后的新项,不跳到首项', async () => {
    const { container } = await mount();
    const input = await startRename(container, '/work/beta.ts');
    act(() => {
      fireEvent.change(input, { target: { value: 'gamma.ts' } });
    });
    key(input, { key: 'Enter', code: 'Enter' });
    await waitFor(() => expect(coApi.fs.rename).toHaveBeenCalledWith('/work/beta.ts', 'gamma.ts'));
    await waitFor(() => expect(row(container, '/work/gamma.ts')).not.toBeNull());
    expect(row(container, '/work/beta.ts')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(row(container, '/work/gamma.ts')));
    expect(row(container, '/work/gamma.ts')!.getAttribute('aria-selected')).toBe('true');
    // 库的 updateDomFocus 轮询(最多 500ms)结束后也不被打回首项
    await new Promise((r) => setTimeout(r, 600));
    expect(document.activeElement).toBe(row(container, '/work/gamma.ts'));
  });

  it('Enter 提交成功、新项出现时当场聚焦;随后用户把焦点移到树外(点进编辑器)→ 不被定时器抢回树', async () => {
    const { container } = await mount();
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    try {
      const input = await startRename(container, '/work/beta.ts');
      act(() => {
        fireEvent.change(input, { target: { value: 'gamma.ts' } });
      });
      // 新项一插入 DOM 就记下(MutationObserver 回调在提交后的微任务里,早于任何定时器)
      const appeared = new Promise<void>((resolve) => {
        const mo = new MutationObserver(() => {
          if (row(container, '/work/gamma.ts') === null) return;
          mo.disconnect();
          resolve();
        });
        mo.observe(container, { childList: true, subtree: true });
      });
      key(input, { key: 'Enter', code: 'Enter' });
      await appeared;
      // 一个宏任务:提交后的 effect 已跑完,库 updateDomFocus 的轮询(首次检查在 20ms 后)还没到
      await new Promise((r) => setTimeout(r, 0));
      expect(document.activeElement).toBe(row(container, '/work/gamma.ts'));
      act(() => {
        outside.focus();
      });
      await new Promise((r) => setTimeout(r, 100));
      expect(document.activeElement).toBe(outside);
      expect(row(container, '/work/gamma.ts')!.getAttribute('aria-selected')).toBe('true');
    } finally {
      outside.remove();
    }
  });

  // 同目录可见项重名在输入时已拦下(explorer-rename-validation);这里是 main 端才发现的冲突(隐藏文件 / 外部刚建)。
  it('Enter 提交失败(main 端同名冲突)→ 焦点回到原项', async () => {
    const { container } = await mount();
    vi.mocked(coApi.fs.rename).mockResolvedValueOnce({
      ok: false,
      code: 'FS_EEXIST',
      message: 'exists',
    } as never);
    const input = await startRename(container, '/work/beta.ts');
    act(() => {
      fireEvent.change(input, { target: { value: 'delta.ts' } });
    });
    key(input, { key: 'Enter', code: 'Enter' });
    await waitFor(() => expect(coApi.fs.rename).toHaveBeenCalledWith('/work/beta.ts', 'delta.ts'));
    await waitFor(() => expect(document.activeElement).toBe(row(container, '/work/beta.ts')));
    await new Promise((r) => setTimeout(r, 100));
    expect(document.activeElement).toBe(row(container, '/work/beta.ts'));
  });

  // 第 341 轮 B 组:改名正在编辑的文件后 ⌘1 / 点进编辑器 → 编辑器因 tab 换 id 重挂载,焦点暂落 body;此前按「焦点在 body 不算树外」
  // 把焦点拉回树里的新行,随后的键入进了树。失焦提交一律不拉回(焦点去向由编辑器交还给新视图)。
  it('失焦提交后、新项出现前焦点掉到 body(编辑器重挂载)→ 新项只被选中,DOM 焦点不拉回树', async () => {
    const { container } = await mount();
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    let finish: (v: { ok: true; data: string }) => void = () => {};
    vi.mocked(coApi.fs.rename).mockImplementationOnce(
      (p: string, n: string) =>
        new Promise((resolve) => {
          finish = (v) => {
            const list = fsTree.get('/work') ?? [];
            fsTree.set('/work', list.map((e) => (e.path === p ? { ...e, path: `/work/${n}`, name: n } : e)));
            resolve(v);
          };
        }) as never,
    );
    // 窗口一直是系统焦点窗口(焦点是在应用内移走的;jsdom 失焦期间 hasFocus 为假,与 Chromium 不同)
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    try {
      const input = await startRename(container, '/work/beta.ts');
      act(() => {
        fireEvent.change(input, { target: { value: 'gamma.ts' } });
      });
      act(() => {
        outside.focus();
      });
      await waitFor(() => expect(coApi.fs.rename).toHaveBeenCalledWith('/work/beta.ts', 'gamma.ts'));
      // 焦点所在的元素被卸载(编辑器换 id 重挂载)→ jsdom 焦点回到 body
      act(() => {
        outside.remove();
      });
      expect(document.activeElement).toBe(document.body);
      await act(async () => {
        finish({ ok: true, data: '/work/gamma.ts' });
      });
      await waitFor(() => expect(row(container, '/work/gamma.ts')).not.toBeNull());
      await waitFor(() => expect(row(container, '/work/gamma.ts')!.getAttribute('aria-selected')).toBe('true'));
      await new Promise((r) => setTimeout(r, 100));
      expect(document.activeElement).toBe(document.body);
    } finally {
      hasFocus.mockRestore();
      outside.remove();
    }
  });

  // 第 342 轮 A1:改名时点树里另一行 → 按下时失焦提交,随后单击把树焦点 / 选中移到被点的行;此前改名完成后的定位仍把树焦点项
  // 设成新项(DOM 焦点却在被点的行),↑ 从新项往上走。
  it('失焦提交由点树里另一行触发 → 改名完成后树焦点 / 选中留在被点的行,与 DOM 焦点一致', async () => {
    const { container } = await mount();
    let finish: (v: { ok: true; data: string }) => void = () => {};
    vi.mocked(coApi.fs.rename).mockImplementationOnce(
      (p: string, n: string) =>
        new Promise((resolve) => {
          finish = (v) => {
            const list = fsTree.get('/work') ?? [];
            fsTree.set('/work', list.map((e) => (e.path === p ? { ...e, path: `/work/${n}`, name: n } : e)));
            resolve(v);
          };
        }) as never,
    );
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    try {
      const input = await startRename(container, '/work/beta.ts');
      act(() => {
        fireEvent.change(input, { target: { value: 'gamma.ts' } });
      });
      const charlie = row(container, '/work/charlie.ts')!;
      // 按下:行获焦(改名框失焦提交);松开:click
      act(() => {
        charlie.focus();
      });
      await waitFor(() => expect(coApi.fs.rename).toHaveBeenCalledWith('/work/beta.ts', 'gamma.ts'));
      act(() => {
        fireEvent.click(charlie);
      });
      await act(async () => {
        finish({ ok: true, data: '/work/gamma.ts' });
      });
      await waitFor(() => expect(row(container, '/work/gamma.ts')).not.toBeNull());
      await new Promise((r) => setTimeout(r, 100));
      const gamma = row(container, '/work/gamma.ts')!;
      const charlieNow = row(container, '/work/charlie.ts')!;
      expect(charlieNow.getAttribute('tabindex')).toBe('0');
      expect(gamma.getAttribute('tabindex')).not.toBe('0');
      expect(charlieNow.getAttribute('aria-selected')).toBe('true');
      expect(gamma.getAttribute('aria-selected')).not.toBe('true');
      expect(document.activeElement).toBe(charlieNow);
    } finally {
      hasFocus.mockRestore();
    }
  });

  it('切到别的应用导致失焦提交(窗口失焦,焦点并未在应用内移走)→ 焦点仍交给改名后的新行', async () => {
    const { container } = await mount();
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    try {
      const input = await startRename(container, '/work/beta.ts');
      act(() => {
        fireEvent.change(input, { target: { value: 'gamma.ts' } });
      });
      act(() => {
        fireEvent.blur(input);
      });
      await waitFor(() => expect(coApi.fs.rename).toHaveBeenCalledWith('/work/beta.ts', 'gamma.ts'));
      await waitFor(() => expect(document.activeElement).toBe(row(container, '/work/gamma.ts')));
    } finally {
      hasFocus.mockRestore();
    }
  });

  it('失焦提交(点到树外)成功 → 新项成为树的选中项,但 DOM 焦点留在树外', async () => {
    const { container } = await mount();
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    try {
      const input = await startRename(container, '/work/beta.ts');
      act(() => {
        fireEvent.change(input, { target: { value: 'gamma.ts' } });
      });
      act(() => {
        outside.focus();
      });
      await waitFor(() => expect(row(container, '/work/gamma.ts')).not.toBeNull());
      await waitFor(() => expect(row(container, '/work/gamma.ts')!.getAttribute('aria-selected')).toBe('true'));
      await new Promise((r) => setTimeout(r, 50));
      expect(document.activeElement).toBe(outside);
    } finally {
      outside.remove();
    }
  });
});
