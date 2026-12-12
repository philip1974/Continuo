// @vitest-environment jsdom
// BDD:编辑器里显示着的文件被改名 / 移动(含改上级文件夹)→ tab 换 id、编辑器重挂载;焦点原在该编辑器组里 → 新视图获焦
//(VSCode handleMovedFile preserveFocus),焦点不在组里 → 不抢。见同目录 README。
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockviewApi } from 'dockview-react';
import { useEditorStore, type EditorTab } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { setDockApi } from '../../shell/dock/dock-api-ref';
import { activateWindow, raiseWindow } from '../../shell/dock/main-window-focus';

// 引擎替身:视图就绪时按 tab 登记聚焦句柄(同真实引擎)
vi.mock('../../panels/Editor/CodeEditor', async () => {
  const { useEffect, useRef } = await import('react');
  const { registerEditorFocus } = await import('../../panels/Editor/editor-focus-registry');
  return {
    CodeEditor: ({ value, tabId }: { value: string; tabId: string }) => {
      const ref = useRef<HTMLDivElement>(null);
      useEffect(() => registerEditorFocus(tabId, () => ref.current?.focus()), [tabId]);
      return (
        <div ref={ref} data-testid="code-editor" data-tab={tabId} tabIndex={-1}>
          {value}
        </div>
      );
    },
  };
});
vi.mock('../../panels/Editor/MilkdownEditor', async () => {
  const { useEffect, useRef } = await import('react');
  const { registerEditorFocus } = await import('../../panels/Editor/editor-focus-registry');
  return {
    MilkdownEditor: ({ tabId }: { tabId: string }) => {
      const ref = useRef<HTMLDivElement>(null);
      // Milkdown 异步创建:晚一个宏任务才登记
      useEffect(() => {
        let off: (() => void) | undefined;
        const timer = setTimeout(() => {
          off = registerEditorFocus(tabId, () => ref.current?.focus());
        }, 10);
        return () => {
          clearTimeout(timer);
          off?.();
        };
      }, [tabId]);
      return <div ref={ref} data-testid="milkdown-editor" data-tab={tabId} tabIndex={-1} />;
    },
  };
});
vi.mock('../../shell/dock/main-window-focus', async (orig) => ({
  ...(await orig<typeof import('../../shell/dock/main-window-focus')>()),
  activateWindow: vi.fn(),
  raiseWindow: vi.fn(),
}));
vi.mock('../../plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: vi.fn(async () => ({ ok: true, data: 'orig' })),
      writeFile: vi.fn(async () => ({ ok: true, data: undefined })),
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
    window: { close: vi.fn() },
  },
}));
vi.mock('../../notifications/notify', () => ({
  notify: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

const A = '/work/src/a.ts';
const B = '/work/b.ts';

function tab(path: string): EditorTab {
  return { id: path, filePath: path, content: 'orig', originalContent: 'orig', dirty: false };
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));
const settle = async () => {
  await act(nextFrame);
  await act(() => new Promise((r) => setTimeout(r, 30)));
  await act(nextFrame);
};

function mount() {
  render(
    <>
      <EditorPanel />
      <button type="button">explorer-row</button>
    </>,
  );
}

beforeEach(() => {
  vi.mocked(activateWindow).mockClear();
  vi.mocked(raiseWindow).mockClear();
  useEditorStore.setState({ tabs: [tab(A), tab(B)], activeTabId: A, mode: 'source' });
  setDockApi({ activePanel: { id: 'editor', view: { contentComponent: 'editor' }, api: { close: vi.fn(), location: { type: 'grid' } } }, getPanel: () => undefined } as unknown as DockviewApi);
});
afterEach(() => {
  cleanup();
  setDockApi(null);
});

describe('改名 / 移动正在显示的文件后焦点留在编辑器', () => {
  it('焦点在编辑器里、文件被改名 → 新 id 的编辑器获焦,不激活 / 前置窗口', async () => {
    mount();
    (await screen.findByTestId('code-editor')).focus();

    act(() => useEditorStore.getState().renamePath(A, '/work/src/zz.ts'));
    await settle();

    const editor = screen.getByTestId('code-editor');
    expect(editor.dataset.tab).toBe('/work/src/zz.ts');
    expect(document.activeElement).toBe(editor);
    expect(activateWindow).not.toHaveBeenCalled();
    expect(raiseWindow).not.toHaveBeenCalled();
  });

  it('改上级文件夹(含正在显示的文件)→ 同样留在编辑器', async () => {
    mount();
    (await screen.findByTestId('code-editor')).focus();

    act(() => useEditorStore.getState().renamePath('/work/src', '/work/lib'));
    await settle();

    expect(screen.getByTestId('code-editor').dataset.tab).toBe('/work/lib/a.ts');
    expect(document.activeElement).toBe(screen.getByTestId('code-editor'));
  });

  it('Markdown 编辑模式(Milkdown 异步就绪)的文件被改名 → 新视图就绪后获焦', async () => {
    useEditorStore.setState({ tabs: [tab('/work/n.md'), tab(B)], activeTabId: '/work/n.md', mode: 'edit' });
    mount();
    const md = await screen.findByTestId('milkdown-editor');
    await act(() => new Promise((r) => setTimeout(r, 30)));
    md.focus();

    act(() => useEditorStore.getState().renamePath('/work/n.md', '/work/m.md'));
    await settle();

    const next = screen.getByTestId('milkdown-editor');
    expect(next.dataset.tab).toBe('/work/m.md');
    expect(document.activeElement).toBe(next);
  });

  it('焦点不在编辑器组里(在资源管理器)→ 改名后不抢焦点', async () => {
    mount();
    await screen.findByTestId('code-editor');
    const explorer = screen.getByRole('button', { name: 'explorer-row' });
    explorer.focus();

    act(() => useEditorStore.getState().renamePath(A, '/work/src/zz.ts'));
    await settle();

    expect(document.activeElement).toBe(explorer);
  });

  it('改名后、新视图获焦前用户已把焦点移到组外 → 不抢回', async () => {
    mount();
    (await screen.findByTestId('code-editor')).focus();
    const explorer = screen.getByRole('button', { name: 'explorer-row' });

    act(() => {
      useEditorStore.getState().renamePath(A, '/work/src/zz.ts');
    });
    explorer.focus();
    await settle();

    expect(document.activeElement).toBe(explorer);
  });

  it('改名的是后台 tab(显示着的不换 id)→ 焦点原样留在编辑器', async () => {
    mount();
    const editor = await screen.findByTestId('code-editor');
    editor.focus();

    act(() => useEditorStore.getState().renamePath(B, '/work/b2.ts'));
    await settle();

    expect(screen.getByTestId('code-editor')).toBe(editor);
    expect(document.activeElement).toBe(editor);
  });
});
