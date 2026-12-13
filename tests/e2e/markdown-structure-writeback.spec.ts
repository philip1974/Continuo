// Markdown 编辑模式(Milkdown)里的结构性编辑保存后,文件读回的结构与编辑器一致(第九十一轮审计 B 组):
//  - 嵌套列表(无序 / 有序 / 任务)出现空的首个子项:父项不变二级标题、子列表不并进父段落;
//  - 往紧凑列表项粘贴多块 Markdown(段落 + 表格 + 段落):表格后的段落不并成表格行;
//  - 含 `$` / 反引号的裸链接所在段落拆段:`<…>` 里不加反斜杠,href 不变;
//  - 在 HTML 块所在行末打字:打的字另成一段,不并进原始 HTML;
//  - 加粗里删掉最后一个词(第九十二轮审计 A 组):照常保存,空格写在标记外;全角空格 / 不换行空格同样(第九十三轮审计 A 组 1);
//  - 只给空格加链接不留 `[](url)`(第九十三轮审计 A 组 3);
//  - 链接里部分文字加粗、同段别处加斜体:链接不拆、紧贴前文时照常保存(第九十四轮审计 A 组);
//  - 链接紧贴前文,给「链接 + 后文」加删除线 / 加粗 / 斜体(中文 / 英文):照常保存、链接不拆(第九十五轮审计 A 组);
//  - 缩进代码块变成紧跟缩进代码块 / 列表、软换行前 Shift+Enter、Delete 并入 HTML 块、加粗与裸链接之间删空格:照常保存、读回一致
//   (第九十五轮审计 B 组);
//  - 选区末端落在软换行上加粗、行内代码盖住引用里的两行、全选加粗(含 HTML 块):照常保存、读回一致(第九十六轮审计 B 组);
//  - 先保存的改动不被之后写不出的保存退回(第九十六轮审计;先保存时另有只含硬换行的段落 / HTML 块并进段落:第九十七轮审计 A 组);
//  - 段落移走(± 之后又改了内容)后原位置插入写不出的段落:写不出时移走的段落不写成两份(第九十八轮审计 A 组);
//  - 写不出的块段首回车 / 标题 id 同步(原地改)之后 ⌘S:先前存盘的别段改动不退回、之后的改动照常落盘(第九十九轮审计 A 组);
//   段首打字后选区跨过插入点重打、写不出期间存盘别段改动后移段同样(第一百轮审计 A 组);
//  - 剪切别段的一段文字粘进写不出的段落:磁盘仍含这段文字;引用内 ⌥↑ 后别处改动照常保存(第一百零二轮);
//  - 剪切列表项里的一段文字粘到写不出的引用段首(带容器上下文的粘贴):磁盘仍含这段文字(第一百零三轮);
//  - 跨列表项与写不出的标题剪切、粘回列表项段首(块边界挪过的文字进了写不出的块):磁盘仍含这段文字(第一百零四轮);
//  - 含 NUL 的段落里在 NUL 之前打字:NUL 按原文写回,不变成 U+FFFD(第 290 轮 B 组);NUL 紧挨真 U+FFFD 时在其后打字,两者都按原文
//    字节写回(第 291 轮 A1)。
// 见 src/__tests__/editor-milkdown-structure-writeback/。
import { readFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import {
  EDITOR_MODE_EDIT,
  EDITOR_MODE_PREVIEW,
  EDITOR_UNSAVED_CHANGES_SELECTOR,
  editorModeButton,
  openWorkspaceFile,
} from './helpers/editor';
import { en } from '../../electron/shared/i18n-locales/en';
import { ko } from '../../electron/shared/i18n-locales/ko';
import { zh } from '../../electron/shared/i18n-locales/zh';

const PM = 'main .milkdown .ProseMirror';

async function openInEdit(window: Page, workspaceRoot: string, name: string, content: string): Promise<string> {
  const file = path.join(workspaceRoot, name);
  writeFileSync(file, content);
  await openWorkspaceFile(window, [name]);
  await editorModeButton(window, EDITOR_MODE_EDIT).click();
  await expect(window.locator(PM)).toBeVisible({ timeout: 10_000 });
  return file;
}

let lastCaretClick = { x: 0, y: 0, time: 0 };

/**
 * 真实点击把光标放在第一处文字 `needle` 的开头 / 末尾:点在首字符左缘 / 末字符右缘内侧。ProseMirror 处理按键前先读回
 * 点击后的选区(prosemirror-view ≥1.43),接着按键即作用在这里,不必等 selectionchange。
 * 与上一次点击相距 10px 内、500ms 内时 ProseMirror 当作双击选词(如段落移走后原处换成了另一段),先等过这个间隔。
 */
async function caretAt(window: Page, needle: string, atEnd: boolean): Promise<void> {
  const point = await window.evaluate(
    ({ sel, needle, atEnd }) => {
      const walker = document.createTreeWalker(document.querySelector(sel)!, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const i = n.textContent!.indexOf(needle);
        if (i < 0) continue;
        const at = atEnd ? i + needle.length - 1 : i;
        const range = document.createRange();
        range.setStart(n, at);
        range.setEnd(n, at + 1);
        const r = range.getBoundingClientRect();
        return { x: atEnd ? r.right - 1 : r.left + 1, y: r.top + r.height / 2 };
      }
      throw new Error(`找不到 ${needle}`);
    },
    { sel: PM, needle, atEnd },
  );
  const sinceLast = Date.now() - lastCaretClick.time;
  if (sinceLast < 600 && (point.x - lastCaretClick.x) ** 2 + (point.y - lastCaretClick.y) ** 2 < 100) {
    await window.waitForTimeout(600 - sinceLast);
  }
  await window.mouse.click(point.x, point.y);
  lastCaretClick = { ...point, time: Date.now() };
}

/** 构造 paste 事件(不碰系统剪贴板)。 */
async function pasteText(window: Page, text: string): Promise<void> {
  await window.evaluate(
    ({ sel, text }) => {
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      document.querySelector(sel)!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    },
    { sel: PM, text },
  );
}

async function saved(window: Page, file: string, expected: string): Promise<void> {
  await window.keyboard.press('ControlOrMeta+KeyS');
  await expect.poll(() => readFile(file, 'utf8'), { timeout: 5_000 }).toBe(expected);
}

for (const [label, doc, expected] of [
  ['无序', '# Notes\n\n- parent\n  - child\n- other\n', '# Notes\n\n- parent\n\n  -\n  - child\n- other\n'],
  ['有序', '1. parent\n   1. child\n   2. child2\n2. other\n', '1. parent\n\n   1.\n   2. child\n   3. child2\n2. other\n'],
  ['任务', '- [ ] parent\n  - [ ] child\n', '- [ ] parent\n\n  -\n  - [ ] child\n'],
] as const) {
  test(`${label}嵌套列表首个子项开头回车 → 保存:父项不变标题、子列表不并进父段落`, async ({ window, workspaceRoot }) => {
    const file = await openInEdit(window, workspaceRoot, 'nested.md', doc);
    await caretAt(window, 'child', false);
    await window.keyboard.press('Enter');
    await saved(window, file, expected);
    // 按磁盘内容重新解析(预览):列表项里没有标题,子列表还在
    await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
    await expect(window.locator(`${PM} li li`).first()).toBeVisible();
    await expect(window.locator(`${PM} li h2`)).toHaveCount(0);
  });
}

test('往紧凑列表项粘贴「段落 + 表格 + 段落」→ 保存:表格只有两行,后面的段落不并成表格行', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot, 'paste.md', '- item\n- two\n');
  await caretAt(window, 'item', true);
  await pasteText(window, ' x\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nafter table');
  await saved(window, file, '- itemx\n  | a | b |\n  | - | - |\n  | 1 | 2 |\n\n  after table\n- two\n');
  await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
  await expect(window.locator(`${PM} table tr`)).toHaveCount(2);
  await expect(window.locator(`${PM} li p`).getByText('after table')).toBeVisible();
});

