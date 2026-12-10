// 状态栏分支项(VSCode git 扩展 CheckoutStatusBar,只读):夹具仓库里切分支 → 分支名随刷新更新;detached HEAD → 短 SHA;
// 非 git 目录不显示。BDD: src/__tests__/statusbar-git-branch/
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { waitForAppReady, waitForTestHooks } from './helpers/app-ready';
import { explorerRowName } from './helpers/explorer';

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

    // 不经窗口获焦,只靠 .git/HEAD 改写(git 目录监听 / 根内 fs 变化)刷新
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

// 第 116 轮 B 组:工作区是仓库子目录(`.git` 在根外)时,只改 `.git` 的 commit / checkout 此前要等获焦或工作区内文件变化才刷新
test('工作区是仓库子目录:commit 后装饰消失、checkout 新分支后分支名更新(不靠获焦)', async () => {
  test.setTimeout(90_000);
  const ud = temp('ui374-sgb-ud-');
  const repo = path.join(temp('ui374-sgb-'), 'a-repo');
  const sub = path.join(repo, 'sub');
  mkdirSync(sub, { recursive: true });
  writeFileSync(path.join(sub, 's.txt'), '1\n');
  gitIn(repo, 'init', '-q', '-b', 'main');
  gitIn(repo, 'add', '.');
  gitIn(repo, 'commit', '-q', '-m', 'init');
  writeFileSync(path.join(sub, 's.txt'), '2\n');
  seedExplorerJson(ud, { root: sub });
  const app = await launchContinuo(ud);
  try {
    const win = await app.firstWindow();
    await waitForAppReady(win);
    const item = win.locator('footer [data-statusbar-git-branch]');
    await expect(item).toHaveText('main', { timeout: 10_000 });
    const name = explorerRowName(win, 's.txt');
    await expect(name).toHaveClass(/\btext-git-modified\b/, { timeout: 10_000 });
    // 等启动期残留的防抖刷新(maxWait 2s)跑完:之后的刷新只能来自 commit / checkout 本身
    await win.waitForTimeout(2_500);
    // 此后不应有窗口 focus 事件参与刷新
    await win.evaluate(() => {
      const g = globalThis as { __e2eWindowFocusCount?: number };
      g.__e2eWindowFocusCount = 0;
      window.addEventListener('focus', () => (g.__e2eWindowFocusCount! += 1));
    });

    const t0 = Date.now();
    gitIn(repo, 'commit', '-q', '-am', 'x');
    await expect(name).not.toHaveClass(/text-git-/, { timeout: 5_000 });
    console.log(`[sgb] subdir commit → decoration cleared ${Date.now() - t0}ms`);

    const t1 = Date.now();
    gitIn(repo, 'checkout', '-q', '-b', 'feature/sub');
    await expect(item).toHaveText('feature/sub', { timeout: 5_000 });
    console.log(`[sgb] subdir checkout → status bar ${Date.now() - t1}ms`);
    const focusCount = await win.evaluate(() => (globalThis as { __e2eWindowFocusCount?: number }).__e2eWindowFocusCount);
    if (focusCount !== 0) test.info().annotations.push({ type: 'focus-unverified', description: `focus events: ${focusCount}` });
  } finally {
    await closeDiscardingUnsaved(app);
  }
});

// 第 171 轮 B 组:git status 失败一次(index 读不了 / 超时)此前与「不是仓库」同值,装饰与分支项一起被清空
test('git status 本轮失败(.git/index 读不了)→ 保留装饰与分支项;恢复后照常刷新', async () => {
  test.skip(process.platform === 'win32', 'chmod 000 在 Windows 上不生效');
  test.setTimeout(90_000);
  const ud = temp('sgb-ud-fail-');
  const repo = temp('sgb-fail-');
  writeFileSync(path.join(repo, 'a.ts'), 'a\n');
  gitIn(repo, 'init', '-q', '-b', 'main');
  gitIn(repo, 'add', '.');
  gitIn(repo, 'commit', '-q', '-m', 'init');
  writeFileSync(path.join(repo, 'a.ts'), 'a2\n');
  seedExplorerJson(ud, { root: repo });
  const index = path.join(repo, '.git', 'index');
  const app = await launchContinuo(ud);
  try {
    const win = await app.firstWindow();
    await waitForAppReady(win);
    const item = win.locator('footer [data-statusbar-git-branch]');
    await expect(item).toHaveText('main', { timeout: 10_000 });
    const name = (n: string) => explorerRowName(win, n);
    await expect(name('a.ts')).toHaveClass(/\btext-git-modified\b/, { timeout: 10_000 });

    chmodSync(index, 0o000);
    // 根内新文件 → fs 变化触发刷新(此轮 status 失败,b.ts 不会被标 U)
    writeFileSync(path.join(repo, 'b.ts'), 'b\n');
    await expect(name('b.ts')).toBeVisible({ timeout: 10_000 });
    await win.waitForTimeout(3_000); // 防抖(300ms,maxWait 2s)+ 查询
    await expect(name('a.ts')).toHaveClass(/\btext-git-modified\b/);
    await expect(item).toHaveText('main');
    await expect(name('b.ts')).not.toHaveClass(/text-git-/);

    chmodSync(index, 0o644);
    writeFileSync(path.join(repo, 'c.ts'), 'c\n');
    await expect(name('b.ts')).toHaveClass(/\btext-git-untracked\b/, { timeout: 10_000 });
    await expect(item).toHaveText('main');
  } finally {
    try {
      chmodSync(index, 0o644);
    } catch {
      // 夹具可能已删
    }
    await closeDiscardingUnsaved(app);
  }
});

