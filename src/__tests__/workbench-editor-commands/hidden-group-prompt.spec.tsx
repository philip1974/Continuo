// @vitest-environment jsdom
// BDD:编辑器组被同 dock 组的终端等面板挡住(不可见)时,该组的确认框不藏在看不见的面板里 —— 先把组面板切到前台再弹。
// 见同目录 README 第 1 条「被挡住的组的确认框」。
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockviewComponent } from 'dockview-react';
import { useEditorStore } from '@/stores/editor.store';
import { EditorPanel } from '@/panels/Editor/EditorPanel';
import { closeActiveGroupEditors, closeAllEditors, saveActiveEditor, saveAllEditors } from '@/panels/Editor/editor-commands';
import { coApp } from '@/plugins/co-app';
import { setDockApi } from '@/shell/dock/dock-api-ref';
import { runInCommandDocument } from '@/shell/dock/popout-documents';
import { withoutWindowActivation } from '@/shell/dock/main-window-focus';
import { setLocale, t } from '@/i18n';
import { notify } from '@/notifications/notify';
import { ERROR_CODES } from '../../../electron/shared/error-codes';
import { bootCorePlugins, shutdownCorePlugins } from '@/core-plugins';
import { createDock } from '../dock-terminal-vscode-focus/dock-fixtures';

const mocks = vi.hoisted(() => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
  focusWindow: vi.fn(async () => ({ ok: true, data: undefined })),
  popouts: [] as Document[],
}));

// 编辑区:可输入的 .cm-content,同真实 CodeEditor 按 tab 登记聚焦句柄(requestEditorFocus 经它聚焦)
vi.mock('@/panels/Editor/CodeEditor', async () => {
  const { useEffect, useRef } = await import('react');
  const { registerEditorFocus } = await import('@/panels/Editor/editor-focus-registry');
  return {
    CodeEditor: ({ value, tabId }: { value: string; tabId: string }) => {
      const ref = useRef<HTMLDivElement>(null);
      useEffect(() => registerEditorFocus(tabId, () => ref.current?.focus()), [tabId]);
      return (
        <div data-testid="code-editor">
          <div ref={ref} className="cm-content" contentEditable tabIndex={-1} suppressContentEditableWarning>
            {value}
          </div>
        </div>
      );
    },
  };
});
vi.mock('@/shell/dock/popout-documents', async (orig) => ({
  ...(await orig<typeof import('@/shell/dock/popout-documents')>()),
  getPopoutDocuments: () => mocks.popouts,
}));
// 编辑模式:同真实 MilkdownEditor 在 Crepe 异步创建完成后(下一个宏任务)才登记聚焦句柄
vi.mock('@/panels/Editor/MilkdownEditor', async () => {
  const { useEffect, useRef } = await import('react');
  const { registerEditorFocus } = await import('@/panels/Editor/editor-focus-registry');
  return {
    MilkdownEditor: ({ tabId }: { tabId: string }) => {
      const ref = useRef<HTMLDivElement>(null);
      useEffect(() => {
        let off: (() => void) | undefined;
        const timer = setTimeout(() => {
          off = registerEditorFocus(tabId, () => ref.current?.focus());
        }, 0);
        return () => {
          clearTimeout(timer);
          off?.();
        };
      }, [tabId]);
      return (
        <div data-testid="milkdown-editor">
          <div ref={ref} className="ProseMirror" contentEditable tabIndex={-1} suppressContentEditableWarning />
        </div>
      );
    },
  };
});
vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: mocks.readFile,
      writeFile: mocks.writeFile,
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
    window: { focus: mocks.focusWindow },
  },
}));
vi.mock('@/notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const PATH = '/work/a.ts';
let dock: DockviewComponent;
let terminalInput: HTMLTextAreaElement;

// 面板类型按真实注册信息判断:终端是视图(非编辑器区面板),被它挡住时保存类命令照旧作用于该编辑器组
beforeAll(() => bootCorePlugins());
afterAll(() => shutdownCorePlugins());

beforeEach(() => {
  vi.clearAllMocks();
  setLocale('zh');
  mocks.readFile.mockResolvedValue({ ok: true, data: 'theirs' });
  mocks.writeFile.mockResolvedValue({ ok: true, data: undefined });
  useEditorStore.setState({
    tabs: [{ id: PATH, filePath: PATH, content: 'mine', originalContent: 'orig', dirty: true }],
    activeTabId: PATH,
    mode: 'source',
  });
  dock = createDock();
  dock.api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
  setDockApi(dock.api);
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  });
  // 终端的输入框(焦点所在;随终端面板被挡住而看不见)
  terminalInput = document.createElement('textarea');
  document.body.appendChild(terminalInput);
});
afterEach(() => {
  cleanup();
  mocks.popouts = [];
  terminalInput.remove();
  setDockApi(null);
  dock.dispose();
  vi.restoreAllMocks();
});

