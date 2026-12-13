// BDD:接线钉(行为本身由同目录其它 spec 与 e2e window-state-restart 覆盖):DockShell 恢复布局前换算 popout 位置;
// 启动恢复结束后聚焦活动编辑器。见同目录 README 第 2、3 条。
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (rel: string): string => readFileSync(join(process.cwd(), rel), 'utf8');

describe('窗口状态恢复接线', () => {
  it('DockShell:fromJSON 的入参是按主窗原点换算过 popout 位置、url 换成当前构建 popout url 的布局', () => {
    const src = read('src/shell/dock/DockShell.tsx');
    expect(src).toMatch(
      /\.fromJSON\(\s*popoutsForRestore\(\s*sanitized,\s*window\.screenX,\s*window\.screenY,\s*popoutUrlFor\(window\.location\.href\)\s*\),?\s*\)/,
    );
  });

  it('DockShell:fromJSON 后登记 popout 恢复;布局快照写盘先等恢复落定再 toJSON', () => {
    const src = read('src/shell/dock/DockShell.tsx');
    const restore = src.slice(src.indexOf('event.api.fromJSON('));
    expect(restore.slice(0, restore.indexOf('restored = true'))).toMatch(/trackPopoutRestore\(\s*event\.api,/);
    expect(src).toMatch(/dockDisposablesRef\.current\.push\([^]*?popoutRestoreTracking/);
    const writer = src.slice(src.indexOf('async function writeDockLayoutSnapshot('));
    const settle = writer.indexOf('await whenPopoutRestoreSettled(api)');
    expect(settle).toBeGreaterThan(-1);
    expect(settle).toBeLessThan(writer.indexOf('layoutVersions.get(api)'));
    expect(settle).toBeLessThan(writer.indexOf('api.toJSON()'));
  });

  it('main:captureWindowState 按 canCaptureWindowState 判定,应用隐藏只认 macOS app.isHidden,关窗 / 退出流程隐藏的窗口另行排除', () => {
    const src = read('electron/main/index.ts');
    const capture = src.slice(src.indexOf('function captureWindowState('));
    const body = capture.slice(0, capture.indexOf('\n}\n'));
    expect(body).toMatch(/canCaptureWindowState\(\{/);
    expect(body).toMatch(/visible:\s*win\.isVisible\(\)/);
    expect(body).toMatch(/minimized:\s*win\.isMinimized\(\)/);
    expect(body).toMatch(/appHidden:\s*process\.platform === 'darwin' && app\.isHidden\(\)/);
    expect(body).toMatch(/hiddenByCloseFlow:\s*closeFlowReleases\.has\(win\.id\) \|\| flushedOnQuit\.has\(win\.id\)/);
  });

  it('main-app:initExplorerPersistence 完成后调用 focusActiveEditorAfterRestore', () => {
    const src = read('src/main-app.ts');
    const call = src.slice(src.indexOf('void initExplorerPersistence('));
    expect(call.slice(0, call.indexOf('renderApp(container)'))).toMatch(/\)\.then\(\(\) => \{[^}]*focusActiveEditorAfterRestore\(\);\s*\}\);/);
  });
});
