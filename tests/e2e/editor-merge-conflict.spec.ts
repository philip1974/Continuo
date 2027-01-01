// 合并冲突着色 + 接受动作(VSCode 内置 merge-conflict):夹具仓库里真实 git merge 出冲突 → ts 文件冲突块着色、上方三个动作;
// 点击接受即替换、⌘Z 一步撤销;Markdown 源码模式同样生效;命令 next / previous / accept.all-*;关掉 merge-conflict.decorators / codeLens 后消失;
// 10 万行冲突文件的输入耗时。BDD: src/__tests__/editor-merge-conflict/
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from '@playwright/test';
import { launchContinuo } from './helpers/launch';
import { seedExplorerJson } from './helpers/seed-explorer';
import { closeDiscardingUnsaved } from './helpers/close-app';
import { waitForAppReady, waitForTestHooks } from './helpers/app-ready';
import { openWorkspaceFile } from './helpers/editor';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.email=e2e@example.invalid', '-c', 'user.name=e2e', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
  });

const tmp: string[] = [];
const temp = (prefix: string): string => {
  const d = mkdtempSync(path.join(tmpdir(), prefix));
  tmp.push(d);
  return d;
};
test.afterAll(() => {
  for (const d of tmp) rmSync(d, { recursive: true, force: true });
});

