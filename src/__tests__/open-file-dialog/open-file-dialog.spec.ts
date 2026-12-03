// @vitest-environment jsdom
// BDD:打开文件…(见同目录 README)。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const h = vi.hoisted(() => ({
  selectFiles: vi.fn(),
  openDroppedFiles: vi.fn(async () => undefined),
  notifyFailure: vi.fn(),
  notifyThrownError: vi.fn(),
}));
vi.mock('@/lib/co-api', () => ({ coApi: { fs: { selectFiles: h.selectFiles } } }));
vi.mock('@/shell/dock/explorer-editor-drop', () => ({ openDroppedFiles: h.openDroppedFiles }));
vi.mock('@/notifications/notify-thrown-error', () => ({
  notifyFailure: h.notifyFailure,
  notifyThrownError: h.notifyThrownError,
}));

import { makeSelectFilesHandler, selectFilesInputSchema } from '../../../electron/main/ipc/fs.ipc';
import { OPEN_FILE_COMMAND_ID, openFileFromDialog } from '../../panels/Explorer/open-file-dialog';
import { explorerCommandSpecs } from '../../panels/Explorer/explorer-commands';
import { __resetSelectDirectoryLockForTest, trySelectDirectoryLock } from '../../lib/select-directory-single-flight';
import { FS_CHANNELS } from '../../../electron/shared/fs-channels';
import { createTab, useEditorStore } from '../../stores/editor.store';
import { useWorkspaceStore } from '../../stores/workspace.store';
import { MENU_COMMAND_IDS } from '../../../electron/shared/window-channels';
import { en } from '@shared/i18n-locales/en';
import { zh } from '@shared/i18n-locales/zh';
import { ko } from '@shared/i18n-locales/ko';

const read = (rel: string): string => readFileSync(join(process.cwd(), rel), 'utf8');

beforeEach(() => {
  __resetSelectDirectoryLockForTest();
  h.selectFiles.mockReset();
  h.openDroppedFiles.mockClear();
  h.notifyFailure.mockClear();
  h.notifyThrownError.mockClear();
});