for (const url of ['https://exam$ple.com/p', 'https://example.com/a`b']) {
  test(`含 ${url.includes('$') ? '`$`' : '反引号'} 的裸链接所在段落拆段 → 保存:href 不变`, async ({ window, workspaceRoot }) => {
    // 拆出的新段走 remark:裸写不成立时写 `<url>`
    const file = await openInEdit(window, workspaceRoot, 'link.md', `First part. Bare ${url} link cost $5 and $x$\n`);
    await caretAt(window, 'First part.', true);
    await window.keyboard.press('Enter');
    await saved(window, file, `First part.\n\nBare <${url}> link cost $5 and $x$\n`);
    await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
    await expect(window.locator(`${PM} a`)).toHaveAttribute('href', url);
  });
}

// 第九十二轮审计 A 组 1 / 2:加粗里删掉最后一个词(粗体末尾留下空格),此前所在段落存不下来:磁盘不变、tab 一直脏、提示「表格中的部分改动…」
test('加粗里删掉最后一个词 → ⌘S:写成 `**foo**`(空格在标记外),不再脏、没有「无法保存」提示', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot, 'bold.md', 'Some **foo bar** text.\n\nOther para.\n');
  // 双击选中 `bar`(同审计操作;选区由浏览器建立,ProseMirror 照常读回)
  const box = await window.evaluate((sel) => {
    const strong = document.querySelector(`${sel} strong`)!;
    const text = strong.firstChild!;
    const range = document.createRange();
    const i = text.textContent!.indexOf('bar');
    range.setStart(text, i);
    range.setEnd(text, i + 3);
    const r = range.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, PM);
  await window.mouse.dblclick(box.x, box.y);
  await expect.poll(() => window.evaluate(() => document.getSelection()?.toString())).toBe('bar');
  await window.keyboard.press('Backspace');
  await expect(window.locator(PM)).not.toContainText('bar');
  // 编辑器里 `foo` 后两个空格(一个在加粗里、一个原在加粗后),照样写出
  await saved(window, file, 'Some **foo**  text.\n\nOther para.\n');
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeHidden({ timeout: 5_000 });
  const unsaved = [en, zh, ko].flatMap((cat) =>
    ['panels.editor.md.table.unsavedEdits', 'panels.editor.md.unsavedEdits'].map((k) => (cat as Record<string, string>)[k]!),
  );
  for (const text of unsaved) await expect(window.getByText(text, { exact: true })).toHaveCount(0);
});

/** 点一下 `click` 所在处聚焦,再用 DOM 选区选中第一处 `needle`(同一文字节点里;ProseMirror 经 selectionchange 读回)。 */
async function selectText(window: Page, click: string, needle: string): Promise<void> {
  await window.locator(PM).getByText(click).first().click();
  await window.evaluate(
    ({ sel, needle }) => {
      const walker = document.createTreeWalker(document.querySelector(sel)!, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const i = n.textContent!.indexOf(needle);
        if (i < 0) continue;
        const range = document.createRange();
        range.setStart(n, i);
        range.setEnd(n, i + needle.length);
        document.getSelection()!.removeAllRanges();
        document.getSelection()!.addRange(range);
        return;
      }
      throw new Error(`找不到 ${needle}`);
    },
    { sel: PM, needle },
  );
  await expect.poll(() => window.evaluate(() => document.getSelection()?.toString())).toBe(needle);
}

// 第九十三轮审计 A 组 1:上游只把半角空格移出标记,`**ab　**` 读回不是加粗 → 存不下来
for (const [label, ws] of [
  ['全角空格', '　'],
  ['不换行空格', ' '],
] as const) {
  test(`加粗里删掉${label}后的词 → ⌘S:空白写在标记外,照常保存`, async ({ window, workspaceRoot }) => {
    const file = await openInEdit(window, workspaceRoot, 'ws.md', `x **ab${ws}cd** y\n`);
    await selectText(window, 'ab', 'cd');
    await window.keyboard.press('Backspace');
    await expect(window.locator(PM)).not.toContainText('cd');
    await saved(window, file, `x **ab**${ws} y\n`);
    await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeHidden({ timeout: 5_000 });
  });
}

// 第九十三轮审计 A 组 3:只给空白加链接,文件里留下看不见的 `[](url)`
test('只选中空格 ⌘K 加链接、接着打字 → 保存:不留 `[](url)`', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot, 'space-link.md', 'alpha beta\n');
  await selectText(window, 'alpha', ' ');
  await window.keyboard.press('ControlOrMeta+KeyK');
  const input = window.locator('.milkdown-link-edit[data-show="true"] input');
  await expect(input).toBeVisible({ timeout: 5_000 });
  await input.fill('https://example.com/');
  await input.press('Enter');
  await expect(input).toBeHidden({ timeout: 5_000 });
  await expect.poll(() => window.evaluate((sel) => document.querySelector(sel)?.contains(document.activeElement), PM)).toBe(true);
  await window.keyboard.type('X');
  await saved(window, file, 'alpha Xbeta\n');
});

