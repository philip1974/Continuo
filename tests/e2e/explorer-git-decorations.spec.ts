// 资源管理器 git 状态装饰(VSCode git 扩展同款):临时 git 仓库里改文件 → M、新文件 → U、.gitignore 命中 → 置灰、
// 文件夹继承子项颜色(无字母);点文件默认可见、.git 不可见;关掉 explorer.decorations.* 后装饰消失;不触发窗口获焦地换根
//(打开最近 → 子目录 / 另一仓库 / 回原仓库;关闭文件夹后从「未打开文件夹」首次打开)后装饰照常出现。
// BDD: src/__tests__/explorer-git-decorations/
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, expect } from './fixtures/with-workspace';
import {
  EXPLORER_CLOSE_FOLDER,
  EXPLORER_NO_FOLDER_OPEN,
  explorerMoreActionsButton,
  explorerSidebar,
  explorerRow as row,
  explorerRowName as nameOf,
  explorerTreeItem,
} from './helpers/explorer';
import { waitForAppReady, waitForTestHooks } from './helpers/app-ready';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { EDITOR_TABS } from './helpers/editor';
import { expectPageOsFocus, markFocusUnverified } from './helpers/os-focus';

function gitIn(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'user.email=e2e@example.invalid', '-c', 'user.name=e2e', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    stdio: 'ignore',
  });
}

test('git 状态:M / U / 置灰 / 文件夹继承;关掉设置后消失', async ({ window, workspaceRoot }) => {
  // 真实焦点语义(窗口获焦刷新不被模拟焦点干扰)
  try {
    const cdp = await window.context().newCDPSession(window);
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  } catch {
    // Electron 某些版本不支持该 CDP 域:不影响本用例(刷新也由 fs 变化触发)
  }
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.email=e2e@example.invalid', '-c', 'user.name=e2e', '-c', 'commit.gpgsign=false', ...args], {
      cwd: workspaceRoot,
      stdio: 'ignore',
    });
  writeFileSync(path.join(workspaceRoot, '.gitignore'), '*.log\n');
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'init');

  await expect(explorerTreeItem(window, /^README\.md$/)).toBeVisible({ timeout: 10_000 });
  // 点文件默认可见;.git 不可见
  await expect(row(window, '.gitignore')).toBeVisible({ timeout: 10_000 });
  await expect(row(window, '.git')).toHaveCount(0);

  await row(window, 'src').click();
  await expect(row(window, 'a.ts')).toBeVisible();

  writeFileSync(path.join(workspaceRoot, 'src/a.ts'), 'export const a = 2;\n');
  writeFileSync(path.join(workspaceRoot, 'src/new.ts'), 'x\n');
  writeFileSync(path.join(workspaceRoot, 'debug.log'), 'log\n');

  await expect(nameOf(window, 'a.ts')).toHaveClass(/\btext-git-modified\b/, { timeout: 10_000 });
  await expect(row(window, 'a.ts')).toContainText(/M$/);
  await expect(nameOf(window, 'new.ts')).toHaveClass(/\btext-git-untracked\b/, { timeout: 10_000 });
  await expect(row(window, 'new.ts')).toContainText(/U$/);
  await expect(nameOf(window, 'debug.log')).toHaveClass(/\btext-git-ignored\b/, { timeout: 10_000 });
  await expect(row(window, 'debug.log')).not.toContainText(/[MU]$/);
  // 文件夹继承(修改优先于未跟踪),无字母
  await expect(nameOf(window, 'src')).toHaveClass(/\btext-git-modified\b/);
  await expect(row(window, 'src')).not.toContainText(/M$/);
  await expect(nameOf(window, 'README.md')).not.toHaveClass(/text-git-/);
  // 颜色真的生效(text-git-* 已生成,暗色 = VSCode gitDecoration.modifiedResourceForeground #e2c08d)
  await expect
    .poll(() => nameOf(window, 'a.ts').evaluate((el) => getComputedStyle(el).color))
    .toBe('rgb(226, 192, 141)');

  // 关掉两项设置 → 装饰消失
  await waitForTestHooks(window);
  await window.evaluate(() => {
    const t = globalThis.__continuoTest!;
    t.setSettingValue('explorer.decorations.colors', false);
    t.setSettingValue('explorer.decorations.badges', false);
  });
  await expect(nameOf(window, 'a.ts')).not.toHaveClass(/text-git-/, { timeout: 5_000 });
  await expect(row(window, 'a.ts')).not.toContainText(/M$/);
  await expect(nameOf(window, 'src')).not.toHaveClass(/text-git-/);
  await expect(nameOf(window, 'debug.log')).not.toHaveClass(/text-git-/);
});

