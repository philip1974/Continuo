// 主进程开新窗口入口的接线:依赖整套启动,按仓库惯例做源码钉(runWindowOpen 本身的行为见
// electron/main/__tests__/run-window-open.test.ts)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = readFileSync(join(process.cwd(), 'electron/main/index.ts'), 'utf8');

describe('主进程开新窗口入口失败时提示用户', () => {
  it('菜单 / Dock 菜单 / open-file 不再裸 void 调用开窗函数', () => {
    expect(src).not.toMatch(/void openWorkspaceWindow\(/);
    expect(src).not.toMatch(/void openFolderInNewWindow\(/);
    expect(src).not.toMatch(/void openPathInNewWindow\(/);
  });

  it('应用菜单 / Dock 菜单 / 点 Dock 图标(无可见窗口)的入口都经 runWindowOpen', () => {
    // 3 处:应用菜单「新建窗口」、Dock 菜单「新建窗口」、app activate(BDD: macos-native-integration)
    expect(src.match(/runWindowOpen\(\(\) => openWorkspaceWindow\(\)/g) ?? []).toHaveLength(3);
    // 2 处:应用菜单的注入动作(app-menu.ts 的「在新窗口中打开文件夹…」与「打开文件夹…」无可用主窗时的兜底共用)、Dock 菜单。
    expect(src.match(/runWindowOpen\(openFolderInNewWindow/g) ?? []).toHaveLength(2);
    const menu = readFileSync(join(process.cwd(), 'electron/main/app-menu.ts'), 'utf8');
    // 3 处:「在新窗口中打开文件夹…」、「打开文件夹…」没有可用主窗时的兜底、macOS 关光窗口后的无窗口兜底(macos-native-integration)
    expect(menu.match(/actions\.openFolderInNewWindow\(\)/g) ?? []).toHaveLength(3);
    expect(menu).toMatch(/click: \(\) => actions\.newWindow\(\)/);
  });

  it('open-file 经 runWindowOpen', () => {
    const at = src.indexOf("app.on('open-file'");
    expect(at).toBeGreaterThan(0);
    expect(src.slice(at, at + 400)).toMatch(/runWindowOpen\(\(\) => openPathInNewWindow\(filePath, reportMissingOpenFilePath\)/);
  });

  it('second-instance 的目录批量打开经 runWindowOpen', () => {
    const at = src.indexOf("app.on('second-instance'");
    expect(at).toBeGreaterThan(0);
    const body = src.slice(at, src.indexOf('\n  });', at));
    expect(body).toMatch(/void runWindowOpen\(async \(\) => \{[\s\S]*openPathInNewWindow\(candidate\)/);
  });

  it('冷启动多目录逐个开窗经 runWindowOpen', () => {
    expect(src).toMatch(
      /void runWindowOpen\(async \(\) => \{\s*for \(let i = 1; i < startup\.dirs\.length[\s\S]{0,120}openWorkspaceWindow\(startup\.dirs\[i\]!\)/,
    );
  });
});
