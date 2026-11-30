// 打开选择器后立即键入(不等输入框获焦):字符进选择器输入框,不落进后面的编辑器改动文档(VSCode QuickInputController.show
// 同步聚焦输入框)。此前 design Modal 的初始焦点在下一帧,负载下首个字符落进编辑器。BDD: src/__tests__/design-system-modal/
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { openWorkspaceFile } from './helpers/editor';

const DOC = '# Title\n\nalpha\nbeta\n';
const ROUNDS = 5;

const dialog = (page: Page) => page.locator('[role="dialog"]');
const pickerInput = (page: Page) => dialog(page).getByRole('combobox');

const PICKERS = [
  { name: '⇧⌘P 命令面板', key: 'ControlOrMeta+Shift+P', prefix: '' },
  { name: '⌘P 快速打开', key: 'ControlOrMeta+P', prefix: '' },
  { name: '⇧⌘O 转到符号', key: 'ControlOrMeta+Shift+O', prefix: '@' },
] as const;

test('⇧⌘P / ⌘P / ⇧⌘O 打开后立即键入:字符进输入框,编辑器文档不变', async ({ window, workspaceRoot }) => {
  test.setTimeout(90_000);
  // 关掉 Playwright 的焦点模拟:按真实焦点断言
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  writeFileSync(path.join(workspaceRoot, 'README.md'), DOC);
  await openWorkspaceFile(window, ['README.md']);
  const content = window.locator('.cm-content');
  await expect(content).toContainText('beta', { timeout: 10_000 });
  await content.locator('.cm-line').first().click();
  const before = await content.textContent();

  for (const picker of PICKERS) {
    for (let i = 0; i < ROUNDS; i += 1) {
      await window.keyboard.press(picker.key);
      await window.keyboard.type('Sxq'); // 不等输入框获焦
      await expect(pickerInput(window), `${picker.name} 第 ${i + 1} 次`).toHaveValue(`${picker.prefix}Sxq`);
      expect(await content.textContent(), `${picker.name} 第 ${i + 1} 次`).toBe(before);
      await window.keyboard.press('Escape');
      await expect(dialog(window)).toHaveCount(0);
      await expect.poll(() => window.evaluate(() => document.activeElement?.closest('.cm-editor') != null)).toBe(true);
    }
  }
  expect(await content.textContent()).toBe(before);
});