// 第 320 轮 B 组:status 每次超过 10 秒被杀的慢仓库,此前按「本轮失败」只保留上一份(首次为空)→ 分支项永远不出现
test('git status 每次超时的慢仓库:超时后分支项照常出现(HEAD 单独读)', async () => {
  test.skip(process.platform === 'win32', '假 git 用 POSIX sh 脚本');
  test.setTimeout(90_000);
  const ud = temp('ui1043-sgb-ud-');
  const repo = temp('ui1043-sgb-slow-');
  const bin = temp('ui1043-sgb-bin-');
  writeFileSync(path.join(repo, 'a.ts'), 'a\n');
  gitIn(repo, 'init', '-q', '-b', 'slowmain');
  gitIn(repo, 'add', '.');
  gitIn(repo, 'commit', '-q', '-m', 'init');
  const realGit = (process.env['PATH'] ?? '')
    .split(path.delimiter)
    .map((d) => path.join(d, 'git'))
    .find((p) => path.isAbsolute(p) && existsSync(p));
  if (realGit === undefined) throw new Error('git not found on PATH');
  // 只拖慢宿主 git 状态查询(GIT_OPTIONAL_LOCKS=0)的 status:sleep 12s(超过 10s 超时),其余命令直接交给真实 git
  const script = path.join(bin, 'git');
  writeFileSync(
    script,
    [
      '#!/bin/sh',
      `if [ "$GIT_OPTIONAL_LOCKS" = "0" ] && [ "$1" = "status" ]; then sleep 12 > '${path.join(bin, 'sleep.out')}' 2>&1; fi`,
      `exec '${realGit}' "$@"`,
      '',
    ].join('\n'),
  );
  chmodSync(script, 0o755);
  seedExplorerJson(ud, { root: repo });
  const app = await launchContinuo(ud, { env: { PATH: `${bin}${path.delimiter}${process.env['PATH'] ?? ''}` } });
  try {
    const win = await app.firstWindow();
    await waitForAppReady(win);
    const item = win.locator('footer [data-statusbar-git-branch]');
    // 首次 status 10s 超时被杀 → 单独读 HEAD
    await expect(item).toHaveText('slowmain', { timeout: 30_000 });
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

// 第 144 轮 B 组:分支项无点击动作却是手形光标、HC 下悬停画虚线框(VSCode statusbarpart.css:无命令项 a.disabled → cursor: default,
// 悬停反馈只给 a:hover:not(.disabled))。有动作的状态栏按钮(复制 MCP 配置)照常手形 / 悬停虚线框(对照)。
test('分支项无动作:箭头光标、HC 悬停不画虚线框;有动作的状态栏按钮照常', async () => {
  test.setTimeout(90_000);
  const ud = temp('ui486-sgb-ud-');
  const repo = temp('ui486-sgb-');
  writeFileSync(path.join(repo, 'a.ts'), 'a\n');
  gitIn(repo, 'init', '-q', '-b', 'main');
  gitIn(repo, 'add', '.');
  gitIn(repo, 'commit', '-q', '-m', 'init');
  seedExplorerJson(ud, { root: repo });
  const app = await launchContinuo(ud);
  try {
    const win = await app.firstWindow();
    await waitForAppReady(win);
    await waitForTestHooks(win);
    const item = win.locator('footer [data-statusbar-git-branch]');
    await expect(item).toHaveText('main', { timeout: 10_000 });
    // 对照项只悬停、不点击(不写系统剪贴板)
    const action = win.locator('footer[data-statusbar]').getByRole('button', { name: /^(Copy MCP config|复制 MCP 配置|MCP 설정 복사)$/ });
    const style = (l: typeof item) =>
      l.evaluate((el) => {
        const s = getComputedStyle(el);
        return { cursor: s.cursor, outline: s.outlineStyle === 'none' ? 'none' : `${s.outlineStyle} ${s.outlineWidth}` };
      });
    expect((await style(item)).cursor).toBe('default');
    expect((await style(action)).cursor).toBe('pointer');

    await win.evaluate(() => globalThis.__continuoTest!.setSettingValue('general.theme', 'hcDark'));
    await expect.poll(() => win.evaluate(() => document.documentElement.classList.contains('hc-black'))).toBe(true);
    // 先悬停对照按钮确认悬停态已生效(poll:鼠标事件与样式重算异步),再移到分支项
    await action.hover();
    await expect.poll(async () => (await style(action)).outline).toBe('dashed 1px');
    await item.hover();
    await expect.poll(() => item.evaluate((el) => el.matches(':hover'))).toBe(true);
    expect((await style(item)).outline).toBe('none');
    expect((await style(action)).outline).toBe('none');
  } finally {
    await closeDiscardingUnsaved(app);
  }
});
