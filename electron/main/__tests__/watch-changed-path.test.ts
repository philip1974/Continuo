import { describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { resolveWatchChangedFileName, resolveWatchChangedPath } from '../ipc/fs.ipc';

describe('resolveWatchChangedPath — watcher 变更目录路径(平台原生分隔符)', () => {
  it('POSIX:根文件 → 根;子目录文件 → 子目录(/)', () => {
    // 注入 path.posix 模拟 POSIX 运行时(与下方 Windows 用例对称,各平台都可跑)。
    expect(resolveWatchChangedPath('/proj', 'a.ts', path.posix)).toBe('/proj');
    expect(resolveWatchChangedPath('/proj', 'sub/dir/a.ts', path.posix)).toBe(
      '/proj/sub/dir',
    );
  });

  it('Windows:用 path.win32 拼出原生反斜杠(不产生混合分隔符)', () => {
    // 注入 path.win32 模拟 Windows 运行时(生产环境 node:path 即 win32)。
    expect(
      resolveWatchChangedPath('C:\\proj', 'sub\\dir\\a.ts', path.win32),
    ).toBe('C:\\proj\\sub\\dir');
    expect(resolveWatchChangedPath('C:\\proj', 'a.ts', path.win32)).toBe(
      'C:\\proj',
    );
  });

  it('POSIX:`\\` 是文件名字符,不是分隔符(`a\\b.md` 在根下,不在不存在的目录 a 下)', () => {
    expect(resolveWatchChangedPath('/proj', 'a\\b.md', path.posix)).toBe('/proj');
    expect(resolveWatchChangedPath('/proj', 'sub/x\\y.ts', path.posix)).toBe('/proj/sub');
    expect(resolveWatchChangedPath('/proj', 'x\\y/a.ts', path.posix)).toBe('/proj/x\\y');
  });

  it('相对路径分隔符归一化走尾部扫描,不调用 String.replace', () => {
    const replaceSpy = vi.spyOn(String.prototype, 'replace');
    try {
      expect(
        resolveWatchChangedPath('C:\\proj', 'sub\\dir/a.ts', path.win32),
      ).toBe('C:\\proj\\sub\\dir');
      expect(resolveWatchChangedPath('/proj', 'a.ts', path.posix)).toBe('/proj');
      expect(replaceSpy).not.toHaveBeenCalled();
    } finally {
      replaceSpy.mockRestore();
    }
  });
});

describe('resolveWatchChangedFileName — watcher 回调 filename 的末段名(供 renderer 只重读命中 tab)', () => {
  it('根文件 / 子目录文件(/ 与 \\ 分隔)→ 末段名', () => {
    expect(resolveWatchChangedFileName('a.ts')).toBe('a.ts');
    expect(resolveWatchChangedFileName('sub/dir/a.ts')).toBe('a.ts');
    expect(resolveWatchChangedFileName('sub\\dir\\a.ts', true)).toBe('a.ts');
  });

  it('POSIX:`\\` 是文件名字符 → 末段名保留它', () => {
    expect(resolveWatchChangedFileName('a\\b.md', false)).toBe('a\\b.md');
    expect(resolveWatchChangedFileName('sub/x\\y.ts', false)).toBe('x\\y.ts');
  });

  it('末段为空(尾部分隔符 / 空串)→ undefined(视为未知文件,退化为目录级)', () => {
    expect(resolveWatchChangedFileName('sub/')).toBeUndefined();
    expect(resolveWatchChangedFileName('')).toBeUndefined();
  });
});
