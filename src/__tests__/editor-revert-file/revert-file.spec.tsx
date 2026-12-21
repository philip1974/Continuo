// @vitest-environment jsdom
// BDD: 还原文件(workbench.action.files.revert)与磁盘冲突时「放弃更改并重新加载」。见同目录 README。
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEditorStore } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import {
  REVERT_COMMAND_ID,
  editorCommandSpecs,
  revertActiveEditor,
  saveActiveEditor,
} from '../../panels/Editor/editor-commands';
import { t } from '../../i18n';
import { editorTabTitle } from '../../panels/Editor/untitled';
import {
  parseSearchEditorContent,
  serializeSearchConfiguration,
} from '../../panels/SearchEditor/search-editor-serialization';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';

const mocks = vi.hoisted(() => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
  error: vi.fn(),
  milkdownMounts: 0,
  milkdownProps: [] as Array<{ value?: string; reloadEpoch?: number }>,
}));

vi.mock('../../panels/Editor/CodeEditor', () => ({
  CodeEditor: ({ value }: { value: string }) => <div data-testid="code-editor">{value}</div>,
}));
vi.mock('../../panels/Editor/MilkdownEditor', async () => {
  const { useEffect } = await import('react');
  return {
    MilkdownEditor: (props: { value?: string; reloadEpoch?: number }) => {
      useEffect(() => {
        mocks.milkdownMounts += 1;
      }, []);
      mocks.milkdownProps.push(props);
      return <div data-testid="milkdown-editor" />;
    },
  };
});
vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: mocks.readFile,
      writeFile: mocks.writeFile,
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
  },
}));
vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: mocks.error, info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const PATH = '/work/a.ts';

