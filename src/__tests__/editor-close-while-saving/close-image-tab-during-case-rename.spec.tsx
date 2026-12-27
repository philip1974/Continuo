// @vitest-environment jsdom
// BDD: editor-close-while-saving / macOS(大小写不敏感卷),图片 p.png 开着(非活动 tab)。把它另存为 P.png(只差大小写 = 同一文件,走改名),
// 改名还在途时点 p.png 的 tab ×。a8a053cd3 起图片的改名排进保存串行链,关闭先等它结束;改名完成后 tab 已换成 P.png 的 id,
// 等待结束后按旧 id p.png 推进关闭 → 什么也没关,tab 以新名字留下,用户的关闭被吞掉。
// 期望:用户点过 ×,改名完成后这个 tab 关闭(磁盘照常改名)。a8a053cd3^ 图片改名不在链里,× 立即关闭。
// VSCode 依据:editorGroupView.closeEditor 不因保存 / 另存为在途而放弃关闭(正在保存的编辑器直接关闭);另存为改名后
// 编辑器仍是同一个,关闭请求不会因换了资源名而失效。(边界审计第 251 轮)
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../panels/Editor/CodeEditor', () => ({
  CodeEditor: ({ value }: { value: string }) => <div data-testid="code-editor">{value}</div>,
}));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: vi.fn(async () => ({ ok: true, data: 'a' })),
      writeFile: vi.fn(async () => ({ ok: true, data: undefined })),
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
  },
}));

import { createTab, groupTabsOf, useEditorStore } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { saveTabAs, type SaveAsDeps } from '../../panels/Editor/save-as';
import { setLocale, t } from '../../i18n';

const A = '/work/a.ts';
const P = '/work/p.png';
const P_CASE = '/work/P.png';
const st = () => useEditorStore.getState();
// 大小写不敏感的卷:按小写键存,name = 磁盘上的拼写
const disk = new Map<string, { name: string; ino: number }>();
const pendingRenames: Array<() => void> = [];

const deps: SaveAsDeps = {
  showSaveDialog: async () => ({ ok: true, data: P_CASE }),
  writeFile: async () => ({ ok: true, data: undefined }),
  copyFile: async () => ({ ok: true, data: undefined }),
  readFile: async () => ({ ok: true, data: 'png-p' }),
  rename: (p, leaf) =>
    new Promise((resolve) => {
      pendingRenames.push(() => {
        const e = disk.get(p.toLowerCase());
        if (e !== undefined) e.name = leaf;
        resolve({ ok: true, data: `/work/${leaf}` });
      });
    }),
  stat: async (p) => {
    const e = disk.get(p.toLowerCase());
    return e === undefined
      ? { ok: false, code: 'FS_NOT_FOUND', message: 'missing' }
      : { ok: true, data: { mtimeMs: 1, size: 1, ino: e.ino, dev: 1 } };
  },
  listDir: async (p) => ({
    ok: true,
    data: (p === '/' ? ['work'] : [...disk.values()].map((e) => e.name)).map((name) => ({
      name,
      path: `${p === '/' ? '' : p}/${name}`,
      isDirectory: p === '/',
    })),
  }),
};

beforeEach(() => {
  setLocale('en');
  Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
  disk.clear();
  pendingRenames.length = 0;
  disk.set(P, { name: 'p.png', ino: 8 });
  disk.set(A, { name: 'a.ts', ino: 9 });
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    groupMru: ['editor'],
    stickyTabs: new Map(),
    previewTabs: new Map(),
    tabMru: new Map(),
    mode: 'source',
    viewRefs: new Map(),
  });
  st().openTab(createTab(P, 'png-p'));
  st().openTab(createTab(A, 'a'));
});
afterEach(() => cleanup());

it('图片只改大小写的另存为改名在途时点 tab × → 改名完成后该 tab 关闭', async () => {
  render(<EditorPanel api={{ id: 'editor', onDidLocationChange: () => ({ dispose: () => {} }) }} />);
  let saving: Promise<unknown> | undefined;
  act(() => {
    saving = saveTabAs(P, deps, 'editor');
  });
  await vi.waitFor(() => expect(pendingRenames).toHaveLength(1));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t('shell.tab.close', { title: 'p.png' }) }));
  });
  await act(async () => {
    pendingRenames.shift()!();
    await saving;
    await new Promise((r) => setTimeout(r, 0));
  });
  expect(disk.get(P)?.name).toBe('P.png');
  await vi.waitFor(() => expect(groupTabsOf(st(), 'editor').map((x) => x.id)).toEqual([A]));
});