// 第九十四轮审计 A 组:链接里部分文字加粗,同段别处加标记后链接被拆成两个;链接紧贴前文时整段写不出
for (const [name, doc, word, expected] of [
  ['L1.md', 'Alpha [**bold** tail](https://e.f) zed\n', 'Alpha', '*Alpha* [**bold** tail](https://e.f) zed\n'],
  ['L2.md', 'see[**bold** tail](https://e.f) zed\n', 'zed', 'see[**bold** tail](https://e.f) *zed*\n'],
] as const) {
  test(`\`${doc.trimEnd()}\` 选中 ${word} ⌘I ⌘S:链接原样、照常保存`, async ({ window, workspaceRoot }) => {
    const file = await openInEdit(window, workspaceRoot, name, doc);
    await selectText(window, word, word);
    await window.keyboard.press('ControlOrMeta+KeyI');
    await expect(window.locator(`${PM} em`)).toHaveText(word);
    await saved(window, file, expected);
    await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeHidden({ timeout: 5_000 });
  });
}

/** DOM 选区:从第一处 `from` 的开头到第一处 `to` 的末尾(可跨链接等文字节点)。 */
async function selectSpan(window: Page, from: string, to: string): Promise<void> {
  await window.locator(PM).getByText(from).first().click();
  await window.evaluate(
    ({ sel, from, to }) => {
      const find = (needle: string, end: boolean): [Node, number] => {
        const walker = document.createTreeWalker(document.querySelector(sel)!, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const i = n.textContent!.indexOf(needle);
          if (i >= 0) return [n, i + (end ? needle.length : 0)];
        }
        throw new Error(`找不到 ${needle}`);
      };
      const [an, ao] = find(from, false);
      const [bn, bo] = find(to, true);
      document.getSelection()!.setBaseAndExtent(an, ao, bn, bo);
    },
    { sel: PM, from, to },
  );
  await expect.poll(() => window.evaluate(() => document.getSelection()?.toString())).toContain(to.trim());
}

// 第九十五轮审计 A 组:链接紧贴前面的字母 / 汉字,给「链接 + 后文」加删除线 / 加粗 / 斜体 → 定界符写在链接外开不了,存不下来
for (const [lang, doc, from, to, wrap] of [
  ['中文', '参见[文档](https://e.f)第三节。\n', '文档', '第三节', (m: string) => `参见[${m}文档${m}](https://e.f)${m}第三节${m}。\n`],
  ['英文', 'see[four](https://e.f) x\n', 'four', ' x', (m: string) => `see[${m}four${m}](https://e.f) ${m}x${m}\n`],
] as const) {
  for (const [label, keys, marker, tag] of [
    ['删除线', 'ControlOrMeta+Alt+KeyX', '~~', 'del'],
    ['加粗', 'ControlOrMeta+KeyB', '**', 'strong'],
    ['斜体', 'ControlOrMeta+KeyI', '*', 'em'],
  ] as const) {
    test(`${lang}:链接紧贴前文,给「链接 + 后文」加${label} ⌘S → 照常保存,链接不拆`, async ({ window, workspaceRoot }) => {
      const file = await openInEdit(window, workspaceRoot, `${lang === '中文' ? 'zh' : 'en'}-${tag}.md`, doc);
      await selectSpan(window, from, to);
      await window.keyboard.press(keys);
      await expect(window.locator(`${PM} ${tag}`).first()).toBeVisible();
      await saved(window, file, wrap(marker));
      await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeHidden({ timeout: 5_000 });
      expect((await readFile(file, 'utf8')).match(/\]\(https:\/\/e\.f\)/g)).toHaveLength(1);
    });
  }
}

test('在 HTML 块所在行末打字 → 保存:打的字另成一段,原始 HTML 不变', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot, 'html.md', '<div align="center">\n  <b>hi</b>\n</div>\n\npara\n');
  await caretAt(window, 'para', false);
  await window.keyboard.press('ArrowUp');
  await window.keyboard.press('End');
  await window.keyboard.type('typed');
  await saved(window, file, '<div align="center">\n  <b>hi</b>\n</div>\n\ntyped\n\npara\n');
});

// 第九十五轮审计 B 组 1 / 2:缩进代码块变成紧跟缩进代码块(此前静默合并成一个)/ 列表(此前磁盘写入 `<!---->`)
for (const [name, first] of [
  ['code2.md', '    a'],
  ['list-code.md', '- a'],
] as const) {
  test(`\`${first}\` 与缩进代码块之间的段落删掉 → ⌘S:代码块写成围栏,读回仍是两块`, async ({ window, workspaceRoot }) => {
    const file = await openInEdit(window, workspaceRoot, name, `${first}\n\npara\n\n    b\n`);
    await selectText(window, 'para', 'para');
    await window.keyboard.press('Backspace');
    await window.keyboard.press('Backspace');
    await expect(window.locator(PM)).not.toContainText('para');
    await saved(window, file, `${first}\n\n\`\`\`\nb\n\`\`\`\n`);
    await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeHidden({ timeout: 5_000 });
  });
}

// 第九十五轮审计 B 组 3:软换行前按 Shift+Enter,硬换行紧挨软换行 → 此前写成空行、存不下来
test('软换行前(行末)按 Shift+Enter → ⌘S:写成硬换行,照常保存', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot, 'soft.md', 'Soft\nwrapped line\n');
  await caretAt(window, 'Soft', true);
  await window.keyboard.press('Shift+Enter');
  await expect(window.locator(`${PM} br`)).toHaveCount(1);
  await saved(window, file, 'Soft\\\nwrapped line\n');
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeHidden({ timeout: 5_000 });
});