// 第 227 轮 B 组:大小写不敏感卷(macOS 默认)上只改了名字大小写(git 仍记 `src/a.ts`,磁盘是 `Src/A.ts`),此前无装饰
test('磁盘名与 git 记录只差大小写:文件照常 M、文件夹继承', async ({ window, workspaceRoot }) => {
  test.skip(!existsSync(path.join(workspaceRoot, 'readme.md')), 'needs a case-insensitive volume');
  const git = (...args: string[]) => gitIn(workspaceRoot, ...args);
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  renameSync(path.join(workspaceRoot, 'src'), path.join(workspaceRoot, 'Src'));
  renameSync(path.join(workspaceRoot, 'Src', 'a.ts'), path.join(workspaceRoot, 'Src', 'A.ts'));
  writeFileSync(path.join(workspaceRoot, 'Src', 'A.ts'), 'export const a = 2;\n');

  await expect(row(window, 'Src')).toBeVisible({ timeout: 10_000 });
  await row(window, 'Src').click();
  await expect(row(window, 'A.ts')).toBeVisible({ timeout: 10_000 });
  await expect(nameOf(window, 'A.ts')).toHaveClass(/\btext-git-modified\b/, { timeout: 10_000 });
  await expect(row(window, 'A.ts')).toContainText(/M$/);
  await expect(nameOf(window, 'Src')).toHaveClass(/\btext-git-modified\b/);
  await expect(nameOf(window, 'b.ts')).not.toHaveClass(/text-git-/);
});

// 第 299 轮 B 组:POSIX 上反斜杠是文件名里的普通字符。此前查询键把它换成 `/`:根下未改的 `a\b.ts` 挂上 `a/b.ts` 的 M
//(资源管理器与 tab 都是),未跟踪的 `n\m.ts` 无装饰
test('文件名含反斜杠(POSIX):装饰不挂到同形的 `a/b.ts` 上;未跟踪的照常 U(资源管理器 + tab)', async ({
  window,
  workspaceRoot,
}) => {
  test.skip(process.platform === 'win32', 'backslash is a path separator on Windows');
  const git = (...args: string[]) => gitIn(workspaceRoot, ...args);
  mkdirSync(path.join(workspaceRoot, 'a'));
  writeFileSync(path.join(workspaceRoot, 'a', 'b.ts'), '1\n');
  writeFileSync(path.join(workspaceRoot, 'a\\b.ts'), '1\n');
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  writeFileSync(path.join(workspaceRoot, 'a', 'b.ts'), '2\n');
  writeFileSync(path.join(workspaceRoot, 'n\\m.ts'), 'x\n');

  // 文件夹 a 继承 a/b.ts 的修改色 → 快照已到
  await expect(nameOf(window, 'a')).toHaveClass(/\btext-git-modified\b/, { timeout: 10_000 });
  await expect(nameOf(window, 'n\\m.ts')).toHaveClass(/\btext-git-untracked\b/, { timeout: 10_000 });
  await expect(row(window, 'n\\m.ts')).toContainText(/U$/);
  await expect(nameOf(window, 'a\\b.ts')).not.toHaveClass(/text-git-/);
  await expect(row(window, 'a\\b.ts')).not.toContainText(/M$/);

  const tab = (name: string) =>
    window
      .getByRole('tablist', { name: EDITOR_TABS })
      .locator('div.wm-tab-nav-item')
      .filter({ hasText: new RegExp(`^${name.replace(/[.\\]/g, '\\$&')}`) })
      .first();
  await row(window, 'a\\b.ts').dblclick();
  await expect(tab('a\\b.ts')).toBeVisible({ timeout: 10_000 });
  await row(window, 'n\\m.ts').dblclick();
  await expect(tab('n\\m.ts').locator('[data-git-letter]')).toHaveText('U', { timeout: 10_000 });
  await expect(tab('a\\b.ts').locator('[data-git-letter]')).toHaveCount(0);
  await expect(tab('a\\b.ts').locator('[data-git-title]')).toHaveCount(0);
});

