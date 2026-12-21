// @vitest-environment jsdom
// BDD: terminal-file-links / 4 useTerminal 接线:注册 link provider;修饰键单击在编辑器打开并定位行列;悬停提示;cwd 取自会话
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';

const h = vi.hoisted(() => ({
  registerLinkProvider: vi.fn(() => ({ dispose: vi.fn() })),
  resolveLinks: vi.fn(),
  openFileInEditor: vi.fn(),
}));
// 打开走宿主「打开并定位」openFileInEditor(失败保留宿主错误码,好弹编码选择器;见 editor-text-encoding)
vi.mock('@/plugins/co-app', async (importActual) => ({
  ...(await importActual<typeof import('@/plugins/co-app')>()),
  openFileInEditor: h.openFileInEditor,
}));
vi.mock('@xterm/xterm', () => ({
  Terminal: vi.fn().mockImplementation(function TerminalMock(this: Record<string, unknown>, options: Record<string, unknown>) {
    Object.assign(this, {
      cols: 80,
      rows: 24,
      options,
      loadAddon: vi.fn(),
      open: vi.fn(),
      attachCustomKeyEventHandler: vi.fn(),
      onData: vi.fn(() => ({ dispose: vi.fn() })),
      onTitleChange: vi.fn(() => ({ dispose: vi.fn() })),
      registerLinkProvider: h.registerLinkProvider,
      parser: { registerOscHandler: vi.fn(() => ({ dispose: vi.fn() })) },
      dispose: vi.fn(),
    });
  }),
}));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: vi.fn(function () { return { fit: vi.fn() }; }) }));
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: vi.fn(function () { return { dispose: vi.fn() }; }) }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: vi.fn(function () { return { onContextLoss: vi.fn(), dispose: vi.fn() }; }) }));
vi.mock('@/lib/co-api', () => ({
  coApi: {
    terminal: {
      resize: vi.fn().mockResolvedValue({ ok: true }),
      updateCwd: vi.fn().mockResolvedValue({ ok: true }),
      resolveLinks: h.resolveLinks,
      onData: vi.fn(() => vi.fn()),
      readHistory: vi.fn().mockResolvedValue({ ok: true, data: { data: '' } }),
      write: vi.fn().mockResolvedValue({ ok: true }),
    },
  },
}));
vi.mock('@/plugins/settings/values-store', async () => ({ ...(await import('../_helpers/values-store-mock')).emptyValuesStore(), useSettingValue: <T,>(_k: string, fb: T) => fb }));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('@/panels/Terminal/terminal-file-links', async (importActual) => {
  const actual = await importActual<typeof import('@/panels/Terminal/terminal-file-links')>();
  return { ...actual, createTerminalFileLinkProvider: vi.fn(actual.createTerminalFileLinkProvider) };
});

import { createTerminalFileLinkProvider, type TerminalFileLinkDeps } from '@/panels/Terminal/terminal-file-links';
import { terminalFileLinkHoverHint, useTerminal } from '@/panels/Terminal/useTerminal';
import { useTerminalStore } from '@/stores/terminal.store';
import { setLocale } from '@/i18n';
import { useEncodingPickerStore } from '@/plugins/editor-encoding/store';
import { acceptEncodingPick } from '@/plugins/editor-encoding/encoding-actions';

function Host() {
  const { containerRef } = useTerminal('term-f');
  return createElement('div', { ref: containerRef, 'data-testid': 'host' });
}

let platform: PropertyDescriptor | undefined;
beforeEach(() => {
  setLocale('zh');
  platform = Object.getOwnPropertyDescriptor(Navigator.prototype, 'platform');
  Object.defineProperty(Navigator.prototype, 'platform', { configurable: true, get: () => 'MacIntel' });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 640 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 360 });
  Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, value: class { observe() {} disconnect() {} } });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useEncodingPickerStore.getState().close();
  useTerminalStore.setState({ sessions: [] });
  if (platform) Object.defineProperty(Navigator.prototype, 'platform', platform);
  setLocale('en');
});