beforeEach(() => {
  vi.clearAllMocks();
  // 磁盘上已是别人的版本
  mocks.readFile.mockResolvedValue({ ok: true, data: 'theirs' });
  mocks.writeFile.mockResolvedValue({ ok: true, data: undefined });
  useEditorStore.setState({
    tabs: [{ id: PATH, filePath: PATH, content: 'mine', originalContent: 'orig', dirty: true }],
    activeTabId: PATH,
    mode: 'source',
  });
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function click(el: HTMLElement) {
  await act(async () => {
    fireEvent.click(el);
  });
}

const tab = () => useEditorStore.getState().tabs[0];
const revertButton = () => screen.getByRole('button', { name: t('panels.editor.disk_changed_revert') });

async function saveIntoConflict() {
  render(<EditorPanel />);
  await screen.findByTestId('code-editor');
  // ⌘S(workbench.action.files.save)经面板注册的保存实现
  await act(async () => {
    await saveActiveEditor();
  });
  expect(screen.getByText(t('panels.editor.disk_changed_title'))).toBeTruthy();
}

describe('磁盘冲突:覆盖 / 放弃更改并重新加载 / 取消', () => {
  it('覆盖确认框提供「放弃更改并重新加载」', async () => {
    await saveIntoConflict();
    const labels = Array.from(screen.getByRole('alertdialog').querySelectorAll('button')).map((b) => b.textContent);
    expect(labels).toEqual([
      // 「比较」见 src/__tests__/editor-save-conflict-compare/
      t('panels.editor.disk_changed_compare'),
      t('panels.editor.disk_changed_revert'),
      t('panels.explorer.confirm.cancel'),
      t('panels.editor.disk_changed_confirm'),
    ]);
  });

  it('放弃更改并重新加载 → 不写盘,tab 内容换成磁盘版本且不再脏,确认框关闭', async () => {
    await saveIntoConflict();
    const epoch = tab()?.reloadEpoch ?? 0;
    await click(revertButton());
    expect(mocks.writeFile).not.toHaveBeenCalled();
    expect(tab()).toMatchObject({ content: 'theirs', originalContent: 'theirs', dirty: false });
    // Milkdown 视图靠 reloadEpoch 重挂拿新内容(与外部同步同一路径)
    expect(tab()?.reloadEpoch).toBe(epoch + 1);
    expect(screen.queryByText(t('panels.editor.disk_changed_title'))).toBeNull();
    expect(screen.getByTestId('code-editor').textContent).toBe('theirs');
  });

  it('放弃更改并重新加载时读盘失败 → 提示带文件名与原因,tab 仍脏', async () => {
    await saveIntoConflict();
    mocks.readFile.mockResolvedValue({ ok: false, code: 'FS_DENIED', message: 'EACCES' });
    await click(revertButton());
    expect(mocks.error).toHaveBeenCalledWith(
      t('panels.editor.revert_failed', { name: 'a.ts', message: t('errors.FS_DENIED') }),
      { code: 'FS_DENIED' },
    );
    expect(tab()).toMatchObject({ content: 'mine', dirty: true });
  });

  it('来自关闭脏 tab 的「保存」遇冲突 → 放弃更改并重新加载后关闭该 tab', async () => {
    render(<EditorPanel />);
    await screen.findByTestId('code-editor');
    fireEvent.click(screen.getByRole('button', { name: t('shell.tab.close', { title: 'a.ts' }) }));
    await click(screen.getByRole('button', { name: t('common.save') }));
    await click(revertButton());
    expect(mocks.writeFile).not.toHaveBeenCalled();
    expect(useEditorStore.getState().tabs).toHaveLength(0);
  });
});

describe('还原文件命令 workbench.action.files.revert', () => {
  it('注册为「文件」分类命令,无默认快捷键,三语标题', () => {
    const spec = editorCommandSpecs('mac').find((s) => s.id === REVERT_COMMAND_ID);
    expect(REVERT_COMMAND_ID).toBe('workbench.action.files.revert');
    expect(spec?.hotkey).toBeUndefined();
    expect(spec?.categoryKey).toBe('commands.file.category');
    const k = spec!.titleKey as keyof typeof en;
    expect(en[k]).toBe('Revert File');
    expect(zh[k]).toBe('还原文件');
    expect(ko[k]).toBeTruthy();
  });

  it('把活动 tab 重置为磁盘内容(dirty → clean)', async () => {
    await act(async () => {
      await revertActiveEditor();
    });
    expect(mocks.readFile).toHaveBeenCalledWith(PATH);
    expect(tab()).toMatchObject({ content: 'theirs', originalContent: 'theirs', dirty: false });
    expect(mocks.writeFile).not.toHaveBeenCalled();
  });

  it('磁盘内容与上次加载相同时也丢弃未保存的修改', async () => {
    mocks.readFile.mockResolvedValue({ ok: true, data: 'orig' });
    await act(async () => {
      await revertActiveEditor();
    });
    expect(tab()).toMatchObject({ content: 'orig', dirty: false });
  });

  it('读盘失败(如已换成目录)→ 提示错误,tab 内容与脏态不变', async () => {
    mocks.readFile.mockResolvedValue({ ok: false, code: 'FS_NOT_FILE', message: 'EISDIR' });
    await act(async () => {
      await revertActiveEditor();
    });
    expect(mocks.error).toHaveBeenCalledTimes(1);
    // 第 226 轮:提示带文件名(VSCode genericRevertError「Failed to revert '{0}': {1}」),此前只有「找不到文件」
    expect(mocks.error).toHaveBeenCalledWith(
      t('panels.editor.revert_failed', { name: 'a.ts', message: t('errors.FS_NOT_FILE') }),
      { code: 'FS_NOT_FILE' },
    );
    expect(tab()).toMatchObject({ content: 'mine', dirty: true });
  });

  // VSCode TextFileEditorModel.revert:FileNotFound = 期间被删,忽略;此前报「找不到文件」、仍脏
  it('文件已不存在 → 不提示,tab 不再脏、内容保留、标为已删除', async () => {
    mocks.readFile.mockResolvedValue({ ok: false, code: 'FS_NOT_FOUND', message: 'ENOENT' });
    await act(async () => {
      await revertActiveEditor();
    });
    expect(mocks.error).not.toHaveBeenCalled();
    expect(tab()).toMatchObject({ content: 'mine', dirty: false, orphaned: true });

    // 编辑视图里有写不进 Markdown 的改动(unsavedEdits)同样丢弃、不再脏
    act(() => {
      useEditorStore.getState().updateContent(tab()!.id, 'mine2');
      useEditorStore.getState().setUnsavedEdits(tab()!.id, true);
    });
    await act(async () => {
      await revertActiveEditor();
    });
    expect(tab()).toMatchObject({ content: 'mine2', dirty: false, orphaned: true });
    expect(tab()?.unsavedEdits).toBeFalsy();
  });

  it('没有活动文件 tab → 什么也不做', async () => {
    useEditorStore.setState({ tabs: [], activeTabId: null });
    await act(async () => {
      await revertActiveEditor();
    });
    expect(mocks.readFile).not.toHaveBeenCalled();
    expect(mocks.error).not.toHaveBeenCalled();
  });

  // 第 327 轮 B 组:此前按标识 `untitled:…` 读盘 →「"untitled:Untitled-1" 还原失败:找不到文件」,tab 仍脏
  describe('无标题文件 / 未保存的搜索编辑器没有磁盘版本', () => {
    const only = (id: string, content: string, dirty: boolean) =>
      useEditorStore.setState({ tabs: [{ id, filePath: id, content, originalContent: '', dirty }], activeTabId: id });

    it('无标题文件(VSCode UntitledTextEditorModel.revert)→ 清空内容、不再脏,tab 保留;不读盘、不提示', async () => {
      only('untitled:Untitled-1', 'hello untitled', true);
      await act(async () => {
        await revertActiveEditor();
      });
      expect(tab()).toMatchObject({ id: 'untitled:Untitled-1', content: '', originalContent: '', dirty: false });
      expect(mocks.readFile).not.toHaveBeenCalled();
      expect(mocks.error).not.toHaveBeenCalled();
    });

    it('空的干净无标题文件 → 不变、不提示', async () => {
      only('untitled:Untitled-2', '', false);
      await act(async () => {
        await revertActiveEditor();
      });
      expect(tab()).toMatchObject({ content: '', dirty: false });
      expect(mocks.readFile).not.toHaveBeenCalled();
      expect(mocks.error).not.toHaveBeenCalled();
    });

    it('未保存的搜索编辑器(VSCode SearchEditorInput.revert 无 backingUri)→ 清空结果、查询保留,不脏;不读盘、不提示', async () => {
      const header = serializeSearchConfiguration({ query: 'needle', isCaseSensitive: true, contextLines: 2 });
      const results = '1 result - 1 file\n\nsrc/a.ts:\n  1: needle\n';
      useEditorStore.setState({
        tabs: [
          { id: 'untitled:Search-1', filePath: 'untitled:Search-1', content: `${header}\n${results}`, originalContent: '', dirty: true },
        ],
        activeTabId: 'untitled:Search-1',
      });
      await act(async () => {
        await revertActiveEditor();
      });
      expect(tab()).toMatchObject({ content: `${header}\n`, originalContent: `${header}\n`, dirty: false });
      expect(parseSearchEditorContent(tab()!.content)).toMatchObject({
        config: { query: 'needle', isCaseSensitive: true, contextLines: 2 },
        text: '',
      });
      expect(mocks.readFile).not.toHaveBeenCalled();
      expect(mocks.error).not.toHaveBeenCalled();
    });

    it('已保存过的搜索编辑器(.code-search 文件)照常读盘;读盘失败的提示用 tab 名(同保存失败提示),不用文件名', async () => {
      const p = '/work/find.code-search';
      only(p, 'mine', true);
      mocks.readFile.mockResolvedValue({ ok: false, code: 'FS_NOT_FILE', message: 'EISDIR' });
      await act(async () => {
        await revertActiveEditor();
      });
      expect(mocks.readFile).toHaveBeenCalledWith(p);
      expect(mocks.error).toHaveBeenCalledWith(
        t('panels.editor.revert_failed', { name: editorTabTitle(p), message: t('errors.FS_NOT_FILE') }),
        { code: 'FS_NOT_FILE' },
      );
      expect(editorTabTitle(p)).not.toBe('find.code-search');
    });
  });
});

describe('Markdown 编辑视图里还原:可撤销,不重挂载;唯一不可撤销的情况先确认', () => {
  const MD = '/work/note.md';
  const cancelButton = () => screen.getByRole('button', { name: t('panels.explorer.confirm.cancel') });
  beforeEach(() => {
    mocks.milkdownMounts = 0;
    mocks.milkdownProps.length = 0;
    useEditorStore.setState({
      tabs: [{ id: MD, filePath: MD, content: '# mine\n', originalContent: '# orig\n', dirty: true }],
      activeTabId: MD,
      mode: 'edit',
    });
  });

  it('编辑视图不重挂载;磁盘内容经 value 连同递增的 reloadEpoch 交给视图(视图据此可撤销地套用);不弹确认', async () => {
    mocks.readFile.mockResolvedValue({ ok: true, data: '# theirs\n' });
    render(<EditorPanel />);
    await screen.findByTestId('milkdown-editor');
    const epoch = tab()?.reloadEpoch ?? 0;
    await act(async () => {
      await revertActiveEditor();
    });
    expect(tab()).toMatchObject({ content: '# theirs\n', dirty: false, reloadEpoch: epoch + 1 });
    expect(mocks.milkdownMounts).toBe(1);
    expect(mocks.milkdownProps.at(-1)).toMatchObject({ value: '# theirs\n', reloadEpoch: epoch + 1 });
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('磁盘版本只能以源码模式显示(较大 / 编辑模式会改写的语法)且有未保存修改 → 先确认(初始焦点在取消);取消 → 什么也不变', async () => {
    mocks.readFile.mockResolvedValue({ ok: true, data: 'x'.repeat(100_001) });
    render(<EditorPanel />);
    await screen.findByTestId('milkdown-editor');
    let done = false;
    let pending!: Promise<void>;
    act(() => {
      pending = revertActiveEditor().then(() => {
        done = true;
      });
    });
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('note.md');
    await vi.waitFor(() => expect(document.activeElement).toBe(cancelButton()));
    expect(done).toBe(false);
    await click(cancelButton());
    await act(async () => {
      await pending;
    });
    expect(tab()).toMatchObject({ content: '# mine\n', dirty: true });
  });

  it('确认后照常还原', async () => {
    const big = 'x'.repeat(100_001);
    mocks.readFile.mockResolvedValue({ ok: true, data: big });
    render(<EditorPanel />);
    await screen.findByTestId('milkdown-editor');
    let pending!: Promise<void>;
    act(() => {
      pending = revertActiveEditor();
    });
    const dialog = await screen.findByRole('alertdialog');
    await click(within(dialog).getByRole('button', { name: t('panels.editor.revert_lose_undo_confirm') }));
    await act(async () => {
      await pending;
    });
    expect(tab()).toMatchObject({ content: big, dirty: false });
  });

  it('没有未保存修改 → 不确认(没有会丢的内容)', async () => {
    useEditorStore.setState({
      tabs: [{ id: MD, filePath: MD, content: '# orig\n', originalContent: '# orig\n', dirty: false }],
    });
    const big = 'x'.repeat(100_001);
    mocks.readFile.mockResolvedValue({ ok: true, data: big });
    render(<EditorPanel />);
    await screen.findByTestId('milkdown-editor');
    await act(async () => {
      await revertActiveEditor();
    });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(tab()).toMatchObject({ content: big });
  });
});
