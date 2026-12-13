// @vitest-environment jsdom
// TDD:revealInScrollParent —— VSCode List.reveal(不带 relativeTop)的最小滚动:上越界贴上沿、下越界贴下沿、可见不滚、
// 比视口高时行顶贴上沿、已越过上下沿不滚;只滚最近的可滚动祖先。

import { afterEach, describe, expect, it } from 'vitest';
import { revealInScrollParent } from '../../lib/reveal-in-scroll-parent';

const VIEW_TOP = 100;
const VIEW_HEIGHT = 200;

/** 视口 [VIEW_TOP, VIEW_TOP + VIEW_HEIGHT) 的可滚动容器,里面一行(内容坐标 top / height)。 */
function setup(top: number, height: number, scrollTop: number, overflowY = 'auto') {
  const outer = document.createElement('div');
  outer.style.overflowY = 'auto';
  Object.defineProperty(outer, 'scrollHeight', { value: 5000 });
  Object.defineProperty(outer, 'clientHeight', { value: 1000 });
  const container = document.createElement('div');
  container.style.overflowY = overflowY;
  Object.defineProperty(container, 'scrollHeight', { value: 2000 });
  Object.defineProperty(container, 'clientHeight', { value: VIEW_HEIGHT });
  container.getBoundingClientRect = () => new DOMRect(0, VIEW_TOP, 300, VIEW_HEIGHT);
  container.scrollTop = scrollTop;
  const row = document.createElement('div');
  row.getBoundingClientRect = () => new DOMRect(0, VIEW_TOP + top - container.scrollTop, 300, height);
  container.append(row);
  outer.append(container);
  document.body.append(outer);
  return { outer, container, row };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('revealInScrollParent(VSCode List.reveal 最小滚动)', () => {
  it('完全可见 → 不滚', () => {
    const { container, row } = setup(500, 20, 400);
    revealInScrollParent(row);
    expect(container.scrollTop).toBe(400);
  });

  it('下越界(含完全在下方)→ 行底贴下沿', () => {
    const { container, row } = setup(590, 20, 400);
    revealInScrollParent(row);
    expect(container.scrollTop).toBe(590 + 20 - VIEW_HEIGHT);
    const far = setup(1500, 20, 0);
    revealInScrollParent(far.row);
    expect(far.container.scrollTop).toBe(1500 + 20 - VIEW_HEIGHT);
  });

  it('上越界(含完全在上方)→ 行顶贴上沿', () => {
    const { container, row } = setup(390, 20, 400);
    revealInScrollParent(row);
    expect(container.scrollTop).toBe(390);
    const far = setup(10, 20, 900);
    revealInScrollParent(far.row);
    expect(far.container.scrollTop).toBe(10);
  });

  it('行比视口高、从下方越界 → 行顶贴上沿;已同时越过上下沿 → 不滚', () => {
    const tall = setup(500, 300, 400);
    revealInScrollParent(tall.row);
    expect(tall.container.scrollTop).toBe(500);
    const covering = setup(300, 500, 400);
    revealInScrollParent(covering.row);
    expect(covering.container.scrollTop).toBe(400);
  });

  it('只滚最近的可滚动祖先;overflow visible 的祖先跳过', () => {
    const { outer, container, row } = setup(590, 20, 400, 'visible');
    outer.getBoundingClientRect = () => new DOMRect(0, VIEW_TOP, 300, 1000);
    outer.scrollTop = 0;
    revealInScrollParent(row);
    expect(container.scrollTop).toBe(400);
    // 外层视口 1000 高:行在 [VIEW_TOP+190, VIEW_TOP+210) 已可见 → 不滚
    expect(outer.scrollTop).toBe(0);
  });
});