function mountDeps(): TerminalFileLinkDeps {
  render(createElement(Host));
  expect(h.registerLinkProvider).toHaveBeenCalledTimes(1);
  return vi.mocked(createTerminalFileLinkProvider).mock.calls[0]![1];
}

describe('useTerminal 文件链接接线', () => {
  it('修饰键单击才打开;打开时带行列;无行号不带', () => {
    const open = h.openFileInEditor.mockResolvedValue({ ok: true, lineApplied: true });
    const deps = mountDeps();
    deps.open('/w/src/a.ts', 2, 5, new MouseEvent('click'));
    expect(open).not.toHaveBeenCalled();
    deps.open('/w/src/a.ts', 2, 5, new MouseEvent('click', { metaKey: true }));
    // 行列超出文档(输出过时)夹到末行 / 行尾(同 ⌘P / 搜索)
    expect(open).toHaveBeenCalledWith('/w/src/a.ts', { line: 2, column: 5 }, undefined, { clampToDocument: true });
    deps.open('/w/b.md', undefined, undefined, new MouseEvent('click', { metaKey: true }));
    expect(open).toHaveBeenLastCalledWith('/w/b.md', undefined, undefined, { clampToDocument: true });
    open.mockReset();
  });
  it('目标不是 UTF-8 → 编码选择器;选定后按该编码重开同一行列,焦点意图不变(BDD: editor-text-encoding)', async () => {
    const open = h.openFileInEditor
      .mockResolvedValueOnce({ ok: false, code: 'FS_UNKNOWN_ENCODING', message: 'x' })
      .mockResolvedValue({ ok: true, lineApplied: true });
    const deps = mountDeps();
    deps.open('/w/src/gbk.ts', 4, 6, new MouseEvent('click', { metaKey: true }));
    await vi.waitFor(() => expect(useEncodingPickerStore.getState().request).toMatchObject({ kind: 'open', name: 'gbk.ts' }));
    acceptEncodingPick(useEncodingPickerStore.getState().request!, 'gbk');
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2));
    expect(open.mock.calls[1]).toEqual([
      '/w/src/gbk.ts',
      { line: 4, column: 6 },
      { encoding: 'gbk' },
      { clampToDocument: true, focusIntent: expect.objectContaining({ focus: expect.any(Function) }) },
    ]);
    open.mockReset();
  });
  it('悬停提示「⌘+单击打开文件」,离开移除', () => {
    const deps = mountDeps();
    const host = document.querySelector<HTMLElement>('[data-testid=host]')!;
    deps.hover!(new MouseEvent('mousemove'), 'src/a.ts');
    expect(host.title).toBe('⌘+单击打开文件');
    expect(terminalFileLinkHoverHint('other')).toBe('Ctrl+单击打开文件');
    deps.leave!(new MouseEvent('mouseleave'), 'src/a.ts');
    expect(host.hasAttribute('title')).toBe(false);
  });
  it('cwd 取自会话快照;解析走 terminal:resolve_links,失败 / 形态不符 → null', async () => {
    useTerminalStore.setState({
      sessions: [
        { id: 'term-f', title: 'T', cwd: '/w/pkg', originHint: 'user', createdAt: 1, exitCode: null, ownerWindowId: 1 },
      ],
    });
    const deps = mountDeps();
    expect(deps.getCwd()).toBe('/w/pkg');
    h.resolveLinks.mockResolvedValueOnce({ ok: true, data: ['/w/pkg/a.ts', null] });
    expect(await deps.resolve(['a.ts', 'b.ts'])).toEqual(['/w/pkg/a.ts', null]);
    expect(h.resolveLinks).toHaveBeenCalledWith('term-f', ['a.ts', 'b.ts']);
    h.resolveLinks.mockResolvedValueOnce({ ok: false, code: 'X' });
    expect(await deps.resolve(['a.ts'])).toBeNull();
    h.resolveLinks.mockResolvedValueOnce({ ok: true, data: [] });
    expect(await deps.resolve(['a.ts'])).toBeNull();
    h.resolveLinks.mockRejectedValueOnce(new Error('ipc'));
    expect(await deps.resolve(['a.ts'])).toBeNull();
  });
});
