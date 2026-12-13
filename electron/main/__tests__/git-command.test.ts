// lib/git-command:macOS 上 PATH 的 git 是 /usr/bin/git 时先 `xcode-select -p`(VSCode findGitDarwin),未装命令行开发者
// 工具 → 不可用(不执行会弹安装框的占位 git);探测进程内只跑一次。全部用桩,不执行真实 xcode-select / git。
import { describe, expect, it, vi } from 'vitest';
import { createGitCommandResolver, type GitCommandDeps } from '../lib/git-command';

function deps(over: Partial<GitCommandDeps> & { executables: readonly string[] }): GitCommandDeps & {
  probeDeveloperTools: ReturnType<typeof vi.fn>;
} {
  return {
    platform: 'darwin',
    isExecutable: (p) => over.executables.includes(p),
    ...over,
    probeDeveloperTools: vi.fn(over.probeDeveloperTools ?? (() => Promise.resolve(true))),
  } as GitCommandDeps & { probeDeveloperTools: ReturnType<typeof vi.fn> };
}

const ENV = { PATH: '/usr/bin:/bin' };

describe('macOS:PATH 中的 git 是 /usr/bin/git', () => {
  it('xcode-select -p 失败(未装命令行开发者工具)→ ENOENT 拒绝;只探测一次', async () => {
    const d = deps({ executables: ['/usr/bin/git'], probeDeveloperTools: () => Promise.resolve(false) });
    const resolve = createGitCommandResolver(d);
    await expect(resolve(ENV)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(resolve(ENV)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(d.probeDeveloperTools).toHaveBeenCalledTimes(1);
  });

  it('探测本身抛错 → 不下结论,照常用 git(VSCode 只认退出码 2)', async () => {
    const d = deps({ executables: ['/usr/bin/git'], probeDeveloperTools: () => Promise.reject(new Error('spawn')) });
    expect(await createGitCommandResolver(d)(ENV)).toBe('git');
  });

  it('平台缺省时按调用时的 process.platform', async () => {
    const real = process.platform;
    const d = deps({ executables: ['/usr/bin/git'], probeDeveloperTools: () => Promise.resolve(false) });
    const resolve = createGitCommandResolver({ isExecutable: d.isExecutable, probeDeveloperTools: d.probeDeveloperTools });
    try {
      Object.defineProperty(process, 'platform', { value: 'darwin' });
      await expect(resolve(ENV)).rejects.toMatchObject({ code: 'ENOENT' });
      Object.defineProperty(process, 'platform', { value: 'linux' });
      expect(await resolve(ENV)).toBe('git');
    } finally {
      Object.defineProperty(process, 'platform', { value: real });
    }
  });

  it('已安装 → git;并发 / 多次调用只探测一次', async () => {
    const d = deps({ executables: ['/usr/bin/git'] });
    const resolve = createGitCommandResolver(d);
    expect(await Promise.all([resolve(ENV), resolve(ENV)])).toEqual(['git', 'git']);
    expect(await resolve(ENV)).toBe('git');
    expect(d.probeDeveloperTools).toHaveBeenCalledTimes(1);
  });
});

describe('不探测', () => {
  it('PATH 中先找到别处的 git(Homebrew 等)→ 直接用,不跑 xcode-select', async () => {
    const d = deps({
      executables: ['/opt/homebrew/bin/git', '/usr/bin/git'],
      probeDeveloperTools: () => Promise.resolve(false),
    });
    expect(await createGitCommandResolver(d)({ PATH: 'relative:/opt/homebrew/bin:/usr/bin' })).toBe('git');
    expect(d.probeDeveloperTools).not.toHaveBeenCalled();
  });

  it('PATH 中没有 git → 原样交给 spawn(由其报 ENOENT)', async () => {
    const d = deps({ executables: [], probeDeveloperTools: () => Promise.resolve(false) });
    expect(await createGitCommandResolver(d)(ENV)).toBe('git');
    expect(d.probeDeveloperTools).not.toHaveBeenCalled();
  });

  it('非 macOS(Linux)→ 原样,不跑 xcode-select', async () => {
    const d = deps({ platform: 'linux', executables: ['/usr/bin/git'], probeDeveloperTools: () => Promise.resolve(false) });
    expect(await createGitCommandResolver(d)(ENV)).toBe('git');
    expect(d.probeDeveloperTools).not.toHaveBeenCalled();
  });
});
