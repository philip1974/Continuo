// 笔记库的三项链接功能(对照 VSCode markdown-language-features):源码模式写链接时的路径 / 标题补全、⌘P `#` 转到工作区中的符号、
// 资源管理器右键「查找文件引用」。夹具 = 第八十二轮审计笔记库的缩小版。
// BDD: src/__tests__/markdown-path-completion/、src/__tests__/markdown-workspace-symbols/、src/__tests__/markdown-file-references/
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { EDITOR_MODE_SOURCE, editorModeButton, openWorkspaceFile } from './helpers/editor';
import { expandTreeItem, explorerTreeItem } from './helpers/explorer';

const apps: Awaited<ReturnType<typeof launchContinuo>>[] = [];
const dirs: string[] = [];

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const NOTES = 50;
const FIND_REFS = /^(查找文件引用|Find File References|파일 참조 찾기)$/;

function writeVault(root: string): void {
  const w = (rel: string, text: string): void => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  };
  w(
    'index.md',
    [
      '# 索引',
      '',
      '- [项目 Alpha](projects/alpha.md)',
      '- [Alpha 的里程碑](projects/alpha.md#里程碑-2026)',
      '- [根相对](/projects/alpha.md)',
      '- [无扩展名](notes/note-001)',
      '',
      '## 待办',
      '',
      '- [ ] 写周报',
      '',
    ].join('\n'),
  );
  w('projects/alpha.md', '# Alpha\n\n回到 [索引](../index.md)\n\n## 里程碑 2026\n\nM1\n');
  w('projects/beta.md', '# Beta\n\n[alpha](./alpha.md)\n');
  w('with space/my note.md', '# My Note\n');
  for (let i = 1; i <= NOTES; i++) {
    const n = String(i).padStart(3, '0');
    w(`notes/note-${n}.md`, `# Note ${i}\n\n[idx](../index.md#待办)\n\n${'body\n'.repeat(i % 5)}\n## Topic ${i}\n\ntext\n`);
  }
}

async function launch(): Promise<{ win: Page; ws: string }> {
  const ud = mkdtempSync(path.join(tmpdir(), 'ui258-ud-'));
  const ws = mkdtempSync(path.join(tmpdir(), 'ui258-ws-'));
  dirs.push(ud, ws);
  writeVault(ws);
  seedExplorerJson(ud, { root: ws });
  const app = await launchContinuo(ud);
  apps.push(app);
  const win = await app.firstWindow();
  await win.waitForLoadState('domcontentloaded');
  return { win, ws };
}

async function openSource(win: Page, segments: readonly string[]): Promise<void> {
  await openWorkspaceFile(win, segments);
  await editorModeButton(win, EDITOR_MODE_SOURCE).click();
  await expect(win.locator('main .cm-content')).toBeVisible();
  await win.locator('main .cm-content').click();
  await win.keyboard.press(`${MOD}+End`);
  await win.keyboard.press('Enter');
}

const completionItems = (win: Page) => win.locator('.cm-tooltip-autocomplete li');
/**
 * 接受补全列表的选中项。键入后 CodeMirror 会在 activateOnTypingDelay(100ms)内重查其它补全源(如 Markdown 的 HTML 标签补全),
 * 期间列表禁用、Enter 落成换行 —— 先等过这段再按。
 */
async function acceptCompletion(win: Page): Promise<void> {
  await win.waitForTimeout(250);
  await win.keyboard.press('Enter');
}
const currentLine = (win: Page) => win.locator('main .cm-activeLine').first();