/** 新终端与编辑器同一 dock 组(默认布局 terminal.new),终端成为活动面板、编辑器组被挡住;焦点在终端里。 */
function terminalCoversEditor(): void {
  dock.api.addPanel({
    id: 'terminal',
    component: 'terminal',
    title: 'zsh',
    position: { referencePanel: 'editor', direction: 'within' },
  });
  terminalInput.focus();
}

async function mountEditor(): Promise<void> {
  render(<EditorPanel />);
  await screen.findByTestId('code-editor');
}

const editorVisible = () => dock.api.getPanel('editor')!.api.isVisible;

describe('被挡住的编辑器组的确认框', () => {
  it('终端挡住编辑器组时 ⌘S 遇磁盘冲突 → 编辑器组切到前台再弹覆盖确认框;取消后焦点留在编辑器组', async () => {
    await mountEditor();
    terminalCoversEditor();
    expect(editorVisible()).toBe(false);

    await act(async () => {
      await saveActiveEditor();
    });
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(editorVisible()).toBe(true);
    expect(dock.api.activePanel?.id).toBe('editor');
    expect(mocks.writeFile).not.toHaveBeenCalled();

    // 覆盖照常可完成(不形成「按 ⌘S 选择覆盖」却永远看不到确认框的死循环)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('panels.editor.disk_changed_confirm') }));
    });
    expect(mocks.writeFile).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    // 原焦点(终端)已被挡住看不见 → 关闭确认框后焦点进该组活动编辑器的文本区,不还给看不见的终端、也不停在组面板根
    expect(document.activeElement?.closest('.cm-content')).not.toBeNull();
  });

  it('取消 / Esc 关掉确认框 → 焦点进该组活动编辑器的文本区(不停在组面板根,接着打字有去处)', async () => {
    await mountEditor();
    terminalCoversEditor();
    await act(async () => {
      await saveActiveEditor();
    });
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    await act(async () => {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mocks.writeFile).not.toHaveBeenCalled();
    expect(document.activeElement?.closest('.cm-content')).not.toBeNull();
  });

  it('关闭所有编辑器的「是否保存」点取消 → 焦点同样进活动编辑器的文本区', async () => {
    await mountEditor();
    terminalCoversEditor();
    let done: Promise<void> | undefined;
    await act(async () => {
      done = closeAllEditors(false);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('panels.explorer.confirm.cancel') }));
      await done;
    });
    expect(useEditorStore.getState().tabs).toHaveLength(1);
    expect(document.activeElement?.closest('.cm-content')).not.toBeNull();
  });

  // 第 132 轮:关框后交还焦点的请求只针对关框那一刻挂着的那个编辑器;「不保存」随后关掉了它 → 请求作废。此前请求留到 5 秒,
  // 期间资源管理器单击预览同一文件(VSCode preserveFocus,焦点留在树里)时焦点被抢进编辑器。
  it('关闭所有编辑器点「不保存」→ 随后在资源管理器单击预览同一文件,焦点留在树里', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      frames.push(cb);
      return 0;
    });
    const flushFrames = () => {
      for (const cb of frames.splice(0)) cb(0);
    };
    await mountEditor();
    terminalCoversEditor();
    let done: Promise<void> | undefined;
    await act(async () => {
      done = closeAllEditors(false);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('dialog.unsaved_close.dont_save') }));
      await done;
    });
    expect(useEditorStore.getState().tabs).toHaveLength(0);
    // 资源管理器的树行获焦(单击)
    const treeItem = document.createElement('div');
    treeItem.setAttribute('role', 'treeitem');
    treeItem.tabIndex = 0;
    document.body.appendChild(treeItem);
    treeItem.focus();
    act(flushFrames);
    // 以预览打开同一文件:新编辑器挂载、登记聚焦句柄
    await act(async () => {
      useEditorStore.setState({
        tabs: [{ id: PATH, filePath: PATH, content: 'orig', originalContent: 'orig', dirty: false }],
        activeTabId: PATH,
      });
    });
    await screen.findByTestId('code-editor');
    act(flushFrames);
    act(flushFrames);
    expect(document.activeElement).toBe(treeItem);
    treeItem.remove();
  });

  // 第 133 轮:确认后活动 tab 换成另一个(关掉别的 / 关掉脏的活动 tab)或同一 tab 换引擎(仍然切换到编辑模式),关框那一刻新视图
  // 还没登记(CodeEditor 在 passive effect、Milkdown 异步登记)/ 旧视图还没注销 → 焦点仍交给切换后的新活动编辑器,不停在组根
  //(VSCode editorGroupView doCloseActiveEditor:焦点在组内时新活动编辑器获焦)。帧按真实顺序排队,晚于提交与 passive effect。
  describe('确认后活动编辑器换成新视图', () => {
    const B = '/work/b.ts';
    const P = '/work/p.ts';
    const README = '/work/README.md';
    const MD = '/work/n.md';
    const file = (id: string, dirty = false, content = 'x') => ({
      id,
      filePath: id,
      content: dirty ? `${content}!` : content,
      originalContent: content,
      dirty,
    });
    let frames: FrameRequestCallback[];
    const flushFrames = () => {
      for (const cb of frames.splice(0)) cb(0);
    };
    /** 跑完排队的帧与宏任务(Milkdown 的异步登记),直到不再有新帧。 */
    async function settle(): Promise<void> {
      for (let i = 0; i < 5; i++) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 0));
          flushFrames();
        });
      }
    }
    beforeEach(() => {
      frames = [];
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
        frames.push(cb);
        return 0;
      });
    });

    it('关闭其他编辑器 → 脏文件确认「不保存」→ 焦点进留下的活动编辑器', async () => {
      useEditorStore.setState({ tabs: [file(B), file(README), file(PATH, true)], activeTabId: B });
      await mountEditor();
      terminalCoversEditor();
      await act(async () => {
        await coApp.commands.execute('workbench.action.closeOtherEditors');
      });
      await settle();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: t('dialog.unsaved_close.dont_save') }));
      });
      await settle();
      expect(useEditorStore.getState().tabs.map((x) => x.id)).toEqual([B]);
      expect(document.activeElement?.closest('.cm-content')?.textContent).toBe('x');
    });

    it('关闭组内全部(有固定的 tab)→ 合并确认「不保存」→ 焦点进留下的固定编辑器', async () => {
      useEditorStore.setState({ tabs: [file(P), file(PATH, true), file(B, true)], activeTabId: PATH });
      useEditorStore.getState().pinEditor(P);
      await mountEditor();
      terminalCoversEditor();
      await act(async () => {
        closeActiveGroupEditors('all');
      });
      await settle();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: t('dialog.unsaved_close.dont_save') }));
      });
      await settle();
      expect(useEditorStore.getState().tabs.map((x) => x.id)).toEqual([P]);
      expect(document.activeElement?.closest('.cm-content')?.textContent).toBe('x');
    });

    it('含 frontmatter 的 Markdown 在源码模式切到编辑模式 →「仍然切换」→ 焦点进编辑模式的编辑区', async () => {
      useEditorStore.setState({ tabs: [file(MD, false, '---\ntitle: x\n---\n# hi\n')], activeTabId: MD, mode: 'source' });
      await mountEditor();
      terminalCoversEditor();
      await act(async () => {
        await coApp.commands.execute('markdown.switchToEditMode');
      });
      await settle();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: t('panels.editor.milkdownUnsafe.switchAnyway') }));
      });
      await settle();
      await screen.findByTestId('milkdown-editor');
      await settle();
      expect(document.activeElement?.closest('.ProseMirror')).not.toBeNull();
    });
  });

  it('不需要确认(磁盘未变)→ 照常写盘,终端仍在前台', async () => {
    mocks.readFile.mockResolvedValue({ ok: true, data: 'orig' });
    await mountEditor();
    terminalCoversEditor();    await act(async () => {
      await saveActiveEditor();
    });
    expect(mocks.writeFile).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(dock.api.activePanel?.id).toBe('terminal');
    expect(editorVisible()).toBe(false);
    expect(document.activeElement).toBe(terminalInput);
  });

  it('关闭所有编辑器:被挡住组的脏文件确认框同样先切到前台', async () => {
    await mountEditor();
    terminalCoversEditor();
    let done: Promise<void> | undefined;
    await act(async () => {
      done = closeAllEditors(false);
    });
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(editorVisible()).toBe(true);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('dialog.unsaved_close.dont_save') }));
      await done;
    });
    expect(useEditorStore.getState().tabs).toHaveLength(0);
  });

  it('编辑器组本就可见(终端在别的 dock 组)→ 照常弹框,不切换活动面板',async () => {
    await mountEditor();
    dock.api.addPanel({
      id: 'terminal',
      component: 'terminal',
      title: 'zsh',
      position: { referencePanel: 'editor', direction: 'right' },
    });
    expect(editorVisible()).toBe(true);
    await act(async () => {
      await saveActiveEditor();
    });
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(dock.api.activePanel?.id).toBe('terminal');
  });
});

