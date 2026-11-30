// @vitest-environment jsdom
// BDD:关掉组里最后一个 tab(组随之关闭)、最近使用的组是空编辑器组 → 焦点落到那个空编辑器组的面板根,不掉到 body
//(VSCode:关闭编辑器组后焦点进最近使用的组,组空时焦点在组本身,随后按键仍由工作台处理)。见同目录 README 第 2 条。
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockviewApi } from 'dockview-react';
import { createTab, editorGroupIdsOf, useEditorStore } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { setDockApi } from '../../shell/dock/dock-api-ref';
import { t } from '../../i18n';

// CodeEditor 替身:视图就绪时按 tab 登记聚焦句柄(同真实引擎)
vi.mock('../../panels/Editor/CodeEditor', async () => {
  const { useEffect, useRef } = await import('react');
  const { registerEditorFocus } = await import('../../panels/Editor/editor-focus-registry');
  const { useEditorGroupId } = await import('../../panels/Editor/editor-group-context');
  return {
    CodeEditor: ({ value, tabId }: { value: string; tabId: string }) => {
      const ref = useRef<HTMLDivElement>(null);
      const groupId = useEditorGroupId();
      useEffect(() => registerEditorFocus(tabId, () => ref.current?.focus(), groupId), [tabId, groupId]);
      return (
        <div ref={ref} data-testid="code-editor" tabIndex={-1}>
          {value}
        </div>
      );
    },
  };
});
vi.mock('../../panels/Editor/MilkdownEditor', () => ({
  MilkdownEditor: () => <div data-testid="milkdown-editor" />,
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

const A = '/work/a.ts';
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));

/** 编辑器组面板的 dock 面板替身:各占一个 dock 组、各自正显示;内容元素 = 该编辑器面板所在的容器。 */
function stubDock(contents: Record<string, HTMLElement>): void {
  const panels = Object.entries(contents).map(([id, element]) => {
    const panel = { id, view: { contentComponent: 'editor', content: { element } } } as Record<string, unknown>;
    const group = { id: `dock-${id}`, activePanel: panel, panels: [panel], api: { location: { type: 'grid' } } };
    panel.group = group;
    panel.api = {
      id,
      isActive: false,
      group,
      location: { type: 'grid' },
      setActive: () => {
        for (const p of panels) (p.api as { isActive: boolean }).isActive = p === panel;
      },
    };
    return panel;
  });
  setDockApi({ getPanel: (id: string) => panels.find((p) => p.id === id) } as unknown as DockviewApi);
}

beforeEach(() => {
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    groupMru: ['editor'],
    tabMru: new Map(),
    previewTabs: new Map(),
    stickyTabs: new Map(),
    mode: 'source',
    viewRefs: new Map(),
  });
});
afterEach(() => {
  cleanup();
  setDockApi(null);
});

describe('关掉组里最后一个 tab,最近使用的组是空编辑器组', () => {
  it('焦点在编辑器里点 × → 焦点落到空编辑器组的面板根(不掉到 body)', async () => {
    // 组 editor:a.ts;组 editor:3 空(⌘3 新建后又回到组 1:组 3 是最近使用的另一组)
    useEditorStore.getState().openTab(createTab(A, 'aaa'));
    useEditorStore.getState().splitGroup('editor', 'editor:3', null);
    useEditorStore.getState().setActiveGroup('editor');
    const stubApi = (id: string) => ({ id, onDidLocationChange: () => ({ dispose: () => {} }) });
    render(
      <div>
        <div data-testid="left">
          <EditorPanel api={stubApi('editor') as never} />
        </div>
        <div data-testid="right">
          <EditorPanel api={stubApi('editor:3') as never} />
        </div>
      </div>,
    );
    const left = screen.getByTestId('left');
    const right = screen.getByTestId('right');
    stubDock({ editor: left, 'editor:3': right });
    (await within(left).findByTestId('code-editor')).focus();

    fireEvent.click(within(left).getByRole('button', { name: t('shell.tab.close', { title: 'a.ts' }) }));
    await act(nextFrame);
    await act(nextFrame);

    expect(editorGroupIdsOf(useEditorStore.getState())).toEqual(['editor:3']);
    expect(document.activeElement).toBe(right.querySelector('[data-editor-panel-root]'));
  });
});
