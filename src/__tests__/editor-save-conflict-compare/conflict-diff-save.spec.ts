// @vitest-environment jsdom
// BDD:活动面板是保存冲突差异 tab 时的保存 / 另存为 / 全部保存 / 还原作用于差异比较的文档;编辑器组被差异 tab / 设置页等
// 编辑器区面板挡住时,作用于活动文件的命令不动被挡住组里的文件。见同目录 README 契约 7。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockviewComponent } from 'dockview-react';
import { useEditorStore } from '@/stores/editor.store';
import { setDockApi } from '@/shell/dock/dock-api-ref';
import { openConflictCompare } from '@/panels/Editor/conflict-compare';
import { conflictDiffPanelId } from '@/panels/Editor/conflict-diff-constants';
import {
  activeGroupTab,
  closeActiveGroupEditors,
  registerEditorPanelActions,
  revertActiveEditor,
  saveActiveEditor,
  saveActiveEditorAs,
  saveAllEditors,
  type EditorPanelActions,
} from '@/panels/Editor/editor-commands';
import { setLocale } from '@/i18n';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';
import { createDock } from '../dock-terminal-vscode-focus/dock-fixtures';
import { EditorView } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { codeEditorTextCommands } from '@/panels/Editor/codemirror-text-commands';
import { runTextCommand } from '@/panels/Editor/editor-text-commands';
import { EXIT_DURATION_MS } from '@/shell/motion/tokens';

const mocks = vi.hoisted(() => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
  error: vi.fn(),
}));

vi.mock('@/lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: mocks.readFile,
      writeFile: mocks.writeFile,
      stat: vi.fn(async () => ({ ok: false, code: 'FS_NOT_FOUND' })),
      onDirChanged: vi.fn(() => vi.fn()),
    },
  },
}));
vi.mock('@/notifications/notify', () => ({
  notify: { warn: vi.fn(), error: mocks.error, info: vi.fn(), success: vi.fn(), dismissKey: vi.fn() },
}));

const A = '/work/a.ts';
const B = '/work/b.ts';
let dock: DockviewComponent;
let actions: EditorPanelActions;
let offActions: () => void;

function fakeActions(): EditorPanelActions {
  return {
    save: vi.fn(async () => {}),
    saveAs: vi.fn(async (): Promise<string | null> => null),
    closeActiveTab: vi.fn(() => false),
    closeTabs: vi.fn(),
    confirmCloseDocs: vi.fn(async () => true),
    saveTabForSaveAll: vi.fn(async () => false),
    confirmRevertLosingUndo: vi.fn(async () => true),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  setLocale('zh');
  // a.ts 磁盘已被外部改成 theirs(tab 的基线仍是 orig)
  mocks.readFile.mockImplementation(async (p: string) => ({ ok: true, data: p === A ? 'theirs\n' : 'b-orig\n' }));
  mocks.writeFile.mockResolvedValue({ ok: true, data: { mtimeMs: 1.5, size: 5, ino: 1 } });
  // 编辑器组里 a.ts、b.ts 都脏,活动 tab = b.ts(比较 a.ts 之后又打开 b.ts 改脏)
  useEditorStore.setState({
    tabs: [
      { id: A, filePath: A, content: 'mine\n', originalContent: 'orig\n', dirty: true },
      { id: B, filePath: B, content: 'b-mine\n', originalContent: 'b-orig\n', dirty: true },
    ],
    activeTabId: B,
    groups: [{ id: 'editor', tabIds: [A, B], activeTabId: B }],
    activeGroupId: 'editor',
    groupMru: ['editor'],
    mode: 'source',
  });
  dock = createDock();
  dock.api.addPanel({ id: 'editor', component: 'editor', title: 'Editor' });
  setDockApi(dock.api);
  actions = fakeActions();
  offActions = registerEditorPanelActions(actions, 'editor');
});
afterEach(() => {
  offActions();
  setDockApi(null);
  dock.dispose();
  vi.useRealTimers();
  setLocale('zh');
});

const tab = (id: string) => useEditorStore.getState().tabs.find((t) => t.id === id);
const lastError = () => String(mocks.error.mock.calls.at(-1)?.[0] ?? '');

