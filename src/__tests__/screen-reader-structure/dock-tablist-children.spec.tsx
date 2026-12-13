// @vitest-environment jsdom
// BDD: screen-reader-structure 第 5 条 —— dock 的 tab 条在无障碍树里是 tablist > tab:dockview 的外层 .dv-tab(draggable)
// 与 dockview-react 的 .dv-react-part 包裹层设 role=none,不再暴露成夹在中间的 group;面板挪组(dockview 新建外层 tab)
// 后同样处理。拖拽 / 点击仍挂在外层(只改语义)。真实 AX 树由 e2e screen-reader-structure.spec.ts 核对。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { SharedTab } from '@/shell/motion/SharedTab';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

function makeApi() {
  const groupChange = new Set<() => void>();
  const api = {
    id: 'p1',
    title: 'a.ts',
    isActive: true,
    isVisible: true,
    group: { id: 'g1', api: { isMaximized: () => false }, panels: [] },
    close: vi.fn(),
    setActive: vi.fn(),
    onDidActiveChange: () => ({ dispose: () => {} }),
    onDidTitleChange: () => ({ dispose: () => {} }),
    onDidVisibilityChange: () => ({ dispose: () => {} }),
    onDidGroupChange: (cb: () => void) => {
      groupChange.add(cb);
      return { dispose: () => groupChange.delete(cb) };
    },
  };
  return { api, fireGroupChange: () => groupChange.forEach((cb) => cb()) };
}

/** dockview 的 DOM:.dv-tabs-container > .dv-tab(draggable)> .dv-react-part(React 渲染进它)。 */
function dockviewTab(): { strip: HTMLElement; outer: HTMLElement; part: HTMLElement } {
  const strip = document.createElement('div');
  strip.className = 'dv-tabs-container';
  const outer = document.createElement('div');
  outer.className = 'dv-tab';
  outer.tabIndex = 0;
  outer.draggable = true;
  const part = document.createElement('div');
  part.className = 'dv-react-part';
  outer.appendChild(part);
  strip.appendChild(outer);
  document.body.appendChild(strip);
  return { strip, outer, part };
}

function renderInto(container: HTMLElement, api: ReturnType<typeof makeApi>['api']) {
  const props = {
    api,
    containerApi: { onDidMaximizedGroupChange: () => ({ dispose: () => {} }), exitMaximizedGroup: vi.fn() },
    params: {},
  } as unknown as Parameters<typeof SharedTab>[0];
  return render(<SharedTab {...props} />, { container });
}

describe('dock tab 条:tablist 的子节点直接是 tab', () => {
  it('外层 .dv-tab 与 .dv-react-part 包裹层 role=none;tab 条 role=tablist;内层 role=tab', () => {
    const { strip, outer, part } = dockviewTab();
    renderInto(part, makeApi().api);
    expect(strip.getAttribute('role')).toBe('tablist');
    expect(outer.getAttribute('role')).toBe('none');
    expect(part.getAttribute('role')).toBe('none');
    expect(part.querySelector('[role="tab"]')?.parentElement).toBe(part);
    // 拖拽能力不变
    expect(outer.draggable).toBe(true);
  });

  it('面板挪到别的组:新的外层 tab 同样 role=none', async () => {
    const first = dockviewTab();
    const { api, fireGroupChange } = makeApi();
    renderInto(first.part, api);
    const second = dockviewTab();
    second.outer.replaceChildren(first.part);
    fireGroupChange();
    await act(() => new Promise<void>((r) => queueMicrotask(r)));
    expect(second.outer.getAttribute('role')).toBe('none');
  });
});