test('链接补全:`](` ⌃Space 列出本文档标题与本目录;选文件夹继续下一级;`/` 触发;`../` 相对路径;`#` 本文档与另一篇的标题', async () => {
  const { win } = await launch();
  await openSource(win, ['index.md']);

  // ⌃Space:本文档标题 + 本目录的文件夹 / 文件
  await win.keyboard.type('[a](');
  await win.keyboard.press('Control+Space');
  await expect(completionItems(win).filter({ hasText: '#待办' })).toHaveCount(1);
  await expect(completionItems(win).filter({ hasText: 'notes/' })).toHaveCount(1);
  // 选文件夹 → 插入 notes/ 并继续补全下一级
  await win.keyboard.type('notes');
  await expect(completionItems(win).first()).toContainText('notes/');
  await acceptCompletion(win);
  await expect(currentLine(win)).toContainText('[a](notes/');
  await expect(completionItems(win).filter({ hasText: 'note-007.md' })).toHaveCount(1);
  await win.keyboard.type('note-007');
  await expect(completionItems(win).first()).toContainText('note-007.md');
  await acceptCompletion(win);
  await expect(currentLine(win)).toContainText('[a](notes/note-007.md');

  // 空格文件名插入 %20
  await win.keyboard.type(') [b](with');
  await win.keyboard.press('Control+Space');
  await expect(completionItems(win).first()).toContainText('with space/');
  await acceptCompletion(win);
  await expect(completionItems(win).first()).toContainText('my note.md');
  await acceptCompletion(win);
  await expect(currentLine(win)).toContainText('[a](notes/note-007.md) [b](with%20space/my%20note.md');

  // `#`:本文档标题
  await win.keyboard.type(') [c](#');
  await expect(completionItems(win).filter({ hasText: '#待办' })).toHaveCount(1);
  await win.keyboard.type('待');
  await expect(completionItems(win).first()).toContainText('#待办');
  await acceptCompletion(win);
  await expect(currentLine(win)).toContainText('[c](#待办');

  // `路径#`:另一篇的标题
  await win.keyboard.type(') [d](projects/alpha.md#');
  await expect(completionItems(win).filter({ hasText: '#里程碑-2026' })).toHaveCount(1);
  await win.keyboard.type('里程');
  await expect(completionItems(win).first()).toContainText('#里程碑-2026');
  await acceptCompletion(win);
  await expect(currentLine(win)).toContainText('[d](projects/alpha.md#里程碑-2026');
});

test('链接补全:子目录里的文档 `../` 插入相对当前文档的路径', async () => {
  const { win } = await launch();
  await openSource(win, ['notes', 'note-002.md']);
  await win.keyboard.type('[up](../');
  await expect(completionItems(win).filter({ hasText: 'index.md' })).toHaveCount(1);
  await win.keyboard.type('ind');
  await expect(completionItems(win).first()).toContainText('index.md');
  await acceptCompletion(win);
  await expect(currentLine(win)).toContainText('[up](../index.md');
});

test('⌘P `#Topic 42` → 工作区符号,Enter 打开对应文件并跳到标题行', async () => {
  const { win } = await launch();
  await expect(explorerTreeItem(win, /^index\.md$/)).toBeVisible();
  await win.keyboard.press(`${MOD}+P`);
  const dialog = win.locator('[role="dialog"]');
  await expect(dialog.getByRole('combobox')).toBeFocused();
  await win.keyboard.type('#Topic 42');
  await expect(dialog.getByRole('option').first()).toContainText('## Topic 42');
  await expect(dialog.getByRole('option').first()).toContainText('notes/note-042.md');
  await win.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(win.locator('header').first()).toContainText('note-042.md');
  await editorModeButton(win, EDITOR_MODE_SOURCE).click();
  await expect.poll(() => currentLine(win).textContent()).toBe('## Topic 42');
});

test('资源管理器右键「查找文件引用」:列出全部来源(相对 / 锚点 / 根相对),Enter 跳到链接处', async () => {
  const { win } = await launch();
  await expandTreeItem(win, /^projects$/);
  await explorerTreeItem(win, /^alpha\.md$/).click({ button: 'right' });
  await win.getByRole('menuitem', { name: FIND_REFS }).click();
  const dialog = win.locator('[role="dialog"]');
  await expect(dialog.getByRole('combobox')).toHaveAttribute('placeholder', /alpha\.md/);
  const options = dialog.getByRole('option');
  await expect(options).toHaveCount(4);
  await expect(options.nth(0)).toContainText('index.md:3');
  await expect(options.nth(1)).toContainText('index.md:4');
  await expect(options.nth(2)).toContainText('index.md:5');
  await expect(options.nth(3)).toContainText('beta.md:3');
  await win.keyboard.press('ArrowDown');
  await win.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(win.locator('header').first()).toContainText('index.md');
  await editorModeButton(win, EDITOR_MODE_SOURCE).click();
  await expect.poll(() => currentLine(win).textContent()).toBe('- [Alpha 的里程碑](projects/alpha.md#里程碑-2026)');

  // 被每篇笔记引用的 index.md(经编辑器 tab 右键):过滤到最后一篇
  await win.locator('[role=tab]', { hasText: 'index.md' }).first().click({ button: 'right' });
  await win.getByRole('menuitem', { name: FIND_REFS }).click();
  await expect(dialog.getByRole('option').first()).toBeVisible();
  await win.keyboard.type(`note-0${NOTES}`);
  await expect(dialog.getByRole('option')).toHaveCount(1);
  await expect(dialog.getByRole('option')).toContainText(`note-0${NOTES}.md:3`);
});
