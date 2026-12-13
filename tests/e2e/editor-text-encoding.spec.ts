// 非 UTF-8 编码:UTF-16 LE / BE 带 BOM 打开编辑保存字节级正确;GBK 文件打开时选编码、保存字节正确;表示不了的字符提示且文件
// 不变;状态栏显示编码 / 行尾,切换行尾、通过编码保存写回正确字节。BDD: src/__tests__/editor-text-encoding/
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import iconv from 'iconv-lite';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/with-workspace';
import { explorerTreeItem } from './helpers/explorer';
import { editorTabItem, openWorkspaceFile } from './helpers/editor';
import { anyLocale } from './helpers/i18n';

const utf16le = (s: string) => Buffer.from(s, 'utf16le');
const utf16be = (s: string) => {
  const b = Buffer.from(s, 'utf16le');
  for (let i = 0; i + 1 < b.length; i += 2) [b[i], b[i + 1]] = [b[i + 1]!, b[i]!];
  return b;
};
const LE_BOM = Buffer.from([0xff, 0xfe]);
const BE_BOM = Buffer.from([0xfe, 0xff]);
/** UTF-16 LE「A<孤立 D800>B\n」。 */
const LONE_SURROGATE_LE = Buffer.from([0xff, 0xfe, 0x41, 0x00, 0x00, 0xd8, 0x42, 0x00, 0x0a, 0x00]);

test.use({
  // eslint-disable-next-line no-empty-pattern -- Playwright 夹具要求对象解构参数
  workspaceRoot: async ({}, use) => {
    const root = mkdtempSync(path.join(tmpdir(), 'ui124b-enc-ws-'));
    writeFileSync(path.join(root, 'le.txt'), Buffer.concat([LE_BOM, utf16le('hello\r\nworld\r\n')]));
    writeFileSync(path.join(root, 'be.txt'), Buffer.concat([BE_BOM, utf16be('hello\nworld\n')]));
    writeFileSync(path.join(root, 'gbk.txt'), iconv.encode('中文内容\n', 'gbk'));
    writeFileSync(path.join(root, 'lf.txt'), 'one\ntwo\n');
    writeFileSync(path.join(root, 'crlf.txt'), 'a\r\nb\r\nc\r\n');
    writeFileSync(path.join(root, 'plain.ts'), 'const a = 1;\n');
    writeFileSync(path.join(root, 'lone.txt'), LONE_SURROGATE_LE);
    mkdirSync(path.join(root, 'sub'));
    writeFileSync(path.join(root, 'sub', 'n.txt'), 'note\n');
    await use(root);
    rmSync(root, { recursive: true, force: true });
  },
});

const footer = (window: Page) => window.locator('footer');
const encodingItem = (window: Page) => footer(window).locator('[data-statusbar-encoding]');
const eolItem = (window: Page) => footer(window).locator('[data-statusbar-eol]');
const pick = (window: Page, id: string) => window.locator(`.wm-modal-content [data-encoding-pick="${id}"]`);
const bytesOf = (file: string) => [...readFileSync(file)];

async function appendAndSave(window: Page, text: string): Promise<void> {
  const editor = window.locator('.cm-content').first();
  await editor.click();
  await window.keyboard.press('ControlOrMeta+End');
  await window.keyboard.insertText(text);
  await window.keyboard.press('ControlOrMeta+s');
}

test('UTF-16 LE / BE 带 BOM:状态栏显示编码与行尾,编辑保存字节级正确', async ({ window, workspaceRoot }) => {
  await openWorkspaceFile(window, ['le.txt']);
  await expect(window.locator('.cm-content').first()).toContainText('world');
  await expect(encodingItem(window)).toHaveText('UTF-16 LE');
  await expect(eolItem(window)).toHaveText('CRLF');
  await appendAndSave(window, 'X');
  const le = path.join(workspaceRoot, 'le.txt');
  await expect.poll(() => bytesOf(le), { timeout: 5_000 }).toEqual([...LE_BOM, ...utf16le('hello\r\nworld\r\nX')]);

  await openWorkspaceFile(window, ['be.txt']);
  await expect(encodingItem(window)).toHaveText('UTF-16 BE');
  await expect(eolItem(window)).toHaveText('LF');
  await appendAndSave(window, '中');
  const be = path.join(workspaceRoot, 'be.txt');
  await expect.poll(() => bytesOf(be), { timeout: 5_000 }).toEqual([...BE_BOM, ...utf16be('hello\nworld\n中')]);
});

