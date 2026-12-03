// @vitest-environment jsdom
// 对话框默认位置(VSCode abstractFileDialogService.defaultFilePath / defaultFolderPath;textFileService.suggestSavePath 用前者):
// 无标题文件另存为、打开文件… → 最近活动(有路径的)文件所在目录 → 工作区根 → 主目录(null);
// 打开文件夹… → 工作区根的上级目录 → 最近活动文件所在目录 → 主目录(null)。行为见同目录 README 与 open-file-dialog/README。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTab, useEditorStore, type EditorTab } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { saveTabAs, type SaveAsDeps } from '../../panels/Editor/save-as';
import { defaultFilePath, defaultFolderPath } from '../../lib/dialog-default-path';
import { clearRecentFiles } from '../../plugins/quick-open/recent-files';

const U = 'untitled:Untitled-1';
const tab = (path: string, content: string): EditorTab => createTab(path, content);

function deps() {
  return {
    showSaveDialog: vi.fn(async (_p: string) => ({ ok: true as const, data: null })),
    writeFile: vi.fn<SaveAsDeps['writeFile']>(async () => ({ ok: true, data: undefined })),
    copyFile: vi.fn<SaveAsDeps['copyFile']>(async () => ({ ok: true, data: undefined })),
    readFile: vi.fn<SaveAsDeps['readFile']>(async () => ({ ok: false, code: 'FS_IO', message: 'unused' })),
  };
}

/** 用户激活 path 的 tab(编辑器历史记下它),再切到 then。 */
function activate(path: string, then: string): void {
  useEditorStore.setState((s) => ({ activeTabId: path, editorFocusPulse: s.editorFocusPulse + 1 }));
  useEditorStore.setState({ activeTabId: then });
}

beforeEach(() => {
  clearRecentFiles();
  useWorkspaceStore.setState({ root: '/work' });
  useEditorStore.setState({ tabs: [tab('/else/sub/x.ts', 'x'), tab(U, 'hello')], activeTabId: U });
});

describe('无标题文件另存为的默认目录', () => {
  it('最近活动文件(工作区外也算)所在目录;无标题 tab 本身不算', async () => {
    activate('/else/sub/x.ts', U);
    const d = deps();
    await saveTabAs(U, d);
    expect(d.showSaveDialog).toHaveBeenCalledWith('/else/sub/hello.txt');
  });

  it('没有最近活动文件 → 工作区根;也没有工作区 → 只给文件名(主进程放到主目录)', async () => {
    let d = deps();
    await saveTabAs(U, d);
    expect(d.showSaveDialog).toHaveBeenCalledWith('/work/hello.txt');
    useWorkspaceStore.setState({ root: null });
    d = deps();
    await saveTabAs(U, d);
    expect(d.showSaveDialog).toHaveBeenCalledWith('hello.txt');
  });
});

describe('打开文件… / 打开文件夹… 的默认目录', () => {
  it('活动 tab 有路径 → 它所在目录;文件夹 → 工作区根的上级目录', () => {
    useEditorStore.setState({ activeTabId: '/else/sub/x.ts' });
    expect(defaultFilePath()).toBe('/else/sub');
    expect(defaultFolderPath()).toBe('/');
    useWorkspaceStore.setState({ root: '/home/me/proj' });
    expect(defaultFolderPath()).toBe('/home/me');
  });

  it('无最近活动文件 → 文件取工作区根;无工作区时文件夹取最近活动文件所在目录;都没有 → null(主目录)', () => {
    expect(defaultFilePath()).toBe('/work');
    useWorkspaceStore.setState({ root: null });
    expect(defaultFilePath()).toBeNull();
    expect(defaultFolderPath()).toBeNull();
    activate('/else/sub/x.ts', U);
    expect(defaultFilePath()).toBe('/else/sub');
    expect(defaultFolderPath()).toBe('/else/sub');
  });
});
