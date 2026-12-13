// @vitest-environment jsdom
// BDD:每个窗口各有自己的活动编辑器组(VSCode:主窗与各辅助窗口的 EditorPart 各自维护 _activeGroup,
// `.editor-group-container.active` 按窗口判定)。tab 栏的 unfocused 样式(下划线 / 文字变暗 / 关闭按钮透明度 / HC 轮廓)
// 按「是不是本窗口的活动编辑器组」判定:子窗获焦时主窗自己的活动组不变暗,反之亦然。全局 activeGroupId(命令目标)不变。
// 见同目录 README「每窗口活动组」。
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockviewApi } from 'dockview-react';

vi.mock('@/plugins/settings/values-store', async () => ({
  ...(await import('../_helpers/values-store-mock')).emptyValuesStore(),
  useSettingValue: <T,>(_id: string, fallback: T) => fallback,
}));
vi.mock('@/theme', () => ({ useTheme: () => ({ resolved: 'dark' }) }));
vi.mock('../../lib/co-api', () => ({
  coApi: {
    fs: {
      readFile: vi.fn(async () => ({ ok: true, data: '' })),
      writeFile: vi.fn(async () => ({ ok: true, data: undefined })),
      onDirChanged: vi.fn(() => vi.fn()),
    },
    shell: { openExternal: vi.fn() },
  },
}));

import { createTab, useEditorStore } from '../../stores/editor.store';
import { EditorPanel } from '../../panels/Editor/EditorPanel';
import { clearEditorViewStates } from '../../panels/Editor/editor-view-state-cache';
import { setDockApi } from '../../shell/dock/dock-api-ref';
import { windowActiveEditorGroupIdOf } from '../../shell/dock/editor-group-windows';
import { setLocale } from '../../i18n';

const A = '/w/a.ts';

type Listener = () => void;
interface FakeGroup {
  id: string;
  api: { location: { type: string }; onDidLocationChange(cb: Listener): { dispose(): void } };
  fireLocation(type: string): void;
}

/** 最小 dock api:编辑器组面板各在一个 dock 组里;组的 location 可改(弹出 / 收回)并派发 onDidLocationChange。 */
function fakeDock(layout: Record<string, 'grid' | 'popout'>) {
  const groups = new Map<string, FakeGroup>();
  for (const [panelId, type] of Object.entries(layout)) {
    const subs = new Set<Listener>();
    const group: FakeGroup = {
      id: `g-${panelId}`,
      api: {
        location: { type },
        onDidLocationChange: (cb) => {
          subs.add(cb);
          return { dispose: () => subs.delete(cb) };
        },
      },
      fireLocation(next) {
        group.api.location = { type: next };
        for (const cb of [...subs]) cb();
      },
    };
    groups.set(panelId, group);
  }
  const panels = [...groups].map(([id, group]) => ({ id, group, api: { location: group.api.location, isVisible: true } }));
  const none = () => ({ dispose: () => {} });
  const api = {
    get panels() {
      return panels;
    },
    get groups() {
      return [...groups.values()];
    },
    getPanel: (id: string) => panels.find((p) => p.id === id),
    onDidAddPanel: none,
    onDidRemovePanel: none,
    onDidMovePanel: none,
    onDidAddGroup: none,
    onDidRemoveGroup: none,
    onDidLayoutFromJSON: none,
    onDidActivePanelChange: none,
    onDidActiveGroupChange: none,
  } as unknown as DockviewApi;
  return { api, group: (panelId: string) => groups.get(panelId)! };
}

function panelApi(id: string) {
  return { id, onDidLocationChange: () => ({ dispose: () => {} }) };
}

beforeEach(() => {
  setLocale('en');
  clearEditorViewStates();
  useEditorStore.setState({
    tabs: [],
    activeTabId: null,
    groups: [{ id: 'editor', tabIds: [], activeTabId: null }],
    activeGroupId: 'editor',
    groupMru: ['editor'],
    mode: 'source',
    viewRefs: new Map(),
  });
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});
afterEach(() => {
  cleanup();
  setDockApi(null);
});

describe('windowActiveEditorGroupIdOf:窗口内组 MRU 的第一个', () => {
  const windows = new Map([
    ['editor', 'main'],
    ['editor:2', 'main'],
    ['editor:3', 'popout:g3'],
  ]);
  const s = { activeGroupId: 'editor:3', groupMru: ['editor:3', 'editor:2', 'editor'], groups: [] };

  it('活动组在子窗:子窗的组是它自己的活动组;主窗取主窗里最近使用的组', () => {
    expect(windowActiveEditorGroupIdOf(s, 'editor:3', windows)).toBe('editor:3');
    expect(windowActiveEditorGroupIdOf(s, 'editor', windows)).toBe('editor:2');
    expect(windowActiveEditorGroupIdOf(s, 'editor:2', windows)).toBe('editor:2');
  });

  it('不知道组所在窗口(dock 未就绪)→ 都按主窗,即全局活动组', () => {
    expect(windowActiveEditorGroupIdOf(s, 'editor', new Map())).toBe('editor:3');
  });
});

describe('tab 栏 unfocused 按本窗口的活动编辑器组', () => {
  function setup(layout: Record<string, 'grid' | 'popout'>) {
    useEditorStore.getState().openTab(createTab(A, 'aaa'));
    useEditorStore.getState().splitGroup('editor', 'editor:2', A); // editor:2 成为活动组
    const dock = fakeDock(layout);
    setDockApi(dock.api);
    render(
      <div>
        <div data-testid="left">
          <EditorPanel api={panelApi('editor')} />
        </div>
        <div data-testid="right">
          <EditorPanel api={panelApi('editor:2')} />
        </div>
      </div>,
    );
    const strip = (id: string) => within(screen.getByTestId(id)).getByRole('tablist');
    return { dock, left: () => strip('left'), right: () => strip('right') };
  }

  it('第二组在子窗:点子窗(子窗组为全局活动组)→ 主窗的组仍不是 unfocused;点回主窗 → 子窗的组也不是', () => {
    const { left, right } = setup({ editor: 'grid', 'editor:2': 'popout' });
    expect(useEditorStore.getState().activeGroupId).toBe('editor:2');
    expect(left().getAttribute('data-unfocused')).toBeNull();
    expect(right().getAttribute('data-unfocused')).toBeNull();
    act(() => useEditorStore.getState().setActiveGroup('editor'));
    expect(left().getAttribute('data-unfocused')).toBeNull();
    expect(right().getAttribute('data-unfocused')).toBeNull();
  });

  it('子窗的组收回主窗 → 同窗两组重新按 MRU 判定;再弹出 → 又各自为活动组', async () => {
    const { dock, left, right } = setup({ editor: 'grid', 'editor:2': 'popout' });
    act(() => useEditorStore.getState().setActiveGroup('editor'));
    await act(async () => {
      dock.group('editor:2').fireLocation('grid');
      await Promise.resolve();
    });
    expect(left().getAttribute('data-unfocused')).toBeNull();
    expect(right().getAttribute('data-unfocused')).toBe('true');
    await act(async () => {
      dock.group('editor:2').fireLocation('popout');
      await Promise.resolve();
    });
    expect(right().getAttribute('data-unfocused')).toBeNull();
  });

  it('两组都在主窗:同之前,只有全局活动组不是 unfocused', () => {
    const { left, right } = setup({ editor: 'grid', 'editor:2': 'grid' });
    expect(left().getAttribute('data-unfocused')).toBe('true');
    expect(right().getAttribute('data-unfocused')).toBeNull();
  });
});
