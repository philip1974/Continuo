// 输入法组字期间不弹补全列表(与输入法候选窗重叠);组字结束后按普通键入重查(VSCode SuggestModel)。
// BDD: src/__tests__/editor-completion-ime/
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import { openWorkspaceFile } from './helpers/editor';

test('拼音组字 n → ni 期间不弹补全,上屏「你」后不弹;上屏字母 ni 后弹出 nihao(第 288 轮 B 组)', async ({ window, workspaceRoot }) => {
  writeFileSync(path.join(workspaceRoot, 'd.js'), 'const nihao = 1;\n');
  await openWorkspaceFile(window, ['d.js']);
  const content = window.locator('.cm-content');
  await expect(content).toBeVisible({ timeout: 10_000 });
  const cdp = await window.context().newCDPSession(window);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await content.click();
  await window.keyboard.press('ControlOrMeta+End');
  const tooltip = window.locator('.cm-tooltip-autocomplete');

  await cdp.send('Input.imeSetComposition', { text: 'n', selectionStart: 1, selectionEnd: 1 });
  await window.waitForTimeout(300);
  await expect(tooltip).toHaveCount(0);
  await cdp.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 });
  await window.waitForTimeout(300);
  await expect(tooltip).toHaveCount(0);
  await cdp.send('Input.insertText', { text: '你' });
  await expect(content).toContainText('你');
  await window.waitForTimeout(300);
  await expect(tooltip).toHaveCount(0);

  // 组字上屏为字母(如输入法里按 ⇧ 上屏拼音)→ 组字结束后重查,弹出 nihao
  await window.keyboard.press('Enter');
  await cdp.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 });
  await window.waitForTimeout(300);
  await expect(tooltip).toHaveCount(0);
  await cdp.send('Input.insertText', { text: 'ni' });
  await expect(tooltip).toBeVisible();
  await expect(tooltip.locator('li', { hasText: 'nihao' })).toBeVisible();
  await cdp.detach();
});