test('GBK:打开时弹编码选择器,选 GBK 后打开;保存字节正确;emoji 保存被拒并提示,文件不变', async ({
  window,
  workspaceRoot,
}) => {
  const gbk = path.join(workspaceRoot, 'gbk.txt');
  await explorerTreeItem(window, /^gbk\.txt$/).click();
  await expect(pick(window, 'gbk')).toBeVisible({ timeout: 10_000 });
  await expect(pick(window, 'utf8bom')).toHaveCount(0); // 打开 / 重新打开不列 UTF-8 with BOM
  await pick(window, 'gbk').click();
  await expect(window.locator('.cm-content').first()).toContainText('中文内容');
  await expect(encodingItem(window)).toHaveText('GBK');

  await appendAndSave(window, '测试');
  await expect.poll(() => bytesOf(gbk), { timeout: 5_000 }).toEqual([...iconv.encode('中文内容\n测试', 'gbk')]);

  const before = bytesOf(gbk);
  await appendAndSave(window, '😀');
  // 文案取自 catalog(此前手写的英文片段 cannot represent 与英文文案 cannot be represented 不符,英文界面必败);限定可见 toast
  //(常驻播报区也有同一句,1×1 视觉隐藏但 Playwright 视为可见 —— 不限定时 toast 不出现也会因匹配到播报区而通过)
  await expect(window.locator('.toast').filter({ hasText: anyLocale('encoding_picker.unencodable') })).toBeVisible({
    timeout: 5_000,
  });
  expect(bytesOf(gbk)).toEqual(before);
});

// 第 290 轮 B 组:此前孤立代理被静默写成 U+FFFD(磁盘 41 EF BF BD 42 0A)
test('含孤立代理码元的 UTF-16 LE 文件通过编码保存为 UTF-8 → 提示无法表示,磁盘不变、编码不变', async ({
  window,
  workspaceRoot,
}) => {
  const lone = path.join(workspaceRoot, 'lone.txt');
  await openWorkspaceFile(window, ['lone.txt']);
  await expect(encodingItem(window)).toHaveText('UTF-16 LE');
  await encodingItem(window).click();
  await pick(window, 'save').click();
  await pick(window, 'utf8').click();
  await expect(window.locator('.toast').filter({ hasText: anyLocale('encoding_picker.unencodable') })).toBeVisible({
    timeout: 5_000,
  });
  await expect(window.locator('.toast').filter({ hasText: 'UTF-8' })).toBeVisible();
  await expect(encodingItem(window)).toHaveText('UTF-16 LE');
  expect(bytesOf(lone)).toEqual([...LONE_SURROGATE_LE]);
});

// 第一百二十轮 B 组:外部只改编码 / BOM(文字不变)此前 ⌘S 不提示,按 tab 原编码写回把 BOM 去掉
test('脏 tab 的文件被外部加 UTF-8 BOM(文字不变)→ ⌘S 弹冲突确认,取消后磁盘字节不变', async ({ window, workspaceRoot }) => {
  const file = path.join(workspaceRoot, 'plain.ts');
  await openWorkspaceFile(window, ['plain.ts']);
  await expect(encodingItem(window)).toHaveText('UTF-8');
  const editor = window.locator('.cm-content').first();
  await editor.click();
  await window.keyboard.press('ControlOrMeta+Home');
  await window.keyboard.insertText('//x\n');
  const withBom = [0xef, 0xbb, 0xbf, ...Buffer.from('const a = 1;\n')];
  writeFileSync(file, Buffer.from(withBom));
  await window.keyboard.press('ControlOrMeta+s');
  const dialog = window.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await dialog.getByRole('button', { name: /^(取消|Cancel|취소)$/ }).click();
  await expect(dialog).toBeHidden();
  expect(bytesOf(file)).toEqual(withBom);
  await expect(editor).toContainText('//x');
});

