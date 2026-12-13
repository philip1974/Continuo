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

// 第一百零三轮:最近使用的组在 popout 子窗 → 焦点留在触发关闭的主窗(VSCode 每个窗口各有编辑器部件),不对子窗元素 focus
//(子窗未激活,主窗焦点掉 body、键入丢失)
describe('关掉主窗组里最后一个 tab,最近使用的组在 popout 子窗', () => {
  it('焦点留在主窗:主窗没有别的面板 → 主窗空态获焦,子窗的编辑器不获焦', async () => {
    useEditorStore.getState().openTab(createTab(A, 'aaa'));
    useEditorStore.getState().splitGroup('editor', 'editor:2', null);
    useEditorStore.getState().openTab(createTab('/work/b.ts', 'bbb'), { groupId: 'editor:2' });
    useEditorStore.getState().setActiveGroup('editor:2');
    useEditorStore.getState().setActiveGroup('editor');
    const stubApi = (id: string) => ({ id, onDidLocationChange: () => ({ dispose: () => {} }) });
    // 子窗文档里的编辑器组 2
    const childDoc = document.implementation.createHTMLDocument('popout');
    const childWindow = { document: childDoc } as unknown as Window;
    const childHost = childDoc.body.appendChild(childDoc.createElement('div'));
    render(<EditorPanel api={stubApi('editor:2') as never} />, { container: childHost });
    render(
      <div data-workbench-part="dock">
        <div data-dock-empty="" tabIndex={-1} data-testid="dock-empty" />
        <div data-testid="left">
          <EditorPanel api={stubApi('editor') as never} />
        </div>
      </div>,
    );
    const left = screen.getByTestId('left');
    const childGroup = { id: 'dock-child', panels: [] as unknown[], activePanel: undefined as unknown, api: { location: { type: 'popout', getWindow: () => childWindow } } };
    const childPanel = {
      id: 'editor:2',
      view: { contentComponent: 'editor', content: { element: childHost } },
      group: childGroup,
      api: { id: 'editor:2', isActive: false, group: childGroup, location: childGroup.api.location, setActive: vi.fn() },
    };
    childGroup.panels.push(childPanel);
    childGroup.activePanel = childPanel;
    setDockApi({
      getPanel: (id: string) => (id === 'editor:2' ? childPanel : undefined),
      groups: [childGroup],
      panels: [childPanel],
      getGroup: () => undefined,
      activePanel: childPanel,
    } as unknown as DockviewApi);
    (await within(left).findByTestId('code-editor')).focus();
    // 子窗文档没有 window,testing-library 的查询用不了:直接查 DOM
    const childEditor = childHost.querySelector<HTMLElement>('[data-testid="code-editor"]');
    expect(childEditor).not.toBeNull();
    const childFocus = vi.spyOn(childEditor!, 'focus');

    fireEvent.click(within(left).getByRole('button', { name: t('shell.tab.close', { title: 'a.ts' }) }));
    await act(nextFrame);
    await act(nextFrame);

    expect(editorGroupIdsOf(useEditorStore.getState())).toEqual(['editor:2']);
    expect(childFocus).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByTestId('dock-empty'));
    expect(childPanel.api.setActive).not.toHaveBeenCalled();
  });

  // 第一百零四轮:被关的组要等关闭动画(220ms)后才从 dock 移除;此前按 30 帧限时,高刷新率 / 不限帧率下帧数先耗尽 → 焦点停 body
  it('被关的组在关闭动画期间仍在 dock 里、帧很快 → 动画结束移除后焦点仍落到主窗空态', async () => {
    useEditorStore.getState().openTab(createTab(A, 'aaa'));
    useEditorStore.getState().splitGroup('editor', 'editor:2', null);
    useEditorStore.getState().setActiveGroup('editor:2');
    useEditorStore.getState().setActiveGroup('editor');
    const stubApi = (id: string) => ({ id, onDidLocationChange: () => ({ dispose: () => {} }) });
    render(
      <div data-workbench-part="dock">
        <div data-dock-empty="" tabIndex={-1} data-testid="dock-empty" />
        <div data-testid="left">
          <EditorPanel api={stubApi('editor') as never} />
        </div>
      </div>,
    );
    const left = screen.getByTestId('left');
    const childWindow = { document: document.implementation.createHTMLDocument('popout') } as unknown as Window;
    const childGroup = { id: 'dock-child', panels: [] as unknown[], activePanel: undefined as unknown, api: { location: { type: 'popout', getWindow: () => childWindow } } };
    const childPanel = { id: 'editor:2', group: childGroup, api: { id: 'editor:2', group: childGroup, location: childGroup.api.location, setActive: vi.fn() } };
    childGroup.panels.push(childPanel);
    childGroup.activePanel = childPanel;
    // 主窗被关的组 1 面板:关闭动画期间仍在 dock 里
    const mainGroup = { id: 'dock-main', panels: [] as unknown[], api: { location: { type: 'grid' } } };
    const mainPanel = { id: 'editor', group: mainGroup, api: { id: 'editor', group: mainGroup, location: mainGroup.api.location } };
    mainGroup.panels.push(mainPanel);
    const panels: unknown[] = [mainPanel, childPanel];
    setDockApi({
      getPanel: (id: string) => panels.find((p) => (p as { id: string }).id === id),
      groups: [childGroup],
      get panels() {
        return panels;
      },
      getGroup: () => undefined,
      activePanel: childPanel,
    } as unknown as DockviewApi);
    (await within(left).findByTestId('code-editor')).focus();
    // 帧间隔 2ms(远快于 60Hz):30 帧约 60ms,早于 220ms 的关闭动画
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => window.setTimeout(() => cb(performance.now()), 2));
    try {
      fireEvent.click(within(left).getByRole('button', { name: t('shell.tab.close', { title: 'a.ts' }) }));
      await act(() => new Promise((r) => setTimeout(r, 220)));
      panels.splice(panels.indexOf(mainPanel), 1); // 关闭动画结束,dock 移除被关的组
      await act(() => new Promise((r) => setTimeout(r, 50)));
    } finally {
      raf.mockRestore();
    }

    expect(document.activeElement).toBe(screen.getByTestId('dock-empty'));
  });
});

