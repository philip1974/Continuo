// 查找面板「替换」一次一步、替换结果仍匹配时继续前进、正则空匹配(^)回车逐行、全部替换 ^ 每行一次(对齐 VSCode findModel 的
// replace() 与 _moveToNextMatch 的空匹配处理)。修前:替换后选区停在替换出的文字上(每处按两次),替换结果仍匹配时永远卡住;
// 查 ^ 回车停在 1 / N。
// BDD: src/__tests__/editor-find-widget/
import { expect, test, type Page } from '@playwright/test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';

const MAC = process.platform === 'darwin';
const DOC_START = MAC ? 'Meta+ArrowUp' : 'Control+Home';
const REGEXP_KEY = MAC ? 'Meta+Alt+KeyR' : 'Alt+KeyR';

const lines = (win: Page) => win.locator('.cm-content .cm-line').allTextContents();

/** 打开文件,光标放到文档开头,打开查找面板并输入查找 / 替换词(默认面板在 keyup 时提交查询)。 */
async function openWith(win: Page, file: string, search: string, replace: string, regexp = false): Promise<void> {
  await win.locator(`text=${file}`).first().click();
  await expect(win.locator('.cm-content')).toBeVisible({ timeout: 10_000 });
  await win.locator('.cm-content').click();
  await win.keyboard.press(DOC_START);
  await win.keyboard.press('ControlOrMeta+KeyF');
  await expect(win.locator('.cm-search [name="search"]')).toBeFocused();
  if (regexp) await win.keyboard.press(REGEXP_KEY);
  await win.keyboard.type(search);
  // 同组换文件时替换框带着上一个文件的替换词(VSCode findController.onDidChangeModel):先全选再输入
  await win.locator('.cm-search input[name="replace"]').selectText();
  await win.keyboard.type(replace);
}

