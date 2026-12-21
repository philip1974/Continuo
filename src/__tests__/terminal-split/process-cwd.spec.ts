// BDD: terminal-split 5 —— 读进程真实当前目录(VSCode TerminalProcess.getCwd):macOS lsof(execFile、不经 shell)、
// Linux /proc/<pid>/cwd、其它平台 null;结果须是存在的绝对目录。
import { describe, expect, it, vi } from 'vitest';
import { parseLsofCwd, readProcessCwd } from '../../../electron/main/services/terminal-process-cwd';
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const isDir = vi.fn(async () => true);

describe('readProcessCwd', () => {
  it('macOS:lsof -a -d cwd -p <pid> -Fn,取 n 字段', async () => {
    const runLsof = vi.fn(async () => 'p4242\nfcwd\nn/Users/me/repo/sub\n');
    expect(await readProcessCwd(4242, { platform: 'darwin', runLsof, isDirectory: isDir })).toBe('/Users/me/repo/sub');
    expect(runLsof).toHaveBeenCalledWith(['-a', '-d', 'cwd', '-p', '4242', '-Fn']);
  });

  it('Linux:readlink /proc/<pid>/cwd', async () => {
    const readlink = vi.fn(async () => '/home/me/repo');
    expect(await readProcessCwd(7, { platform: 'linux', readlink, isDirectory: isDir })).toBe('/home/me/repo');
    expect(readlink).toHaveBeenCalledWith('/proc/7/cwd');
  });

  it('Windows → null(VSCode 同:回退初始目录)', async () => {
    const runLsof = vi.fn(async () => 'n/x');
    expect(await readProcessCwd(7, { platform: 'win32', runLsof, isDirectory: isDir })).toBeNull();
    expect(runLsof).not.toHaveBeenCalled();
  });

  it('lsof 失败 / 超时、输出无路径、相对路径、目录已不存在(Linux「(deleted)」)、非法 pid → null', async () => {
    const fail = vi.fn(async () => {
      throw new Error('timeout');
    });
    expect(await readProcessCwd(7, { platform: 'darwin', runLsof: fail, isDirectory: isDir })).toBeNull();
    expect(await readProcessCwd(7, { platform: 'darwin', runLsof: async () => 'p7\n', isDirectory: isDir })).toBeNull();
    expect(await readProcessCwd(7, { platform: 'linux', readlink: async () => 'rel/dir', isDirectory: isDir })).toBeNull();
    expect(
      await readProcessCwd(7, {
        platform: 'linux',
        readlink: async () => '/gone (deleted)',
        isDirectory: async () => false,
      }),
    ).toBeNull();
    for (const pid of [0, -1, 1.5, Number.NaN]) {
      expect(await readProcessCwd(pid, { platform: 'darwin', runLsof: fail, isDirectory: isDir })).toBeNull();
    }
    expect(fail).toHaveBeenCalledTimes(1);
  });

  it('parseLsofCwd:没有 n 字段 → null', () => {
    expect(parseLsofCwd('')).toBeNull();
    expect(parseLsofCwd('p1\nfcwd\nn/a b\n')).toBe('/a b');
  });

  // lsof 把名字里的 `\` / Tab / 换行 / 控制字符转义输出(`\\` `\t` `\n` `^A`):还原后才是真实目录;字面 `^` 不转义(有歧义),
  // 还原后不是目录时按原样
  it.skipIf(process.platform === 'win32')('macOS:目录名含反斜杠 / Tab / 换行 / 控制字符 / 字面 ^ → 还原 lsof 转义后取到真实目录', async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'lsof-')));
    const cases: [string, string][] = [
      ['back\\slash', 'back\\\\slash'],
      ['tab\tx', 'tab\\tx'],
      ['nl\nx', 'nl\\nx'],
      ['c\u0001trl', 'c^Atrl'],
      ['a^Ab', 'a^Ab'],
      ['zw\u200bx', 'zw\\xe2\\x80\\x8bx'], // 零宽空格:lsof 按 UTF-8 字节逐个转义
    ];
    for (const [real, printed] of cases) {
      const dir = join(base, real);
      mkdirSync(dir);
      const runLsof = vi.fn(async () => `p1\nfcwd\nn${join(base, printed)}\n`);
      expect(await readProcessCwd(1, { platform: 'darwin', runLsof })).toBe(dir);
    }
  });
});
