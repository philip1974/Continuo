// @vitest-environment jsdom
// Explorer 右键「在终端中打开」:终端面板是 per-session id(`terminal-<sessionId>`),只由 DockReconciler 依
// live session 建出。入口此前在 create 成功后调通用 openOrFocusPanel('terminal', ...) —— getPanel('terminal')
// 恒为空 → addPanel 出 id='terminal'、无 params.sessionId 的坏面板(TerminalPanelView 自动关闭);布局恢复期间
// 还会被排队重放。契约:该入口不调 openOrFocusPanel,改与 Cmd+T 相同用 setPendingFocus 请求 Reconciler 聚焦。
// 该入口与 Cmd+T / header 新建同走 createUserTerminal(单一创建流程:等 root 恢复、预热 chunk、CANCELLED 静默、
// 失败本地化提示、按主题设 COLORFGBG),只额外指定 cwd。
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';

const h = vi.hoisted(() => ({
  create: vi.fn(),
  reveal: vi.fn(async (_path: string) => ({ ok: true })),
  openOrFocusPanel: vi.fn(),
  setPendingFocus: vi.fn(),
  notifyError: vi.fn(),
  contextActions: { current: null as Record<string, unknown> | null },
}));

vi.mock('@headless-tree/react', () => ({
  useTree: () => ({
    getItems: () => [],
    getState: () => ({ selectedItems: [], expandedItems: [], dnd: null }),
    getContainerProps: () => ({}),
    getDataRef: () => ({ current: {} }),
    // 带扩展名的按文件,其余按文件夹(「在集成终端中打开」文件取所在目录)
    getItemInstance: (id: string) => ({
      invalidateChildrenIds: vi.fn(),
      startRenaming: vi.fn(),
      isFolder: () => !/\.\w+$/.test(id),
    }),
    rebuildTree: vi.fn(),
    expandAll: vi.fn(),
    collapseAll: vi.fn(),
  }),
}));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: () => ({ getTotalSize: () => 0, getVirtualItems: () => [] }),
}));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async () => ({ ok: true, data: [] })),
      watchDir: vi.fn(async () => ({ ok: true })),
      unwatchDir: vi.fn(async () => ({ ok: true })),
      onDirChanged: vi.fn(() => vi.fn()),
      onWatchLost: vi.fn(() => vi.fn()),
      onRootPresenceChanged: vi.fn(() => vi.fn()),
      reveal: h.reveal,
    },
    terminal: { create: h.create },
  },
}));
vi.mock('@/panels/Editor/useEditorFile', () => ({
  useEditorFile: () => ({ openFileByPath: vi.fn() }),
}));
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_key: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('@/notifications/notify', () => ({ notify: { error: h.notifyError } }));
vi.mock('@/shell/dock/dock-api-ref', async (orig) => ({
  ...((await orig()) as Record<string, unknown>),
  openOrFocusPanel: h.openOrFocusPanel,
}));
vi.mock('@/shell/dock/DockReconciler', async (orig) => ({
  ...((await orig()) as Record<string, unknown>),
  setPendingFocus: h.setPendingFocus,
}));
vi.mock('../../panels/Explorer/ContextMenu', () => ({
  ContextMenu: ({
    children,
    actions,
  }: {
    children?: React.ReactNode;
    actions: Record<string, unknown>;
  }) => {
    h.contextActions.current = actions;
    return children ?? null;
  },
}));

import { FolderTree } from '../../panels/Explorer/FolderTree';
import { useWorkspaceStore } from '../../stores/workspace.store';

function openInTerminal(...paths: string[]): void {
  render(React.createElement(FolderTree, { root: '/repo' }));
  const fn = h.contextActions.current?.onOpenInTerminal as ((p: string[]) => void) | undefined;
  expect(fn).toBeTypeOf('function');
  fn!(paths);
}

beforeEach(() => {
  // 创建流程先等 workspace root 恢复(rootRestored);这里设为已恢复,Explorer 的 root 即 store 的 root。
  useWorkspaceStore.setState({ root: '/repo', rootRestored: true });
  h.create.mockReset();
  h.reveal.mockClear();
  h.openOrFocusPanel.mockReset();
  h.setPendingFocus.mockReset();
  h.notifyError.mockReset();
  h.contextActions.current = null;
});

afterEach(() => cleanup());

describe('Explorer 在终端中打开', () => {
  it('create 成功 → setPendingFocus(新 session id),不调通用 openOrFocusPanel', async () => {
    h.create.mockResolvedValue({ ok: true, data: { id: 't-1' } });
    openInTerminal('/repo/sub');
    await vi.waitFor(() => expect(h.setPendingFocus).toHaveBeenCalledWith('t-1'));
    expect(h.create).toHaveBeenCalledWith(
      expect.objectContaining({ cwd: '/repo/sub', workspaceRoot: '/repo' }),
    );
    expect(h.openOrFocusPanel).not.toHaveBeenCalled();
  });

  it('退出闸 CANCELLED → 静默(与其它新建终端入口一致),不提示、不聚焦', async () => {
    h.create.mockResolvedValue({ ok: false, code: 'TERMINAL_CREATE_CANCELLED', message: 'x' });
    openInTerminal('/repo/sub');
    await vi.waitFor(() => expect(h.create).toHaveBeenCalled());
    await Promise.resolve();
    expect(h.notifyError).not.toHaveBeenCalled();
    expect(h.setPendingFocus).not.toHaveBeenCalled();
  });

  // VSCode openInIntegratedTerminal(getMultiSelectedResources):多选时每个目录一个终端,文件取所在目录,同一目录只开一个。
  it('多选:每个目录新建一个终端(文件取所在目录,同一目录只开一个)', async () => {
    h.create.mockResolvedValue({ ok: true, data: { id: 't-1' } });
    openInTerminal('/repo/sub', '/repo/a.ts', '/repo/sub/b.ts', '/repo/lib', '/repo/c.ts');
    await vi.waitFor(() => expect(h.create).toHaveBeenCalledTimes(3));
    await new Promise((r) => setTimeout(r, 10));
    expect(h.create).toHaveBeenCalledTimes(3);
    expect(h.create.mock.calls.map((c) => (c[0] as { cwd: string }).cwd)).toEqual(['/repo/sub', '/repo', '/repo/lib']);
  });

  // 同一右键菜单的「在 Finder 中显示」:VSCode revealResourcesInOS 对每个选中资源 showItemInFolder。
  it('「在 Finder 中显示」多选:逐个显示', async () => {
    render(React.createElement(FolderTree, { root: '/repo' }));
    const reveal = h.contextActions.current?.onRevealInFinder as ((p: string[]) => void) | undefined;
    expect(reveal).toBeTypeOf('function');
    reveal!(['/repo/a.ts', '/repo/sub']);
    await vi.waitFor(() => expect(h.reveal).toHaveBeenCalledTimes(2));
    expect(h.reveal.mock.calls.map((c) => c[0])).toEqual(['/repo/a.ts', '/repo/sub']);
  });

  it('create 失败 → 错误提示,不请求聚焦', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.create.mockResolvedValue({ ok: false, code: 'TERMINAL_CREATE_FAILED', message: 'x' });
    openInTerminal('/repo/sub');
    await vi.waitFor(() => expect(h.notifyError).toHaveBeenCalledTimes(1));
    expect(h.setPendingFocus).not.toHaveBeenCalled();
    expect(h.openOrFocusPanel).not.toHaveBeenCalled();
  });
});