// 第 299 轮 B 组:git 把指向目录的符号链接当文件列(`?? linkdir`)、嵌套仓库列成 `?? nested/`;资源管理器把它们当文件夹显示。
// 自身就是条目、无子项冒泡 → 同文件显示 U 与「未跟踪」提示(VSCode decorationsService:非 containsChildren 用文字徽标);
// 此前只着色,无字母、title 与读屏无状态。
// 第 300 轮 A1:子模块(有新提交,` M mod`)→ S + 子模块色 + 「子模块」(VSCode collectSubmoduleDecorationData 覆盖为
// { badge: 'S', tooltip: 'Submodule' },此前显示 M /「已修改」);嵌套仓库(`?? nested/`,带尾斜杠)只着色、无字母无提示
//(VSCode 资源 URI 带尾斜杠与文件夹 URI 不匹配;第 116 轮登记)
test('未跟踪符号链接 U / 子模块 S 与状态提示;嵌套仓库只着色', async ({ window, workspaceRoot }) => {
  test.skip(process.platform === 'win32', 'symlinks need privileges on Windows');
  const git = (...args: string[]) => gitIn(workspaceRoot, ...args);
  const subSrc = mkdtempSync(path.join(tmpdir(), 'gd-subsrc-'));
  try {
    writeFileSync(path.join(subSrc, 's.ts'), '1\n');
    gitIn(subSrc, 'init', '-q');
    gitIn(subSrc, 'add', '.');
    gitIn(subSrc, 'commit', '-q', '-m', 'init');
    mkdirSync(path.join(workspaceRoot, 'real'));
    writeFileSync(path.join(workspaceRoot, 'real', 'x.ts'), '1\n');
    git('init', '-q');
    git('add', '.');
    git('commit', '-q', '-m', 'init');
    git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', subSrc, 'mod');
    git('commit', '-q', '-m', 'sub');
    gitIn(path.join(workspaceRoot, 'mod'), 'commit', '-q', '--allow-empty', '-m', 'ahead');
    symlinkSync('real', path.join(workspaceRoot, 'linkdir'));
    const nested = path.join(workspaceRoot, 'nested');
    mkdirSync(nested);
    writeFileSync(path.join(nested, 'in.ts'), '1\n');
    gitIn(nested, 'init', '-q');
    gitIn(nested, 'add', '.');
    gitIn(nested, 'commit', '-q', '-m', 'init');

    await expect(nameOf(window, 'linkdir')).toHaveClass(/\btext-git-untracked\b/, { timeout: 10_000 });
    await expect(row(window, 'linkdir')).toHaveAttribute('title', /· (未跟踪|Untracked|추적되지 않음)$/);
    await expect(row(window, 'linkdir').locator(':scope > [aria-hidden="true"]', { hasText: /^U$/ })).toHaveCount(1);
    await expect(row(window, 'linkdir')).toContainText(/, (未跟踪|Untracked|추적되지 않음)/);

    await expect(nameOf(window, 'mod')).toHaveClass(/\btext-git-submodule\b/, { timeout: 10_000 });
    await expect(row(window, 'mod')).toHaveAttribute('title', /· (子模块|Submodule|서브모듈)$/);
    await expect(row(window, 'mod').locator(':scope > [aria-hidden="true"]', { hasText: /^S$/ })).toHaveCount(1);
    await expect(row(window, 'mod')).toContainText(/, (子模块|Submodule|서브모듈)/);
    await expect(row(window, 'mod').locator(':scope > [aria-hidden="true"]', { hasText: /^M$/ })).toHaveCount(0);

    await expect(nameOf(window, 'nested')).toHaveClass(/\btext-git-untracked\b/, { timeout: 10_000 });
    await expect(row(window, 'nested')).not.toHaveAttribute('title', /· /);
    await expect(row(window, 'nested').locator(':scope > [aria-hidden="true"]', { hasText: /^U$/ })).toHaveCount(0);
  } finally {
    rmSync(subSrc, { recursive: true, force: true });
  }
  // 仅子项冒泡的文件夹维持只着色
  writeFileSync(path.join(workspaceRoot, 'real', 'x.ts'), '2\n');
  await expect(nameOf(window, 'real')).toHaveClass(/\btext-git-modified\b/, { timeout: 10_000 });
  await expect(row(window, 'real')).not.toHaveAttribute('title', /· /);
  await expect(row(window, 'real').locator(':scope > [aria-hidden="true"]', { hasText: /^M$/ })).toHaveCount(0);
});

