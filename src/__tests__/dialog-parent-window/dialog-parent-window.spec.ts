// BDD:原生对话框挂在发起窗口上(见同目录 README)。
import { describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSelectDirectoryHandler } from '../../../electron/main/ipc/fs.ipc';

const read = (rel: string): string => readFileSync(join(process.cwd(), rel), 'utf8');

describe('选择文件夹对话框的父窗口', () => {
  it('fs:selectDirectory:调用时取发起窗口作为对话框父窗口', async () => {
    const parent = { id: 7 };
    const parentWindow = vi.fn(() => parent);
    const showOpenDialog = vi.fn(async () => ({ canceled: false, filePaths: ['/w/a'] }));
    const handler = makeSelectDirectoryHandler({ parentWindow, showOpenDialog });
    expect(parentWindow).not.toHaveBeenCalled();
    expect(await handler()).toBe('/w/a');
    expect(showOpenDialog).toHaveBeenCalledWith({ properties: ['openDirectory', 'createDirectory'] }, parent);
  });

  it('取不到发起窗口 → 父窗口为 undefined(独立对话框)', async () => {
    const showOpenDialog = vi.fn(async () => ({ canceled: true, filePaths: [] }));
    await makeSelectDirectoryHandler({ parentWindow: () => undefined, showOpenDialog })();
    expect(showOpenDialog.mock.calls[0]).toEqual([{ properties: ['openDirectory', 'createDirectory'] }, undefined]);
  });

  it('接线:Electron 对话框按父窗口调用;fs:selectDirectory 取发送方主窗(popout 获焦挂子窗),菜单入口取获焦窗口', () => {
    expect(read('electron/main/lib/open-dialog.ts')).toMatch(
      /parent && !parent\.isDestroyed\(\) \? dialog\.showOpenDialog\(parent, o\) : dialog\.showOpenDialog\(o\)/,
    );
    const fsIpc = read('electron/main/ipc/fs.ipc.ts');
    // 选择文件夹 / 打开文件…共用 openDialogDeps(event)
    const deps = fsIpc.slice(fsIpc.indexOf('const openDialogDeps = (event'));
    const body = deps.slice(0, deps.indexOf('\n  });'));
    expect(body).toMatch(/const owner = trustedSenderWindow\(event\);/);
    expect(body).toMatch(/\(owner \? dialogParentFor\(owner\) : BrowserWindow\.getFocusedWindow\(\)\) \?\? undefined/);
    expect(body).toMatch(/showOpenDialogAt\([^]*?,\s*parent,?\s*\)/);
    expect(fsIpc).toMatch(/makeSelectDirectoryHandler\(openDialogDeps\(event\)\)\(input\)/);
    expect(fsIpc).toMatch(/makeSelectFilesHandler\(openDialogDeps\(event\)\)\(input\)/);
    // 另存为与选择文件夹共用同一父窗口规则
    expect(fsIpc).toMatch(/parentFor: dialogParentFor,/);
    const index = read('electron/main/index.ts');
    const menu = index.slice(index.indexOf('async function openFolderInNewWindow()'));
    const menuBody = menu.slice(0, menu.indexOf('\n}'));
    expect(menuBody).toMatch(/const focused = BrowserWindow\.getFocusedWindow\(\);/);
    expect(menuBody).toMatch(/showOpenDialogAt\([^]*?,\s*focused,?\s*\)/);
    // 默认位置(VSCode defaultFolderPath):获焦窗口(popout 算它的主窗)工作区根的上级目录;没有 → 主目录(showOpenDialogAt 兜底)
    expect(menuBody).toMatch(/const owner = menuCommandTargetWindow\(focused \?\? undefined\);/);
    expect(menuBody).toMatch(/defaultPath: root \? path\.dirname\(root\) : undefined/);
  });

  it('主进程里不带父窗口的对话框调用只出现在「没有窗口」的兜底分支', () => {
    const files = ['electron/main/lib/open-dialog.ts', 'electron/main/lib/message-box.ts'];
    let checked = 0;
    for (const f of files) {
      const src = read(f);
      for (const m of src.matchAll(/dialog\.show(?:OpenDialog|SaveDialog|MessageBox)\((?!\w+, )/g)) {
        const line = src.slice(src.lastIndexOf('\n', m.index) + 1, src.indexOf('\n', m.index));
        // 单参调用必须是「有父窗口 ? 带父窗口 : 不带」三元的 else 分支
        checked += 1;
        expect(line, `${f}: ${line.trim()}`).toMatch(/\? (?:await )?dialog\.show\w+\(\w+, \w+\) : (?:await )?dialog\.show\w+\(\w+\)/);
      }
    }
    expect(checked).toBe(2);
  });

  it('主进程的消息框全部经 lib/message-box(按平台调整按钮顺序、response 映射回原下标)', () => {
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const e of readdirSync(join(process.cwd(), dir), { withFileTypes: true })) {
        const rel = `${dir}/${e.name}`;
        if (e.isDirectory()) {
          if (e.name !== '__tests__') walk(rel);
        } else if (rel.endsWith('.ts') && rel !== 'electron/main/lib/message-box.ts') {
          if (/dialog\.showMessageBox(?:Sync)?\(/.test(read(rel).replace(/\/\/[^\n]*/g, ''))) offenders.push(rel);
        }
      }
    };
    walk('electron/main');
    expect(offenders).toEqual([]);
  });
});
