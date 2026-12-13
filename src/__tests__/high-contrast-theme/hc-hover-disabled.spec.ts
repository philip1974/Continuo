// @vitest-environment jsdom
// BDD: high-contrast-theme —— HC 悬停虚线轮廓只给未禁用项(VSCode list.hoverOutline / toolbar.hoverOutline 只画在可用项上:
// 禁用菜单项 / 禁用按钮悬停无轮廓)。原生 :disabled、aria-disabled="true"(design Button 常驻 aria-disabled 如插件市场「已安装」、
// Radix 菜单禁用项同时带 aria-disabled + data-disabled)、无动作的 role=button(data-disabled)都不画。
// 规则仍全在 :where 里(零特异性,被选中 / 焦点规则覆盖)。真实悬停由 tests/e2e/high-contrast-polish.spec.ts 守护。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const HC_CSS = readFileSync(resolve(__dirname, '../../styles/high-contrast.css'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '');
const PREFIX = ':root:is(.hc-black, .hc-light)';

const hoverRule = [...HC_CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(
  (m) => /outline: 1px dashed/.test(m[2]!) && m[1]!.includes(':hover') && m[1]!.includes('[role="menuitem"]'),
);
const selector = hoverRule![1]!.trim().replace(/\s+/g, ' ');

/** 去掉 HC 前缀,把 :hover 换成测试属性,在 jsdom 里判断元素是否命中悬停规则。 */
const testable = selector.slice(PREFIX.length).trim().replaceAll(':hover', '[data-test-hover]');

function hovers(html: string): boolean {
  const host = document.createElement('div');
  host.innerHTML = html;
  const el = host.firstElementChild!;
  el.setAttribute('data-test-hover', '');
  return el.matches(testable);
}

describe('HC 悬停虚线轮廓只给未禁用项', () => {
  it('规则以 HC 前缀开头,其余全在 :where 里(零特异性,不压过选中 / 焦点规则)', () => {
    expect(selector.startsWith(PREFIX)).toBe(true);
    let rest = selector.slice(PREFIX.length).trim();
    // 逐个剥掉顶层 :where(...)
    while (rest.startsWith(':where(')) {
      let depth = 0;
      let i = ':where'.length;
      for (; i < rest.length; i++) {
        if (rest[i] === '(') depth++;
        if (rest[i] === ')' && --depth === 0) break;
      }
      rest = rest.slice(i + 1).trim();
    }
    expect(rest).toBe('');
  });

  it.each([
    ['<button>a</button>'],
    ['<div role="menuitem">a</div>'],
    ['<button role="menuitem">a</button>'],
    ['<div role="option">a</div>'],
    ['<div role="treeitem">a</div>'],
    // design TabNav 未禁用 tab 渲染 data-disabled="false",照常画
    ['<div role="tab" data-disabled="false">a</div>'],
    ['<div role="button">a</div>'],
    ['<a href="#">a</a>'],
  ])('可用项悬停画虚线:%s', (html) => {
    expect(hovers(html)).toBe(true);
  });

  it.each([
    ['<button disabled>a</button>'],
    ['<button aria-disabled="true">a</button>'],
    // Radix ContextMenu.Item disabled
    ['<div role="menuitem" aria-disabled="true" data-disabled="">a</div>'],
    // design MenuItem disabled
    ['<button role="menuitem" disabled>a</button>'],
    ['<div role="option" aria-disabled="true">a</div>'],
    ['<div role="tab" aria-disabled="true" data-disabled="true">a</div>'],
    ['<div role="button" data-disabled="">a</div>'],
    ['<div role="button" aria-disabled="true">a</div>'],
  ])('禁用项悬停不画:%s', (html) => {
    expect(hovers(html)).toBe(false);
  });
});
