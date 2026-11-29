// 状态栏分支项(VSCode git 扩展 CheckoutStatusBar,只读):夹具仓库里切分支 → 分支名随刷新更新;detached HEAD → 短 SHA;
// 非 git 目录不显示。BDD: src/__tests__/statusbar-git-branch/
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { waitForAppReady } from './helpers/app-ready';

function gitIn(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.email=e2e@example.invalid', '-c', 'user.name=e2e', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
  });
}

const tmp: string[] = [];
const temp = (prefix: string): string => {
  const d = mkdtempSync(path.join(tmpdir(), prefix));
  tmp.push(d);
  return d;
};
test.afterAll(() => {
  for (const d of tmp) rmSync(d, { recursive: true, force: true });
});

test('切分支后分支名更新;detached HEAD 显示短 SHA', async () => {
  test.setTimeout(90_000);
  const ud = temp('sgb-ud-');
  const repo = temp('sgb-repo-');
  writeFileSync(path.join(repo, 'a.ts'), 'a\n');
  gitIn(repo, 'init', '-q', '-b', 'main');
  gitIn(repo, 'add', '.');
  gitIn(repo, 'commit', '-q', '-m', 'init');
  seedExplorerJson(ud, { root: repo });
  const app = await launchContinuo(ud);
  try {
    const win = await app.firstWindow();
    await waitForAppReady(win);
    const item = win.locator('footer [data-statusbar-git-branch]');
    await expect(item).toHaveText('main', { timeout: 10_000 });
    await expect(item).toHaveAttribute('aria-label', /^(Git branch: main|Git 分支：main|Git 분기: main)$/);

    // 不经窗口获焦,只靠根内 fs 变化(.git/HEAD 改写)刷新
    const t0 = Date.now();
    gitIn(repo, 'checkout', '-q', '-b', 'feature/x');
    await expect(item).toHaveText('feature/x', { timeout: 5_000 });
    console.log(`[sgb] branch switch → status bar ${Date.now() - t0}ms`);

    const sha = gitIn(repo, 'rev-parse', 'HEAD').trim();
    gitIn(repo, 'checkout', '-q', '--detach');
    await expect(item).toHaveText(sha.slice(0, 8), { timeout: 5_000 });
    await expect(item).toHaveAttribute('aria-label', new RegExp(`${sha.slice(0, 8)}$`));
  } finally {
    await closeDiscardingUnsaved(app);
  }
});

test('非 git 目录不显示分支项', async () => {
  test.setTimeout(60_000);
  const ud = temp('sgb-ud2-');
  const plain = temp('sgb-plain-');
  writeFileSync(path.join(plain, 'a.ts'), 'a\n');
  seedExplorerJson(ud, { root: plain });
  const app = await launchContinuo(ud);
  try {
    const win = await app.firstWindow();
    await waitForAppReady(win);
    await expect(win.locator('footer')).toContainText(path.basename(plain), { timeout: 10_000 });
    // 给 git 查询留足时间再断言不存在
    await win.waitForTimeout(1500);
    await expect(win.locator('footer [data-statusbar-git-branch]')).toHaveCount(0);
  } finally {
    await closeDiscardingUnsaved(app);
  }
});

// 第八十二轮审计 A 组:克隆空仓库(`## No commits yet on main...origin/main [gone]`)此前显示「No」
test('克隆空仓库:显示分支名而不是「No」', async () => {
  test.setTimeout(60_000);
  const ud = temp('sgb-ud3-');
  const origin = temp('sgb-origin-');
  const clone = path.join(temp('sgb-clone-'), 'repo');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  execFileSync('git', ['clone', '-q', origin, clone], { stdio: 'ignore' });
  writeFileSync(path.join(clone, 'a.ts'), 'a\n');
  seedExplorerJson(ud, { root: clone });
  const app = await launchContinuo(ud);
  try {
    const win = await app.firstWindow();
    await waitForAppReady(win);
    await expect(win.locator('footer [data-statusbar-git-branch]')).toHaveText('main', { timeout: 10_000 });
  } finally {
    await closeDiscardingUnsaved(app);
  }
});

// 变基进行中:VSCode CheckoutStatusBar 追加「(Rebasing)」;这里显示变基前的分支名 + 标注(三语)
test('变基中:分支名 + (Rebasing);中止后恢复', async () => {
  test.setTimeout(90_000);
  const ud = temp('sgb-ud4-');
  const repo = temp('sgb-rebase-');
  gitIn(repo, 'init', '-q', '-b', 'main');
  writeFileSync(path.join(repo, 'a.ts'), 'base\n');
  gitIn(repo, 'add', '.');
  gitIn(repo, 'commit', '-q', '-m', 'base');
  gitIn(repo, 'checkout', '-q', '-b', 'topic');
  writeFileSync(path.join(repo, 'a.ts'), 'topic\n');
  gitIn(repo, 'commit', '-q', '-am', 'topic');
  gitIn(repo, 'checkout', '-q', 'main');
  writeFileSync(path.join(repo, 'a.ts'), 'main\n');
  gitIn(repo, 'commit', '-q', '-am', 'main');
  gitIn(repo, 'checkout', '-q', 'topic');
  seedExplorerJson(ud, { root: repo });
  const app = await launchContinuo(ud);
  try {
    const win = await app.firstWindow();
    await waitForAppReady(win);
    const item = win.locator('footer [data-statusbar-git-branch]');
    await expect(item).toHaveText('topic', { timeout: 10_000 });
    expect(() => gitIn(repo, '-c', 'core.editor=true', 'rebase', 'main')).toThrow(); // 停在冲突
    await expect(item).toHaveText(/^topic( \(Rebasing\)|（变基中）| \(리베이스 중\))$/, { timeout: 5_000 });
    await expect(item).toHaveAttribute('aria-label', /topic( \(Rebasing\)|（变基中）| \(리베이스 중\))$/);
    gitIn(repo, 'rebase', '--abort');
    await expect(item).toHaveText('topic', { timeout: 5_000 });
  } finally {
    await closeDiscardingUnsaved(app);
  }
});
