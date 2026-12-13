// 规则 12b:换文件夹(同窗切换 / 关闭)时剪切降级为复制。VSCode 切文件夹重载窗口,`explorerService` 的 cutItems /
// `fileActions.ts` 的 pasteShouldMove 丢失,系统剪贴板里的资源列表仍在 → 粘贴为复制、原文件保留、无剪切样式。
import { beforeEach, describe, expect, it } from 'vitest';
import { useExplorerClipboardStore } from '../../panels/Explorer/clipboard-store';
import { useWorkspaceStore } from '../../stores/workspace.store';

const setRoot = (r: string | null) => useWorkspaceStore.getState().setRoot(r);

beforeEach(() => {
  useWorkspaceStore.setState({ root: null, recentRoots: [] });
  useExplorerClipboardStore.setState({ kind: null, paths: [] });
  setRoot('/wsA');
});

describe('换文件夹时剪切降级为复制', () => {
  it('切到另一文件夹:kind cut → copy,资源列表保留', () => {
    useExplorerClipboardStore.getState().set('cut', ['/wsA/cutme.txt', '/wsA/dir']);
    setRoot('/wsB');
    const s = useExplorerClipboardStore.getState();
    expect(s.kind).toBe('copy');
    expect(s.paths).toEqual(['/wsA/cutme.txt', '/wsA/dir']);
  });

  it('关闭文件夹同样降级', () => {
    useExplorerClipboardStore.getState().set('cut', ['/wsA/cutme.txt']);
    setRoot(null);
    expect(useExplorerClipboardStore.getState().kind).toBe('copy');
  });

  it('同一文件夹重设不动剪切;复制保持复制', () => {
    useExplorerClipboardStore.getState().set('cut', ['/wsA/cutme.txt']);
    setRoot('/wsA');
    expect(useExplorerClipboardStore.getState().kind).toBe('cut');
    useExplorerClipboardStore.getState().set('copy', ['/wsA/x.txt']);
    setRoot('/wsB');
    expect(useExplorerClipboardStore.getState()).toMatchObject({ kind: 'copy', paths: ['/wsA/x.txt'] });
  });
});
