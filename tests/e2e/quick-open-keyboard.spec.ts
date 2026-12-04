// Quick Open ArrowDown / Enter 键盘流程.
import { test, expect } from './fixtures/with-workspace';
import { openQuickOpen, quickOpenInput, quickOpenOptions } from './helpers/palette';

test('ArrowDown 移到第二项 → Enter 打开 b.ts(不是默认第一项)', async ({
  window,
}) => {
  // 展开 src(walk-files 不依赖 expand,但 Explorer 显示一致)
  await openQuickOpen(window);
  const input = quickOpenInput(window);
  await expect(input).toBeVisible();

  await expect(window.locator('.wm-modal-content')).toContainText('a.ts', {
    timeout: 10_000,
  });

  // 输入 .ts 缩到 a.ts / b.ts 两项
  await input.fill('.ts');
  await expect(window.locator('.wm-modal-content li').first()).toBeVisible();

  // selectedIndex=0(a.ts);ArrowDown → 1(b.ts);Enter 打开 b.ts
  await window.keyboard.press('ArrowDown');
  await window.keyboard.press('Enter');

  await expect(input).toBeHidden();
  await expect(window.locator('header').first()).toContainText('b.ts', {
    timeout: 10_000,
  });
});

// VSCode quickInput.next / previous 只绑无修饰与 ⌃ 组合:⇧↑ 在输入框里扩选(原生),不移动列表选中行
test('输入文本后 ⇧↑ 选中输入框文本,不移动列表;⌃↓ 仍移动', async ({ window }) => {
  await openQuickOpen(window);
  const input = quickOpenInput(window);
  await input.fill('.ts');
  const options = quickOpenOptions(window);
  await expect(options.first()).toHaveAttribute('aria-selected', 'true', { timeout: 10_000 });
  await expect(options.nth(1)).toBeVisible();

  await window.keyboard.press('Shift+ArrowUp');
  expect(await input.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])).toEqual([0, 3]);
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');

  await window.keyboard.press('Control+ArrowDown');
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
});
