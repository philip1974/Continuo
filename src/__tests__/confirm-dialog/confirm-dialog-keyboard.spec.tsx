// @vitest-environment jsdom
// BDD:确认框键盘(对齐 VSCode Dialog,src/vs/base/browser/ui/dialog/dialog.ts):焦点不在可编辑元素时 ← / → 在按钮间循环;
// macOS ⌘D 触发「不保存」(index 1 的按钮,即 alternative)。见同目录 README「键盘」。
import { describe, it, expect, afterEach, vi } from 'vitest';
import { fireEvent, render, cleanup } from '@testing-library/react';
import { ConfirmDialog } from '../../lib/ConfirmDialog';

const realPlatform = Object.getOwnPropertyDescriptor(navigator, 'platform');
function setPlatform(p: string): void {
  Object.defineProperty(navigator, 'platform', { value: p, configurable: true });
}

afterEach(() => {
  cleanup();
  if (realPlatform) Object.defineProperty(navigator, 'platform', realPlatform);
  else delete (navigator as { platform?: string }).platform;
});

function renderSaveDialog(over: Partial<Parameters<typeof ConfirmDialog>[0]> = {}) {
  const props = {
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
    onAlternative: vi.fn(),
  };
  render(
    <ConfirmDialog
      open
      title="是否保存"
      description="不保存将丢失更改"
      confirmLabel="保存"
      alternativeLabel="不保存"
      cancelLabel="取消"
      {...props}
      {...over}
    />,
  );
  return props;
}

const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('.wm-modal-content button')];
const label = () => (document.activeElement as HTMLElement | null)?.textContent;

describe('ConfirmDialog — ← / → 在按钮间循环', () => {
  it('→ 下一个、到末尾回到第一个;← 上一个、到第一个回到末尾', () => {
    renderSaveDialog();
    expect(buttons().map((b) => b.textContent)).toEqual(['不保存', '取消', '保存']);
    expect(label()).toBe('保存'); // 初始焦点
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(label()).toBe('不保存');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(label()).toBe('取消');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(label()).toBe('不保存');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(label()).toBe('保存');
  });

  it('带修饰键的方向键不移动焦点', () => {
    renderSaveDialog();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight', shiftKey: true });
    expect(label()).toBe('保存');
  });

  it('焦点在对话框容器上(没有按钮获焦)→ → 落到第一个按钮,← 落到最后一个', () => {
    renderSaveDialog();
    const content = document.querySelector<HTMLElement>('.wm-modal-content')!;
    content.focus();
    fireEvent.keyDown(content, { key: 'ArrowRight' });
    expect(label()).toBe('不保存');
    content.focus();
    fireEvent.keyDown(content, { key: 'ArrowLeft' });
    expect(label()).toBe('保存');
  });
});

describe('ConfirmDialog — macOS ⌘D 触发「不保存」', () => {
  it('macOS:⌘D → onAlternative,不调保存 / 取消;按键被消费', () => {
    setPlatform('MacIntel');
    const p = renderSaveDialog();
    const ev = fireEvent.keyDown(document.activeElement!, { key: 'd', metaKey: true });
    expect(ev).toBe(false); // preventDefault
    expect(p.onAlternative).toHaveBeenCalledTimes(1);
    expect(p.onConfirm).not.toHaveBeenCalled();
    expect(p.onCancel).not.toHaveBeenCalled();
  });

  it('非 macOS:Ctrl+D / ⌘D 不触发', () => {
    setPlatform('Win32');
    const p = renderSaveDialog();
    fireEvent.keyDown(document.activeElement!, { key: 'd', ctrlKey: true });
    fireEvent.keyDown(document.activeElement!, { key: 'd', metaKey: true });
    expect(p.onAlternative).not.toHaveBeenCalled();
  });

  it('没有「不保存」按钮(两按钮确认框)→ ⌘D 什么都不触发', () => {
    setPlatform('MacIntel');
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(<ConfirmDialog open title="t" description="d" onConfirm={onConfirm} onCancel={onCancel} />);
    fireEvent.keyDown(document.activeElement!, { key: 'd', metaKey: true });
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('带额外按钮(保存冲突:[比较, 放弃更改并重新加载, 取消, 覆盖])→ ⌘D 不触发放弃更改', () => {
    setPlatform('MacIntel');
    const p = renderSaveDialog({ extraActions: [{ label: '比较', onClick: vi.fn() }] });
    fireEvent.keyDown(document.activeElement!, { key: 'd', metaKey: true });
    expect(p.onAlternative).not.toHaveBeenCalled();
  });
});