/** main 与 feature 各改同两处 → merge 出两个冲突块;diff3.ts 用 diff3 样式(带共同祖先)。 */
function conflictedRepo(): string {
  const repo = temp('mc-repo-');
  git(repo, 'init', '-q', '-b', 'main');
  const base = (a: string, b: string) => `export const top = 0;\n\nexport function f() {\n  return ${a};\n}\n\nconst mid = 1;\n\nexport const g = ${b};\n`;
  writeFileSync(path.join(repo, 'conf.ts'), base('1', "'g'"));
  writeFileSync(path.join(repo, 'diff3.ts'), 'const v = 1;\n');
  writeFileSync(path.join(repo, 'notes.md'), '# Notes\n\nbase\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'base');
  git(repo, 'checkout', '-q', '-b', 'feature');
  writeFileSync(path.join(repo, 'conf.ts'), base('"incoming"', "'theirs'"));
  writeFileSync(path.join(repo, 'diff3.ts'), 'const v = 3;\n');
  writeFileSync(path.join(repo, 'notes.md'), '# Notes\n\nfeature\n');
  git(repo, 'commit', '-q', '-am', 'feature');
  git(repo, 'checkout', '-q', 'main');
  writeFileSync(path.join(repo, 'conf.ts'), base('"current"', "'mine'"));
  writeFileSync(path.join(repo, 'diff3.ts'), 'const v = 2;\n');
  writeFileSync(path.join(repo, 'notes.md'), '# Notes\n\nmain\n');
  git(repo, 'commit', '-q', '-am', 'main');
  try {
    git(repo, '-c', 'merge.conflictStyle=diff3', 'merge', '-q', 'feature');
  } catch {
    // 冲突:merge 以非零退出
  }
  // 10 万行的冲突文件(性能;纯文本:排除语言解析的耗时 —— Lezer TS 解析在文件开头有冲突标记时增量重解析失效,与本功能无关)
  const filler = Array.from({ length: 100_000 }, (_, i) => `export const v${i} = ${i};`).join('\n');
  writeFileSync(path.join(repo, 'big.txt'), `${readFileSync(path.join(repo, 'conf.ts'), 'utf8')}${filler}\n`);
  writeFileSync(path.join(repo, 'plain.txt'), `${filler}\n`);
  // TS:文件开头一个冲突 + 10 万行(冲突标记行解析前遮成空白,`>>>>>>>` 之后照常高亮、增量解析照常复用)
  const conflictTs = '<<<<<<< HEAD\nexport const a = 1;\n=======\nexport const a = 2;\n>>>>>>> feature\n';
  writeFileSync(path.join(repo, 'hl.tsx'), `${conflictTs}export function tail(n: number): string {\n  return \`v\${n}\` + "x"; // note\n}\n`);
  writeFileSync(path.join(repo, 'big.ts'), `${conflictTs}${filler}\n`);
  writeFileSync(path.join(repo, 'plainbig.ts'), `${filler}\n`);
  // 冲突示例写在模板字符串里(测试夹具):最后一行 `>>>>>>> feature\`;` 的反引号不能被遮掉
  // 第 200 行的冲突(点接受后视图不跳回文件开头的光标)
  const lead = Array.from({ length: 199 }, (_, i) => `export const w${i} = ${i};`).join('\n');
  writeFileSync(path.join(repo, 'far.ts'), `${lead}\n${conflictTs}export const end = 0;\n`);
  // 第 100 行起两个相邻冲突 + 第 400 行一个远处冲突(next / previous 的滚动方式)
  const gap = (n: number, p: string) => Array.from({ length: n }, (_, i) => `export const ${p}${i} = ${i};`).join('\n');
  writeFileSync(path.join(repo, 'near.ts'), `${gap(99, 'p')}\n${conflictTs}${gap(3, 'q')}\n${conflictTs}${gap(290, 'r')}\n${conflictTs}${gap(50, 's')}\n`);
  // 第 100 行起的函数(到第 167 行),函数体内第 161 行一个冲突(折叠函数后「下一个冲突」)
  writeFileSync(
    path.join(repo, 'folded.ts'),
    `${gap(99, 'p')}\nexport function big(): number {\n${Array.from({ length: 60 }, (_, i) => `  const x${i} = ${i};`).join('\n')}\n${conflictTs}  return 0;\n}\n${gap(100, 'r')}\n`,
  );
  writeFileSync(path.join(repo, 'tpl.ts'),`const fixture = \`a\n${conflictTs.slice(0, -1)}\`;\nexport function after(n: number): string {\n  return "x" + n; // note\n}\n`);
  return repo;
}

const content = (win: Page) => win.locator('.cm-content').first();
const actions = (win: Page) => win.locator('.cm-merge-lens-action');
const docText = (win: Page) =>
  content(win).evaluate((el) => (el as unknown as { cmTile: { root: { view: { state: { doc: { toString(): string } } } } } }).cmTile.root.view.state.doc.toString());
const exec = (win: Page, id: string) => win.evaluate((c) => globalThis.__continuoTest!.executeCommand(c), id);
/**
 * 把第 line 行滚到视口顶部下 margin px 处(光标不动)。经 CodeMirror 的 scrollIntoView effect,不直接写 scrollTop:刚按的 ⌘Home
 * 「光标滚入视口」在下一帧的 measure 里才执行,evaluate 若先于那一帧,直接写的 scrollTop 随后被拉回第 1 行、冲突不在视口
 *(全量 e2e 复现:lens 5s 内不出现);effect 与它同一个 measure 队列、排在其后。
 */
const scrollLineToTop = (win: Page, line: number, margin: number) =>
  content(win).evaluate(
    (el, [n, m]) => {
      type View = {
        state: { doc: { line(n: number): { from: number } } };
        dispatch(spec: { effects: unknown }): void;
        constructor: { scrollIntoView(pos: number, opts: { y: 'start'; yMargin: number }): unknown };
      };
      const view = (el as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view;
      view.dispatch({ effects: view.constructor.scrollIntoView(view.state.doc.line(n!).from, { y: 'start', yMargin: m! }) });
    },
    [line, margin],
  );
const setSetting = (win: Page, id: string, v: string | boolean) =>
  win.evaluate(([k, val]) => globalThis.__continuoTest!.setSettingValue(k as string, val as string | boolean), [id, v] as const);

async function open(): Promise<{ win: Page; repo: string; close: () => Promise<void> }> {
  const repo = conflictedRepo();
  const ud = temp('mc-ud-');
  seedExplorerJson(ud, { root: repo });
  const app = await launchContinuo(ud);
  const win = await app.firstWindow();
  await waitForAppReady(win);
  await waitForTestHooks(win);
  return { win, repo, close: () => closeDiscardingUnsaved(app) };
}

// 第九十轮审计 A #3:光标在文件开头、滚到第 200 行的冲突点「接受」→ 此前事务带 scrollIntoView,视图跳回光标处(VSCode commitEdit 不 reveal)
test('第 200 行的冲突:光标在文件开头时点接受,视图不跳回光标(scrollTop 不变)', async () => {
  test.setTimeout(90_000);
  const { win, close } = await open();
  try {
    await openWorkspaceFile(win, ['far.ts']);
    await expect(content(win)).toContainText('export const w0', { timeout: 10_000 });
    await content(win).click();
    await win.keyboard.press('ControlOrMeta+Home');
    // 把冲突所在行滚到视口上部(光标留在第 1 行)
    await scrollLineToTop(win, 200, 80);
    const scroller = win.locator('.cm-scroller').first();
    await expect(actions(win).first()).toBeVisible();
    await win.waitForTimeout(300);
    const before = await scroller.evaluate((el) => el.scrollTop);
    expect(before).toBeGreaterThan(1000);
    await actions(win).nth(1).click();
    await expect.poll(() => docText(win)).toContain('export const a = 2;\nexport const end');
    await win.waitForTimeout(400);
    const after = await scroller.evaluate((el) => el.scrollTop);
    expect(Math.abs(after - before)).toBeLessThan(60);
    await expect(win.locator('footer [data-statusbar-selection]')).toHaveText(/^\D*1\D/); // 光标不动
  } finally {
    await close();
  }
});

// 第 171 轮 B 组:next / previous 此前总把目标冲突滚到视口正中;VSCode revealRange(冲突范围, Default):已可见不滚,否则最小滚动使整块可见
test('next / previous:目标冲突已整块可见时不滚动(scrollTop 不变);远处冲突滚到整块可见', async () => {
  test.setTimeout(90_000);
  const { win, close } = await open();
  try {
    await openWorkspaceFile(win, ['near.ts']);
    await expect(content(win)).toContainText('export const p0', { timeout: 10_000 });
    await content(win).click();
    await win.keyboard.press('ControlOrMeta+Home');
    // 两个相邻冲突(第 100 行起)滚到视口上部;光标留在第 1 行
    await scrollLineToTop(win, 100, 40);
    const scroller = win.locator('.cm-scroller').first();
    await expect(actions(win).first()).toBeVisible();
    await win.waitForTimeout(300);
    const before = await scroller.evaluate((el) => el.scrollTop);
    expect(before).toBeGreaterThan(500);
    const sel = win.locator('footer [data-statusbar-selection]');
    await exec(win, 'merge-conflict.next');
    await expect(sel).toHaveText(/^\D*100\D/);
    await win.waitForTimeout(300);
    expect(await scroller.evaluate((el) => el.scrollTop)).toBe(before);
    await exec(win, 'merge-conflict.next');
    await expect(sel).toHaveText(/^\D*108\D/);
    await win.waitForTimeout(300);
    expect(await scroller.evaluate((el) => el.scrollTop)).toBe(before);
    await exec(win, 'merge-conflict.previous');
    await expect(sel).toHaveText(/^\D*100\D/);
    await win.waitForTimeout(300);
    expect(await scroller.evaluate((el) => el.scrollTop)).toBe(before);
    // 远处(第 403 行)的冲突:滚过去后整块(<<<<<<< 到 >>>>>>>)都在视口内
    await exec(win, 'merge-conflict.next');
    await exec(win, 'merge-conflict.next');
    await expect(sel).toHaveText(/^\D*403\D/);
    await win.waitForTimeout(300);
    const box = await content(win).evaluate((el) => {
      type View = {
        state: { doc: { line(n: number): { from: number } } };
        lineBlockAt(p: number): { top: number; bottom: number };
        scrollDOM: HTMLElement;
        documentTop: number;
      };
      const view = (el as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view;
      const visTop = view.scrollDOM.getBoundingClientRect().top - view.documentTop;
      return {
        top: view.lineBlockAt(view.state.doc.line(403).from).top,
        bottom: view.lineBlockAt(view.state.doc.line(407).from).bottom,
        visTop,
        visBottom: visTop + view.scrollDOM.clientHeight,
      };
    });
    expect(box.top).toBeGreaterThanOrEqual(box.visTop - 1);
    expect(box.bottom).toBeLessThanOrEqual(box.visBottom + 1);
  } finally {
    await close();
  }
});

// 第 172 轮 A1-1:冲突在已折叠的函数里 → 滚动按折叠时的布局算(折叠行可见 → 不滚),光标移进折叠展开后停在视口外;
// VSCode FoldingController.revealCursor 展开后 revealPositionInCenterIfOutsideViewport
test('next:冲突在已折叠区域内 → 展开后光标在视口内', async () => {
  test.setTimeout(90_000);
  const { win, close } = await open();
  try {
    await openWorkspaceFile(win, ['folded.ts']);
    await expect(content(win)).toContainText('export const p0', { timeout: 10_000 });
    await content(win).click();
    type View = {
      state: { doc: { line(n: number): { from: number } }; selection: { main: { head: number } } };
      lineBlockAt(p: number): { top: number };
      coordsAtPos(p: number): { top: number; bottom: number } | null;
      dispatch(spec: { selection: { anchor: number } }): void;
      scrollDOM: HTMLElement;
      defaultLineHeight: number;
    };
    await content(win).evaluate((el) => {
      const cm = (el as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view;
      cm.dispatch({ selection: { anchor: cm.state.doc.line(100).from } });
    });
    const placeholders = win.locator('.cm-foldPlaceholder');
    // 语法树解析到第 100 行之前 foldable() 为 null、折叠不生效:重试到折上(已折叠时再折叠无外层可折,不变)
    await expect
      .poll(async () => {
        await exec(win, 'editor.fold');
        return placeholders.count();
      })
      .toBe(1);
    // 光标回第 1 行(不滚动),第 100 行(折叠行)滚到视口底部附近
    await content(win).evaluate((el) => {
      const cm = (el as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view;
      cm.dispatch({ selection: { anchor: 0 } });
      cm.scrollDOM.scrollTop = cm.lineBlockAt(cm.state.doc.line(100).from).top - cm.scrollDOM.clientHeight + 3 * cm.defaultLineHeight;
    });
    await win.waitForTimeout(300);
    await exec(win, 'merge-conflict.next');
    await expect(win.locator('footer [data-statusbar-selection]')).toHaveText(/^\D*161\D/);
    await expect(placeholders).toHaveCount(0);
    await expect
      .poll(() =>
        content(win).evaluate((el) => {
          const cm = (el as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view;
          const c = cm.coordsAtPos(cm.state.selection.main.head);
          const box = cm.scrollDOM.getBoundingClientRect();
          return !!c && c.top >= box.top && c.bottom <= box.bottom;
        }),
      )
      .toBe(true);
  } finally {
    await close();
  }
});

test('冲突块着色 + 三个动作;点击接受即替换、⌘Z 一步撤销;命令 next / previous / accept.all-*;设置关闭后消失', async () => {
  test.setTimeout(120_000);
  const { win, close } = await open();
  try {
    await openWorkspaceFile(win, ['conf.ts']);
    await expect(content(win)).toContainText('<<<<<<< HEAD');
    const original = await docText(win);
    expect(original.match(/^<<<<<<< /gm)).toHaveLength(2);

    // 着色:底色真实生效(取自 --md-merge-*)
    const header = win.locator('.cm-line.cm-merge-current-header').first();
    await expect(header).toBeVisible();
    const bgOf = (sel: string) => win.locator(sel).first().evaluate((el) => getComputedStyle(el).backgroundColor);
    const tokenBg = (n: string) =>
      win.evaluate((name) => {
        const p = document.createElement('div');
        p.style.backgroundColor = `var(${name})`;
        document.body.append(p);
        const c = getComputedStyle(p).backgroundColor;
        p.remove();
        return c;
      }, n);
    expect(await bgOf('.cm-line.cm-merge-current-header')).toBe(await tokenBg('--md-merge-current-header'));
    expect(await bgOf('.cm-line.cm-merge-incoming-content')).toBe(await tokenBg('--md-merge-incoming-content'));
    expect(await bgOf('.cm-line.cm-merge-current-header')).not.toBe('rgba(0, 0, 0, 0)');
    await expect(win.locator('.cm-merge-header-label').first()).toHaveText(/\((Current Change|현재 변경 사항)\)|（当前更改）/);
    await expect(actions(win)).toHaveCount(6);

    // 点第一个冲突的「接受传入的更改」→ 整块替换;⌘Z 一步撤销
    await actions(win).nth(1).click();
    await expect.poll(() => docText(win)).toContain('return "incoming";');
    const afterOne = await docText(win);
    expect(afterOne.match(/^<<<<<<< /gm)).toHaveLength(1);
    expect(afterOne).not.toContain('"current"');
    await expect(actions(win)).toHaveCount(3);
    await content(win).click();
    await win.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
    await expect.poll(() => docText(win)).toBe(original);

    // 命令:next 到第一个冲突首行、再 next 到第二个、previous 回第一个(状态栏「行 X」)
    const sel = win.locator('footer [data-statusbar-selection]');
    const starts = original.split('\n').flatMap((l, i) => (l.startsWith('<<<<<<<') ? [i + 1] : []));
    const lineOf = (n: number) => starts[n]!;
    await content(win).evaluate((el) => {
      const view = (el as unknown as { cmTile: { root: { view: { dispatch(tr: unknown): void } } } }).cmTile.root.view;
      view.dispatch({ selection: { anchor: 0 } });
    });
    await exec(win, 'merge-conflict.next');
    await expect(sel).toHaveText(new RegExp(`^\\D*${lineOf(0)}\\D`));
    await exec(win, 'merge-conflict.next');
    await expect(sel).toHaveText(new RegExp(`^\\D*${lineOf(1)}\\D`));
    await exec(win, 'merge-conflict.previous');
    await expect(sel).toHaveText(new RegExp(`^\\D*${lineOf(0)}\\D`));
    // 光标所在冲突:接受当前
    await exec(win, 'merge-conflict.accept.current');
    await expect.poll(() => docText(win)).toContain('return "current";');
    // 全部接受传入(一次编辑)
    await exec(win, 'merge-conflict.accept.all-incoming');
    await expect.poll(() => docText(win)).not.toContain('>>>>>>>');
    expect(await docText(win)).toContain("export const g = 'theirs';");
    await expect(win.locator('.cm-line[class*="cm-merge-"]')).toHaveCount(0);
    await expect(actions(win)).toHaveCount(0);
    await win.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
    await win.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
    await expect.poll(() => docText(win)).toBe(original);
    await exec(win, 'merge-conflict.accept.all-both');
    await expect.poll(() => docText(win)).toContain('return "current";\n  return "incoming";');
    await win.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
    await expect.poll(() => docText(win)).toBe(original);

    // 设置关闭 → 消失;打开 → 恢复
    await setSetting(win, 'merge-conflict.decorators.enabled', false);
    await expect(win.locator('.cm-line[class*="cm-merge-"]')).toHaveCount(0);
    await expect(actions(win)).toHaveCount(6);
    await setSetting(win, 'merge-conflict.codeLens.enabled', false);
    await expect(actions(win)).toHaveCount(0);
    await setSetting(win, 'merge-conflict.decorators.enabled', true);
    await setSetting(win, 'merge-conflict.codeLens.enabled', true);
    await expect(win.locator('.cm-line.cm-merge-current-header')).toHaveCount(2);
    await expect(actions(win)).toHaveCount(6);

    // diff3:共同祖先行
    await openWorkspaceFile(win, ['diff3.ts']);
    await expect(win.locator('.cm-line.cm-merge-common-header')).toHaveCount(1);
    await expect(win.locator('.cm-line.cm-merge-common-content')).toHaveText('const v = 1;');

    // Markdown(含冲突标记 → 锁源码模式):同样着色 + 动作
    await openWorkspaceFile(win, ['notes.md']);
    await expect(win.locator('.cm-line.cm-merge-current-header')).toHaveCount(1);
    await expect(actions(win)).toHaveCount(3);
    await actions(win).first().click();
    await expect.poll(() => docText(win)).toBe('# Notes\n\nmain\n');
  } finally {
    await close();
  }
});

test('10 万行冲突文件:逐键输入不整篇重扫,耗时与无冲突文件相当', async () => {
  test.setTimeout(120_000);
  const { win, close } = await open();
  const typeCost = () =>
    content(win).evaluate(async (el) => {
      type View = { state: { doc: { line(n: number): { to: number }; lines: number } }; dispatch(tr: unknown): void };
      const view = (el as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view;
      const at = view.state.doc.line(Math.floor(view.state.doc.lines / 2)).to;
      view.dispatch({ selection: { anchor: at }, scrollIntoView: true });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const t = performance.now();
      for (let i = 0; i < 100; i++) view.dispatch({ changes: { from: at + i, insert: 'x' }, selection: { anchor: at + i + 1 } });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return (performance.now() - t) / 100;
    });
  try {
    await openWorkspaceFile(win, ['plain.txt']);
    await expect(content(win)).toBeVisible({ timeout: 30_000 });
    await typeCost();
    const plain = Math.min(await typeCost(), await typeCost());
    await openWorkspaceFile(win, ['big.txt']);
    await expect(win.locator('.cm-line.cm-merge-current-header').first()).toBeVisible({ timeout: 30_000 });
    await typeCost();
    const conflicted = Math.min(await typeCost(), await typeCost());
    console.log(`[perf merge-conflict] 100k lines: per keystroke plain=${plain.toFixed(2)}ms conflicted=${conflicted.toFixed(2)}ms`);
    test.info().annotations.push({ type: 'perf', description: `plain=${plain.toFixed(2)}ms conflicted=${conflicted.toFixed(2)}ms` });
    // 每次输入多出的耗时远小于一帧
    expect(conflicted - plain).toBeLessThan(3);
  } finally {
    await close();
  }
});

// 第八十二轮审计 A 组:JS / TS / JSX / TSX 冲突文件第一个 `>>>>>>>` 之后全文失去高亮(Lezer 把它当 JSX 片段闭合 / 移位运算),
// 大文件之后每键都重解析到文末;第八十三轮:模板字符串里的冲突示例之后同样照常高亮
test('TS / TSX 冲突文件:`>>>>>>>` 之后照常高亮(含模板字符串里的冲突示例);10 万行逐键输入与无冲突文件相当', async () => {
  test.setTimeout(180_000);
  const { win, close } = await open();
  // 一行里各段文字的颜色种类数(关键字 / 函数名 / 字符串 / 注释各有颜色;失去高亮时全是正文色)
  const colorsOfLine = (text: string) =>
    win.locator('.cm-line', { hasText: text }).first().evaluate((line) => {
      const colors = new Set<string>();
      const walk = (n: Node) => {
        if (n.nodeType === Node.TEXT_NODE && n.textContent!.trim() !== '') colors.add(getComputedStyle(n.parentElement!).color);
        n.childNodes.forEach(walk);
      };
      walk(line);
      return colors.size;
    });
  const typeCost = () =>
    content(win).evaluate(async (el) => {
      type View = { state: { doc: { line(n: number): { to: number } } }; dispatch(tr: unknown): void };
      const view = (el as unknown as { cmTile: { root: { view: View } } }).cmTile.root.view;
      const at = view.state.doc.line(60).to;
      view.dispatch({ selection: { anchor: at }, scrollIntoView: true });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const t = performance.now();
      for (let i = 0; i < 30; i++) {
        view.dispatch({ changes: { from: at + i, insert: 'x' }, selection: { anchor: at + i + 1 } });
        await new Promise((r) => requestAnimationFrame(r));
      }
      return (performance.now() - t) / 30;
    });
  try {
    await openWorkspaceFile(win, ['hl.tsx']);
    await expect(win.locator('.cm-line.cm-merge-incoming-header')).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => colorsOfLine('export function tail'), { timeout: 10_000 }).toBeGreaterThanOrEqual(3);
    expect(await colorsOfLine('return')).toBeGreaterThanOrEqual(3);
    await win.screenshot({ path: test.info().outputPath('ts-conflict-highlight.png') });

    // 第八十三轮审计 A 组:模板字符串里的冲突示例,标记行上的结束反引号保留 → 之后照常高亮
    await openWorkspaceFile(win, ['tpl.ts']);
    await expect(win.locator('.cm-line', { hasText: 'export function after' })).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => colorsOfLine('export function after'), { timeout: 10_000 }).toBeGreaterThanOrEqual(3);
    expect(await colorsOfLine('return "x"')).toBeGreaterThanOrEqual(3);
    await win.screenshot({ path: test.info().outputPath('ts-template-conflict-example.png') });

    await openWorkspaceFile(win, ['plainbig.ts']);
    await expect(content(win)).toBeVisible({ timeout: 30_000 });
    await typeCost();
    const plain = Math.min(await typeCost(), await typeCost());
    await openWorkspaceFile(win, ['big.ts']);
    await expect(win.locator('.cm-line.cm-merge-current-header').first()).toBeVisible({ timeout: 30_000 });
    await typeCost();
    const conflicted = Math.min(await typeCost(), await typeCost());
    console.log(`[perf merge-conflict ts] 100k lines: per keystroke+frame plain=${plain.toFixed(2)}ms conflicted=${conflicted.toFixed(2)}ms`);
    test.info().annotations.push({ type: 'perf', description: `ts plain=${plain.toFixed(2)}ms conflicted=${conflicted.toFixed(2)}ms` });
    expect(conflicted - plain).toBeLessThan(5);
  } finally {
    await close();
  }
});

// 第八十四轮审计 A 组:变基冲突的标签 `>>>>>>> <sha> (Don't drop index)` 带撇号,此前只遮 7 个标记字符,剩下的标签让 Python
// 之后整段变成字符串。真实 git rebase 出冲突,冲突之后的函数照常高亮(关键字 / 函数名 / 字符串 / 注释各有颜色)
test("Python 变基冲突(提交说明带撇号):冲突之后照常高亮", async () => {
  test.setTimeout(120_000);
  const repo = temp('mc-rebase-');
  git(repo, 'init', '-q', '-b', 'main');
  const py = (v: string) => `LIMIT = ${v}\n\n\ndef after(x):\n    return "s" + x  # note\n`;
  writeFileSync(path.join(repo, 'app.py'), py('1'));
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'base');
  git(repo, 'checkout', '-q', '-b', 'feature');
  writeFileSync(path.join(repo, 'app.py'), py('3'));
  git(repo, 'commit', '-q', '-am', "Don't drop index");
  git(repo, 'checkout', '-q', 'main');
  writeFileSync(path.join(repo, 'app.py'), py('2'));
  git(repo, 'commit', '-q', '-am', 'main');
  git(repo, 'checkout', '-q', 'feature');
  try {
    git(repo, 'rebase', '-q', 'main');
  } catch {
    // 冲突:rebase 以非零退出
  }
  const text = readFileSync(path.join(repo, 'app.py'), 'utf8');
  expect(text).toMatch(/^>>>>>>> [0-9a-f]{7,} \(Don't drop index\)$/m);
  const ud = temp('mc-ud-');
  seedExplorerJson(ud, { root: repo });
  const app = await launchContinuo(ud);
  const win = await app.firstWindow();
  try {
    await waitForAppReady(win);
    await waitForTestHooks(win);
    await openWorkspaceFile(win, ['app.py']);
    await expect(win.locator('.cm-line.cm-merge-incoming-header')).toBeVisible({ timeout: 30_000 });
    const colorsOfLine = (needle: string) =>
      win.locator('.cm-line', { hasText: needle }).first().evaluate((line) => {
        const colors = new Set<string>();
        const walk = (n: Node) => {
          if (n.nodeType === Node.TEXT_NODE && n.textContent!.trim() !== '') colors.add(getComputedStyle(n.parentElement!).color);
          n.childNodes.forEach(walk);
        };
        walk(line);
        return colors.size;
      });
    // `def after(x):`:关键字 / 函数名 / 标点;`return "s" + x  # note`:关键字 / 字符串 / 注释(变成字符串时整行一种颜色)
    await expect.poll(() => colorsOfLine('def after'), { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
    await expect.poll(() => colorsOfLine('return "s"'), { timeout: 15_000 }).toBeGreaterThanOrEqual(3);
    await win.screenshot({ path: test.info().outputPath('python-rebase-conflict-highlight.png') });
  } finally {
    await closeDiscardingUnsaved(app);
  }
});
