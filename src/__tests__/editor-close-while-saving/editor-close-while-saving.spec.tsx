// @vitest-environment jsdom
// BDD:慢盘上 ⌘S 后马上关闭 → 等进行中的保存结束再判脏,不弹过时的「是否保存」;「是否保存」框开着时 tab 变干净 → 自动继续关闭。
// 见同目录 README。
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ writeFile: vi.fn() }));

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
      readFile: vi.fn(async (p: string) => ({ ok: true, data: p.endsWith('a.ts') ? 'a' : p.endsWith('b.ts') ? 'b' : 'c' })),
      writeFile: mocks.writeFile,
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
  },
}));

import { createTab, editorGroupIdsOf, groupTabsOf, useEditorStore } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { closeEditorGroup, editorGroupCloseGuard } from '../../panels/Editor/editor-commands';
import { saveFile } from '../../panels/Editor/editor-file-actions';
import { editorFileDeps } from '../../panels/Editor/editor-file-deps';
import { setLocale, t } from '../../i18n';

const A = '/w/a.ts';
const B = '/w/b.ts';
const C = '/w/c.ts';
const st = () => useEditorStore.getState();
const SAVE_B_TITLE = 'Do you want to save the changes you made to b.ts?';

function api(id: string) {
  return { id, onDidLocationChange: () => ({ dispose: () => {} }) };
}

/** editor: A;editor:2: B C(活动 tab C)。 */
function setup(): void {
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
  st().openTab(createTab(A, 'a'));
  st().splitGroup('editor', 'editor:2', null);
  st().openTab(createTab(B, 'b'));
  st().openTab(createTab(C, 'c'));
  render(
    <div>
      <EditorPanel api={api('editor')} />
      <EditorPanel api={api('editor:2')} />
    </div>,
  );
}

/** 慢盘:写盘挂起,直到调用返回的 finish(ok)(保存先读盘比对,写盘稍后才发起)。 */
function slowDisk(): { finish: (ok: boolean) => Promise<void> } {
  let resolveWrite: ((r: unknown) => void) | undefined;
  mocks.writeFile.mockImplementationOnce(() => new Promise((r) => (resolveWrite = r)));
  return {
    finish: async (ok) => {
      await vi.waitFor(() => expect(resolveWrite).toBeDefined());
      await act(async () => {
        resolveWrite!(ok ? { ok: true, data: undefined } : { ok: false, code: 'FS_EACCES', message: 'denied' });
        await new Promise((r) => setTimeout(r, 0));
      });
    },
  };
}

/** b.ts 的 tab ×。 */
async function clickCloseB(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t('shell.tab.close', { title: 'b.ts' }) }));
  });
}

const groupTabIds = (groupId: string) => groupTabsOf(st(), groupId).map((t) => t.id);

beforeEach(() => {
  setLocale('en');
  mocks.writeFile.mockReset();
  mocks.writeFile.mockResolvedValue({ ok: true, data: undefined });
});
afterEach(() => cleanup());

describe('关闭前等该 tab 进行中的保存(VSCode:脏且不在保存中才确认)', () => {
  it('⌘S 写盘未完时关闭 tab → 不弹「是否保存」;写完后 tab 关闭,内容已落盘', async () => {
    setup();
    act(() => st().updateContent(B, 'changed'));
    const disk = slowDisk();
    let saved: Promise<unknown> | undefined;
    act(() => {
      saved = saveFile(B, editorFileDeps);
    });
    await clickCloseB();
    expect(screen.queryByText(SAVE_B_TITLE)).toBeNull();
    expect(groupTabIds('editor:2')).toContain(B); // 保存中:先不关
    await disk.finish(true);
    await saved;
    expect(screen.queryByText(SAVE_B_TITLE)).toBeNull();
    expect(groupTabIds('editor:2')).toEqual([C]);
    expect(mocks.writeFile.mock.calls[0]?.slice(0, 2)).toEqual([B, 'changed']);
  });

  it('保存失败(仍脏)→ 写盘结束后照常弹「是否保存」', async () => {
    setup();
    act(() => st().updateContent(B, 'changed'));
    const disk = slowDisk();
    act(() => {
      void saveFile(B, editorFileDeps);
    });
    await clickCloseB();
    expect(screen.queryByText(SAVE_B_TITLE)).toBeNull();
    await disk.finish(false);
    expect(await screen.findByText(SAVE_B_TITLE)).toBeTruthy();
    expect(groupTabIds('editor:2')).toContain(B);
  });

  it('关闭编辑器组(dock tab × 的关闭守卫)时文档在保存中 → 等写完,不弹框,放行', async () => {
    setup();
    act(() => st().updateContent(B, 'changed'));
    const disk = slowDisk();
    act(() => {
      void saveFile(B, editorFileDeps);
    });
    let verdict: Promise<boolean> | boolean = false;
    act(() => {
      verdict = editorGroupCloseGuard('editor:2');
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.queryByText(SAVE_B_TITLE)).toBeNull();
    await disk.finish(true);
    expect(await verdict).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('「关闭编辑器组」命令同样等保存:写完后组里的编辑器全部关闭,不弹框', async () => {
    setup();
    act(() => st().updateContent(B, 'changed'));
    const disk = slowDisk();
    act(() => {
      void saveFile(B, editorFileDeps);
    });
    let done: Promise<void> | undefined;
    act(() => {
      done = closeEditorGroup('editor:2');
    });
    await disk.finish(true);
    await act(async () => {
      await done;
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(groupTabIds('editor:2')).toEqual([]);
  });
});

describe('「是否保存」框开着时 tab 变干净(别处的保存写完了)→ 自动收起并继续关闭', () => {
  it('关闭 tab 的确认框 → 框收起,tab 关闭', async () => {
    setup();
    act(() => st().updateContent(B, 'changed'));
    await clickCloseB();
    expect(await screen.findByText(SAVE_B_TITLE)).toBeTruthy();
    act(() => st().markSaved(B, 'changed'));
    expect(screen.queryByText(SAVE_B_TITLE)).toBeNull();
    expect(groupTabIds('editor:2')).toEqual([C]);
    expect(mocks.writeFile).not.toHaveBeenCalled();
  });

  it('关闭编辑器组的确认框 → 框收起,放行', async () => {
    setup();
    act(() => st().updateContent(B, 'changed'));
    let verdict: Promise<boolean> | boolean = false;
    act(() => {
      verdict = editorGroupCloseGuard('editor:2');
    });
    expect(await screen.findByText(SAVE_B_TITLE)).toBeTruthy();
    act(() => st().markSaved(B, 'changed'));
    expect(await verdict).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(editorGroupIdsOf(st())).toEqual(['editor', 'editor:2']);
  });

  it('仍脏(只是内容变了)→ 框保持', async () => {
    setup();
    act(() => st().updateContent(B, 'changed'));
    await clickCloseB();
    expect(await screen.findByText(SAVE_B_TITLE)).toBeTruthy();
    act(() => st().updateContent(B, 'changed again'));
    expect(screen.getByText(SAVE_B_TITLE)).toBeTruthy();
    expect(groupTabIds('editor:2')).toContain(B);
  });
});