// 第九十五轮审计 B 组 5:Delete 把 HTML 块并到上一段末尾 → 此前写成 `para<div>hi</div>` 写进磁盘、读回是行内 HTML
test('上一段末尾按 Delete 并入 HTML 块 → ⌘S:之间写空行,HTML 块不变', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot, 'html-merge.md', 'para\n\n<div>hi</div>\n');
  await caretAt(window, 'para', true);
  await window.keyboard.type('X');
  await window.keyboard.press('Delete');
  await saved(window, file, 'paraX\n\n<div>hi</div>\n');
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeHidden({ timeout: 5_000 });
});

// 第九十六轮审计 A 组 1:段落移过没闭合的 HTML 注释块 → 此前只写回原文里那一段,移进来的 Intro 两头都没写,保存后从文件里消失
test('段落 ⌥↓ 两次移过没闭合的 HTML 注释块 → ⌘S:文件保持原文(Intro 仍在),提示部分改动无法保存、保持未保存', async ({
  window,
  workspaceRoot,
}) => {
  const doc = 'Intro paragraph\n\nNotes below\n\n<!-- TODO: finish\nthe draft\n';
  const file = await openInEdit(window, workspaceRoot, 'open-html.md', doc);
  await caretAt(window, 'Intro', false);
  await window.keyboard.press('Alt+ArrowDown');
  await window.keyboard.press('Alt+ArrowDown');
  await expect
    .poll(() => window.evaluate((sel) => [...document.querySelectorAll(`${sel} > p`)].at(-1)?.textContent ?? '', PM))
    .toBe('Intro paragraph');
  const unsaved = [en, zh, ko].map((cat) => (cat as Record<string, string>)['panels.editor.md.unsavedEdits']!);
  await expect(window.getByText(new RegExp(unsaved.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'))).first()).toBeVisible({
    timeout: 5_000,
  });
  await window.keyboard.press('ControlOrMeta+KeyS');
  await window.waitForTimeout(1_500); // 保存落盘(内容与原文相同时没有可等的变化)
  expect(await readFile(file, 'utf8')).toBe(doc);
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR).first()).toBeVisible();
});

// 第九十六轮审计:写不出时写回的「原文」此前是挂载时的内容 → 先保存好的改动在之后 ⌘S 时被退回磁盘
test('先改一处 ⌘S 成功,再把段落移过没闭合的注释块 ⌘S:磁盘仍含先前保存的改动', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot, 'keep-saved.md', 'Intro\n\nNotes below\n\n<!-- TODO: finish\nthe draft\n');
  await caretAt(window, 'Intro', true);
  await window.keyboard.type('A');
  await saved(window, file, 'IntroA\n\nNotes below\n\n<!-- TODO: finish\nthe draft\n');
  await caretAt(window, 'Notes', false);
  await window.keyboard.press('Alt+ArrowDown');
  await expect
    .poll(() => window.evaluate((sel) => [...document.querySelectorAll(`${sel} > p`)].at(-1)?.textContent ?? '', PM))
    .toBe('Notes below');
  await window.keyboard.press('ControlOrMeta+KeyS');
  await window.waitForTimeout(1_500); // 保存落盘(内容不变时没有可等的变化)
  expect(await readFile(file, 'utf8')).toBe('IntroA\n\nNotes below\n\n<!-- TODO: finish\nthe draft\n');
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR).first()).toBeVisible();
});

// 第九十七轮审计 A 组:先保存的内容与当时的编辑器结构有允许的差异(只含硬换行的段落不写 / HTML 块并进段落写成块)→ 此前重建
// 「原文」失败、退回挂载时的内容,先保存的 IntroA 被写回 Intro
for (const [label, before, edit] of [
  [
    '回车后 Shift+Enter(只含硬换行的段落)',
    '',
    async (window: Page) => {
      await window.keyboard.press('Enter');
      await window.keyboard.press('Shift+Enter');
    },
  ],
  ['Delete 把 HTML 块并进段落', '<div>hi</div>\n\n', async (window: Page) => window.keyboard.press('Delete')],
] as const) {
  test(`Intro 末尾打字、${label} ⌘S,再把段落移过没闭合的注释块 ⌘S:磁盘仍含 IntroA`, async ({ window, workspaceRoot }) => {
    const rest = `${before}Notes below\n\n<!-- TODO: finish\nthe draft\n`;
    const file = await openInEdit(window, workspaceRoot, 'keep-saved-2.md', `Intro\n\n${rest}`);
    await caretAt(window, 'Intro', true);
    await window.keyboard.type('A');
    await edit(window);
    await saved(window, file, `IntroA\n\n${rest}`);
    await caretAt(window, 'Notes', false);
    await window.keyboard.press('Alt+ArrowDown');
    await expect
      .poll(() => window.evaluate((sel) => [...document.querySelectorAll(`${sel} > p`)].at(-1)?.textContent ?? '', PM))
      .toBe('Notes below');
    await window.keyboard.press('ControlOrMeta+KeyS');
    await window.waitForTimeout(1_500); // 保存落盘(内容不变时没有可等的变化)
    expect(await readFile(file, 'utf8')).toBe(`IntroA\n\n${rest}`);
    await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR).first()).toBeVisible();
  });
}

// 移走的段落原位置插入写不出的段落(另有写不出的改动,一直没写出过):此前新段落按位置对上移走段落的原文、写回它,磁盘上写成两份
test('段落 ⌥↓ 移走、原位置插入写不出的段落 ⌘S:文件保持原文,移走的段落不写成两份', async ({ window, workspaceRoot }) => {
  const doc = 'Alpha\n\nBravo\n\nCharlie\n';
  const file = await openInEdit(window, workspaceRoot, 'move-dup.md', doc);
  // 写不出的强调:`.` 紧接字母后单独加斜体(`Alpha*.*` 读回不是斜体)
  const unwritableDot = async (): Promise<void> => {
    await window.keyboard.type('.');
    await window.keyboard.press('Shift+ArrowLeft');
    await window.keyboard.press('ControlOrMeta+KeyI');
  };
  await caretAt(window, 'Alpha', true);
  await unwritableDot();
  await caretAt(window, 'Bravo', false);
  await window.keyboard.press('Alt+ArrowDown');
  await caretAt(window, 'Charlie', false);
  await window.keyboard.press('Enter');
  await window.keyboard.press('ArrowUp');
  await window.keyboard.type('end');
  await unwritableDot();
  await expect
    .poll(() => window.evaluate((sel) => [...document.querySelectorAll(`${sel} > p`)].map((p) => p.textContent), PM))
    .toEqual(['Alpha.', 'end.', 'Charlie', 'Bravo']);
  await window.keyboard.press('ControlOrMeta+KeyS');
  await window.waitForTimeout(1_500); // 保存落盘(内容与原文相同时没有可等的变化)
  expect(await readFile(file, 'utf8')).toBe(doc);
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR).first()).toBeVisible();
});

