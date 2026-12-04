// 预览编辑器(VSCode workbench.editor.enablePreview,默认开):资源管理器单击以预览方式打开(斜体标题),再单击别的文件原位替换;
// 编辑 / 双击 tab / 双击文件后常驻;设置关闭后单击也常驻;重启后预览 tab 仍是预览;读盘慢时连点两个文件只剩后一个;
// 搜索结果 F4 / ⇧F4 以预览方式打开。BDD: src/__tests__/editor-preview-tab/
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type ElectronApplication, type Page } from '@playwright/test';
import { focusExpect as expect } from './helpers/os-focus';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { waitForTestHooks } from './helpers/app-ready';
import { EDITOR_TABS, editorTab } from './helpers/editor';
import { EXPLORER_SHOW, explorerTreeItem } from './helpers/explorer';
import { CLOSE_SETTINGS, EDITOR_TAB, SETTINGS, SETTINGS_NAV } from './helpers/settings';

const ENABLE_PREVIEW = /^(启用预览编辑器|Enable preview editors|미리 보기 편집기 사용)$/;

let userData = '';
let workspace = '';
const apps: ElectronApplication[] = [];

test.beforeEach(() => {
  userData = mkdtempSync(path.join(tmpdir(), 'ui103a-pv-'));
  workspace = mkdtempSync(path.join(tmpdir(), 'ui103a-pv-ws-'));
  for (const name of ['a.ts', 'b.ts', 'c.md']) writeFileSync(path.join(workspace, name), `// ${name}\n`);
  seedExplorerJson(userData, { root: workspace });
});

test.afterEach(async () => {
  for (const app of apps.splice(0)) await closeDiscardingUnsaved(app).catch(() => undefined);
  rmSync(userData, { recursive: true, force: true });
  rmSync(workspace, { recursive: true, force: true });
});

async function launch(): Promise<{ app: ElectronApplication; main: Page }> {
  const app = await launchContinuo(userData);
  apps.push(app);
  const main = await app.firstWindow();
  await main.waitForLoadState('domcontentloaded');
  const cdp = await main.context().newCDPSession(main);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await expect(main.getByRole('button', { name: SETTINGS })).toBeVisible({ timeout: 15_000 });
  await waitForTestHooks(main);
  return { app, main };
}

const tabs = (main: Page) => main.getByRole('tablist', { name: EDITOR_TABS }).getByRole('tab');
const fileRow = (main: Page, name: string) => explorerTreeItem(main, new RegExp(`^${name.replace('.', '\\.')}$`));
/** tab 标题是否斜体(预览 tab)。 */
const isItalic = (main: Page, name: string) =>
  editorTab(main, name).evaluate((el) => el.querySelector('[data-preview="true"]') !== null && getComputedStyle(el.querySelector('[data-preview="true"]')!).fontStyle === 'italic');

async function clickFile(main: Page, name: string): Promise<void> {
  const row = fileRow(main, name);
  await expect(row).toBeVisible({ timeout: 10_000 });
  await row.click();
  await expect(tabs(main).filter({ hasText: name })).toHaveCount(1, { timeout: 10_000 });
}

test('单击打开为预览(斜体),再单击别的文件原位替换;Markdown 同样适用', async () => {
  const { main } = await launch();
  await clickFile(main, 'a.ts');
  await expect(tabs(main)).toHaveCount(1);
  expect(await isItalic(main, 'a.ts')).toBe(true);
  // 读屏名称追加「, 预览」(VSCode computeEditorAriaLabel)
  await expect(main.getByRole('tab', { name: /^a\.ts(, preview|，预览|, 미리보기)$/ })).toHaveCount(1);
  await clickFile(main, 'b.ts');
  await expect(tabs(main)).toHaveCount(1);
  await expect(tabs(main).first()).toContainText('b.ts');
  await clickFile(main, 'c.md');
  await expect(tabs(main)).toHaveCount(1);
  expect(await isItalic(main, 'c.md')).toBe(true);
});

