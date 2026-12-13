// @vitest-environment jsdom
// BDD:对话框(Modal)打开期间,落到窗口级 / 编辑器组放置区的 Finder 文件拖放不处理(不打开文件、不切换工作区),只阻止浏览器默认
// 导航;对话框所在文档以外(另一个窗口)不受影响。见同目录 README「对话框打开时」。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';

const h = vi.hoisted(() => ({
  open: vi.fn(),
  switchRoot: vi.fn(async () => {}),
  listDir: vi.fn(async () => ({ ok: true, data: [] })),
}));
vi.mock('@/lib/co-api', () => ({
  coApi: { window: { getPathForFile: (f: File) => `/outside/${f.name}` }, fs: { listDir: h.listDir } },
}));
vi.mock('@/shell/dock/explorer-editor-drop', () => ({ openDroppedFiles: h.open }));
vi.mock('@/panels/Explorer/open-recent-root', () => ({ switchToCheckedRoot: h.switchRoot }));

import { Modal } from '@/design/Modal';
import { openOsFilesDrop } from '@/shell/os-files-drop-open';

afterEach(() => {
  cleanup();
  h.open.mockReset();
  h.switchRoot.mockClear();
});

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

function dispatchFrom(target: EventTarget, e: DragEvent): void {
  const handler = (ev: Event) => openOsFilesDrop(ev as DragEvent);
  target.addEventListener('drop', handler);
  target.dispatchEvent(e);
  target.removeEventListener('drop', handler);
}

describe('对话框打开时的 Finder 拖放', () => {
  it('有 Modal 打开 → 文件不打开,但阻止默认导航', () => {
    render(
      <Modal visible>
        <button type="button">ok</button>
      </Modal>,
    );
    const e = drop([new File(['x'], 'a.txt')]);
    dispatchFrom(document.body, e);
    expect(e.defaultPrevented).toBe(true);
    expect(h.open).not.toHaveBeenCalled();
  });

  it('有 Modal 打开 → 文件夹不切换工作区', async () => {
    render(
      <Modal visible>
        <button type="button">ok</button>
      </Modal>,
    );
    dispatchFrom(document.body, drop([new File(['x'], 'proj')], [true]));
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    expect(h.switchRoot).not.toHaveBeenCalled();
  });

  it('Modal 关闭后照常打开', () => {
    const { rerender } = render(
      <Modal visible>
        <button type="button">ok</button>
      </Modal>,
    );
    rerender(
      <Modal visible={false}>
        <button type="button">ok</button>
      </Modal>,
    );
    dispatchFrom(document.body, drop([new File(['x'], 'a.txt')]));
    expect(h.open).toHaveBeenCalledWith(['/outside/a.txt'], undefined, undefined);
  });

  it('Modal 在别的文档(popout 子窗)里 → 本文档照常打开', () => {
    const other = document.implementation.createHTMLDocument('popout');
    const host = other.createElement('div');
    other.body.appendChild(host);
    render(
      <Modal visible>
        <button type="button">ok</button>
      </Modal>,
      { container: host },
    );
    dispatchFrom(document.body, drop([new File(['x'], 'a.txt')]));
    expect(h.open).toHaveBeenCalledWith(['/outside/a.txt'], undefined, undefined);
  });
});
