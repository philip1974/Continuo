import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { atomicWriteJson } from '../../../electron/main/lib/atomic-write';
import { defaultExplorerV3, loadExplorer, writeExplorerFile } from '../../../electron/main/persistence';

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(tmpdir(), 'continuo-atomic-json-'));
  file = path.join(dir, 'explorer.json');
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});

describe('atomic explorer persistence writes', () => {
  it('T17: writes temp file in the same directory with a unique suffix', async () => {
    const renameSpy = vi.spyOn(fs, 'rename');

    await atomicWriteJson(file, { a: 1 });
    await atomicWriteJson(file, { b: 2 });

    const tempPaths = renameSpy.mock.calls.map(([tempPath]) =>
      String(tempPath),
    );
    expect(tempPaths).toHaveLength(2);
    expect(new Set(tempPaths).size).toBe(2);
    for (const tempPath of tempPaths) {
      expect(path.dirname(tempPath)).toBe(dir);
      expect(path.basename(tempPath)).toMatch(
        /^\.explorer\.json\.\d+\.[a-f0-9]{8}\.tmp$/,
      );
    }
  });

  it('T17: writes the final JSON file and leaves no temp file after rename', async () => {
    const payload = { version: 3, windows: { '1': { layout: { panels: [] } } } };

    await atomicWriteJson(file, payload);

    expect(JSON.parse(await fs.readFile(file, 'utf-8'))).toEqual(payload);
    const entries = await fs.readdir(dir);
    expect(entries.filter((entry) => entry.endsWith('.tmp'))).toEqual([]);
  });

  it('T17: does not create the target file when JSON.stringify fails', async () => {
    const payload: { self?: unknown } = {};
    payload.self = payload;

    await expect(atomicWriteJson(file, payload)).rejects.toThrow(
      /circular structure/i,
    );
    expect(existsSync(file)).toBe(false);
  });

  // 数据安全(复查 P2):temp 用 open('wx') 排他创建,绝不盲目截断已存在同名文件。
  // helper 被 permissions/path-scopes/enabled/settings/explorer/plugin-data 复用,temp 名
  // 撞到已有文件时旧 'w' 会先截断它、失败再 unlink → 销毁非本次创建的文件。固定 randomBytes
  // 强制每次 temp 同名 → 预置该 temp 文件后,'wx' 全部 EEXIST → 抛错,且原文件不被截断/删除。
  it('T18: temp 名撞已有文件 → wx 不截断、不删该文件,target 不创建', async () => {
    // 固定随机字节 → temp 名恒定,可确定复现撞名
    vi.spyOn(crypto, 'randomBytes').mockReturnValue(
      Buffer.from('deadbeef', 'hex') as unknown as ReturnType<
        typeof crypto.randomBytes
      >,
    );
    const collidingTemp = path.join(
      dir,
      `.explorer.json.${process.pid}.deadbeef.tmp`,
    );
    await fs.writeFile(collidingTemp, 'PRE-EXISTING-SENTINEL', 'utf-8');

    await expect(atomicWriteJson(file, { version: 3 })).rejects.toMatchObject({
      code: 'EEXIST',
    });

    // 撞名文件未被截断(内容完好)、未被 unlink,target 未创建
    expect(await fs.readFile(collidingTemp, 'utf-8')).toBe(
      'PRE-EXISTING-SENTINEL',
    );
    expect(existsSync(file)).toBe(false);
  });

  // 安全(H2,多用户 Linux):此 helper 只写 userData 内部文件(explorer/settings/插件授权/插件数据/
  // stdio 发现文件)。tmp 按默认 umask(常见 022)建成 0644,rename 后同机其他用户可读。须 0600 创建,
  // 覆盖既有 0644 文件后也收紧为 0600。
  it.skipIf(process.platform === 'win32')(
    'T17b: 新建与覆盖都落成 0600(不受进程 umask 放宽)',
    async () => {
      const prev = process.umask(0o022);
      try {
        await atomicWriteJson(file, { a: 1 });
        expect((await fs.stat(file)).mode & 0o777).toBe(0o600);

        await fs.chmod(file, 0o644);
        await atomicWriteJson(file, { a: 2 });
        expect((await fs.stat(file)).mode & 0o777).toBe(0o600);
      } finally {
        process.umask(prev);
      }
    },
  );

  it('T17: unlinks the temp file when rename fails', async () => {
    const renameSpy = vi
      .spyOn(fs, 'rename')
      .mockRejectedValueOnce(new Error('rename failed'));

    await expect(atomicWriteJson(file, { version: 3 })).rejects.toThrow(
      'rename failed',
    );

    const tempPath = String(renameSpy.mock.calls[0]?.[0]);
    expect(path.dirname(tempPath)).toBe(dir);
    expect(existsSync(tempPath)).toBe(false);
    expect(existsSync(file)).toBe(false);
    const entries = await fs.readdir(dir);
    expect(entries.filter((entry) => entry.endsWith('.tmp'))).toEqual([]);
  });
});

