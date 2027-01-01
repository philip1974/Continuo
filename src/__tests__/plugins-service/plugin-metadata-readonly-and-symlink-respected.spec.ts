// @vitest-environment jsdom
// BDD: plugins-service / 插件元数据文件(_permissions.json / _enabled.json)被用户 chmod 只读或换成符号链接时,写入不得绕过:
//   只读 → 写入以 EACCES 失败、文件内容与只读位不变;符号链接 → 链接保留、写穿到链接目标。
//   VSCode 依据:FileService.validateWriteFile 对 locked(不可写)文件报 FILE_PERMISSION_DENIED;
//   DiskFileSystemProvider.canWriteFileAtomic 对符号链接不走原子 rename,按路径写(跟随链接)。
//   同仓 user-settings.json 已按此处理(atomicWriteText followSymlink),插件元数据写入口遗漏。(边界审计第 370 轮)
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir(), isPackaged: false },
  BrowserWindow: { getAllWindows: () => [] },
}));

import { writeEnabledIds, writePermissions } from '../../../electron/main/services/plugins.service';

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), 'plugin-meta-'));
  dirs.push(d);
  return d;
}

afterEach(async () => {
  for (const d of dirs.splice(0)) {
    await fs.chmod(d, 0o700).catch(() => undefined);
    for (const name of await fs.readdir(d).catch(() => [] as string[])) {
      await fs.chmod(path.join(d, name), 0o600).catch(() => undefined);
    }
    await fs.rm(d, { recursive: true, force: true });
  }
});

describe.skipIf(process.platform === 'win32')('插件元数据写入尊重只读位与符号链接', () => {
  it('_permissions.json 只读:writePermissions 以 EACCES 失败,原内容与只读位保留', async () => {
    const d = await tmp();
    const file = path.join(d, '_permissions.json');
    const locked = JSON.stringify({ 'acme.tool': { 'fs.read': 'denied' } });
    await fs.writeFile(file, locked);
    await fs.chmod(file, 0o444);

    await expect(writePermissions(d, { 'acme.tool': { 'fs.read': 'granted' } } as never)).rejects.toMatchObject({
      code: 'EACCES',
    });
    expect(await fs.readFile(file, 'utf8')).toBe(locked);
    expect((await fs.stat(file)).mode & 0o777).toBe(0o444);
  });

  it('_enabled.json 只读:writeEnabledIds 以 EACCES 失败,原内容保留', async () => {
    const d = await tmp();
    const file = path.join(d, '_enabled.json');
    await fs.writeFile(file, '["acme.tool"]');
    await fs.chmod(file, 0o444);

    await expect(writeEnabledIds(d, ['acme.tool', 'acme.other'])).rejects.toMatchObject({ code: 'EACCES' });
    expect(await fs.readFile(file, 'utf8')).toBe('["acme.tool"]');
  });

  it('_enabled.json 是符号链接:写入后链接仍在,内容写到链接目标', async () => {
    const d = await tmp();
    const target = path.join(d, 'enabled-dotfiles.json');
    const file = path.join(d, '_enabled.json');
    await fs.writeFile(target, '["acme.tool"]');
    await fs.symlink(target, file);

    await writeEnabledIds(d, ['acme.tool', 'acme.other']);

    expect((await fs.lstat(file)).isSymbolicLink()).toBe(true);
    expect(JSON.parse(await fs.readFile(target, 'utf8'))).toEqual(['acme.tool', 'acme.other']);
  });
});