describe('main:fs:select-files', () => {
  it('可多选文件的打开对话框,挂在发起窗口上;返回全部选中路径', async () => {
    const parent = { id: 2 };
    const showOpenDialog = vi.fn(async () => ({ canceled: false, filePaths: ['/a/x.txt', '/b/y.md'] }));
    expect(await makeSelectFilesHandler({ parentWindow: () => parent, showOpenDialog })()).toEqual(['/a/x.txt', '/b/y.md']);
    expect(showOpenDialog).toHaveBeenCalledWith({ properties: ['openFile', 'multiSelections'] }, parent);
  });

  it('取消 / 没选 → null', async () => {
    const canceled = vi.fn(async () => ({ canceled: true, filePaths: ['/a/x.txt'] }));
    expect(await makeSelectFilesHandler({ showOpenDialog: canceled })()).toBeNull();
    const empty = vi.fn(async () => ({ canceled: false, filePaths: [] }));
    expect(await makeSelectFilesHandler({ showOpenDialog: empty })()).toBeNull();
  });

  it('默认位置:renderer 给的候选原样交给对话框(真接处再校验存在 / 绝对路径,否则主目录)', async () => {
    const showOpenDialog = vi.fn(async () => ({ canceled: true, filePaths: [] }));
    await makeSelectFilesHandler({ showOpenDialog })({ defaultPath: '/w/src' });
    expect(showOpenDialog).toHaveBeenCalledWith({ properties: ['openFile', 'multiSelections'], defaultPath: '/w/src' }, undefined);
  });

  it('安全:通道只收 { defaultPath } —— 其它字段 / 形态一律拒绝(返回的路径只来自对话框)', () => {
    expect(selectFilesInputSchema.safeParse(undefined).success).toBe(true);
    expect(selectFilesInputSchema.safeParse({ defaultPath: '/' }).success).toBe(true);
    for (const bad of [{}, { path: '/etc/passwd' }, ['/etc/passwd'], '/etc/passwd', { defaultPath: '' }, { defaultPath: '/', x: 1 }]) {
      expect(selectFilesInputSchema.safeParse(bad).success).toBe(false);
    }
    expect(read('electron/preload/index.ts')).toMatch(
      /selectFiles: \(defaultPath\?: string \| null\): Promise<IpcResult<string\[\] \| null>> =>\s*ipcRenderer\.invoke\(FS_CHANNELS\.SELECT_FILES, defaultPath \? \{ defaultPath \} : undefined\)/,
    );
    expect(read('electron/main/ipc/fs.ipc.ts')).toMatch(
      /safeHandleWithCtx\(FS_CHANNELS\.SELECT_FILES, selectFilesInputSchema, \(input, \{ event \}\) =>\s*makeSelectFilesHandler\(openDialogDeps\(event\)\)\(input\)/,
    );
    expect(FS_CHANNELS.SELECT_FILES).toBe('fs:select-files');
  });
});

describe('命令:打开文件…', () => {
  it('选定的文件经编辑区打开路径依次常驻打开(活动编辑器组)', async () => {
    h.selectFiles.mockResolvedValue({ ok: true, data: ['/out/a.txt', '/out/b.txt'] });
    await openFileFromDialog();
    expect(h.openDroppedFiles).toHaveBeenCalledWith(['/out/a.txt', '/out/b.txt'], undefined);
  });

  it('对话框默认位置 = 本窗口最近活动文件所在目录(VSCode defaultFilePath;规则全貌见 editor-save-as/save-as-default-dir.spec)', async () => {
    useWorkspaceStore.setState({ root: '/w' });
    useEditorStore.setState({ tabs: [createTab('/w/src/a.ts', '')], activeTabId: '/w/src/a.ts' });
    h.selectFiles.mockResolvedValue({ ok: true, data: null });
    await openFileFromDialog();
    expect(h.selectFiles).toHaveBeenCalledWith('/w/src');
  });

  it('取消 → 不打开、不提示;失败 → 提示原因', async () => {
    h.selectFiles.mockResolvedValueOnce({ ok: true, data: null });
    await openFileFromDialog();
    const fail = { ok: false, code: 'FS_DENIED', message: 'denied' };
    h.selectFiles.mockResolvedValueOnce(fail);
    await openFileFromDialog();
    h.selectFiles.mockRejectedValueOnce(new Error('boom'));
    await openFileFromDialog();
    expect(h.openDroppedFiles).not.toHaveBeenCalled();
    expect(h.notifyFailure).toHaveBeenCalledWith(fail);
    expect(h.notifyThrownError).toHaveBeenCalledTimes(1);
  });

  it('与打开文件夹共用原生选择器单飞锁:在途时再次触发不弹第二个;结束后释放', async () => {
    let resolve!: (v: unknown) => void;
    h.selectFiles.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const first = openFileFromDialog();
    await openFileFromDialog();
    expect(h.selectFiles).toHaveBeenCalledTimes(1);
    resolve({ ok: true, data: null });
    await first;
    expect(trySelectDirectoryLock()).toBe(true);
  });

  it('打开文件夹的对话框在途 → 不弹', async () => {
    expect(trySelectDirectoryLock()).toBe(true);
    await openFileFromDialog();
    expect(h.selectFiles).not.toHaveBeenCalled();
  });

  it('注册为「文件: 打开文件…」,无默认键(⌘O 留给打开文件夹),且是应用菜单命令', () => {
    const spec = explorerCommandSpecs('mac').find((c) => c.id === OPEN_FILE_COMMAND_ID);
    expect(spec).toMatchObject({ titleKey: 'commands.file.open_file.title', categoryKey: 'commands.file.category' });
    expect(spec?.hotkey).toBeUndefined();
    expect(explorerCommandSpecs('mac').find((c) => c.id === 'workbench.action.files.openFolder')?.hotkey).toBe('mod+o');
    expect(MENU_COMMAND_IDS).toContain(OPEN_FILE_COMMAND_ID);
  });

  it.each([
    ['en', en, 'Open File…'],
    ['zh', zh, '打开文件…'],
    ['ko', ko, '파일 열기…'],
  ] as const)('三语(VSCode 译法):%s', (_l, catalog, title) => {
    expect(catalog['commands.file.open_file.title']).toBe(title);
    expect(catalog['menu.file.open_file']).toBe(title);
  });
});