test('不触发窗口获焦地换根(打开最近 / 首次打开):新根的装饰随即出现', async () => {
  test.setTimeout(120_000);
  const tmp: string[] = [];
  const temp = (prefix: string) => {
    const d = mkdtempSync(path.join(tmpdir(), prefix));
    tmp.push(d);
    return d;
  };
  const ud = temp('ui106-gd-ud-');
  const repoA = temp('ui106-gd-a-');
  const repoB = temp('ui106-gd-b-');
  const sub = path.join(repoA, 'pkgsub');
  mkdirSync(sub);
  writeFileSync(path.join(repoA, 'top.ts'), '1\n');
  writeFileSync(path.join(sub, 'inner.ts'), '1\n');
  writeFileSync(path.join(repoB, 'tracked.ts'), '1\n');
  for (const r of [repoA, repoB]) {
    gitIn(r, 'init', '-q');
    gitIn(r, 'add', '.');
    gitIn(r, 'commit', '-q', '-m', 'init');
  }
  writeFileSync(path.join(repoA, 'top.ts'), '2\n');
  writeFileSync(path.join(sub, 'inner.ts'), '2\n');
  writeFileSync(path.join(repoB, 'fresh.ts'), 'x\n');
  seedExplorerJson(ud, { root: repoA, recentRoots: [repoA, sub, repoB] });

  const app = await launchContinuo(ud);
  try {
    const win = await app.firstWindow();
    await waitForAppReady(win);
    const cdp = await win.context().newCDPSession(win);
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.focus());
    // 窗口先拿到系统焦点,之后才没有 focus 事件可发(应用不在前台时,别的应用退出 / 让出前台会把焦点交回本窗口、发 focus 事件,
    // 与换根无关)。拿不到(已记 annotation、进汇总)→ 跳过末尾的 focus 计数断言,装饰断言照常
    const osFocused = await expectPageOsFocus(app, win);
    await expect(nameOf(win, 'top.ts')).toHaveClass(/\btext-git-modified\b/, { timeout: 15_000 });
    // 之后不再有窗口 focus 事件:换根后的装饰只能来自换根本身的查询。用例里的点击走 CDP 派发,不激活窗口、不产生 focus 事件;
    // blur 计数:中途被别的应用抢走前台(之后再拿回会发 focus)时计数断言不成立
    await win.evaluate(() => {
      const g = globalThis as { __e2eWindowFocusCount?: number; __e2eWindowBlurCount?: number };
      g.__e2eWindowFocusCount = 0;
      g.__e2eWindowBlurCount = 0;
      window.addEventListener('focus', () => (g.__e2eWindowFocusCount! += 1));
      window.addEventListener('blur', () => (g.__e2eWindowBlurCount! += 1));
    });

    const openRecent = async (dir: string) => {
      await explorerMoreActionsButton(win).click();
      // 菜单项名称「名称，父路径」:按开头的名称精确匹配(子目录项的父路径里也含仓库名)
      await win.getByRole('menuitem', { name: new RegExp(`^${path.basename(dir)}[，,]`) }).click();
    };
    // 装饰须在 fs 变化 / 获焦刷新之外出现:5s 内(此前要等到获焦或文件变化)
    const DECO_TIMEOUT = 5_000;

    await openRecent(sub);
    await expect(row(win, 'inner.ts')).toBeVisible({ timeout: 10_000 });
    await expect(nameOf(win, 'inner.ts')).toHaveClass(/\btext-git-modified\b/, { timeout: DECO_TIMEOUT });

    await openRecent(repoB);
    await expect(row(win, 'fresh.ts')).toBeVisible({ timeout: 10_000 });
    await expect(nameOf(win, 'fresh.ts')).toHaveClass(/\btext-git-untracked\b/, { timeout: DECO_TIMEOUT });
    await expect(nameOf(win, 'tracked.ts')).not.toHaveClass(/text-git-/);

    await openRecent(repoA);
    await expect(row(win, 'top.ts')).toBeVisible({ timeout: 10_000 });
    await expect(nameOf(win, 'top.ts')).toHaveClass(/\btext-git-modified\b/, { timeout: DECO_TIMEOUT });

    // 关闭文件夹 → 从「未打开文件夹」的最近列表首次打开
    await explorerMoreActionsButton(win).click();
    await win.getByRole('menu').getByRole('menuitem', { name: EXPLORER_CLOSE_FOLDER }).click();
    await expect(explorerSidebar(win).getByText(EXPLORER_NO_FOLDER_OPEN)).toBeVisible({ timeout: 5_000 });
    await explorerSidebar(win)
      .getByRole('button', { name: new RegExp(`^${path.basename(repoB)}[，,]`) })
      .click();
    await expect(row(win, 'fresh.ts')).toBeVisible({ timeout: 10_000 });
    await expect(nameOf(win, 'fresh.ts')).toHaveClass(/\btext-git-untracked\b/, { timeout: DECO_TIMEOUT });

    const counts = await win.evaluate(() => {
      const g = globalThis as { __e2eWindowFocusCount?: number; __e2eWindowBlurCount?: number };
      return { focus: g.__e2eWindowFocusCount, blur: g.__e2eWindowBlurCount };
    });
    // 开头没拿到系统焦点的已记未验证
    if (osFocused && counts.blur === 0) expect(counts.focus).toBe(0);
    else if (osFocused) markFocusUnverified('中途失去系统焦点(别的应用抢到前台),未验证换根不触发窗口获焦');
  } finally {
    await closeDiscardingUnsaved(app).catch(() => undefined);
    for (const d of tmp) rmSync(d, { recursive: true, force: true });
  }
});