// 第九十八轮审计 A 组 1:移走的段落又改了内容(与原文不再逐字相同)→ 此前认不出它在别处,原位置写不出的段落按位置写回它的原文,
// 磁盘上旧版 `Bravo`、新版 `BravoZ` 各一份
test('段落 ⌥↓ 移走后又改了内容、原位置插入写不出的段落 ⌘S:磁盘上不写成旧版 + 新版两份', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot, 'move-edit-dup.md', 'Alpha\n\nBravo\n\nCharlie\n');
  await caretAt(window, 'Bravo', false);
  await window.keyboard.press('Alt+ArrowDown');
  await caretAt(window, 'Charlie', false);
  await window.keyboard.press('Enter');
  await window.keyboard.press('ArrowUp');
  // `end*.*`:`.` 紧接字母后单独加斜体,写不出
  await window.keyboard.type('end.');
  await window.keyboard.press('Shift+ArrowLeft');
  await window.keyboard.press('ControlOrMeta+KeyI');
  await caretAt(window, 'Bravo', true);
  await window.keyboard.type('Z');
  await expect
    .poll(() => window.evaluate((sel) => [...document.querySelectorAll(`${sel} > p`)].map((p) => p.textContent), PM))
    .toEqual(['Alpha', 'end.', 'Charlie', 'BravoZ']);
  await window.keyboard.press('ControlOrMeta+KeyS');
  await window.waitForTimeout(1_500); // 保存落盘(写回的是先前写出的内容,可能与原文相同、没有可等的变化)
  const blocks = (await readFile(file, 'utf8')).trim().split(/\n\n/);
  expect(blocks.filter((b) => b.startsWith('Bravo'))).toHaveLength(1);
  expect(blocks).toEqual(expect.arrayContaining(['Alpha', 'Charlie']));
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR).first()).toBeVisible();
});

