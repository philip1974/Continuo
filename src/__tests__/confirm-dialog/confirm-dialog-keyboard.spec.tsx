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

  // 第 256 轮:VSCode 的勾选框是 div(toggle.ts),不算可编辑 → 勾选框获焦时 ← / → 照样循环;只有文本类输入框 / 文本域 /
  // contenteditable 把方向键留给光标移动。
  function renderWithControl(control: React.ReactNode) {
    render(
      <ConfirmDialog
        open
        title="移动"
        description={<label>{control}不再询问</label>}
        confirmLabel="移动"
        cancelLabel="取消"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
  }

  it('焦点在「不再询问」勾选框上 → / ← 循环到按钮,勾选状态不变', () => {
    renderWithControl(<input type="checkbox" data-testid="dont-ask" />);
    const box = document.querySelector<HTMLInputElement>('[data-testid="dont-ask"]')!;
    box.focus();
    fireEvent.keyDown(box, { key: 'ArrowRight' });
    expect(label()).toBe('取消');
    box.focus();
    fireEvent.keyDown(box, { key: 'ArrowLeft' });
    expect(label()).toBe('移动'); // 勾选框是第一个可聚焦项 → 回绕到最后
    expect(box.checked).toBe(false);
  });

  it.each([
    ['无 type 的 input', <input key="i" data-testid="field" />],
    ['type=search', <input key="i" type="search" data-testid="field" />],
    ['textarea', <textarea key="t" data-testid="field" />],
  ])('焦点在文本类控件(%s)上 → / ← 留给光标,不移动焦点', (_name, control) => {
    renderWithControl(control);
    const field = document.querySelector<HTMLElement>('[data-testid="field"]')!;
    field.focus();
    fireEvent.keyDown(field, { key: 'ArrowRight' });
    fireEvent.keyDown(field, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(field);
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

  it('macOS 俄语布局:⌘В(物理键 KeyD)同样触发「不保存」(按物理键,同快捷键匹配)', () => {
    setPlatform('MacIntel');
    const p = renderSaveDialog();
    fireEvent.keyDown(document.activeElement!, { key: 'в', code: 'KeyD', metaKey: true });
    expect(p.onAlternative).toHaveBeenCalledTimes(1);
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