test('切换行尾 LF → CRLF 写回;通过编码保存为 UTF-16 LE 写回 BOM', async ({ window, workspaceRoot }) => {
  const lf = path.join(workspaceRoot, 'lf.txt');
  await openWorkspaceFile(window, ['lf.txt']);
  await expect(encodingItem(window)).toHaveText('UTF-8');
  await expect(eolItem(window)).toHaveText('LF');
  await eolItem(window).click();
  await pick(window, 'CRLF').click();
  await expect(eolItem(window)).toHaveText('CRLF');
  await window.locator('.cm-content').first().click();
  await window.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => readFileSync(lf, 'utf8'), { timeout: 5_000 }).toBe('one\r\ntwo\r\n');

  await encodingItem(window).click();
  await pick(window, 'save').click();
  await pick(window, 'utf16le').click();
  await expect(encodingItem(window)).toHaveText('UTF-16 LE');
  await expect.poll(() => bytesOf(lf), { timeout: 5_000 }).toEqual([...LE_BOM, ...utf16le('one\r\ntwo\r\n')]);
});

// 第九十八轮审计 B 组:更改行尾序列进撤销栈、自成一步(VSCode pushEOL)
test('CRLF 文件输入 Q → 改 LF → ⌘Z 恢复 CRLF 且 Q 保留(保存写回 CRLF)→ 再 ⌘Z 撤 Q', async ({ window, workspaceRoot }) => {
  const file = path.join(workspaceRoot, 'crlf.txt');
  await openWorkspaceFile(window, ['crlf.txt']);
  await expect(eolItem(window)).toHaveText('CRLF');
  const editor = window.locator('.cm-content').first();
  await editor.click();
  await window.keyboard.press('ControlOrMeta+Home');
  await window.keyboard.press('End');
  await window.keyboard.insertText('Q');
  await eolItem(window).click();
  await pick(window, 'LF').click();
  await expect(eolItem(window)).toHaveText('LF');
  await editor.click();
  await window.keyboard.press('ControlOrMeta+z');
  await expect(eolItem(window)).toHaveText('CRLF');
  await expect(editor).toContainText('aQ');
  await window.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: 5_000 }).toBe('aQ\r\nb\r\nc\r\n');
  await window.keyboard.press('ControlOrMeta+z');
  await expect(editor).not.toContainText('Q');
  await expect(eolItem(window)).toHaveText('CRLF');
});

// 第一百七十四轮 B 组:从状态栏选定后焦点停在状态栏按钮,打字不进编辑器、⌘Z 撤不掉(VSCode 选定后 activeTextEditorControl.focus())
test('状态栏选 CRLF 后焦点回编辑器:⌘Z 撤销行尾变更、打字进编辑器;通过编码保存后同样回编辑器', async ({ window, workspaceRoot }) => {
  await openWorkspaceFile(window, ['lf.txt']);
  const editor = window.locator('.cm-content').first();
  await editor.click();
  await window.keyboard.press('ControlOrMeta+End');
  await eolItem(window).click();
  await pick(window, 'CRLF').click();
  await expect(eolItem(window)).toHaveText('CRLF');
  await expect(editor).toBeFocused();
  await window.keyboard.press('ControlOrMeta+z');
  await expect(eolItem(window)).toHaveText('LF');
  await window.keyboard.type('Z');
  await expect(editor).toContainText('Z');

  await encodingItem(window).click();
  await pick(window, 'save').click();
  await pick(window, 'utf16le').click();
  await expect(encodingItem(window)).toHaveText('UTF-16 LE');
  await expect(editor).toBeFocused();
  await expect
    .poll(() => bytesOf(path.join(workspaceRoot, 'lf.txt')), { timeout: 5_000 })
    .toEqual([...LE_BOM, ...utf16le('one\ntwo\nZ')]);

  // 第一百七十五轮:干净 tab 通过编码重新打开选当前编码(无需重读)同样回编辑器(此前提前返回,焦点留在状态栏按钮)
  await encodingItem(window).click();
  await pick(window, 'reopen').click();
  await pick(window, 'utf16le').click();
  await expect(pick(window, 'utf16le')).toHaveCount(0);
  await expect(editor).toBeFocused();
});