// 第 116 轮 B 组:未跟踪目录里的嵌套仓库,其已提交文件此前被标 U;未跟踪目录下的空目录此前着未跟踪色(VSCode -uall 语义)
test('未跟踪目录:嵌套仓库只给目录本身着色、其内文件无装饰;空目录不着色,含文件的子目录与文件照常', async () => {
  test.setTimeout(90_000);
  const tmp: string[] = [];
  const temp = (prefix: string) => {
    const d = mkdtempSync(path.join(tmpdir(), prefix));
    tmp.push(d);
    return d;
  };
  const ud = temp('ui374-gd-ud-');
  const repo = temp('ui374-gd-repo-');
  writeFileSync(path.join(repo, 'top.ts'), '1\n');
  gitIn(repo, 'init', '-q');
  gitIn(repo, 'add', '.');
  gitIn(repo, 'commit', '-q', '-m', 'init');
  const fresh = path.join(repo, 'fresh');
  mkdirSync(path.join(fresh, 'emptydir'), { recursive: true });
  mkdirSync(path.join(fresh, 'withfile'));
  writeFileSync(path.join(fresh, 'withfile', 'w.ts'), 'x\n');
  const nested = path.join(fresh, 'nestedrepo');
  mkdirSync(nested);
  writeFileSync(path.join(nested, 'committed.ts'), 'x\n');
  gitIn(nested, 'init', '-q');
  gitIn(nested, 'add', '.');
  gitIn(nested, 'commit', '-q', '-m', 'n');
  seedExplorerJson(ud, { root: repo });
  const app = await launchContinuo(ud);
  try {
    const win = await app.firstWindow();
    await waitForAppReady(win);
    await expect(nameOf(win, 'fresh')).toHaveClass(/\btext-git-untracked\b/, { timeout: 15_000 });
    await row(win, 'fresh').click();
    await expect(row(win, 'nestedrepo')).toBeVisible({ timeout: 10_000 });
    await expect(nameOf(win, 'nestedrepo')).toHaveClass(/\btext-git-untracked\b/);
    await expect(nameOf(win, 'withfile')).toHaveClass(/\btext-git-untracked\b/);
    await expect(nameOf(win, 'emptydir')).not.toHaveClass(/text-git-/);
    await row(win, 'nestedrepo').click();
    await row(win, 'withfile').click();
    await expect(row(win, 'committed.ts')).toBeVisible({ timeout: 10_000 });
    await expect(row(win, 'w.ts')).toBeVisible({ timeout: 10_000 });
    await expect(nameOf(win, 'w.ts')).toHaveClass(/\btext-git-untracked\b/);
    await expect(row(win, 'w.ts')).toContainText(/U$/);
    await expect(nameOf(win, 'committed.ts')).not.toHaveClass(/text-git-/);
    await expect(row(win, 'committed.ts')).not.toContainText(/U$/);
  } finally {
    await closeDiscardingUnsaved(app).catch(() => undefined);
    for (const d of tmp) rmSync(d, { recursive: true, force: true });
  }
});