// 第九十九轮审计 A 组:原地改(段首回车上方空一行 / 标题 id 同步换掉标题节点属性)此前被当成移走 → 整篇写回最近写出的内容,
// 写不出期间已存盘的别段改动被退回、之后的改动不落盘
test.describe('写不出的块原地改之后 ⌘S:先前存盘的别段改动不退回、之后的改动照常落盘', () => {
  // `.` 紧接字母后单独加斜体(`word*.*` 读回不是斜体),写不出
  const unwritableDot = async (window: Page): Promise<void> => {
    await window.keyboard.type('.');
    await window.keyboard.press('Shift+ArrowLeft');
    await window.keyboard.press('ControlOrMeta+KeyI');
  };

  test('段落写不出期间在它段首回车(上方空一行)', async ({ window, workspaceRoot }) => {
    const file = await openInEdit(window, workspaceRoot, 'enter-at-start.md', 'Alpha\n\nBravo\n\nCharlie\n');
    await caretAt(window, 'Alpha', true);
    await unwritableDot(window);
    await caretAt(window, 'Charlie', true);
    await window.keyboard.type('X');
    await saved(window, file, 'Alpha\n\nBravo\n\nCharlieX\n');
    await caretAt(window, 'Alpha', false);
    await window.keyboard.press('Enter');
    await expect
      .poll(() => window.evaluate((sel) => [...document.querySelectorAll(`${sel} > p`)].map((p) => p.textContent), PM))
      .toEqual(['', 'Alpha.', 'Bravo', 'CharlieX']);
    await window.keyboard.press('ControlOrMeta+KeyS');
    await window.waitForTimeout(1_500); // 保存落盘(内容不变时没有可等的变化)
    expect(await readFile(file, 'utf8')).toBe('Alpha\n\nBravo\n\nCharlieX\n');
    await caretAt(window, 'Bravo', true);
    await window.keyboard.type('Z');
    await saved(window, file, 'Alpha\n\nBravoZ\n\nCharlieX\n');
    await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR).first()).toBeVisible();
  });

  test('标题写不出后继续在标题里打字(标题 id 同步)', async ({ window, workspaceRoot }) => {
    const file = await openInEdit(window, workspaceRoot, 'heading-id-sync.md', '# Title\n\nBody\n\nEnd\n');
    await caretAt(window, 'Title', true);
    await unwritableDot(window);
    await caretAt(window, 'End', true);
    await window.keyboard.type('Y');
    await saved(window, file, '# Title\n\nBody\n\nEndY\n');
    await caretAt(window, 'Title', true);
    await window.keyboard.type(' more');
    // 停手后标题 id 按新文字同步(setNodeMarkup 换掉标题节点的属性)
    await expect.poll(() => window.evaluate((sel) => document.querySelector(`${sel} > h1`)?.id, PM)).toBe('title-more');
    await caretAt(window, 'Body', true);
    await window.keyboard.type('Z');
    await saved(window, file, '# Title\n\nBodyZ\n\nEndY\n');
    await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR).first()).toBeVisible();
  });

  // 第一百轮审计 A 组 1:段首打字后,选区跨过那个插入点替换,此前被当成移走
  test('段落写不出期间段首打字、再选中跨过插入点的一段重打', async ({ window, workspaceRoot }) => {
    const file = await openInEdit(window, workspaceRoot, 'retype-across-start.md', 'Alpha\n\nBravo\n\nCharlie\n');
    await caretAt(window, 'Alpha', true);
    await unwritableDot(window);
    await caretAt(window, 'Charlie', true);
    await window.keyboard.type('X');
    await saved(window, file, 'Alpha\n\nBravo\n\nCharlieX\n');
    await caretAt(window, 'Alpha', false);
    await window.keyboard.type('Big ');
    await window.keyboard.press('Home');
    for (let i = 0; i < 6; i += 1) await window.keyboard.press('Shift+ArrowRight');
    await expect.poll(() => window.evaluate(() => document.getSelection()?.toString())).toBe('Big Al');
    await window.keyboard.type('N');
    await caretAt(window, 'Bravo', true);
    await window.keyboard.type('Z');
    await expect
      .poll(() => window.evaluate((sel) => [...document.querySelectorAll(`${sel} > p`)].map((p) => p.textContent), PM))
      .toEqual(['Npha.', 'BravoZ', 'CharlieX']);
    await saved(window, file, 'Alpha\n\nBravoZ\n\nCharlieX\n');
    await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR).first()).toBeVisible();
  });

  // 第一百轮审计 A 组 2:写不出期间存盘的别段改动,之后只能整篇写回(移段)时此前被退回到更早那次写得出的内容
  test('段落写不出期间存盘了别段改动,之后 ⌥↑ 移段', async ({ window, workspaceRoot }) => {
    const file = await openInEdit(window, workspaceRoot, 'move-after-lossy-save.md', 'Alpha\n\nBravo\n\nCharlie\n\nDelta\n');
    await caretAt(window, 'Alpha', true);
    await unwritableDot(window);
    await caretAt(window, 'Charlie', true);
    await window.keyboard.type('X');
    await saved(window, file, 'Alpha\n\nBravo\n\nCharlieX\n\nDelta\n');
    await caretAt(window, 'Bravo', true);
    await window.keyboard.press('Alt+ArrowUp');
    await expect
      .poll(() => window.evaluate((sel) => [...document.querySelectorAll(`${sel} > p`)].map((p) => p.textContent), PM))
      .toEqual(['Bravo', 'Alpha.', 'CharlieX', 'Delta']);
    await window.keyboard.press('ControlOrMeta+KeyS');
    await window.waitForTimeout(1_500); // 保存落盘(写回的是先前写出的内容,没有可等的变化)
    expect(await readFile(file, 'utf8')).toBe('Alpha\n\nBravo\n\nCharlieX\n\nDelta\n');
    await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR).first()).toBeVisible();
  });

  // 第一百零一轮审计 A 组 1:写不出的段落之后紧接引用,引用首段段首退格的结构改动此前仍判原地、按块写回原文,那段从磁盘消失。
  // 第 214 轮起这一退格把引用首段提升出引用(milkdown-writing-keys 的 liftQuoteStart,ProseMirror joinBackward / Typora 同),不再并进
  // 上一块;「并进写不出的上一块」的写回由 structure-writeback.spec 直接执行 joinTextblockBackward 守护。这里在真实 Electron 里守护
  // 提升(拆开引用的结构改动)发生在写不出期间:⌘S 后文件仍是先前存盘的内容、保持未保存,编辑器里那段不丢也不重复
  test('段落写不出期间,下面引用的首段段首退格提升出引用', async ({ window, workspaceRoot }) => {
    const doc = 'Intro para\n\n> quote one\n>\n> quote two\n\nTail para\n';
    const file = await openInEdit(window, workspaceRoot, 'join-nested-into-lossy.md', doc);
    await caretAt(window, 'Intro para', true);
    await unwritableDot(window);
    await caretAt(window, 'Tail para', true);
    await window.keyboard.type('X');
    await saved(window, file, 'Intro para\n\n> quote one\n>\n> quote two\n\nTail paraX\n');
    await caretAt(window, 'quote one', false);
    await window.keyboard.press('Backspace');
    // 所有顶层块整列比较(重复 / 丢失落在任何块类型都能看到);只排除虚拟光标挂件(空 DIV,不是文档块)
    await expect
      .poll(() =>
        window.evaluate(
          (sel) =>
            [...document.querySelectorAll(`${sel} > :not(.prosemirror-virtual-cursor)`)].map(
              (el) => `${el.tagName}:${el.textContent}`,
            ),
          PM,
        ),
      )
      .toEqual(['P:Intro para.', 'P:quote one', 'BLOCKQUOTE:quote two', 'P:Tail paraX']);
    await window.keyboard.press('ControlOrMeta+KeyS');
    await window.waitForTimeout(1_500); // 保存落盘(写回的是先前写出的内容,没有可等的变化)
    expect(await readFile(file, 'utf8')).toBe('Intro para\n\n> quote one\n>\n> quote two\n\nTail paraX\n');
    await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR).first()).toBeVisible();
  });

  // 第一百零二轮:行内文字剪切粘进写不出的段落,此前源段按编辑器写出、写不出的段按原文写回,那段文字从磁盘消失
  test('段落写不出期间,剪切别段里的一段文字粘进它', async ({ window, workspaceRoot }) => {
    const doc = 'Alpha para\n\nBravo moved words tail\n\nCharlie end\n';
    const file = await openInEdit(window, workspaceRoot, 'cut-into-lossy.md', doc);
    await caretAt(window, 'Alpha para', true);
    await unwritableDot(window);
    await caretAt(window, 'Charlie end', true);
    await window.keyboard.type('X');
    await saved(window, file, 'Alpha para\n\nBravo moved words tail\n\nCharlie endX\n');
    // 选中「moved words」→ 应用内构造的剪切 / 粘贴事件(不碰系统剪贴板);两者之间不留出写出的间隔(跨一次写出的见 README 刻意差异)
    await window.evaluate(async (sel) => {
      const root = document.querySelector(sel)!;
      const select = (needle: string, length: number): void => {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const i = n.textContent!.indexOf(needle);
          if (i < 0) continue;
          const at = needle === 'moved words' ? i : i + needle.length;
          getSelection()!.setBaseAndExtent(n, at, n, at + length);
          return;
        }
      };
      const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 60)); // 等 ProseMirror 读回 DOM 选区
      select('moved words', 'moved words'.length);
      await settle();
      const dt = new DataTransfer();
      root.dispatchEvent(new ClipboardEvent('cut', { clipboardData: dt, bubbles: true, cancelable: true }));
      select('Alpha para', 0);
      await settle();
      root.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, PM);
    await expect
      .poll(() => window.evaluate((sel) => [...document.querySelectorAll(`${sel} > p`)].map((p) => p.textContent), PM))
      .toEqual(['Alpha paramoved words.', 'Bravo  tail', 'Charlie endX']);
    await window.keyboard.press('ControlOrMeta+KeyS');
    await window.waitForTimeout(1_500); // 保存落盘(写回的是先前写出的内容,没有可等的变化)
    expect(await readFile(file, 'utf8')).toBe('Alpha para\n\nBravo moved words tail\n\nCharlie endX\n');
    await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR).first()).toBeVisible();
  });

  // 第一百零三轮:从列表项剪切的片段带列表项上下文,粘进引用段首生成 ReplaceAroundStep,此前认不出挪动 → 那段文字从磁盘消失
  test('引用写不出期间,剪切列表项里的一段文字粘到引用段首', async ({ window, workspaceRoot }) => {
    const file = await openInEdit(window, workspaceRoot, 'cut-list-into-quote.md', '- alpha moved words here\n\n> sixteen seventeen\n\nTail end\n');
    await caretAt(window, 'sixteen seventeen', true);
    await unwritableDot(window);
    await caretAt(window, 'Tail end', true);
    await window.keyboard.type('X');
    await saved(window, file, '- alpha moved words here\n\n> sixteen seventeen\n\nTail endX\n');
    await window.evaluate(async (sel) => {
      const root = document.querySelector(sel)!;
      const select = (needle: string, length: number): void => {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const i = n.textContent!.indexOf(needle);
          if (i < 0) continue;
          getSelection()!.setBaseAndExtent(n, i, n, i + length);
          return;
        }
      };
      const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 60)); // 等 ProseMirror 读回 DOM 选区
      select('moved words ', 'moved words '.length);
      await settle();
      const dt = new DataTransfer();
      root.dispatchEvent(new ClipboardEvent('cut', { clipboardData: dt, bubbles: true, cancelable: true }));
      select('sixteen', 0);
      await settle();
      root.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, PM);
    await expect
      .poll(() => window.evaluate((sel) => document.querySelector(`${sel} blockquote`)?.textContent ?? '', PM))
      .toContain('moved words');
    await window.keyboard.press('ControlOrMeta+KeyS');
    await window.waitForTimeout(1_500); // 保存落盘(写回的是先前写出的内容,没有可等的变化)
    expect(await readFile(file, 'utf8')).toBe('- alpha moved words here\n\n> sixteen seventeen\n\nTail endX\n');
    await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR).first()).toBeVisible();
  });

  // 第一百零四轮审计 A 组:跨块剪切「words⏎title 」粘到 lost 前,块边界挪过 lost(它既没被删除也没被插入)落进写不出的标题,
  // 此前列表项按编辑器写出、标题按原文写回,lost 从磁盘消失
  test('标题写不出期间,跨列表项与标题剪切、粘回列表项段首', async ({ window, workspaceRoot }) => {
    const file = await openInEdit(window, workspaceRoot, 'cut-across-blocks.md', '- lost words\n\n# title here\n\nTail end\n');
    await caretAt(window, 'title here', true);
    await unwritableDot(window);
    await caretAt(window, 'Tail end', true);
    await window.keyboard.type('X');
    await saved(window, file, '- lost words\n\n# title here\n\nTail endX\n');
    await window.evaluate(async (sel) => {
      const root = document.querySelector(sel)!;
      const textAt = (needle: string): [Node, number] => {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const i = n.textContent!.indexOf(needle);
          if (i >= 0) return [n, i];
        }
        throw new Error(`找不到 ${needle}`);
      };
      const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 60)); // 等 ProseMirror 读回 DOM 选区
      const [a, i] = textAt('words');
      const [b, j] = textAt('title ');
      getSelection()!.setBaseAndExtent(a, i, b, j + 'title '.length);
      await settle();
      const dt = new DataTransfer();
      root.dispatchEvent(new ClipboardEvent('cut', { clipboardData: dt, bubbles: true, cancelable: true }));
      const [c, k] = textAt('lost');
      getSelection()!.setBaseAndExtent(c, k, c, k);
      await settle();
      root.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, PM);
    await expect
      .poll(() => window.evaluate((sel) => [...document.querySelectorAll(`${sel} li, ${sel} > h1`)].map((e) => e.textContent?.trim()), PM))
      .toEqual(['words', 'title lost here.']);
    await window.keyboard.press('ControlOrMeta+KeyS');
    await window.waitForTimeout(1_500); // 保存落盘(写回的是先前写出的内容,没有可等的变化)
    expect(await readFile(file, 'utf8')).toBe('- lost words\n\n# title here\n\nTail endX\n');
    await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR).first()).toBeVisible();
  });

  // 第一百零二轮 A 组:引用里有写不出的段落时在引用内 ⌥↑,此前判成移走 → 之后别处的改动都不落盘
  test('引用里的段落写不出期间在引用内 ⌥↑,之后别处的改动照常保存', async ({ window, workspaceRoot }) => {
    const file = await openInEdit(window, workspaceRoot, 'container-move.md', 'p0 text\n\n> q0 one\n>\n> q1 two\n\npz tail\n');
    await caretAt(window, 'p0 text', true);
    await window.keyboard.type('Q');
    await caretAt(window, 'q1 two', true);
    await unwritableDot(window);
    await window.keyboard.press('End'); // 收起选区(选区工具条会盖住上面的 p0)
    await saved(window, file, 'p0 textQ\n\n> q0 one\n>\n> q1 two\n\npz tail\n');
    await caretAt(window, 'q1 two', true);
    await window.keyboard.press('Alt+ArrowUp');
    await expect
      .poll(() => window.evaluate((sel) => [...document.querySelectorAll(`${sel} blockquote p`)].map((p) => p.textContent), PM))
      .toEqual(['q1 two.', 'q0 one']);
    await caretAt(window, 'pz tail', true);
    await window.keyboard.type('R');
    await saved(window, file, 'p0 textQ\n\n> q0 one\n>\n> q1 two\n\npz tailR\n');
  });
});