// 第一百七十四轮 B 组:「通过编码保存」遇只读 / 冲突以外的失败(目录被移走)此前所选编码丢弃、tab 不脏、提示无按钮,之后 ⌘S 按旧编码写
//(VSCode setEncodingInternal 先记新编码并置脏,一般写入错误给 Retry / Save As…)
// 只移走目录不够:保存时父目录缺失会照 VSCode fileService.writeFile → mkdirp 重建(第 226 轮),不再失败;
// 移走后在原处放同名普通文件(父路径不是目录 → 仍报错),恢复时先删占位文件(同 editor-save-as failSave)。
test('目录被移走并在原处放同名文件后「通过编码保存」UTF-16 LE 失败 → 状态栏显示新编码、tab 脏、提示有重试;恢复目录后重试写出 UTF-16 LE', async ({
  window,
  workspaceRoot,
}) => {
  const dir = path.join(workspaceRoot, 'sub');
  const file = path.join(dir, 'n.txt');
  await openWorkspaceFile(window, ['sub', 'n.txt']);
  await expect(encodingItem(window)).toHaveText('UTF-8');
  await encodingItem(window).click();
  await pick(window, 'save').click();
  await expect(pick(window, 'utf16le')).toBeVisible();
  renameSync(dir, `${dir}-moved`);
  writeFileSync(dir, '');
  await pick(window, 'utf16le').click();
  const retry = window.locator('.toast').getByRole('button', { name: /^(Retry|重试|다시 시도)$/ });
  await expect(retry).toBeVisible({ timeout: 10_000 });
  await expect(window.locator('.toast').getByRole('button', { name: /^(Save As…|另存为…|다른 이름으로 저장…)$/ })).toBeVisible();
  await expect(encodingItem(window)).toHaveText('UTF-16 LE');
  await expect(editorTabItem(window, /^n\.txt/)).toHaveAttribute('data-dirty', 'true');
  rmSync(dir);
  renameSync(`${dir}-moved`, dir);
  await retry.click();
  await expect.poll(() => bytesOf(file), { timeout: 5_000 }).toEqual([...LE_BOM, ...utf16le('note\n')]);
  await expect(encodingItem(window)).toHaveText('UTF-16 LE');
});

// 第一百三十二轮 B 组:「通过编码保存」遇写保护此前只弹提示,之后 ⌘S → 覆盖写回旧编码(VSCode 先记下所选编码,覆盖按它写)
test('写保护文件「通过编码保存」UTF-16 LE → 覆盖确认框;取消后 ⌘S 再确认覆盖 → 按 UTF-16 LE 写回', async ({
  window,
  workspaceRoot,
}) => {
  test.skip(process.platform === 'win32', 'chmod 444 在 Windows 只映射只读属性');
  const file = path.join(workspaceRoot, 'lf.txt');
  await openWorkspaceFile(window, ['lf.txt']);
  await expect(encodingItem(window)).toHaveText('UTF-8');
  chmodSync(file, 0o444);
  await encodingItem(window).click();
  await pick(window, 'save').click();
  await pick(window, 'utf16le').click();
  const dialog = window.getByRole('alertdialog');
  await expect(dialog.getByText(/^(File Is Read-Only|文件是只读的|읽기 전용 파일)$/)).toBeVisible({ timeout: 5_000 });
  await expect(encodingItem(window)).toHaveText('UTF-16 LE');
  await dialog.getByRole('button', { name: /^(Cancel|取消|취소)$/ }).click();
  await expect(dialog).toHaveCount(0);
  expect(readFileSync(file, 'utf8')).toBe('one\ntwo\n');

  await window.locator('.cm-content').first().click();
  await window.keyboard.press('ControlOrMeta+s');
  await expect(dialog).toBeVisible({ timeout: 5_000 });
  await dialog.getByRole('button', { name: /^(Overwrite|覆盖|덮어쓰기)$/ }).click();
  await expect.poll(() => bytesOf(file), { timeout: 5_000 }).toEqual([...LE_BOM, ...utf16le('one\ntwo\n')]);
  await expect(encodingItem(window)).toHaveText('UTF-16 LE');
});
