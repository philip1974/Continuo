// @vitest-environment node
// 断点对文件删除 / 保存的处理(DebugService.onFilesChanged)接在 main 的目录监视上:与 renderer 的 fs:dir-changed 同源
//(VSCode debugService 订阅 fileService.onDidFilesChange)。见同目录 README「4」。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  dialog: {},
  shell: {},
}));

afterEach(() => vi.restoreAllMocks());

describe('main 侧目录变化订阅(onDirChanged)', () => {
  it('每次 dir-changed 广播都带 path / files 通知订阅者;一个订阅者抛错不影响其它,退订后不再收到', async () => {
    const { broadcastDirChanged, onDirChanged } = await import('../../../electron/main/ipc/fs.ipc');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const seen: unknown[] = [];
    const offBad = onDirChanged(() => {
      throw new Error('boom');
    });
    const off = onDirChanged((path, files) => seen.push([path, files]));
    expect(() => broadcastDirChanged('/repo', ['app.js'])).not.toThrow();
    broadcastDirChanged('/repo/src');
    off();
    offBad();
    broadcastDirChanged('/repo');
    expect(seen).toEqual([
      ['/repo', ['app.js']],
      ['/repo/src', undefined],
    ]);
  });

  it('主进程把目录变化交给 DebugService.onFilesChanged', () => {
    const src = readFileSync(join(__dirname, '..', '..', '..', 'electron', 'main', 'index.ts'), 'utf-8');
    const at = src.indexOf('onDirChanged((');
    expect(at).toBeGreaterThan(0);
    expect(src.slice(at, at + 200)).toContain('debugService.onFilesChanged(dir, files)');
  });
});