describe('差异 tab 里保存', () => {
  it('⌘S 保存差异比较的文档,不保存被挡住的编辑器组的活动文件;磁盘仍是外部版本 → 不写盘,提示用工具栏的动作解决', async () => {
    openConflictCompare(A, 'editor');
    await saveActiveEditor();
    expect(actions.save).not.toHaveBeenCalled();
    expect(mocks.writeFile).not.toHaveBeenCalled();
    expect(mocks.readFile).toHaveBeenCalledWith(A);
    expect(mocks.readFile).not.toHaveBeenCalledWith(B);
    expect(mocks.error).toHaveBeenCalledTimes(1);
    expect(lastError()).toContain('a.ts');
    expect(lastError()).toContain(zh['panels.editor.conflict_diff.save_help']);
    expect(mocks.error.mock.calls[0]![1]).toMatchObject({ code: 'EDITOR_DISK_CHANGED', replaceKey: expect.stringContaining(A) });
    expect(tab(A)).toMatchObject({ content: 'mine\n', dirty: true });
    expect(tab(B)).toMatchObject({ content: 'b-mine\n', dirty: true });
    // 差异 tab 仍是活动面板(没有切回编辑器组去弹确认框)
    expect(dock.api.activePanel?.id).toBe(conflictDiffPanelId(A));
  });

  it('磁盘已不再冲突(外部改回)→ ⌘S 写入你的版本,tab 干净,差异 tab 保留', async () => {
    mocks.readFile.mockResolvedValue({ ok: true, data: 'orig\n' });
    openConflictCompare(A, 'editor');
    await saveActiveEditor();
    expect(mocks.writeFile).toHaveBeenCalledTimes(1);
    expect(mocks.writeFile).toHaveBeenCalledWith(A, 'mine\n');
    expect(tab(A)?.dirty).toBe(false);
    expect(tab(B)?.dirty).toBe(true);
    expect(mocks.error).not.toHaveBeenCalled();
    vi.advanceTimersByTime(EXIT_DURATION_MS + 50);
    expect(dock.api.getPanel(conflictDiffPanelId(A))).toBeTruthy();
  });

  it('其它失败按 code 提示(保存失败 a.ts:原因)', async () => {
    mocks.readFile.mockResolvedValue({ ok: true, data: 'orig\n' });
    mocks.writeFile.mockResolvedValue({ ok: false, code: 'FS_DENIED', message: 'EACCES' });
    openConflictCompare(A, 'editor');
    await saveActiveEditor();
    expect(mocks.error).toHaveBeenCalledTimes(1);
    expect(lastError()).toContain('a.ts');
    expect(lastError()).not.toContain(zh['panels.editor.conflict_diff.save_help']);
  });

  it('另存为作用于差异比较的文档(经原编辑器组面板)', async () => {
    openConflictCompare(A, 'editor');
    await saveActiveEditorAs();
    expect(actions.saveAs).toHaveBeenCalledWith(A);
  });

  // VSCode editorService.save:另存为的结果是另一个编辑器 → 在本组用它替换原编辑器(差异编辑器被新文件的编辑器替换)。
  // 原文件还开在别的组:tab id 不变,差异 tab 不会因文档消失而自动关闭 —— 仍须关掉,c.ts 在差异 tab 所在组显示并获焦。
  it('另存为到别的文件(原文件还开在别的组)→ 差异 tab 关闭,新文件在其编辑器组显示、该组面板活动', async () => {
    const C = '/work/c.ts';
    useEditorStore.setState({
      groups: [
        { id: 'editor', tabIds: [A, B], activeTabId: B },
        { id: 'editor:2', tabIds: [A], activeTabId: A },
      ],
      groupMru: ['editor', 'editor:2'],
    });
    dock.api.addPanel({ id: 'editor:2', component: 'editor', title: 'Editor', position: { direction: 'right' } });
    const actions2 = fakeActions();
    const off2 = registerEditorPanelActions(actions2, 'editor:2');
    vi.mocked(actions.saveAs).mockImplementation(async (id) => {
      useEditorStore.getState().retargetTab(id!, C, { groupId: 'editor' });
      return C;
    });
    try {
      openConflictCompare(A, 'editor');
      await saveActiveEditorAs();
      expect(actions.saveAs).toHaveBeenCalledWith(A);
      vi.advanceTimersByTime(EXIT_DURATION_MS + 50);
      expect(dock.api.getPanel(conflictDiffPanelId(A))).toBeUndefined();
      expect(dock.api.activePanel?.id).toBe('editor');
      expect(useEditorStore.getState().groups.find((g) => g.id === 'editor')?.activeTabId).toBe(C);
    } finally {
      off2();
    }
  });

  it('另存为取消 / 存到原路径 → 差异 tab 保留', async () => {
    openConflictCompare(A, 'editor');
    vi.mocked(actions.saveAs).mockResolvedValueOnce(null);
    await saveActiveEditorAs();
    vi.mocked(actions.saveAs).mockResolvedValueOnce(A);
    await saveActiveEditorAs();
    vi.advanceTimersByTime(EXIT_DURATION_MS + 50);
    expect(dock.api.activePanel?.id).toBe(conflictDiffPanelId(A));
  });

  it('全部保存:差异比较的文档按差异 tab 里的保存处理(提示,不弹框);被挡住的组里的其它脏文件不弹确认框', async () => {
    openConflictCompare(A, 'editor');
    await saveAllEditors();
    expect(actions.saveTabForSaveAll).toHaveBeenCalledTimes(1);
    expect(actions.saveTabForSaveAll).toHaveBeenCalledWith(B, false, true);
    expect(lastError()).toContain(zh['panels.editor.conflict_diff.save_help']);
  });

  it('还原 = 使用磁盘版本:差异比较的文档换成磁盘内容,b.ts 不动,差异 tab 关闭', async () => {
    openConflictCompare(A, 'editor');
    await revertActiveEditor();
    expect(tab(A)).toMatchObject({ content: 'theirs\n', dirty: false });
    expect(tab(B)).toMatchObject({ content: 'b-mine\n', dirty: true });
    vi.advanceTimersByTime(EXIT_DURATION_MS + 50);
    expect(dock.api.getPanel(conflictDiffPanelId(A))).toBeUndefined();
  });

  it('说明文案三语', () => {
    const k = 'panels.editor.conflict_diff.save_help';
    expect(en[k]).toMatch(/toolbar/);
    expect(zh[k]).toContain('工具栏');
    expect(ko[k]).toContain('도구 모음');
  });
});