// T17c:Windows 上目标被别的句柄占用时 rename 报 EPERM / EACCES / EBUSY → 退避重试(VSCode pfs.renameWithRetry)
describe('T17c Windows rename 重试', () => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  const busy = (code: string) => Object.assign(new Error(`${code}: operation not permitted, rename`), { code });
  const asPlatform = (value: string) => Object.defineProperty(process, 'platform', { ...platform, value });
  afterEach(() => {
    Object.defineProperty(process, 'platform', platform);
  });

  it.each(['EPERM', 'EACCES', 'EBUSY'])('%s 是暂时的:重试到成功,文件写成、不留 temp', async (code) => {
    asPlatform('win32');
    await fs.writeFile(file, '{"old":1}');
    const real = fs.rename.bind(fs);
    const renameSpy = vi
      .spyOn(fs, 'rename')
      .mockRejectedValueOnce(busy(code))
      .mockRejectedValueOnce(busy(code))
      .mockImplementation(real);
    await atomicWriteJson(file, { version: 3 });
    expect(renameSpy).toHaveBeenCalledTimes(3);
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({ version: 3 });
    expect((await fs.readdir(dir)).filter((e) => e.endsWith('.tmp'))).toEqual([]);
  });

  it('其它错误不重试;目标是目录不重试;非 Windows 不重试', async () => {
    asPlatform('win32');
    const spy = vi.spyOn(fs, 'rename').mockRejectedValue(busy('ENOSPC'));
    await expect(atomicWriteJson(file, { a: 1 })).rejects.toMatchObject({ code: 'ENOSPC' });
    expect(spy).toHaveBeenCalledTimes(1);

    spy.mockClear();
    spy.mockRejectedValue(busy('EPERM'));
    const dirTarget = path.join(dir, 'sub');
    await fs.mkdir(dirTarget);
    await expect(atomicWriteJson(dirTarget, { a: 1 })).rejects.toMatchObject({ code: 'EPERM' });
    expect(spy).toHaveBeenCalledTimes(1);

    spy.mockClear();
    asPlatform('linux');
    await expect(atomicWriteJson(file, { a: 1 })).rejects.toMatchObject({ code: 'EPERM' });
    expect(spy).toHaveBeenCalledTimes(1);
    expect((await fs.readdir(dir)).filter((e) => e.endsWith('.tmp'))).toEqual([]);
  });
});

// 写端总量上限与读端(16MiB)对齐:超限文件一旦写出,之后读取一律抛错且不自愈 → 写入口拒写,原文件保持可读。
describe('writeExplorerFile 总量上限', () => {
  it('序列化后超过 16MiB → 抛 PAYLOAD_TOO_LARGE,原文件不变且仍可读', async () => {
    const ok = defaultExplorerV3();
    await writeExplorerFile(file, ok);
    const before = await fs.readFile(file, 'utf8');
    const huge = { ...ok, filler: 'x'.repeat(16 * 1024 * 1024 + 1) } as never;
    await expect(writeExplorerFile(file, huge)).rejects.toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });
    expect(await fs.readFile(file, 'utf8')).toBe(before);
    await expect(loadExplorer(file)).resolves.not.toBeNull();
  });
});

