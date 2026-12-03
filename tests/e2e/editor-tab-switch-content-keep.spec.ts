// 改 a.ts → 切 b.ts → 切回 → CM 仍显修改后内容(store 持有 dirty content);补全列表不随切回重新弹出。
import { test, expect } from './fixtures/with-workspace';
import { editorTab, openWorkspaceFile } from './helpers/editor';

test('a.ts 改 → 切 b.ts → 切回 a.ts → 修改仍在', async ({ window }) => {
  await openWorkspaceFile(window, ['src', 'a.ts']);

  const cm = window.locator('.cm-content').first();
  await expect(cm).toBeVisible({ timeout: 10_000 });
  await cm.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.type(' // dirty-keep');

  // 切 b.ts
  await openWorkspaceFile(window, ['src', 'b.ts']);
  // CM 现在显 b.ts 内容
  await expect(window.locator('.cm-content').first()).toContainText('export const b');

  // 切回 a.ts
  const aTab = editorTab(window, 'a.ts');
  await aTab.click();
  await expect(window.locator('header').first()).toContainText('a.ts');

  // CM 应仍含 dirty-keep
  await expect(window.locator('.cm-content').first()).toContainText('dirty-keep', {
    timeout: 5_000,
  });
});

// 第 210 轮 B 组 2:补全列表开着时切走再切回,旧列表重新弹出、回车直接接受。VSCode 失焦 / 换模型即取消建议。
test('补全列表开着时切走再切回(点 tab / 上一个编辑器命令 / ⌥⌘←)→ 列表不再弹出,回车换行', async ({ window }) => {
  const isMac = process.platform === 'darwin';
  const cmText = () =>
    window.locator('main .cm-content').first().evaluate((el) => {
      const view = (el as unknown as { cmTile: { root: { view: { state: { doc: { toString(): string } } } } } }).cmTile.root.view;
      return view.state.doc.toString();
    });
  const focusEditor = () =>
    window.locator('main .cm-content').first().evaluate((el) => {
      (el as unknown as { cmTile: { root: { view: { focus(): void } } } }).cmTile.root.view.focus();
    });
  const list = window.locator('.cm-tooltip-autocomplete');

  await openWorkspaceFile(window, ['src', 'b.ts']);
  await openWorkspaceFile(window, ['src', 'a.ts']);
  const cm = window.locator('main .cm-content').first();
  await expect(cm).toContainText('export const a');
  await cm.click();
  await window.keyboard.press('ControlOrMeta+End');

  const switchBack: ReadonlyArray<readonly [string, () => Promise<unknown>]> = [
    ['点 tab', () => editorTab(window, 'a.ts').click()],
    ['上一个编辑器命令', () => window.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.previousEditor'))],
    ['⌥⌘←', () => window.keyboard.press(isMac ? 'Alt+Meta+ArrowLeft' : 'Control+PageUp')],
  ];
  let expected = 'export const a = 1;\n';
  for (const [how, back] of switchBack) {
    await window.keyboard.type('expo');
    await expect(list, how).toBeVisible({ timeout: 10_000 });
    await editorTab(window, 'b.ts').click();
    await expect(cm).toContainText('export const b');
    await back();
    await expect(cm).toContainText('export const a');
    await window.waitForTimeout(300);
    await expect(list, how).toBeHidden();
    await focusEditor();
    await window.keyboard.press('Enter');
    expected += 'expo\n';
    await expect.poll(cmText, { message: how }).toBe(expected);
  }
});
