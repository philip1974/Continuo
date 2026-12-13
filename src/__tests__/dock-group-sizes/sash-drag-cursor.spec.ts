// @vitest-environment jsdom
// BDD: dock-group-sizes —— 分隔条的指针与悬停反馈(VSCode sash.css / sash.ts):
// - dock 分隔条(组之间)悬停光标:竖向 col-resize、横向 row-resize(同侧栏分隔条;dockview 默认 ew-resize / ns-resize);
// - 拖动期间全局强制光标(VSCode sash.ts onPointerStart:`* { cursor: X !important; }`,松开移除):dockview 拖动时视图
//   pointer-events:none,拖过极限后指针离开分隔条会变回箭头;侧栏分隔条只设 body cursor,经过 cursor:pointer 元素时被覆盖。
//   拖动异常结束(pointercancel / contextmenu,同 dockview 结束条件)同样移除;窗口失焦不移除(dockview 拖动照常继续);
// - dock 分隔条悬停高亮与侧栏分隔条同色(--md-sash-hover;dockview 默认 transparent);禁用的分隔条不高亮。
// 真实指针由 tests/e2e/dock-group-sizes.spec.ts 守护。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { DockviewApi } from 'dockview-react';
import { forceDragCursor } from '@/lib/drag-cursor';
import { trackSashDragCursor } from '@/shell/dock/group-sizes';

/** 当前文档里强制全局光标的样式(无 → null)。 */
function forcedCursor(): string | null {
  const texts = [...document.querySelectorAll('style')].map((s) => s.textContent ?? '');
  const hit = texts.map((t) => /^\*\s*\{\s*cursor:\s*([\w-]+)\s*!important;?\s*\}$/.exec(t.trim())).find(Boolean);
  return hit ? hit[1]! : null;
}

describe('forceDragCursor:拖动期间全局光标', () => {
  afterEach(() => document.head.replaceChildren());

  it('注入 `* { cursor: X !important; }`,释放后移除;重复释放无副作用', () => {
    const release = forceDragCursor(document, 'col-resize');
    expect(forcedCursor()).toBe('col-resize');
    release();
    expect(forcedCursor()).toBeNull();
    release();
    expect(forcedCursor()).toBeNull();
  });
});

describe('trackSashDragCursor:dock 分隔条拖动期间全局光标', () => {
  let dispose: (() => void) | undefined;
  afterEach(() => {
    dispose?.();
    dispose = undefined;
    document.body.replaceChildren();
    document.head.replaceChildren();
  });

  /** 网格根 + 一排 splitview(dockview 结构:.dv-split-view-container > .dv-sash-container > .dv-sash)。 */
  function setup(orientation: 'dv-horizontal' | 'dv-vertical', sashState = 'dv-enabled'): HTMLElement {
    const grid = document.createElement('div');
    grid.innerHTML = `<div class="dv-split-view-container ${orientation}"><div class="dv-sash-container"><div class="dv-sash ${sashState}"></div></div></div>`;
    document.body.append(grid);
    const api = { component: { gridview: { element: grid } } } as unknown as DockviewApi;
    dispose = trackSashDragCursor(api).dispose;
    return grid.querySelector<HTMLElement>('.dv-sash')!;
  }
  const fire = (target: EventTarget, type: string) => target.dispatchEvent(new Event(type, { bubbles: true }));

  it('竖向分隔条(左右两组之间)按下 → col-resize,松开移除', () => {
    const sash = setup('dv-horizontal');
    fire(sash, 'pointerdown');
    expect(forcedCursor()).toBe('col-resize');
    fire(document, 'pointerup');
    expect(forcedCursor()).toBeNull();
  });

  it('横向分隔条(上下两组之间)按下 → row-resize', () => {
    const sash = setup('dv-vertical');
    fire(sash, 'pointerdown');
    expect(forcedCursor()).toBe('row-resize');
    fire(document, 'pointerup');
    expect(forcedCursor()).toBeNull();
  });

  it('已在极限(dv-minimum / dv-maximum)仍可拖 → 同样强制;禁用的分隔条不强制', () => {
    fire(setup('dv-horizontal', 'dv-maximum'), 'pointerdown');
    expect(forcedCursor()).toBe('col-resize');
    dispose?.();
    expect(forcedCursor()).toBeNull();
    fire(setup('dv-horizontal', 'dv-disabled'), 'pointerdown');
    expect(forcedCursor()).toBeNull();
  });

  it.each(['pointercancel', 'contextmenu'])('拖动异常结束(%s)移除', (type) => {
    fire(setup('dv-horizontal'), 'pointerdown');
    fire(document, type);
    expect(forcedCursor()).toBeNull();
  });

  it('窗口失焦不移除(dockview 拖动不因失焦结束,VSCode sash.ts 也只在 pointerup 移除),之后 pointerup 才移除', () => {
    fire(setup('dv-horizontal'), 'pointerdown');
    window.dispatchEvent(new Event('blur'));
    expect(forcedCursor()).toBe('col-resize');
    fire(document, 'pointerup');
    expect(forcedCursor()).toBeNull();
  });

  it('按在分隔条以外不强制', () => {
    const sash = setup('dv-horizontal');
    fire(sash.parentElement!.parentElement!, 'pointerdown');
    expect(forcedCursor()).toBeNull();
  });
});

describe('dockview.css:dock 分隔条光标与悬停色', () => {
  const css = readFileSync(resolve(__dirname, '../../styles/dockview.css'), 'utf-8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ');

  it('可拖分隔条悬停:竖向 col-resize、横向 row-resize(同侧栏分隔条 cursor-col-resize)', () => {
    expect(css).toContain(
      '.dv-split-view-container.dv-horizontal > .dv-sash-container > .dv-sash.dv-enabled { cursor: col-resize; }',
    );
    expect(css).toContain(
      '.dv-split-view-container.dv-vertical > .dv-sash-container > .dv-sash.dv-enabled { cursor: row-resize; }',
    );
  });

  it('悬停 / 拖动高亮 = 侧栏分隔条同一 token(--md-sash-hover:亮 / 暗 primary 40%,HC focus-ring,见 high-contrast-theme)', () => {
    expect(css).toMatch(/--dv-active-sash-color: var\(--md-sash-hover\);/);
  });

  it('禁用的分隔条(dv-disabled)悬停 / 按下不高亮(dockview 自带规则排除的是不存在的 .disabled 类)', () => {
    expect(css).toContain('.dv-split-view-container > .dv-sash-container > .dv-sash.dv-disabled { --dv-active-sash-color: transparent; }');
  });
});
