// 第 244 轮 B 组:列表行手形光标、禁用控件默认箭头(VSCode list.css `.monaco-list.mouse-support .monaco-list-row
// { cursor: pointer }`;button.css `.monaco-button.disabled` / actionbar.css `.action-item.disabled` → cursor: default)。
// BDD: src/__tests__/pointer-cursor-parity/
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';

const rowOf = (window: import('@playwright/test').Page, p: string) =>
  window.locator(`[role=treeitem][title="${p}"]`);

test('资源管理器行是手形光标;行内重命名框仍是文本光标', async ({ window, workspaceRoot }) => {
  const src = rowOf(window, path.join(workspaceRoot, 'src'));
  await expect(src).toBeVisible({ timeout: 10_000 });
  await expect(src).toHaveCSS('cursor', 'pointer');
  await src.click();
  await src.press('F2');
  const input = window.locator('[role=treeitem] input');
  await expect(input).toBeFocused({ timeout: 5_000 });
  await expect(input).toHaveCSS('cursor', 'text');
  await input.press('Escape');
  await expect(input).toBeHidden();
});

test('禁用的 design 控件是默认箭头,不是 not-allowed', async ({ window }) => {
  await expect(window.locator('footer').first()).toBeVisible({ timeout: 10_000 });
  const cursors = await window.evaluate(() => {
    const host = document.createElement('div');
    host.innerHTML = [
      '<button class="wm-button" disabled>a</button>',
      '<button class="wm-button" aria-disabled="true">b</button>',
      '<button class="wm-icon-button" disabled>c</button>',
      '<button class="wm-menu-item" disabled>d</button>',
      '<button class="wm-switch" disabled>e</button>',
      '<button class="wm-nav-rail-button" disabled>f</button>',
      '<button class="wm-segmented-option" disabled>g</button>',
      '<input class="wm-input" disabled>',
    ].join('');
    document.body.appendChild(host);
    const out = Array.from(host.children, (el) => getComputedStyle(el).cursor);
    host.remove();
    return out;
  });
  expect(cursors).toEqual(Array(8).fill('default'));
});
