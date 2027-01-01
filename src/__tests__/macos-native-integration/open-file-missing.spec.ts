// BDD: macos-native-integration 第 3 条 —— open-file(Dock / 系统最近项)指向不存在的路径:从「最近打开」移除并提示
// 「路径不存在」,不开窗口;无权限 / 其它 stat 失败 / 文件照旧静默跳过。照 VSCode windowsMainService doExtractPathsFromAPI /
// doResolveFilePath。见同目录 README。
import { describe, expect, it, vi } from 'vitest';
import { probeOpenPath, reportMissingOpenPath } from '../../../electron/main/lib/open-missing-path';
import type { MainT } from '../../../electron/main/i18n';

const errno = (code: string) => Object.assign(new Error(code), { code });
const statOf = (r: { isDirectory(): boolean } | Error) => (): Promise<{ isDirectory(): boolean }> =>
  r instanceof Error ? Promise.reject(r) : Promise.resolve(r);

describe('open-file 的路径判定', () => {
  it('目录 → directory;文件 → other', async () => {
    expect(await probeOpenPath(statOf({ isDirectory: () => true }), '/d')).toBe('directory');
    expect(await probeOpenPath(statOf({ isDirectory: () => false }), '/f.txt')).toBe('other');
  });

  it('ENOENT / ENOTDIR → missing', async () => {
    expect(await probeOpenPath(statOf(errno('ENOENT')), '/gone')).toBe('missing');
    expect(await probeOpenPath(statOf(errno('ENOTDIR')), '/file.txt/sub')).toBe('missing');
  });

  it('无权限 / 失联网络盘 / 判定闸超时等 → other(路径可能还在,不当作不存在)', async () => {
    for (const code of ['EACCES', 'EPERM', 'ETIMEDOUT', 'EIO']) {
      expect(await probeOpenPath(statOf(errno(code)), '/x'), code).toBe('other');
    }
    expect(await probeOpenPath(statOf(new Error('gate timeout')), '/x')).toBe('other');
  });
});

describe('路径不存在的处理', () => {
  const t = ((key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${JSON.stringify(params)}` : key) as unknown as MainT;

  it('先从最近打开移除该路径,再弹 info 提示(只有「确定」,文案同 ⌃R 已删除最近项的标题)', async () => {
    const order: string[] = [];
    const removeRecent = vi.fn(async (p: string) => {
      order.push(`remove ${p}`);
    });
    const showMessageBox = vi.fn(async () => {
      order.push('box');
      return { response: 0 };
    });
    await reportMissingOpenPath('/w/gone', { t, removeRecent, showMessageBox });
    expect(order).toEqual(['remove /w/gone', 'box']);
    expect(showMessageBox).toHaveBeenCalledWith({
      type: 'info',
      buttons: ['common.ok'],
      defaultId: 0,
      noLink: true,
      message: 'panels.explorer.recent_missing.title:{"path":"/w/gone"}',
    });
  });

  it('路径里的换行 / 双向控制字符在提示里换成「�」(从最近列表移除的仍是原路径)', async () => {
    const removeRecent = vi.fn(async () => undefined);
    const showMessageBox = vi.fn(async () => ({ response: 0 }));
    await reportMissingOpenPath('/w/a\u202Efdp.sh\nx', { t, removeRecent, showMessageBox });
    expect(removeRecent).toHaveBeenCalledWith('/w/a\u202Efdp.sh\nx');
    expect(showMessageBox).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'panels.explorer.recent_missing.title:{"path":"/w/a\uFFFDfdp.sh\uFFFDx"}' }),
    );
  });

  it('移除失败 → 仍提示', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const showMessageBox = vi.fn(async () => ({ response: 0 }));
    await reportMissingOpenPath('/w/gone', { t, removeRecent: () => Promise.reject(new Error('EACCES')), showMessageBox });
    expect(showMessageBox).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
