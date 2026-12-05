// @vitest-environment jsdom
// BDD: editor-navigation-history —— 批量关闭(右键「关闭其他 / 右侧 / 已保存 / 全部」、全部关闭)不把中途临时激活的 tab 记进导航历史:
// 先关非活动的、最后关活动的(VSCode editorGroupView doCloseEditors / doCloseAllEditors)。见同目录 README「记录时机」。
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTab, groupActiveTabIdOf, groupTabsOf, useEditorStore } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { closeAllEditors } from '../../panels/Editor/editor-commands';
import { installNavigationHistory, navigationStack, resetNavigationHistory } from '../../panels/Editor/navigation-history';
import { setLocale } from '../../i18n';

vi.mock('../../panels/Editor/CodeEditor', () => ({
  CodeEditor: ({ value }: { value: string }) => <div data-testid="code-editor">{value}</div>,
}));
vi.mock('../../panels/Editor/MilkdownEditor', () => ({
  MilkdownEditor: () => <div data-testid="milkdown-editor" />,
}));
vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: vi.fn(async () => ({ ok: true, data: 'orig' })),
      writeFile: vi.fn(async () => ({ ok: true, data: undefined })),
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
  },
}));
vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

const [R, A, B] = ['/w/README.ts', '/w/a.ts', '/w/b.ts'] as const;
const st = () => useEditorStore.getState();
const paths = (): string[] => navigationStack().entries.map((e) => e.path);
const ids = (): string[] => groupTabsOf(st(), 'editor').map((t) => t.id);

async function settle() {
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

let uninstall: () => void = () => {};
beforeEach(() => {
  setLocale('en');
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    mode: 'source',
  });
  resetNavigationHistory();
  uninstall = installNavigationHistory();
  // README、a、b 依次打开,再点 b、点 a(a 活动;组内 MRU:a、b、README)
  for (const p of [R, A, B]) st().openTab(createTab(p, 'orig'));
  st().switchTab(B);
  st().switchTab(A);
});
afterEach(() => {
  uninstall();
  cleanup();
});

describe('批量关闭:中途接替的 tab 不进导航历史', () => {
  it('a 活动时在 README 上右键「关闭其他」→ 历史里没有 b 这条,后退第一次回到 a', async () => {
    render(<EditorPanel />);
    await screen.findByTestId('code-editor');
    const before = paths();
    expect(before.at(-1)).toBe(A);
    const el = screen.getByRole('tab', { name: /README\.ts/ });
    el.focus();
    fireEvent.contextMenu(el);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Close Others' }));
    await settle();
    expect(ids()).toEqual([R]);
    expect(groupActiveTabIdOf(st(), 'editor')).toBe(R);
    // 只多了 README 一条(关掉活动的 a 后接替的);中途没有临时激活 b
    expect(paths()).toEqual([...before, R]);
  });

  it('全部关闭(README 固定,留下)→ 同样只记最终接替的 README', async () => {
    st().pinEditor(R, 'editor');
    const before = paths();
    await act(async () => {
      await closeAllEditors(false);
    });
    expect(ids()).toEqual([R]);
    expect(paths()).toEqual([...before, R]);
  });
});
