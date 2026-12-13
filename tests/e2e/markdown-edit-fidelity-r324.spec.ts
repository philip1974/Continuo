// Markdown 编辑模式(Milkdown)写回保真(第 324 轮 B 组):
//  - 链接框确认空地址 = 去掉链接 / 不加链接,不写出 `[x]()`(src/__tests__/editor-markdown-link-href/);
//  - 粘贴网页 HTML:`<s>` / `<strike>` 是删除线、GitHub 渲染的任务列表保留勾选(src/__tests__/editor-clipboard/);
//  - 有序列表中间连按两次回车退出列表,后半段保持原序号(src/__tests__/milkdown-list-keys/)。
// 粘贴用合成 paste 事件(不碰系统剪贴板)。每条都读回写入磁盘的 Markdown。
import { readFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { EDITOR_MODE_EDIT, editorModeButton, openWorkspaceFile } from './helpers/editor';

const PM = 'main .milkdown .ProseMirror';

async function openInEdit(window: Page, workspaceRoot: string, name: string, content: string): Promise<string> {
  const file = path.join(workspaceRoot, name);
  writeFileSync(file, content);
  await openWorkspaceFile(window, [name]);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  await expect(window.locator(PM)).toBeVisible({ timeout: 10_000 });
  return file;
}

/** DOM 选区放在第一处含 `text` 的文字节点里:从 `text` 起 `start` 到 `end`(省略 = 光标)。 */
async function selectIn(window: Page, text: string, start: number, end = start): Promise<void> {
  await window.evaluate(
    ({ pm, text, start, end }) => {
      const root = document.querySelector(pm) as HTMLElement;
      root.focus();
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const i = n.textContent!.indexOf(text);
        if (i < 0) continue;
        document.getSelection()!.setBaseAndExtent(n, i + start, n, i + end);
        return;
      }
      throw new Error(`not found ${text}`);
    },
    { pm: PM, text, start, end },
  );
  await window.waitForTimeout(200);
}

async function save(window: Page): Promise<void> {
  await window.keyboard.press('ControlOrMeta+KeyS');
}

test('⌘K 清空已有链接地址回车 → 去掉链接;选中普通词 ⌘K 不填地址回车 → 不加链接', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot, 'links.md', 'see [lnk](https://u.com) and plainword here\n');
  const input = window.locator('.milkdown-link-edit[data-show="true"] input');

  await selectIn(window, 'lnk', 1);
  await window.keyboard.press('ControlOrMeta+KeyK');
  await expect(input).toHaveValue('https://u.com', { timeout: 5_000 });
  await input.fill('');
  await input.press('Enter');
  await expect(input).toBeHidden({ timeout: 5_000 });
  await expect(window.locator(`${PM} a`)).toHaveCount(0);

  await selectIn(window, 'here', 0, 4);
  await window.keyboard.press('ControlOrMeta+KeyK');
  await expect(input).toBeVisible({ timeout: 5_000 });
  await input.press('Enter');
  await expect(input).toBeHidden({ timeout: 5_000 });

  await selectIn(window, 'plainword', 9);
  await window.keyboard.type('!');
  await save(window);
  await expect.poll(() => readFile(file, 'utf8')).toBe('see lnk and plainword! here\n');
});

test('粘贴网页 HTML:<s> / <strike> / <del> 都写成删除线,GitHub 任务列表保留勾选', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot, 'paste.md', 'start\n');
  await selectIn(window, 'start', 5);
  await window.keyboard.press('Enter');
  await window.evaluate((pm) => {
    const dt = new DataTransfer();
    dt.setData(
      'text/html',
      '<p>a <s>s1</s> <strike>s2</strike> <del>s3</del></p>' +
        '<ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" checked disabled> done</li>' +
        '<li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled> todo</li></ul>',
    );
    dt.setData('text/plain', 'a s1 s2 s3\ndone\ntodo');
    (document.querySelector(pm) as HTMLElement).dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }),
    );
  }, PM);
  await expect(window.locator(`${PM} del`)).toHaveCount(3);
  await save(window);
  await expect.poll(() => readFile(file, 'utf8')).toBe('start\n\na ~~s1~~ ~~s2~~ ~~s3~~\n\n- [x] done\n- [ ] todo\n');
});

test('有序列表中间连按两次回车退出列表:后半段保持原序号', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot, 'ol.md', '5. a\n6. b\n7. c\n8. d\n');
  await selectIn(window, 'b', 1);
  await window.keyboard.press('Enter');
  await window.keyboard.press('Enter');
  await save(window);
  await expect.poll(() => readFile(file, 'utf8')).toBe('5. a\n6. b\n\n7) c\n8) d\n');
});