describe('编辑器组被编辑器区面板(设置页等)挡住', () => {
  beforeEach(() => {
    dock.api.addPanel({
      id: 'settings',
      component: 'settings',
      title: 'Settings',
      position: { referencePanel: 'editor', direction: 'within' },
    });
    expect(dock.api.getPanel('editor')!.api.isVisible).toBe(false);
  });

  it('保存 / 另存为 / 还原 / 组内关闭不作用于被挡住的文件', async () => {
    await saveActiveEditor();
    await saveActiveEditorAs();
    await revertActiveEditor();
    closeActiveGroupEditors('others');
    expect(actions.save).not.toHaveBeenCalled();
    expect(actions.saveAs).not.toHaveBeenCalled();
    expect(actions.closeTabs).not.toHaveBeenCalled();
    expect(mocks.readFile).not.toHaveBeenCalled();
    expect(activeGroupTab()).toBeNull();
    expect(tab(B)).toMatchObject({ content: 'b-mine\n', dirty: true });
  });

  it('全部保存仍保存所有脏文件,但被挡住的组不弹确认框', async () => {
    await saveAllEditors();
    expect(actions.saveTabForSaveAll).toHaveBeenCalledWith(A, false, true);
    expect(actions.saveTabForSaveAll).toHaveBeenCalledWith(B, false, true);
  });

  it('编辑器组重新可见 → 照常作用于活动文件', async () => {
    dock.api.getPanel('editor')!.api.setActive();
    await saveActiveEditor();
    expect(actions.save).toHaveBeenCalledTimes(1);
    expect(activeGroupTab()?.id).toBe(B);
  });

  // 焦点不在任何文本编辑器里(命令面板执行时焦点落在差异 tab 工具栏等处):文本命令不动被挡住的组里活动文件的视图
  it('文本命令(⌥↓ 移行等)不作用于被挡住的组里的活动编辑器;组重新可见后照常', () => {
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const view = new EditorView({ parent, state: EditorState.create({ doc: 'x\ny\n', extensions: codeEditorTextCommands() }) });
    useEditorStore.getState().registerView(B, view, 'editor');
    try {
      runTextCommand('editor.action.moveLinesDownAction');
      expect(view.state.doc.toString()).toBe('x\ny\n');
      dock.api.getPanel('editor')!.api.setActive();
      runTextCommand('editor.action.moveLinesDownAction');
      expect(view.state.doc.toString()).toBe('y\nx\n');
    } finally {
      useEditorStore.getState().unregisterView(B, view);
      view.destroy();
      parent.remove();
    }
  });
});