// 第九十五轮审计 B 组 6:加粗与裸链接之间的空格删掉 → 此前按前一个可见字符去掉链接,`**bo**https://…` 读回仍是链接,存不下来
test('加粗与裸链接之间的空格删掉 → ⌘S:仍是链接,照常保存', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot, 'bold-link.md', 'x **bo** https://a.b y\n');
  await caretAt(window, 'https', false);
  await window.keyboard.press('Backspace');
  await expect(window.locator(`${PM} a`)).toHaveText('https://a.b');
  await saved(window, file, 'x **bo**https://a.b y\n');
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeHidden({ timeout: 5_000 });
  await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
  await expect(window.locator(`${PM} a`)).toHaveAttribute('href', 'https://a.b');
});

/** DOM 选区:从文字 `from` 的开头到 `to` 的开头(`toEnd`:末尾),可跨文字节点。 */
async function selectBetween(window: Page, from: string, to: string, toEnd: boolean): Promise<void> {
  await window.locator(PM).getByText(from).first().click();
  await window.evaluate(
    ({ sel, from, to, toEnd }) => {
      const find = (needle: string): [Node, number] => {
        const walker = document.createTreeWalker(document.querySelector(sel)!, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const i = n.textContent!.indexOf(needle);
          if (i >= 0) return [n, i];
        }
        throw new Error(`找不到 ${needle}`);
      };
      const [a, ai] = find(from);
      const [b, bi] = find(to);
      const range = document.createRange();
      range.setStart(a, ai);
      range.setEnd(b, bi + (toEnd ? to.length : 0));
      document.getSelection()!.removeAllRanges();
      document.getSelection()!.addRange(range);
    },
    { sel: PM, from, to, toEnd },
  );
  await expect.poll(() => window.evaluate(() => document.getSelection()?.toString() ?? '')).toContain(from);
}