/** 真实 Chromium 无障碍树(CDP)里编辑器 tab 的名称与描述。 */
async function axTabs(main: Page, nameRe = /\.(ts|md)\b/): Promise<{ name: string; description: string }[]> {
  const cdp = await main.context().newCDPSession(main);
  type V = { value?: unknown } | undefined;
  const { nodes } = (await cdp.send('Accessibility.getFullAXTree')) as {
    nodes: { ignored: boolean; role?: V; name?: V; description?: V }[];
  };
  await cdp.detach();
  return nodes
    .filter((n) => !n.ignored && n.role?.value === 'tab' && nameRe.test(String(n.name?.value ?? '')))
    .map((n) => ({ name: String(n.name?.value ?? ''), description: String(n.description?.value ?? '') }));
}

test('读屏只播报一次「预览」:名称带「，预览」,描述是不带预览后缀的路径(悬停 title 仍带);转常驻后描述不变', async () => {
  const { main } = await launch();
  await clickFile(main, 'a.ts');
  // 描述 = 路径(以 /a.ts 结尾,不带「（预览）」);悬停 title 仍带
  const aPath = expect.stringMatching(/^\/.*\/a\.ts$/);
  await expect(editorTab(main, 'a.ts')).toHaveAttribute('title', /\/a\.ts.*(预览|preview|미리보기)/);
  await expect.poll(() => axTabs(main)).toEqual([{ name: expect.stringMatching(/^a\.ts(, preview|，预览|, 미리보기)$/), description: aPath }]);
  await editorTab(main, 'a.ts').dblclick();
  await expect.poll(() => isItalic(main, 'a.ts')).toBe(false);
  await expect.poll(() => axTabs(main)).toEqual([{ name: 'a.ts', description: aPath }]);
});

// 第 193 轮:无标题 tab 悬停就是名称,描述若取它会把标题读两遍;显式空 aria-description 后 Chromium 不回退到 title(VSCode 无标题
// tab 无描述)。有路径的 tab 不变;变脏后描述是「未保存的更改」(aria-describedby 优先)。
test('无标题 tab 读屏描述为空(不重复标题),有路径 tab 描述仍是路径,脏的无标题 tab 描述是未保存', async () => {
  const { main } = await launch();
  await clickFile(main, 'a.ts');
  await editorTab(main, 'a.ts').dblclick();
  await expect.poll(() => isItalic(main, 'a.ts')).toBe(false);
  await main.keyboard.press('ControlOrMeta+n');
  const untitledName = /^(Untitled-1|无标题-1|제목 없음-1)$/;
  const all = /\.ts\b|^(Untitled-1|无标题-1|제목 없음-1)$/;
  await expect(main.getByRole('tab', { name: untitledName })).toHaveAttribute('title', untitledName);
  await expect
    .poll(() => axTabs(main, all))
    .toEqual([
      { name: 'a.ts', description: expect.stringMatching(/^\/.*\/a\.ts$/) },
      { name: expect.stringMatching(untitledName), description: '' },
    ]);
  await main.keyboard.type('x');
  await expect
    .poll(async () => (await axTabs(main, untitledName))[0]?.description)
    .toMatch(/^(未保存的更改|Unsaved changes|저장되지 않은 변경 사항)$/);
});

test('编辑后转常驻:斜体消失,再单击别的文件新增 tab', async () => {
  const { main } = await launch();
  await clickFile(main, 'a.ts');
  const content = main.locator('.cm-content').first();
  await expect(content).toBeVisible({ timeout: 10_000 });
  await content.click();
  await main.keyboard.type('x');
  await expect.poll(() => isItalic(main, 'a.ts')).toBe(false);
  await clickFile(main, 'b.ts');
  await expect(tabs(main)).toHaveCount(2);
  expect(await isItalic(main, 'b.ts')).toBe(true);
});

