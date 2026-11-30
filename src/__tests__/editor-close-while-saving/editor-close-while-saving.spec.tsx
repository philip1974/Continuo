// @vitest-environment jsdom
// BDD:慢盘上 ⌘S 后马上关闭 → 等进行中的保存结束再判脏,不弹过时的「是否保存」;「是否保存」框开着时 tab 变干净 → 自动继续关闭。
// 见同目录 README。
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  writeFile: vi.fn(),
  // 各编辑器组面板登记的动作(⌘S / ⌘W 经此调用;真实路径还要 dock api 找活动面板)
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
      readFile: vi.fn(async (p: string) => ({ ok: true, data: p.endsWith('a.ts') ? 'a' : p.endsWith('b.ts') ? 'b' : 'c' })),
      writeFile: mocks.writeFile,
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
  },
}));

import { createTab, editorGroupIdsOf, groupTabsOf, useEditorStore } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { closeAllEditors, closeEditorGroup, editorGroupCloseGuard } from '../../panels/Editor/editor-commands';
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

describe('等保存期间该 tab 算作关闭中(第八十八轮审计 A)', () => {
  const closeActive = () => act(() => void mocks.actions.get('editor:2')!.closeActiveTab());

  it('⌘S 写盘未完时连按 3 次 ⌘W → 每按一次关一个(后两次关掉其余 tab),写完后保存中的 tab 也关闭、内容已落盘', async () => {
    setup();
    const D = '/w/d.ts';
    act(() => st().openTab(createTab(D, 'c'))); // editor:2:B C D,活动 D(磁盘桩读 d.ts 得 'c')
    act(() => st().updateContent(D, 'changed'));
    const disk = slowDisk();
    let saved: Promise<unknown> | undefined;
    act(() => {
      saved = saveFile(D, editorFileDeps);
    });
    closeActive();
    closeActive();
    closeActive();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(groupTabIds('editor:2')).toEqual([D]); // 保存中的仍在,其余两次按键各关一个
    await disk.finish(true);
    await saved;
    expect(groupTabIds('editor:2')).toEqual([]);
    expect(document.querySelectorAll('.wm-modal-content')).toHaveLength(0);
    expect(mocks.writeFile.mock.calls[0]?.slice(0, 2)).toEqual([D, 'changed']);
  });

  it('单个编辑器组(组的 tab 列表不单独维护)同样每按一次关一个', async () => {
    setup();
    cleanup();
    act(() => st().removeGroup('editor:2', 'none'));
    act(() => st().openTab(createTab(B, 'b')));
    act(() => st().openTab(createTab(C, 'c'))); // editor:A B C,活动 C
    expect(editorGroupIdsOf(st())).toEqual(['editor']);
    expect(groupTabIds('editor')).toEqual([A, B, C]);
    render(<EditorPanel api={api('editor')} />);
    act(() => st().updateContent(C, 'changed'));
    const disk = slowDisk();
    act(() => {
      void saveFile(C, editorFileDeps);
    });
    const close = () => act(() => void mocks.actions.get('editor')!.closeActiveTab());
    close();
    close();
    close();
    expect(groupTabIds('editor')).toEqual([C]);
    await disk.finish(true);
    expect(groupTabIds('editor')).toEqual([]);
  });

  it('只有保存中的 tab → 再按 ⌘W 不动(不重复排队、不弹框);写完关闭', async () => {
    setup();
    act(() => st().closeTab(C, 'editor:2'));
    act(() => st().updateContent(B, 'changed'));
    const disk = slowDisk();
    act(() => {
      void saveFile(B, editorFileDeps);
    });
    closeActive();
    closeActive();
    expect(groupTabIds('editor:2')).toEqual([B]);
    await disk.finish(true);
    expect(groupTabIds('editor:2')).toEqual([]);
    expect(document.querySelectorAll('.wm-modal-content')).toHaveLength(0);
  });

  it('保存遇写保护弹出覆盖确认框 → 先不弹「是否保存」(不叠放);取消覆盖后才确认是否保存', async () => {
    setup();
    act(() => st().switchTab(B, { groupId: 'editor:2' }));
    act(() => st().updateContent(B, 'changed'));
    mocks.writeFile.mockReset();
    let resolveWrite: ((r: unknown) => void) | undefined;
    mocks.writeFile.mockImplementationOnce(() => new Promise((r) => (resolveWrite = r)));
    act(() => void mocks.actions.get('editor:2')!.save());
    closeActive();
    await vi.waitFor(() => expect(resolveWrite).toBeDefined());
    await act(async () => {
      resolveWrite!({ ok: false, code: 'FS_READONLY', message: 'read-only' });
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(await screen.findByText('File Is Read-Only')).toBeTruthy();
    expect(screen.queryByText(SAVE_B_TITLE)).toBeNull();
    expect(document.querySelectorAll('.wm-modal-content')).toHaveLength(1);
    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(screen.queryByText('File Is Read-Only')).toBeNull();
    expect(await screen.findByText(SAVE_B_TITLE)).toBeTruthy();
    expect(groupTabIds('editor:2')).toContain(B);
  });
});

describe('关闭编辑器组 / 全部关闭同样等保存失败弹出的覆盖确认框(第八十九轮审计 A)', () => {
  /** editor:2 里 ⌘S b.ts,写盘挂起;返回让写盘以写保护失败结束的函数(之后的写盘成功)。 */
  function saveBHitsReadonly(): () => Promise<void> {
    act(() => st().switchTab(B, { groupId: 'editor:2' }));
    act(() => st().updateContent(B, 'changed'));
    mocks.writeFile.mockReset();
    mocks.writeFile.mockResolvedValue({ ok: true, data: undefined });
    let resolveWrite: ((r: unknown) => void) | undefined;
    mocks.writeFile.mockImplementationOnce(() => new Promise((r) => (resolveWrite = r)));
    act(() => void mocks.actions.get('editor:2')!.save());
    return async () => {
      await vi.waitFor(() => expect(resolveWrite).toBeDefined());
      await act(async () => {
        resolveWrite!({ ok: false, code: 'FS_READONLY', message: 'read-only' });
        await new Promise((r) => setTimeout(r, 0));
      });
    };
  }

  it('「关闭编辑器组」:只弹覆盖框,不叠「是否保存」;取消覆盖后才确认是否保存', async () => {
    setup();
    const fail = saveBHitsReadonly();
    let done: Promise<void> | undefined;
    act(() => {
      done = closeEditorGroup('editor:2');
    });
    await fail();
    expect(await screen.findByText('File Is Read-Only')).toBeTruthy();
    expect(screen.queryByText(SAVE_B_TITLE)).toBeNull();
    expect(document.querySelectorAll('.wm-modal-content')).toHaveLength(1);
    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(await screen.findByText(SAVE_B_TITLE)).toBeTruthy();
    expect(document.querySelectorAll('.wm-modal-content')).toHaveLength(1);
    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
      await done;
    });
    expect(groupTabIds('editor:2')).toContain(B);
  });

  it('全部关闭(从另一个组发起,覆盖框在 b.ts 所在的组):只弹覆盖框;覆盖写成后不再问,全部关闭', async () => {
    setup();
    const fail = saveBHitsReadonly();
    act(() => st().switchTab(A, { groupId: 'editor' }));
    let done: Promise<void> | undefined;
    act(() => {
      done = closeAllEditors(true);
    });
    await fail();
    expect(await screen.findByText('File Is Read-Only')).toBeTruthy();
    expect(screen.queryByText(SAVE_B_TITLE)).toBeNull();
    expect(document.querySelectorAll('.wm-modal-content')).toHaveLength(1);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Overwrite' }));
      await new Promise((r) => setTimeout(r, 0));
    });
    await act(async () => {
      await done;
    });
    expect(document.querySelectorAll('.wm-modal-content')).toHaveLength(0);
    expect(st().tabs).toEqual([]);
    expect(mocks.writeFile.mock.calls[1]?.slice(0, 2)).toEqual([B, 'changed']);
  });
});