// 第一百三十六轮:两个列表之间那段的文字选中按 Shift+Enter(段落只剩硬换行,写出来什么都没有)→ 此前两个列表原样拼接,
// 重新打开并成一个列表(没报告写不出)
test('选中两个列表之间那段的文字按 Shift+Enter → ⌘S:后一个列表换符号,重新打开仍是两个列表', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot, 'hardbreak-between-lists.md', '- a\n\nmid\n\n- b\n');
  await selectBetween(window, 'mid', 'mid', true);
  await window.keyboard.press('Shift+Enter');
  await saved(window, file, '- a\n\n* b\n');
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeHidden({ timeout: 5_000 });
  await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
  await expect(window.locator(`${PM} > ul`)).toHaveCount(2);
});

// 第九十六轮审计 B 组 1:选区末端落在软换行上加粗(软换行带上标记)→ 此前整段写不出,磁盘不变、一直脏
test('选中一行到下一行开头 ⌘B → ⌘S:换行写在加粗外,照常保存', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot, 'soft-bold.md', 'Soft\nwrapped line\nthird\n\nOther para.\n');
  await selectBetween(window, 'wrapped', 'third', false);
  await window.keyboard.press('ControlOrMeta+KeyB');
  await expect(window.locator(`${PM} strong`)).toHaveText('wrapped line');
  await saved(window, file, 'Soft\n**wrapped line**\nthird\n\nOther para.\n');
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeHidden({ timeout: 5_000 });
  await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
  await expect(window.locator(`${PM} strong`)).toHaveText('wrapped line');
});

// 第九十六轮审计 B 组 2:行内代码盖住软换行 → 此前上游把换行吞成空代码,整段写不出
test('选中引用里的两行 ⌘E → ⌘S:行内代码在换行处断开,照常保存', async ({ window, workspaceRoot }) => {
  const file = await openInEdit(window, workspaceRoot, 'quote-code.md', '> quote line\n> more\n\nOther para.\n');
  await selectBetween(window, 'quote line', 'more', true);
  await window.keyboard.press('ControlOrMeta+KeyE');
  await expect(window.locator(`${PM} blockquote code`).first()).toBeVisible();
  await saved(window, file, '> `quote line`\n> `more`\n\nOther para.\n');
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeHidden({ timeout: 5_000 });
  await editorModeButton(window, EDITOR_MODE_PREVIEW).click();
  await expect(window.locator(`${PM} blockquote code`)).toHaveText(['quote line', 'more']);
});

// 第九十六轮审计 B 组 3:加粗盖住 HTML 块 → 此前 HTML 块写不出(磁盘不变、一直脏)
test('全选 ⌘B(含 HTML 块)→ ⌘S:HTML 块原样写在加粗外,照常保存', async ({ window, workspaceRoot }) => {
  const html = '<div align="center">\n  <b>hi</b>\n</div>';
  const file = await openInEdit(window, workspaceRoot, 'html-bold.md', `Para\n\n${html}\n\nAfter\n`);
  await caretAt(window, 'Para', false);
  await window.keyboard.press('ControlOrMeta+KeyA');
  await window.keyboard.press('ControlOrMeta+KeyB');
  await expect(window.locator(`${PM} strong`).first()).toBeVisible();
  await saved(window, file, `**Para**\n\n${html}\n\n**After**\n`);
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeHidden({ timeout: 5_000 });
});

// 第 290 轮 B 组:含 NUL 的段落里、NUL 之前打字 → 此前保存后 NUL 变成 U+FFFD(解析器把 NUL 读成 U+FFFD)
test('含 NUL 的段落里在 NUL 之前打字 → ⌘S:NUL 按原文写回', async ({ window, workspaceRoot }) => {
  // NUL 在第 512 字节之后,文件不被当作二进制
  const head = `# T\n\n${'p'.repeat(600)}\n\n`;
  const file = await openInEdit(window, workspaceRoot, 'nul.md', `${head}abc\0q\n\nsecond para\n`);
  await caretAt(window, 'c�q', false);
  await window.keyboard.type('Z');
  await expect(window.locator(PM)).toContainText('abZc�q');
  await saved(window, file, `${head}abZc\0q\n\nsecond para\n`);
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeHidden({ timeout: 5_000 });
});

// 第 291 轮 A1:NUL 紧挨真 U+FFFD,在其后打字 → 此前保存后真 U+FFFD 被写成 NUL(x\0\0Zy)
test('NUL 紧挨真 U+FFFD,在其后打字 → ⌘S:两者都按原文写回', async ({ window, workspaceRoot }) => {
  const head = `# T\n\n${'p'.repeat(600)}\n\n`;
  const file = await openInEdit(window, workspaceRoot, 'nul-fffd.md', `${head}x\0�y tail\n\nsecond para\n`);
  await caretAt(window, 'y tail', false);
  await window.keyboard.type('Z');
  await expect(window.locator(PM)).toContainText('x��Zy tail');
  await window.keyboard.press('ControlOrMeta+KeyS');
  await expect
    .poll(async () => (await readFile(file)).toString('hex'), { timeout: 5_000 })
    .toBe(Buffer.from(`${head}x\0�Zy tail\n\nsecond para\n`, 'utf8').toString('hex'));
  await expect(window.locator(EDITOR_UNSAVED_CHANGES_SELECTOR)).toBeHidden({ timeout: 5_000 });
});
