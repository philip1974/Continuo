// @vitest-environment jsdom
// BDD: workspace-search / Linux 上「包含 / 排除的文件」glob 按文件名原样匹配,不做 Unicode 规范化折叠:café.md 的 NFC 与 NFD 两种写法
//   是两个不同文件,排除框写 NFC 的 `café.md` 只排除 NFC 那个,NFD 那个照常出结果;包含框写 NFC 的 `café.md` 只包含 NFC 那个。
//   VSCode 在 Linux 上把 glob 原样交给 ripgrep(按字节匹配)、已打开编辑器按 glob.match(fsPath) 过滤,都不做规范化;NFC 归一只为
//   macOS(文件名读出即 NFC)。兄弟修复:3f2373d5f(搜索 relPath 的 NFC 归一只在 macOS)、aa500f945(git 装饰同)。(边界审计第 263 轮)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pinNavigatorPlatform } from '../_helpers/navigator-platform';

const h = vi.hoisted(() => ({ listener: null as ((e: unknown) => void) | null }));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    search: {
      start: vi.fn(async () => ({ ok: true })),
      cancel: vi.fn(async () => ({ ok: true })),
      onEvent: (cb: (e: unknown) => void) => {
        h.listener = cb;
        return () => {
          h.listener = null;
        };
      },
    },
  },
}));
vi.mock('@/plugins/co-app', () => ({ coApp: { editor: { openFile: vi.fn() } }, openFileInEditor: vi.fn() }));

import { useWorkspaceStore } from '@/stores/workspace.store';
import { createTab, useEditorStore } from '@/stores/editor.store';
import { __resetSearchForTest, useSearchStore } from '@/panels/Search/search-store';

const NFC_NAME = 'caf\u00e9.md';
const NFD_NAME = 'cafe\u0301.md';
const NFC = `/w/${NFC_NAME}`;
const NFD = `/w/${NFD_NAME}`;

function search(include: string, exclude: string): readonly string[] {
  useSearchStore.getState().setInclude(include);
  useSearchStore.getState().setExclude(exclude);
  useSearchStore.getState().setPattern('foo');
  useSearchStore.getState().searchNow();
  h.listener!({ searchId: 'search-1', kind: 'files', files: [] });
  h.listener!({ searchId: 'search-1', kind: 'done', limitHit: false, filesLimitHit: false });
  return useSearchStore.getState().files.map((f) => f.path);
}

beforeEach(() => {
  vi.useFakeTimers();
  useWorkspaceStore.setState({ root: '/w' });
  useEditorStore.setState({ tabs: [createTab(NFC, 'foo\n'), createTab(NFD, 'foo\n')], activeTabId: null });
});
afterEach(() => {
  __resetSearchForTest();
  vi.useRealTimers();
  useWorkspaceStore.setState({ root: null });
  useEditorStore.setState({ tabs: [], activeTabId: null });
});

describe('Linux:包含 / 排除 glob 不折叠 Unicode 规范化', () => {
  pinNavigatorPlatform('Linux x86_64');

  it('排除 NFC 的 café.md → 只排除 NFC 文件,NFD 文件仍在结果里', () => {
    expect(search('', NFC_NAME)).toEqual([NFD]);
  });

  it('包含 NFC 的 café.md → 只包含 NFC 文件', () => {
    expect(search(NFC_NAME, '')).toEqual([NFC]);
  });
});