test('双击 tab 固定;资源管理器双击文件常驻', async () => {
  const { main } = await launch();
  await clickFile(main, 'a.ts');
  await editorTab(main, 'a.ts').dblclick();
  await expect.poll(() => isItalic(main, 'a.ts')).toBe(false);
  // 常驻后读屏名称去掉「, 预览」
  await expect(main.getByRole('tab', { name: 'a.ts', exact: true })).toHaveCount(1);
  await clickFile(main, 'b.ts');
  await expect(tabs(main)).toHaveCount(2);
  // 双击预览中的 b.ts 文件 → 常驻;再单击 c.md 新增
  await fileRow(main, 'b.ts').dblclick();
  await expect.poll(() => isItalic(main, 'b.ts')).toBe(false);
  await clickFile(main, 'c.md');
  await expect(tabs(main)).toHaveCount(3);
});

test('预览 tab 右键「关闭其他」→ 留下的它转常驻,再单击别的文件新增 tab 而不替换它', async () => {
  const { main } = await launch();
  await fileRow(main, 'a.ts').dblclick();
  await expect(tabs(main)).toHaveCount(1, { timeout: 10_000 });
  await clickFile(main, 'b.ts');
  await expect(tabs(main)).toHaveCount(2);
  expect(await isItalic(main, 'b.ts')).toBe(true);
  await editorTab(main, 'b.ts').click({ button: 'right' });
  await main.getByRole('menuitem', { name: /^(关闭其他|Close Others|기타 항목 닫기)$/ }).click();
  await expect(tabs(main)).toHaveCount(1);
  await expect.poll(() => isItalic(main, 'b.ts')).toBe(false);
  await clickFile(main, 'c.md');
  await expect(tabs(main)).toHaveCount(2);
  await expect(tabs(main).filter({ hasText: 'b.ts' })).toHaveCount(1);
});

// 第 229 轮:组内移动到别的位置即转常驻(VSCode doMoveEditorInsideGroup 移动后 pin),再单击别的文件不替换它
test('预览 tab 左移(移动编辑器命令)→ 转常驻,再单击别的文件新增 tab 而不替换它', async () => {
  const { main } = await launch();
  await fileRow(main, 'a.ts').dblclick();
  await expect(tabs(main)).toHaveCount(1, { timeout: 10_000 });
  await clickFile(main, 'c.md');
  expect(await isItalic(main, 'c.md')).toBe(true);
  expect(await main.evaluate(() => globalThis.__continuoTest!.executeCommand('workbench.action.moveEditorLeftInGroup'))).toBe(true);
  await expect(tabs(main).first()).toContainText('c.md');
  await expect.poll(() => isItalic(main, 'c.md')).toBe(false);
  await clickFile(main, 'b.ts');
  await expect(tabs(main)).toHaveCount(3);
  await expect(tabs(main).filter({ hasText: 'c.md' })).toHaveCount(1);
});

test('设置关闭(编辑器设置页)→ 单击也常驻,已有预览 tab 转常驻', async () => {
  const { main } = await launch();
  await clickFile(main, 'a.ts');
  expect(await isItalic(main, 'a.ts')).toBe(true);
  await main.getByRole('button', { name: SETTINGS }).click();
  const nav = main.getByRole('navigation', { name: SETTINGS_NAV });
  await expect(nav).toBeVisible({ timeout: 10_000 });
  await nav.getByRole('button', { name: EDITOR_TAB }).click();
  const toggle = main.getByRole('switch', { name: ENABLE_PREVIEW });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect.poll(() => main.evaluate(() => globalThis.__continuoTest!.getSettingValue('workbench.editor.enablePreview'))).toBe(false);
  await main.getByRole('button', { name: CLOSE_SETTINGS }).click();
  // 设置页打开时侧栏收起;限定活动栏(设置页导航里也有同名「资源管理器」分类按钮)
  await main.locator('[data-workbench-part="activitybar"]').getByRole('button', EXPLORER_SHOW).click();
  await clickFile(main, 'b.ts');
  await expect(tabs(main)).toHaveCount(2);
  expect(await isItalic(main, 'a.ts')).toBe(false);
  expect(await isItalic(main, 'b.ts')).toBe(false);
});

