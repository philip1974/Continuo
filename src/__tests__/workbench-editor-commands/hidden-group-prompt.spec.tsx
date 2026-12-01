// @vitest-environment jsdom
// BDD:编辑器组被同 dock 组的终端等面板挡住(不可见)时,该组的确认框不藏在看不见的面板里 —— 先把组面板切到前台再弹。
// 见同目录 README 第 1 条「被挡住的组的确认框」。
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockviewComponent } from 'dockview-react';
import { useEditorStore } from '@/stores/editor.store';
import { EditorPanel } from '@/panels/Editor/EditorPanel';
import { closeAllEditors, saveActiveEditor } from '@/panels/Editor/editor-commands';
import { setDockApi } from '@/shell/dock/dock-api-ref';
import { setLocale, t } from '@/i18n';
import { bootCorePlugins, shutdownCorePlugins } from '@/core-plugins';
import { createDock } from '../dock-terminal-vscode-focus/dock-fixtures';

const mocks = vi.hoisted(() => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
}));

vi.mock('@/panels/Editor/CodeEditor', () => ({
  CodeEditor: ({ value }: { value: string }) => <div data-testid="code-editor">{value}</div>,
}));
vi.mock('@/panels/Editor/MilkdownEditor', () => ({
  MilkdownEditor: () => <div data-testid="milkdown-editor" />,
}));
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
  },
}));
vi.mock('@/notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn() },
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
    // 原焦点(终端)已被挡住看不见 → 关闭确认框后焦点回到编辑器组,不还给看不见的终端
    expect(document.activeElement?.closest('[data-editor-panel-root]')).not.toBeNull();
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
