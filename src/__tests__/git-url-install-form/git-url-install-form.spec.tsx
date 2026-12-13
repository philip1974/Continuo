// @vitest-environment jsdom
// 「从 Git URL 安装」输入行:Enter 提交 + 安装中不丢焦点。见同目录 README。
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GitUrlInstallForm } from '../../plugins/GitUrlInstallForm';
import { _resetInstallOpsForTest, askUpdate } from '../../plugins/install-ops-store';

afterEach(() => {
  cleanup();
  _resetInstallOpsForTest();
});

function deferred() {
  let resolve!: (v: boolean) => void;
  const promise = new Promise<boolean>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function renderForm(install: (url: string) => Promise<boolean>) {
  const view = render(
    <GitUrlInstallForm
      slot="git:test"
      ariaLabel="Git URL"
      placeholder="https://github.com/x/y.git"
      installLabel="安装"
      installingLabel="安装中…"
      install={install}
    />,
  );
  return {
    unmount: view.unmount,
    input: screen.getByRole('textbox', { name: 'Git URL' }) as HTMLInputElement,
    button: () => screen.getByRole('button') as HTMLButtonElement,
  };
}

describe('GitUrlInstallForm · Enter 提交', () => {
  it('输入 URL 后按 Enter → install(trim 后的 URL)一次', async () => {
    const install = vi.fn(async () => true);
    const { input } = renderForm(install);
    fireEvent.change(input, { target: { value: '  https://x/y.git  ' } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });
    expect(install).toHaveBeenCalledTimes(1);
    expect(install).toHaveBeenCalledWith('https://x/y.git');
  });

  it('IME 组合中的 Enter(isComposing / keyCode 229)→ 不安装', async () => {
    const install = vi.fn(async () => true);
    const { input } = renderForm(install);
    fireEvent.change(input, { target: { value: 'https://x/y.git' } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
      fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    });
    expect(install).not.toHaveBeenCalled();
  });

  it('空输入按 Enter → 不安装', async () => {
    const install = vi.fn(async () => true);
    const { input } = renderForm(install);
    fireEvent.change(input, { target: { value: '   ' } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });
    expect(install).not.toHaveBeenCalled();
  });
});

describe('GitUrlInstallForm · 安装中焦点', () => {
  it('安装中输入框 readOnly(不 disabled),焦点留在输入框;再按 Enter 不重复安装', async () => {
    const d = deferred();
    const install = vi.fn(() => d.promise);
    const { input } = renderForm(install);
    fireEvent.change(input, { target: { value: 'https://x/y.git' } });
    input.focus();
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });
    expect(input.disabled).toBe(false);
    expect(input.readOnly).toBe(true);
    expect(document.activeElement).toBe(input);
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });
    expect(install).toHaveBeenCalledTimes(1);
    await act(async () => {
      d.resolve(true);
      await d.promise;
    });
    expect(input.readOnly).toBe(false);
    expect(input.value).toBe('');
  });

  it('点按钮发起的安装结束后 → 焦点回到输入框', async () => {
    const d = deferred();
    const install = vi.fn(() => d.promise);
    const { input, button } = renderForm(install);
    fireEvent.change(input, { target: { value: 'https://x/y.git' } });
    button().focus();
    await act(async () => {
      fireEvent.click(button());
    });
    // busy 时按钮 disabled:真实浏览器里焦点随之掉回 body(jsdom 不模拟),这里显式模拟
    button().blur();
    await act(async () => {
      d.resolve(false);
      await d.promise;
    });
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('https://x/y.git');
  });
});

// 设置面板只挂载当前页:安装中切到别的设置页再回来,表单重挂。忙碌态与单飞闸门在会话级 store(按 slot),不随卸载丢失。
describe('GitUrlInstallForm · 切页重挂', () => {
  it('安装中卸载再挂载 → 仍显示安装中(按钮禁用、输入框 readOnly),再次提交不重复安装;结束后恢复', async () => {
    const d = deferred();
    const install = vi.fn(() => d.promise);
    const first = renderForm(install);
    fireEvent.change(first.input, { target: { value: 'https://x/y.git' } });
    await act(async () => {
      fireEvent.keyDown(first.input, { key: 'Enter' });
    });
    first.unmount();

    const again = renderForm(install);
    expect(again.button().textContent).toBe('安装中…');
    expect(again.button().disabled).toBe(true);
    expect(again.input.readOnly).toBe(true);
    expect(screen.getByRole('status').textContent).toBe('安装中…');
    fireEvent.change(again.input, { target: { value: 'https://x/z.git' } });
    await act(async () => {
      fireEvent.keyDown(again.input, { key: 'Enter' });
    });
    expect(install).toHaveBeenCalledTimes(1);

    await act(async () => {
      d.resolve(true);
      await d.promise;
    });
    expect(again.button().textContent).toBe('安装');
    expect(again.input.readOnly).toBe(false);
  });

  it('「覆盖并更新」确认按 slot 存:等确认时卸载再挂载 → 确认框仍在,确认后 askUpdate 得 true', async () => {
    let decision: Promise<boolean> | null = null;
    const install = vi.fn(async () => {
      decision = askUpdate('git:test', { name: 'Acme', installed: '1.0.0', version: '1.1.0' });
      return decision;
    });
    const first = renderForm(install);
    fireEvent.change(first.input, { target: { value: 'https://x/y.git' } });
    await act(async () => {
      fireEvent.keyDown(first.input, { key: 'Enter' });
    });
    expect(document.querySelector('.wm-modal-content')?.textContent ?? '').toContain('「Acme」已安装 v1.0.0');
    first.unmount();

    renderForm(install);
    const confirm = Array.from(document.querySelectorAll<HTMLButtonElement>('.wm-modal-content button')).find(
      (b) => b.textContent === '覆盖并更新',
    );
    expect(confirm).toBeDefined();
    await act(async () => {
      fireEvent.click(confirm!);
    });
    await expect(decision!).resolves.toBe(true);
    expect(document.querySelector('.wm-modal-content')).toBeNull();
  });
});
