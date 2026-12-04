// BDD:从 Finder 拖文件到编辑器组(dockview 放置区,VSCode editorDropTarget 对桌面文件同样按落点拆分)与窗口级 drop 共用
// openOsFilesDrop:普通文件在落点的组 / 拆出的新组打开;编辑器已认领的不再打开;有文件夹 → 打开为工作区、不打开文件
//(dockview 接收的放下已 stopPropagation,窗口级收不到,文件夹也要在这里处理)。见同目录 README。
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  open: vi.fn(),
  switchRoot: vi.fn(async () => {}),
  listDir: vi.fn(async () => ({ ok: true, data: [] })),
  notifyError: vi.fn(),
}));
vi.mock('@/notifications/notify', () => ({ notify: { error: h.notifyError } }));
vi.mock('@/lib/co-api', () => ({
  coApi: { window: { getPathForFile: (f: File) => `/outside/${f.name}` }, fs: { listDir: h.listDir } },
}));
vi.mock('@/shell/dock/explorer-editor-drop', () => ({ openDroppedFiles: h.open }));
vi.mock('@/panels/Explorer/open-recent-root', () => ({ switchToCheckedRoot: h.switchRoot }));

import { claimDroppedFiles } from '@/lib/window-drop';
import { openOsFilesDrop } from '@/shell/os-files-drop-open';
import { setLocale } from '@/i18n';

const file = (name: string) => new File(['x'], name);

function drop(files: File[], dirs: boolean[] = []): DragEvent {
  const event = new Event('drop', { bubbles: true, cancelable: true }) as DragEvent;
  Object.defineProperty(event, 'dataTransfer', {
    value: {
      types: ['Files'],
      files,
      items: files.map((_f, i) => ({ kind: 'file', webkitGetAsEntry: () => ({ isDirectory: dirs[i] ?? false }) })),
      getData: () => '',
    },
  });
  return event;
}

beforeEach(() => {
  h.open.mockReset();
  h.switchRoot.mockClear();
  h.notifyError.mockReset();
});

describe('Finder 文件放到编辑器组', () => {
  it('落在组上 → 在该组打开;落在边缘 → 带拆分方向;不给落点(窗口级)→ 活动编辑器组', () => {
    openOsFilesDrop(drop([file('a.txt'), file('b.png')]), { groupId: 'editor:2', direction: 'left' });
    expect(h.open).toHaveBeenLastCalledWith(['/outside/a.txt', '/outside/b.png'], 'editor:2', 'left');
    openOsFilesDrop(drop([file('a.txt')]), { groupId: 'editor' });
    expect(h.open).toHaveBeenLastCalledWith(['/outside/a.txt'], 'editor', undefined);
    openOsFilesDrop(drop([file('a.txt')]));
    expect(h.open).toHaveBeenLastCalledWith(['/outside/a.txt'], undefined, undefined);
    // 第 267 轮 A1:落在单独成组的冲突比较 tab 上 → 新组建在差异 tab 处(见 explorer-drag-out editorDropTargetOfDockGroup)
    openOsFilesDrop(drop([file('a.txt')]), { groupId: 'editor:2', besidePanelId: 'conflict-diff:t' });
    expect(h.open).toHaveBeenLastCalledWith(['/outside/a.txt'], 'editor:2', undefined, { besidePanelId: 'conflict-diff:t' });
  });

  it('编辑器内容已认领(插入)的 → 不再打开;全部认领 → 什么都不打开', () => {
    const a = file('a.png');
    const b = file('b.txt');
    const e = drop([a, b]);
    claimDroppedFiles(e, [a]);
    openOsFilesDrop(e, { groupId: 'editor' });
    expect(h.open).toHaveBeenCalledWith(['/outside/b.txt'], 'editor', undefined);
    h.open.mockReset();
    const e2 = drop([a]);
    claimDroppedFiles(e2, [a]);
    openOsFilesDrop(e2, { groupId: 'editor' });
    expect(h.open).not.toHaveBeenCalled();
  });

  // 第 226 轮:打不开的文件夹此前只提示原因(「拒绝访问」),看不出是哪个文件夹;同资源管理器读目录失败的句式带上名字。
  it('文件夹读不到 → 提示带文件夹名与原因,错误码随附;不切换工作区', async () => {
    setLocale('zh');
    try {
      h.listDir.mockResolvedValueOnce({ ok: false, code: 'FS_DENIED', message: 'EACCES' } as never);
      openOsFilesDrop(drop([file('locked')], [true]));
      await vi.waitFor(() => expect(h.notifyError).toHaveBeenCalledTimes(1));
      expect(h.notifyError).toHaveBeenCalledWith('无法读取「locked」：拒绝访问', { code: 'FS_DENIED' });
      expect(h.switchRoot).not.toHaveBeenCalled();
    } finally {
      setLocale('en');
    }
  });

  it('有文件夹 → 打开为工作区(同窗口级),不在组里打开文件', async () => {
    openOsFilesDrop(drop([file('proj'), file('a.txt')], [true, false]), { groupId: 'editor:2', direction: 'right' });
    await vi.waitFor(() => expect(h.switchRoot).toHaveBeenCalledWith('/outside/proj', expect.any(Function), expect.any(Function)));
    expect(h.open).not.toHaveBeenCalled();
  });
});
