// Markdown 编辑模式(Milkdown)里打出的 `~` `*` 不构成删除线 / 强调时不被吞、不加格式,保存后文件就是打出的文字;
// 构成的照常转换(第 280 轮 B 组)。见 src/__tests__/markdown-mark-input-rules/。
import { readFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_MODE_EDIT, editorModeButton, openWorkspaceFile } from './helpers/editor';

const PM = 'main .milkdown .ProseMirror';

test('编辑模式段尾打 `cp ~/a ~/b; *.ts and *.js; 2 * 3 …` → 不加格式、⌘S 后磁盘原样;再打 `**ok**` 照常加粗', async ({
  window,
  workspaceRoot,
}) => {
  const file = path.join(workspaceRoot, 'marks.md');
  writeFileSync(file, 'para\n');
  await openWorkspaceFile(window, ['marks.md']);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  const para = window.locator(`${PM} p`).first();
  await expect(para).toHaveText('para', { timeout: 10_000 });
  await para.click();
  await window.keyboard.press('End');

  const typed = ' cp ~/a ~/b; match *.ts and *.js; 2 * 3 = 6 and 4 * 5; takes ~5 min to ~10 min; a ** b ** c';
  await window.keyboard.type(typed);
  await expect(window.locator(`${PM} :is(strong, em, del, code)`)).toHaveCount(0);
  await window.keyboard.press('ControlOrMeta+KeyS');
  await expect(async () => {
    expect(await readFile(file, 'utf8')).toBe(`para${typed}\n`);
  }).toPass({ timeout: 5_000 });

  // 构成加粗的照常转换(段里有了标记,整段按 remark 写出:文字里的 `*` `~` 转义,读回仍是同样的文字)
  await window.keyboard.type(' **ok**');
  await expect(window.locator(`${PM} strong`)).toHaveText('ok');
  await expect(window.locator(`${PM} :is(em, del, code)`)).toHaveCount(0);
  await window.keyboard.press('ControlOrMeta+KeyS');
  await expect(async () => {
    expect(await readFile(file, 'utf8')).toMatch(/ \*\*ok\*\*\n$/);
  }).toPass({ timeout: 5_000 });
});
