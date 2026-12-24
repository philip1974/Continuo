// 主进程启动 / 退出接线依赖整套启动,按仓库惯例做源码钉(行为由 restore-windows.spec 的纯函数、close-flush.spec 的
// 关窗 / 退出用例与 e2e restore-windows-on-launch.spec 覆盖)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Windows 检出可能是 CRLF(core.autocrlf):统一换行后再按行切
const src = readFileSync(join(process.cwd(), 'electron/main/index.ts'), 'utf8').replace(/\r\n/g, '\n');

function beforeQuitBody(): string {
  const at = src.indexOf("app.on('before-quit'");
  expect(at).toBeGreaterThan(0);
  return src.slice(at);
}

describe('启动:首窗 + 恢复其余 + 焦点给最后活动的窗口', () => {
  it('首窗 seq 由 pickPrimaryWindowSeq 决定(不再固定 0)', () => {
    expect(src).toContain('createRuntimeMainWindow({ windowSeq: startupData ? pickPrimaryWindowSeq(startupData) : 0 })');
    expect(src).not.toMatch(/\/\/ 正常启动[^\n]*\n\s*createMainWindow\(\{ windowSeq: 0 \}\);/);
  });

  it('恢复完成后(确实恢复了别的窗口、未取消)聚焦最后活动的窗口', () => {
    expect(src).toMatch(
      /restoreStartupWindows\([\s\S]{0,400}restoredCount \+= 1;[\s\S]{0,400}\.then\(\(\) => \{[\s\S]{0,200}lastActiveWindowSeq\(startupData\)[\s\S]{0,40}if \(restoredCount > 0 && lastActive !== null && !startupRestoreCancelled\) \{[\s\S]{0,300}focusMainWindowBySeq\(lastActive\)/,
    );
  });
});

describe('运行期跟踪开着的主窗口(崩溃后恢复的是当时开着的)', () => {
  it('建主窗后记一次;启动恢复结束后才开始跟踪并补记;退出流程里不记', () => {
    expect(src).toMatch(/touchMainWindowFocus\(seq\);[^\n]*\n\s*persistOpenWindowSeqs\(\);/);
    expect(src).toMatch(/\.finally\(\(\) => \{[\s\S]{0,200}trackOpenWindowSeqs = true;\s*persistOpenWindowSeqs\(\);/);
    expect(src).toMatch(/function persistOpenWindowSeqs\(\): void \{\s*if \(!trackOpenWindowSeqs \|\| quitCommitted\) return;/);
    // 恢复结束落盘前,上次的活动窗口先记为最近活动(聚焦事件可能晚到)
    expect(src).toMatch(/touchMainWindowFocus\(lastActive\);\s*focusMainWindowBySeq\(lastActive\);/);
    // 聚焦也记(最近活动顺序 = 崩溃后的首窗 / 焦点)
    expect(src).toMatch(/win\.on\('focus', \(\) => \{\s*touchMainWindowFocus\(seq\);[\s\S]{0,200}persistOpenWindowSeqs\(\);/);
  });
});

describe('退出流程中开新主窗口一律经退出闸(lib/quit-window-open-gate)', () => {
  it('index.ts 里直接 createMainWindow 只剩退出闸内部与启动恢复(后者由 startupRestoreCancelled 取消)', () => {
    const calls = [...src.matchAll(/\bcreateMainWindow\(/g)]
      .filter((m) => !src.slice(src.lastIndexOf('\n', m.index) + 1, m.index).trimStart().startsWith('//'))
      .map((m) => src.slice(m.index, src.indexOf('\n', m.index)));
    expect(calls).toEqual([
      'createMainWindow(opts: CreateMainWindowOpts) {',
      'createMainWindow(opts);',
      'createMainWindow({ windowSeq: entry.windowSeq, workspace: entry.workspace });',
    ]);
    // renderer 新建窗口(window.ipc)同样经闸
    expect(src).toMatch(/registerIpc\(\{\s*createMainWindow: createRuntimeMainWindow,/);
  });

  it('before-quit:开始即关闸;中止时放行排队的开窗;退出确定后丢弃', () => {
    const body = beforeQuitBody();
    expect(body.indexOf('windowOpenGate.quitStarted();')).toBeLessThan(body.indexOf('const targets: BrowserWindow[] = [];'));
    const abort = body.slice(body.indexOf('const abortQuit ='), body.indexOf('};', body.indexOf('const abortQuit =')));
    expect(abort).toContain('windowOpenGate.quitCancelled();');
    expect(body.indexOf('windowOpenGate.quitCommitted();')).toBe(body.indexOf('quitCommitted = true;') + 'quitCommitted = true;\n  '.length);
  });
});

describe('退出:记录退出时开着的主窗口(按最近活动排序)', () => {
  it('退出确定(flushedOnQuit 登记之后)才置 quitCommitted', () => {
    const body = beforeQuitBody();
    const flushed = body.indexOf('for (const w of targets) flushedOnQuit.add(idOf(w));');
    const committed = body.indexOf('quitCommitted = true;');
    expect(flushed).toBeGreaterThan(0);
    expect(committed).toBeGreaterThan(flushed);
  });

  it('persistWindowStates 带上按最近活动排序的开着的窗口(取按下退出时的顺序:确认框前提到前面的窗口不算最后活动)', () => {
    const body = beforeQuitBody();
    expect(body).toContain('persistWindowStates(targetSeqs, orderByRecentFocus(targetSeqs, focusOrderAtQuit))');
    const snapshot = body.indexOf('const focusOrderAtQuit = [...mainWindowFocusOrder];');
    expect(snapshot).toBeGreaterThan(0);
    expect(snapshot).toBeLessThan(body.indexOf('revealForPrompt(w)'));
  });

  it('退出关窗(quitCommitted)不把窗口移出 openWindowSeqs;关窗当刻同步取状态', () => {
    expect(src).toContain('const userClosedDuringQuit = quitCommitted;');
    expect(src).toContain('if (!userClosedDuringQuit) updateOpenWindowSeqsOnUserClose(payload, seq, remainingSeqs);');
  });

  it('主窗聚焦与其 popout 子窗聚焦都记为该主窗活动', () => {
    expect(src).toMatch(/win\.on\('focus', \(\) => \{\s*touchMainWindowFocus\(seq\);/);
    expect(src).toMatch(/child\.on\('focus', \(\) => \{[\s\S]{0,250}touchMainWindowFocus\(seq\);\s*persistOpenWindowSeqs\(\);/);
  });
});
