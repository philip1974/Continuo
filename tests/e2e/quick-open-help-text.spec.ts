// Quick Open 输入框 placeholder 同 VSCode 文案(按名称搜索文件,追加 : / @);不写「⇧⌘P 切到命令面板」—— 文件模式下 ⇧⌘P 是选中上一项。
import { test, expect } from './fixtures/electron-app';
import {
  QUICK_OPEN_PLACEHOLDER,
  openQuickOpen,
  quickOpenInput,
} from './helpers/palette';

test('Quick Open 输入框 placeholder:按名称搜索文件(不含「⇧⌘P 切到命令面板」)', async ({
  window,
}) => {
  await openQuickOpen(window);
  const input = quickOpenInput(window);
  await expect(input).toBeVisible();
  const placeholder = await input.getAttribute('placeholder');
  expect(placeholder ?? '').toMatch(QUICK_OPEN_PLACEHOLDER);
  expect(placeholder).not.toContain('⇧⌘P');
});