describe('⌘W 正在等保存时再关闭编辑器组 / 全部关闭:同一文档只问一次(第九十轮审计 A)', () => {
  const modals = () => document.querySelectorAll('.wm-modal-content');
  /** editor:2 里 b.ts 脏、⌘S 写盘挂起,随后 ⌘W;返回让写盘失败结束(仍脏)的函数。 */
  function saveBThenCmdW(): () => Promise<void> {
    act(() => st().switchTab(B, { groupId: 'editor:2' }));
    act(() => st().updateContent(B, 'changed'));
    const disk = slowDisk();
    act(() => {
      void saveFile(B, editorFileDeps);
    });
    act(() => void mocks.actions.get('editor:2')!.closeActiveTab());
    return () => disk.finish(false);
  }

  for (const [name, start] of [
    ['全部关闭', () => closeAllEditors(true)],
    ['dock 组 ×(关闭守卫)', () => editorGroupCloseGuard('editor:2')],
    ['「关闭编辑器组」命令', () => closeEditorGroup('editor:2')],
  ] as const) {
    it(`${name}:保存失败后只弹一个「是否保存」;「不保存」后不留残留框`, async () => {
      setup();
      const fail = saveBThenCmdW();
      let done: Promise<unknown> | boolean | undefined;
      act(() => {
        done = start();
      });
      await fail();
      expect(await screen.findByText(SAVE_B_TITLE)).toBeTruthy();
      expect(modals()).toHaveLength(1);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: "Don't Save" }));
        await new Promise((r) => setTimeout(r, 0));
      });
      await act(async () => {
        await done;
      });
      expect(modals()).toHaveLength(0);
      expect(screen.queryByText(SAVE_B_TITLE)).toBeNull();
    });
  }

  it('取消 → 两处关闭都不进行(同一次确认),不再弹第二个框', async () => {
    setup();
    const fail = saveBThenCmdW();
    let done: Promise<void> | undefined;
    act(() => {
      done = closeAllEditors(true);
    });
    await fail();
    expect(await screen.findByText(SAVE_B_TITLE)).toBeTruthy();
    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
      await done;
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(modals()).toHaveLength(0);
    expect(groupTabIds('editor:2')).toContain(B);
  });
});

describe('「是否保存」框列出的 tab 全都已被关掉 → 按取消收起,不留残留框', () => {
  it('关闭 tab 的确认框:tab 在本组被关掉 → 框收起', async () => {
    setup();
    act(() => st().updateContent(B, 'changed'));
    await clickCloseB();
    expect(await screen.findByText(SAVE_B_TITLE)).toBeTruthy();
    act(() => st().closeTab(B, 'editor:2'));
    expect(screen.queryByText(SAVE_B_TITLE)).toBeNull();
  });

  it('关闭编辑器组的确认框:文档被关掉 → 框收起,按取消结算(组不关)', async () => {
    setup();
    act(() => st().updateContent(B, 'changed'));
    let verdict: Promise<boolean> | boolean = true;
    act(() => {
      verdict = editorGroupCloseGuard('editor:2');
    });
    expect(await screen.findByText(SAVE_B_TITLE)).toBeTruthy();
    act(() => st().closeTab(B, 'editor:2'));
    expect(await verdict).toBe(false);
    expect(screen.queryByText(SAVE_B_TITLE)).toBeNull();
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