// 第一百零四轮:子窗里关掉该组最后一个 tab,子窗随之关闭 → 此前判为「另一个窗口」去等子窗的活动面板(子窗没了,永远等不到),
// 主窗焦点停 body、键入丢失。VSCode auxiliaryEditorPart doRemoveLastGroup:激活并聚焦最近使用的组
describe('popout 子窗里关掉该组最后一个 tab(子窗随之关闭)', () => {
  it('焦点交给主窗最近使用的组的编辑器', async () => {
    useEditorStore.getState().openTab(createTab(A, 'aaa'));
    useEditorStore.getState().splitGroup('editor', 'editor:2', null);
    useEditorStore.getState().openTab(createTab('/work/b.ts', 'bbb'), { groupId: 'editor:2' });
    useEditorStore.getState().setActiveGroup('editor:2');
    const stubApi = (id: string) => ({ id, onDidLocationChange: () => ({ dispose: () => {} }) });
    const childDoc = document.implementation.createHTMLDocument('popout');
    const childWindow = { document: childDoc } as unknown as Window;
    const childHost = childDoc.body.appendChild(childDoc.createElement('div'));
    render(<EditorPanel api={stubApi('editor:2') as never} />, { container: childHost });
    render(
      <div data-workbench-part="dock">
        <div data-dock-empty="" tabIndex={-1} />
        <div data-testid="left">
          <EditorPanel api={stubApi('editor') as never} />
        </div>
      </div>,
    );
    const left = screen.getByTestId('left');
    const childGroup = { id: 'dock-child', panels: [] as unknown[], activePanel: undefined as unknown, api: { location: { type: 'popout', getWindow: () => childWindow } } };
    const childPanel = {
      id: 'editor:2',
      view: { contentComponent: 'editor', content: { element: childHost } },
      group: childGroup,
      api: { id: 'editor:2', isActive: true, group: childGroup, location: childGroup.api.location, setActive: vi.fn() },
    };
    childGroup.panels.push(childPanel);
    childGroup.activePanel = childPanel;
    const mainGroup = { id: 'dock-main', panels: [] as unknown[], activePanel: undefined as unknown, api: { location: { type: 'grid' } } };
    const mainPanel = {
      id: 'editor',
      view: { contentComponent: 'editor', content: { element: left } },
      group: mainGroup,
      api: { id: 'editor', isActive: false, group: mainGroup, location: mainGroup.api.location, setActive: vi.fn() },
    };
    mainPanel.api.setActive.mockImplementation(() => {
      mainPanel.api.isActive = true;
    });
    mainGroup.panels.push(mainPanel);
    mainGroup.activePanel = mainPanel;
    setDockApi({
      getPanel: (id: string) => [mainPanel, childPanel].find((p) => p.id === id),
      groups: [mainGroup, childGroup],
      panels: [mainPanel, childPanel],
      getGroup: () => undefined,
      activePanel: childPanel,
    } as unknown as DockviewApi);
    await within(left).findByTestId('code-editor');
    const childClose = childHost.querySelector<HTMLElement>(`[aria-label="${t('shell.tab.close', { title: 'b.ts' })}"]`);
    expect(childClose).not.toBeNull();

    // 子窗文档没有 window,fireEvent 用不了:原生 click
    act(() => childClose!.click());
    await act(nextFrame);
    await act(nextFrame);

    expect(editorGroupIdsOf(useEditorStore.getState())).toEqual(['editor']);
    expect(mainPanel.api.setActive).toHaveBeenCalled();
    expect(document.activeElement).toBe(within(left).getByTestId('code-editor'));
  });
});
