// @vitest-environment jsdom
// BDD:Modal 打开时,拖到遮罩 / 对话框上的拖放不落到背后的界面(对齐 VSCode:对话框遮挡层盖住工作台,
// 拖到遮罩上什么都不发生)。见同目录 README「拖放」。
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { Modal } from '../../design/Modal';

afterEach(() => cleanup());

function dragEvent(type: string, types: string[]): DragEvent {
  const event = new Event(type, { bubbles: true, cancelable: true }) as DragEvent;
  Object.defineProperty(event, 'dataTransfer', { value: { types, dropEffect: 'copy' } });
  return event;
}

function renderInsideAncestor() {
  const nativeDrop = vi.fn();
  const reactDrop = vi.fn();
  const utils = render(
    <div data-testid="ancestor" onDrop={reactDrop} onDragOver={reactDrop} onDragEnter={reactDrop}>
      <Modal visible>
        <button type="button">ok</button>
      </Modal>
    </div>,
  );
  const ancestor = utils.getByTestId('ancestor');
  for (const t of ['dragenter', 'dragover', 'drop']) ancestor.addEventListener(t, nativeDrop);
  window.addEventListener('drop', nativeDrop);
  return {
    nativeDrop,
    reactDrop,
    cleanupWindow: () => window.removeEventListener('drop', nativeDrop),
  };
}

describe('Modal — 拖放不穿透遮罩', () => {
  it('Finder 文件拖到遮罩:dragenter / dragover / drop 都不冒泡到祖先(原生与 React 监听)与窗口,放置效果为 none', () => {
    const { nativeDrop, reactDrop, cleanupWindow } = renderInsideAncestor();
    const overlay = document.querySelector('.wm-modal-overlay')!;
    for (const type of ['dragenter', 'dragover', 'drop']) {
      const e = dragEvent(type, ['Files']);
      overlay.dispatchEvent(e);
      expect(e.defaultPrevented, type).toBe(true);
      expect(e.dataTransfer!.dropEffect, type).toBe('none');
    }
    expect(nativeDrop).not.toHaveBeenCalled();
    expect(reactDrop).not.toHaveBeenCalled();
    cleanupWindow();
  });

  it('拖到对话框内容(按钮)上同样不冒泡到背后', () => {
    const { nativeDrop, reactDrop, cleanupWindow } = renderInsideAncestor();
    const btn = document.querySelector('.wm-modal-content button')!;
    const e = dragEvent('drop', ['Files']);
    btn.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(nativeDrop).not.toHaveBeenCalled();
    expect(reactDrop).not.toHaveBeenCalled();
    cleanupWindow();
  });

  it('不是文件的拖动(文字):不冒泡到背后,但不改默认行为(对话框里的输入框照常可放入文字)', () => {
    const { nativeDrop, cleanupWindow } = renderInsideAncestor();
    const overlay = document.querySelector('.wm-modal-overlay')!;
    const e = dragEvent('dragover', ['text/plain']);
    overlay.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
    expect(e.dataTransfer!.dropEffect).toBe('copy');
    expect(nativeDrop).not.toHaveBeenCalled();
    cleanupWindow();
  });

  it('关闭后不再拦截', () => {
    const nativeDrop = vi.fn();
    const { rerender } = render(
      <div data-testid="anc">
        <Modal visible>
          <button type="button">ok</button>
        </Modal>
      </div>,
    );
    rerender(
      <div data-testid="anc">
        <Modal visible={false}>
          <button type="button">ok</button>
        </Modal>
      </div>,
    );
    const anc = document.querySelector('[data-testid="anc"]')!;
    anc.addEventListener('drop', nativeDrop);
    anc.dispatchEvent(dragEvent('drop', ['Files']));
    expect(nativeDrop).toHaveBeenCalledTimes(1);
  });
});