// 第 131 轮:编辑器组所在窗口不是获焦窗口(用户在另一个窗口触发关闭所有编辑器 / 全部保存,该窗口没有编辑器组时命令落到别的窗口
// 的组)→ 确认框弹在那个窗口:用户发起 → 激活它;插件执行 → 只移到最上层。这里编辑器组在主窗(jsdom 文档)、系统焦点在 popout 子窗。
describe('确认框所在的编辑器组不在获焦窗口', () => {
  let popoutDoc: Document;
  let frame: HTMLIFrameElement;

  beforeEach(() => {
    frame = document.createElement('iframe');
    document.body.appendChild(frame);
    frame.contentWindow!.name = 'popout-1';
    popoutDoc = frame.contentWindow!.document;
    mocks.popouts = [popoutDoc];
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    vi.spyOn(popoutDoc, 'hasFocus').mockReturnValue(true);
  });
  afterEach(() => frame.remove());

  it('用户在没有编辑器组的窗口里关闭所有编辑器 → 弹框的同时激活编辑器组所在窗口', async () => {
    await mountEditor();
    mocks.focusWindow.mockClear();
    let done: Promise<void> | undefined;
    await act(async () => {
      done = runInCommandDocument(popoutDoc, () => closeAllEditors(false));
    });
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(mocks.focusWindow).toHaveBeenCalledTimes(1);
    expect(mocks.focusWindow).toHaveBeenCalledWith();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('dialog.unsaved_close.dont_save') }));
      await done;
    });
  });

  it('用户全部保存遇磁盘冲突、冲突文件的组在另一个窗口 → 激活该窗口', async () => {
    await mountEditor();
    mocks.focusWindow.mockClear();
    await act(async () => {
      await runInCommandDocument(popoutDoc, () => saveAllEditors());
    });
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(mocks.focusWindow).toHaveBeenCalledWith();
  });

  it('插件执行关闭所有编辑器 / 全部保存 → 确认框所在窗口只移到最上层,不激活', async () => {
    await mountEditor();
    mocks.focusWindow.mockClear();
    let done: Promise<void> | undefined;
    await act(async () => {
      done = withoutWindowActivation(() => runInCommandDocument(popoutDoc, () => closeAllEditors(false)));
    });
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(mocks.focusWindow).toHaveBeenCalledTimes(1);
    expect(mocks.focusWindow).toHaveBeenCalledWith({ mode: 'moveTop' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('panels.explorer.confirm.cancel') }));
      await done;
    });

    mocks.focusWindow.mockClear();
    await act(async () => {
      await withoutWindowActivation(() => runInCommandDocument(popoutDoc, () => saveAllEditors()));
    });
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(mocks.focusWindow).toHaveBeenCalledTimes(1);
    expect(mocks.focusWindow).toHaveBeenCalledWith({ mode: 'moveTop' });
  });

  // 第 132 轮:来源按打开确认框的那次入口记,不沿用上一次动作留下的来源(此前插件全部保存记下「程序来源」后,用户点通知「重试」
  // 弹出的覆盖确认只把窗口移到最上层)。
  it('插件全部保存失败后,用户点通知的「重试」遇磁盘冲突 → 按用户来源激活确认框所在窗口', async () => {
    mocks.readFile.mockResolvedValue({ ok: true, data: 'orig' });
    mocks.writeFile.mockResolvedValue({ ok: false, code: ERROR_CODES.FS_DENIED, message: 'denied' });
    await mountEditor();
    await act(async () => {
      await withoutWindowActivation(() => runInCommandDocument(popoutDoc, () => saveAllEditors()));
    });
    const actions = vi.mocked(notify.error).mock.calls.at(-1)?.[1]?.actions ?? [];
    const retry = actions.find((a) => a.label === t('editor.retry_save'));
    expect(retry).toBeDefined();

    mocks.readFile.mockResolvedValue({ ok: true, data: 'theirs' });
    mocks.focusWindow.mockClear();
    await act(async () => {
      retry!.run();
    });
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(mocks.focusWindow).toHaveBeenCalledTimes(1);
    expect(mocks.focusWindow).toHaveBeenCalledWith();
  });

  it('插件执行全部保存:冲突的是排在后面的文件(前面的保存 await 之后才轮到它)→ 仍按插件来源只移到最上层', async () => {
    const B = '/work/b.ts';
    mocks.readFile.mockImplementation(async (p: string) => ({ ok: true, data: p === B ? 'theirs' : 'orig' }));
    useEditorStore.setState({
      tabs: [
        { id: PATH, filePath: PATH, content: 'mine', originalContent: 'orig', dirty: true },
        { id: B, filePath: B, content: 'mine', originalContent: 'orig', dirty: true },
      ],
      activeTabId: PATH,
    });
    await mountEditor();
    mocks.focusWindow.mockClear();
    await act(async () => {
      await withoutWindowActivation(() => runInCommandDocument(popoutDoc, () => saveAllEditors()));
    });
    expect(mocks.writeFile).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(mocks.focusWindow).toHaveBeenCalledTimes(1);
    expect(mocks.focusWindow).toHaveBeenCalledWith({ mode: 'moveTop' });
  });
});
