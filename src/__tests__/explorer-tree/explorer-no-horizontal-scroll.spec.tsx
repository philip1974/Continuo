// @vitest-environment jsdom
// BDD: explorer-tree「深层缩进不横向滚动」—— VSCode `workbench.list.horizontalScrolling` 默认 false:列表行
// `.monaco-list-row { overflow: hidden }`(list.css),缩进超出侧栏宽度的部分裁掉,列表不出现横向滚动、聚焦深层行不横滚。
// 资源管理器行的缩进是行的 paddingLeft,超过列表宽时行(border-box)被撑宽 → 由行的容器(role=tree)横向裁切
// (overflow-x: clip:不可被程序滚动;纵向保持 visible,重命名校验提示浮在下一行之上不被裁)。真实布局见 e2e
// explorer-deep-indent-no-hscroll(jsdom 无布局,这里只验容器裁切类)。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import type { FileEntry } from '../../lib/fs/types';

const entries: FileEntry[] = [{ path: '/work/a.ts', name: 'a.ts', isDirectory: false }];

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      listDir: vi.fn(async (p: string) => ({ ok: true, data: p === '/work' ? entries : [] })),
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
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: (_key: string, fallback: unknown) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Explorer/ExplorerHeader', () => ({ ExplorerHeader: () => null }));

import { FolderTree } from '../../panels/Explorer/FolderTree';

afterEach(cleanup);

describe('资源管理器 · 深层缩进不横向滚动', () => {
  it('行的容器(role=tree)横向裁切溢出(overflow-x-clip),纵向不裁', async () => {
    const { container } = render(<FolderTree root="/work" />);
    await waitFor(() => expect(container.querySelector('[title="/work/a.ts"]')).not.toBeNull());
    const tree = container.querySelector('[data-explorer-file-tree]') as HTMLElement;
    expect(tree.getAttribute('role')).toBe('tree');
    const cls = tree.className.split(' ');
    expect(cls).toContain('overflow-x-clip');
    expect(cls.some((c) => c === 'overflow-hidden' || c === 'overflow-y-hidden' || c === 'overflow-clip')).toBe(false);
  });
});
