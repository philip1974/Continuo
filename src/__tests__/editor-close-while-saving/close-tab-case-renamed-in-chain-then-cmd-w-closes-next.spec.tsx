// @vitest-environment jsdom
// BDD: editor-close-while-saving / macOS(大小写不敏感卷),b.ts、a.ts 开着(活动 a.ts)。a.ts 另存为 A.ts(只改大小写:写原路径后改名),
// 写盘在途时又 ⌘S(排在另存为之后),随后点 a.ts 的 ×(等保存结束再关)。另存为完成后 tab 换成 A.ts 的 id,链里的 ⌘S 接着写盘。
// 此时再按 ⌘W:A.ts 已在关闭中,应改关它关掉后会成为活动的 b.ts(同目录 README「连按 ⌘W 每按一次关一个」)。0a9f933fb 只把
// tabCloseWaits 的 id 换成新 id,面板里等待批次的键仍是旧 id a.ts → A.ts 不算关闭中,⌘W 又对 A.ts 发起关闭,b.ts 没关。
// 期望:⌘S 写完后两个 tab 都关闭。VSCode 依据:正在保存的编辑器直接关闭,下一个立即成为活动的,再按 ⌘W 关掉它;另存为改名后
// 编辑器仍是同一个,关闭状态不因换了资源名而失效。(边界审计第 252 轮)(边界审计第 252 轮)
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  actions: new Map<string, { save: () => Promise<void>; closeActiveTab: () => boolean }>(),
}));
vi.mock('../../panels/Editor/editor-commands', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../../panels/Editor/editor-commands')>();
  return {
    ...orig,
    registerEditorPanelActions: (actions: Parameters<typeof orig.registerEditorPanelActions>[0], groupId?: string) => {
      mocks.actions.set(groupId ?? 'editor', actions);
      return orig.registerEditorPanelActions(actions, groupId);
    },
  };
});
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
      readFile: vi.fn(async () => ({ ok: true, data: 'x' })),
      writeFile: vi.fn(async () => ({ ok: true, data: undefined })),
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
  },
}));

import { createTab, groupTabsOf, useEditorStore } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { saveTabAs, type SaveAsDeps } from '../../panels/Editor/save-as';
import { saveFile, type EditorFileDeps } from '../../panels/Editor/editor-file-actions';
import { setLocale, t } from '../../i18n';

const A = '/w/a.ts';
const A_CASE = '/w/A.ts';
const B = '/w/b.ts';
const st = () => useEditorStore.getState();
const disk = new Map<string, { name: string; ino: number; content: string }>();
const gates: Array<{ kind: string; go: () => void }> = [];
const leaf = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const writeFile = (p: string, c: string) =>
  new Promise<{ ok: true; data: undefined }>((resolve) => {
    gates.push({ kind: 'write:' + leaf(p), go: () => {
      const e = disk.get(p.toLowerCase());
      if (e) e.content = c; else disk.set(p.toLowerCase(), { name: leaf(p), ino: 50, content: c });
      resolve({ ok: true, data: undefined });
    } });
  });
const readFile = async (p: string) => {
  const e = disk.get(p.toLowerCase());
  return e === undefined ? { ok: false as const, code: 'FS_NOT_FOUND', message: 'missing' } : { ok: true as const, data: e.content };
};
const stat = async (p: string) => {
  const e = disk.get(p.toLowerCase());
  return e === undefined
    ? { ok: false as const, code: 'FS_NOT_FOUND', message: 'missing' }
    : { ok: true as const, data: { mtimeMs: 1, size: e.content.length, ino: e.ino, dev: 1 } };
};
const listDir = async (p: string) => ({
  ok: true as const,
  data: (p === '/' ? ['w'] : [...disk.values()].map((e) => e.name)).map((name) => ({ name, path: `${p === '/' ? '' : p}/${name}`, isDirectory: p === '/' })),
});
const deps = {
  showSaveDialog: async () => ({ ok: true, data: A_CASE }),
  writeFile, readFile,
  copyFile: async () => ({ ok: true, data: undefined }),
  rename: (p: string, l: string) => new Promise((resolve) => {
    gates.push({ kind: 'rename', go: () => { const e = disk.get(p.toLowerCase()); if (e) e.name = l; resolve({ ok: true, data: `/w/${l}` }); } });
  }),
  stat, listDir,
} as unknown as SaveAsDeps;
const fdeps = { fs: { readFile, writeFile, stat, listDir } } as unknown as EditorFileDeps;
const release = async (kind: string) => {
  await vi.waitFor(() => expect(gates.map((g) => g.kind)).toContain(kind));
  await act(async () => {
    gates.splice(gates.findIndex((g) => g.kind === kind), 1)[0]!.go();
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  });
};

beforeEach(() => {
  setLocale('en');
  Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
  disk.clear(); gates.length = 0;
  disk.set(A, { name: 'a.ts', ino: 8, content: 'a' });
  disk.set(B, { name: 'b.ts', ino: 9, content: 'b' });
  useEditorStore.setState({
    tabs: [], activeTabId: null, groups: [{ id: 'editor', tabIds: [], activeTabId: null }], activeGroupId: 'editor',
    groupMru: ['editor'], stickyTabs: new Map(), previewTabs: new Map(), tabMru: new Map(), mode: 'source', viewRefs: new Map(),
  });
  st().openTab(createTab(B, 'b'));
  st().openTab(createTab(A, 'a'));
});
afterEach(() => cleanup());

const ids = () => groupTabsOf(st(), 'editor').map((x) => x.id);

it('链里改名换了 id 后,关闭中的 tab 仍算关闭中:再按 ⌘W 关下一个', async () => {
  render(<EditorPanel api={{ id: 'editor', onDidLocationChange: () => ({ dispose: () => {} }) }} />);
  act(() => st().updateContent(A, 'a2'));
  act(() => void saveTabAs(A, deps, 'editor'));
  await vi.waitFor(() => expect(gates.map((g) => g.kind)).toContain('write:a.ts'));
  act(() => st().updateContent(A, 'a3'));
  act(() => void saveFile(A, fdeps));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t('shell.tab.close', { title: 'a.ts' }) }));
  });
  await release('write:a.ts');
  await release('rename');
  expect(ids()).toEqual([B, A_CASE]);
  act(() => void mocks.actions.get('editor')!.closeActiveTab());
  await release('write:A.ts');
  expect(disk.get(A)?.content).toBe('a3');
  await vi.waitFor(() => expect(ids()).toEqual([]));
});