test('重启后预览 tab 仍是预览(常驻 tab 仍常驻),再单击别的文件替换它', async () => {
  test.setTimeout(90_000);
  let { app, main } = await launch();
  await fileRow(main, 'a.ts').dblclick();
  await expect(tabs(main)).toHaveCount(1, { timeout: 10_000 });
  await clickFile(main, 'b.ts');
  await expect(tabs(main)).toHaveCount(2);
  await main.waitForTimeout(800); // 会话自动保存去抖落盘
  await closeDiscardingUnsaved(app);
  apps.splice(apps.indexOf(app), 1);

  ({ app, main } = await launch());
  await expect(tabs(main)).toHaveCount(2, { timeout: 10_000 });
  await expect.poll(() => isItalic(main, 'b.ts')).toBe(true);
  expect(await isItalic(main, 'a.ts')).toBe(false);
  await clickFile(main, 'c.md');
  await expect(tabs(main)).toHaveCount(2);
  await expect(tabs(main).filter({ hasText: 'b.ts' })).toHaveCount(0);
});

test('读盘慢时快速连点两个文件:只剩后一个预览 tab,前一个读完不以常驻插进后台(VSCode 同)', async () => {
  writeFileSync(path.join(workspace, 'huge.txt'), 'huge\n'.repeat(1000));
  const { app, main } = await launch();
  // 给 huge.txt 的读盘注入 1.5s 延迟:包住主进程已注册的 fs:read-file invoke 处理(Electron ipcMain 内部表,
  // 仅本测试进程内生效,不改产品代码)。
  const wrapped = await app.evaluate(({ ipcMain }) => {
    const table = (ipcMain as unknown as { _invokeHandlers?: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
    const orig = table?.get('fs:read-file');
    if (table === undefined || orig === undefined) return false;
    table.set('fs:read-file', async (...args: unknown[]) => {
      if (JSON.stringify(args.slice(1)).includes('huge.txt')) await new Promise((r) => setTimeout(r, 1500));
      return orig(...args);
    });
    return true;
  });
  expect(wrapped).toBe(true);
  const huge = fileRow(main, 'huge.txt');
  await expect(huge).toBeVisible({ timeout: 10_000 });
  await huge.click();
  await fileRow(main, 'a.ts').click();
  await expect(tabs(main).filter({ hasText: 'a.ts' })).toHaveCount(1, { timeout: 10_000 });
  await main.waitForTimeout(2500); // huge.txt 的读盘已完成
  await expect(tabs(main)).toHaveCount(1);
  await expect(tabs(main).first()).toContainText('a.ts');
  expect(await isItalic(main, 'a.ts')).toBe(true);
});

test('搜索结果 F4 / ⇧F4 以预览方式打开:逐个跳过多个文件后只剩一个预览 tab', async () => {
  const { main } = await launch();
  await main.keyboard.press('ControlOrMeta+Shift+KeyF');
  const input = main.getByRole('textbox', { name: /^(搜索|Search|검색)$/ });
  await expect(input).toBeActiveElement({ timeout: 10_000 });
  await input.fill('//');
  await expect(main.getByRole('tree', { name: /^(搜索结果|Search results|검색 결과)$/ }).getByRole('treeitem')).toHaveCount(6, {
    timeout: 10_000,
  });
  const active = () => main.evaluate(() => globalThis.__continuoTest!.getEditorActiveTabId());
  for (const name of ['a.ts', 'b.ts', 'c.md']) {
    await main.evaluate(() => globalThis.__continuoTest!.executeCommand('search.action.focusNextSearchResult'));
    await expect.poll(active, { timeout: 10_000 }).toMatch(new RegExp(`${name.replace('.', '\\.')}$`));
    await expect(tabs(main)).toHaveCount(1);
    await expect.poll(() => isItalic(main, name)).toBe(true);
  }
  await main.evaluate(() => globalThis.__continuoTest!.executeCommand('search.action.focusPreviousSearchResult'));
  await expect.poll(active, { timeout: 10_000 }).toMatch(/b\.ts$/);
  await expect(tabs(main)).toHaveCount(1);
  expect(await isItalic(main, 'b.ts')).toBe(true);
});