// 第 320 轮 B 组:工作区是仓库子目录时,改仓库根(工作区外)的 .gitignore 此前不刷新(工作区 fs watch 与 git 目录监听都看不到)
test('工作区是仓库子目录:改仓库根的 .gitignore 后,命中的文件由 U 变为忽略置灰', async () => {
  test.setTimeout(90_000);
  const tmp: string[] = [];
  const ud = mkdtempSync(path.join(tmpdir(), 'ui1043-gd-ud-'));
  tmp.push(ud);
  const base = mkdtempSync(path.join(tmpdir(), 'ui1043-gd-repo-'));
  tmp.push(base);
  const repo = path.join(base, 'r');
  const sub = path.join(repo, 'sub');
  mkdirSync(sub, { recursive: true });
  writeFileSync(path.join(sub, 'kept.ts'), '1\n');
  gitIn(repo, 'init', '-q');
  gitIn(repo, 'add', '.');
  gitIn(repo, 'commit', '-q', '-m', 'init');
  writeFileSync(path.join(sub, 'junk.log'), 'x\n');
  seedExplorerJson(ud, { root: sub });
  const app = await launchContinuo(ud);
  try {
    const win = await app.firstWindow();
    await waitForAppReady(win);
    await expect(nameOf(win, 'junk.log')).toHaveClass(/\btext-git-untracked\b/, { timeout: 15_000 });
    // 等启动期残留的防抖刷新(maxWait 2s)跑完:之后的刷新只能来自 .gitignore 变化本身
    await win.waitForTimeout(2_500);
    writeFileSync(path.join(repo, '.gitignore'), '*.log\n');
    await expect(nameOf(win, 'junk.log')).toHaveClass(/\btext-git-ignored\b/, { timeout: 5_000 });
    await expect(nameOf(win, 'kept.ts')).not.toHaveClass(/text-git-/);
  } finally {
    await closeDiscardingUnsaved(app).catch(() => undefined);
    for (const d of tmp) rmSync(d, { recursive: true, force: true });
  }
});