test('替换一次一处并选中下一处;替换结果仍匹配也继续前进;^ 回车逐行、全部替换 ^ 每行一次', async () => {
  test.setTimeout(120_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui123-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui123-ws-'));
  try {
    writeFileSync(path.join(ws, 'food.txt'), 'food a\nfood b\nfood c\n');
    writeFileSync(path.join(ws, 'ids.txt'), 'id=7312\nx id=7312\ny id=7312\n');
    writeFileSync(path.join(ws, 'lines.txt'), 'a\nb\nc\nd');
    seedExplorerJson(ud, { root: ws });
    const app = await launchContinuo(ud);
    try {
      const win = await app.firstWindow();
      await win.waitForLoadState('domcontentloaded');
      const count = win.locator('.cm-search .cm-search-count');
      const replaceButton = win.locator('.cm-search button[name="replace"]');

      // 替换按钮:输入查找词时已选中第一个匹配(VSCode findOnType),每按一次替换一处并选中下一处
      await openWith(win, 'food.txt', 'food', 'MEAL');
      await expect(count).toHaveText('1 / 3');
      await replaceButton.click();
      expect(await lines(win)).toEqual(['MEAL a', 'food b', 'food c', '']);
      await expect(count).toHaveText('1 / 2');
      await replaceButton.click();
      expect(await lines(win)).toEqual(['MEAL a', 'MEAL b', 'food c', '']);
      await replaceButton.click();
      expect(await lines(win)).toEqual(['MEAL a', 'MEAL b', 'MEAL c', '']);

      // 替换框回车:不区分大小写 id=7312 → ID=7312(结果仍匹配)逐处前进,不卡在同一处
      await openWith(win, 'ids.txt', 'id=7312', 'ID=7312');
      for (let i = 0; i < 4; i++) await win.keyboard.press('Enter');
      expect(await lines(win)).toEqual(['ID=7312', 'x ID=7312', 'y ID=7312', '']);

      // 正则 ^:查找框回车逐行前进(修前停在 1 / 4),到尾绕回
      await openWith(win, 'lines.txt', '^', '> ', true);
      await win.locator('.cm-search [name="search"]').click();
      // 输入 ^ 时从起点(文档开头)跳:恰在起点的空匹配跳过,选中第 2 行行首(VSCode _moveToNextMatch)
      await expect(count).toHaveText('2 / 4');
      const seen: string[] = [];
      for (let i = 0; i < 4; i++) {
        await win.keyboard.press('Enter');
        seen.push((await count.textContent()) ?? '');
      }
      expect(seen).toEqual(['3 / 4', '4 / 4', '1 / 4', '2 / 4']);
      await win.keyboard.press('Shift+Enter');
      await expect(count).toHaveText('1 / 4');
      await win.keyboard.press('Shift+Enter');
      await expect(count).toHaveText('4 / 4');

      // 替换 ^ 一次一行(选区正是第 4 行行首的空匹配:替换它,绕回选中第 1 行);全部替换每行一次
      await replaceButton.click();
      expect(await lines(win)).toEqual(['a', 'b', 'c', '> d']);
      await replaceButton.click();
      expect(await lines(win)).toEqual(['> a', 'b', 'c', '> d']);
      await win.locator('.cm-search button[name="replaceAll"]').click();
      expect(await lines(win)).toEqual(['> > a', '> b', '> c', '> > d']);
    } finally {
      await closeDiscardingUnsaved(app);
    }
  } finally {
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  }
});

// 第 328 轮 B 组:正则替换 $0 = 整个匹配、\r 原样(VSCode parseReplaceString);mac 替换框 ⌘Enter = 全部替换(VSCode ReplaceAllAction,
// 修前落到 CodeMirror 自己的 replaceNext,一次一处);查找词为空时点替换 / 全部替换焦点留在替换框(修前被拉进查找框)
test('正则 $0 / \\r 替换文本;mac 替换框 ⌘Enter 全部替换;查找词为空时替换不抢焦点', async () => {
  test.setTimeout(120_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui1067-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui1067-ws-'));
  try {
    writeFileSync(path.join(ws, 'abc.txt'), 'abc\n');
    writeFileSync(path.join(ws, 'f1.txt'), 'f1 f1 f1\n');
    seedExplorerJson(ud, { root: ws });
    const app = await launchContinuo(ud);
    try {
      const win = await app.firstWindow();
      await win.waitForLoadState('domcontentloaded');
      const replaceInput = win.locator('.cm-search input[name="replace"]');

      await openWith(win, 'abc.txt', 'b', '<$0|$&>\\r', true);
      await win.locator('.cm-search button[name="replaceAll"]').click();
      expect(await lines(win)).toEqual(['a<b|b>\\rc', '']);

      // 正则开关在窗口内共享,换文件后仍开着
      await openWith(win, 'f1.txt', '(f)1', '1\\n$1');
      await expect(win.locator('.cm-search input[name="re"]')).toBeChecked();
      if (MAC) {
        await expect(replaceInput).toBeFocused();
        await win.keyboard.press('Meta+Enter');
        expect(await lines(win)).toEqual(['1', 'f 1', 'f 1', 'f', '']);
      }

      // 查找词为空:替换 / 全部替换什么也不做,焦点不被拉进查找框(按钮点击后焦点在按钮上;替换框回车后仍在替换框)
      const searchInput = win.locator('.cm-search [name="search"]');
      await searchInput.selectText();
      await win.keyboard.press('Backspace');
      const before = await lines(win);
      for (const name of ['replace', 'replaceAll']) {
        await win.locator(`.cm-search button[name="${name}"]`).click();
        await expect(searchInput).not.toBeFocused();
      }
      await replaceInput.click();
      await win.keyboard.press('Enter');
      await expect(replaceInput).toBeFocused();
      expect(await lines(win)).toEqual(before);
    } finally {
      await closeDiscardingUnsaved(app);
    }
  } finally {
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  }
});

// 第 329 轮 A1:查找框里带 ⌘ / ⌃ 的回车什么也不做(VSCode 查找框只绑定无修饰 Enter / ⇧Enter;修前落到 CodeMirror 自己的
// findNext / findPrevious:不记历史、正则空匹配停原地);⌥Enter 全选匹配仍生效
test('查找框 ⌘Enter / Ctrl+Enter / ⇧⌘Enter 不跳转;Enter / ⇧Enter 照常;⌥Enter 全选匹配', async () => {
  test.setTimeout(120_000);
  const ud = mkdtempSync(path.join(tmpdir(), 'ui1071-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui1071-ws-'));
  try {
    writeFileSync(path.join(ws, 'foo.txt'), 'foo 1\nfoo 2\nfoo 3\nfoo 4\n');
    seedExplorerJson(ud, { root: ws });
    const app = await launchContinuo(ud);
    try {
      const win = await app.firstWindow();
      await win.waitForLoadState('domcontentloaded');
      const count = win.locator('.cm-search .cm-search-count');
      await openWith(win, 'foo.txt', 'foo', '');
      await win.locator('.cm-search [name="search"]').click();
      await expect(count).toHaveText('1 / 4');
      for (const key of ['Control+Enter', ...(MAC ? ['Meta+Enter', 'Meta+Shift+Enter'] : [])]) await win.keyboard.press(key);
      // 修前这些键净前进一个:之后回车到 3 / 4
      await win.keyboard.press('Enter');
      await expect(count).toHaveText('2 / 4');
      await win.keyboard.press('Shift+Enter');
      await expect(count).toHaveText('1 / 4');
      await win.keyboard.press('Alt+Enter');
      await win.keyboard.type('X');
      expect(await lines(win)).toEqual(['X 1', 'X 2', 'X 3', 'X 4', '']);
    } finally {
      await closeDiscardingUnsaved(app);
    }
  } finally {
    rmSync(ud, { recursive: true, force: true });
    rmSync(ws, { recursive: true, force: true });
  }
});
