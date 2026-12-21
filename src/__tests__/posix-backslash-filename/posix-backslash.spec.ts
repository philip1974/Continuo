// @vitest-environment jsdom
// BDD: posix-backslash-filename / macOS / Linux 上 `\` 是文件名字符,只按 `/` 切分;Windows 照旧两种分隔符
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  basename,
  containmentFold,
  containmentKey,
  dirname,
  isSameOrInsidePath,
  joinPath,
  someContainmentCandidate,
  splitPathSegments,
  stripRootPrefix,
} from '@/lib/path-cross';
import { basenameForChrome } from '@/lib/path-label';
import { basenamePreserveTrailing, recentRootLabelParts } from '@/panels/Explorer/path-utils';
import { tabLabelDescriptions } from '@/panels/Editor/tab-label-description';
import { isHiddenWithinRoot } from '@/panels/Explorer/tree-config';
import { openEditorRelPath, searchRelPath } from '@/panels/Search/open-editor-search';
import { normalizeWorkspaceRoot } from '@/stores/workspace.store';
import { resolveLink } from '@/panels/Editor/link-resolve';

let original: PropertyDescriptor | undefined;
function setPlatform(p: string): void {
  Object.defineProperty(window.navigator, 'platform', { value: p, configurable: true });
}
beforeEach(() => {
  original = Object.getOwnPropertyDescriptor(window.navigator, 'platform');
});
afterEach(() => {
  if (original) Object.defineProperty(window.navigator, 'platform', original);
  else delete (window.navigator as { platform?: string }).platform;
});

describe.each(['MacIntel', 'Linux x86_64'])('%s', (platform) => {
  beforeEach(() => setPlatform(platform));

  it('tab / 标题 / 状态栏展示名:整个 `a\\b.txt`', () => {
    expect(basenameForChrome('/w/a\\b.txt')).toBe('a\\b.txt');
    expect(basename('/w/a\\b.txt')).toBe('a\\b.txt');
    expect(basenamePreserveTrailing('/w/a\\b.txt')).toBe('a\\b.txt');
    expect(recentRootLabelParts('/w/x\\y')).toEqual({ name: 'x\\y', parent: '/w' });
  });

  it('父目录与拼接:`\\` 不算分隔符', () => {
    expect(dirname('/w/a\\b.txt')).toBe('/w');
    expect(dirname('/w/x\\y/f.ts')).toBe('/w/x\\y');
    expect(joinPath('/w/x\\y', 'f.ts')).toBe('/w/x\\y/f.ts');
    expect(splitPathSegments('src/a\\b.ts')).toEqual(['src', 'a\\b.ts']);
  });

  it('同名 tab 的父目录后缀按 `/` 计算', () => {
    expect(tabLabelDescriptions(['/w/p\\q/a.ts', '/w/r/a.ts'], '/w')).toEqual(['p\\q', 'r']);
  });

  it('路径归属:`/w/proj\\notes.txt` 是 `/w` 下与 proj 同级的文件,不在 `/w/proj` 内', () => {
    expect(isSameOrInsidePath('/w/proj', '/w/proj\\notes.txt')).toBe(false);
    expect(stripRootPrefix('/w/proj', '/w/proj\\notes.txt')).toBe('/w/proj\\notes.txt');
    expect(isSameOrInsidePath('/w/x\\y', '/w/x\\y/f')).toBe(true);
    const fold = containmentFold();
    const covered = (base: string, p: string): boolean => {
      const key = containmentKey(base, fold);
      return someContainmentCandidate(fold(p), (k) => k === key);
    };
    expect(covered('/w/proj', '/w/proj\\notes.txt')).toBe(false);
    expect(covered('/w/proj', '/w/proj/a/b')).toBe(true);
  });

  it('相对路径:名字以 `\\` 开头的文件保留这个 `\\`(`/w/\\x.txt` → `\\x.txt`)', () => {
    expect(stripRootPrefix('/w', '/w/\\x.txt')).toBe('\\x.txt');
    expect(stripRootPrefix('/w/', '/w/\\x.txt')).toBe('\\x.txt');
  });

  it('已打开编辑器的搜索结果路径保留 `\\`(与 main 磁盘结果的 relPath 同键,不重复出现)', () => {
    expect(searchRelPath('/w', '/w/a\\b.txt')).toBe('a\\b.txt');
    expect(openEditorRelPath('/w', '/x/a\\b.txt')).toEqual({ relPath: '/x/a\\b.txt', outsideRoot: true });
  });

  it('Markdown 相对链接 / 图片:目录或链接里的 `\\` 是名字的一部分', () => {
    expect(resolveLink('other.md', '/w/x\\y/cur.md', '/w')).toMatchObject({ kind: 'file', absPath: '/w/x\\y/other.md' });
    expect(resolveLink('a\\b.md', '/w/cur.md', '/w')).toMatchObject({ kind: 'file', absPath: '/w/a\\b.md' });
    expect(resolveLink('../z.md', '/w/x\\y/cur.md', '/w')).toMatchObject({ kind: 'file', absPath: '/w/z.md' });
  });

  it('以 `\\` 结尾的目录名不被当尾分隔符削掉(打开 `proj\\` 不变成打开 `proj`)', () => {
    expect(normalizeWorkspaceRoot('/u/proj\\')).toBe('/u/proj\\');
    expect(normalizeWorkspaceRoot('/u/proj\\/')).toBe('/u/proj\\');
    expect(basename('/w/x\\')).toBe('x\\');
    expect(dirname('/w/x\\/a')).toBe('/w/x\\');
    expect(isSameOrInsidePath('/u/proj\\', '/u/proj/a.ts')).toBe(false);
  });

  it('`x\\.y` 不以 `.` 开头 → 不算隐藏项', () => {
    expect(isHiddenWithinRoot('/w', '/w/x\\.y')).toBe(false);
    expect(isHiddenWithinRoot('/w', '/w/.x')).toBe(true);
  });
});

describe('Windows', () => {
  it('Windows 运行时:`\\` 照旧是分隔符', () => {
    setPlatform('Win32');
    expect(basenameForChrome('C:\\w\\a.txt')).toBe('a.txt');
    expect(basename('src\\a.ts')).toBe('a.ts');
    expect(resolveLink('..\\b.md', 'C:\\w\\a\\cur.md', 'C:\\w')).toMatchObject({ kind: 'file', absPath: 'C:\\w\\b.md' });
    expect(dirname('C:\\w\\a.txt')).toBe('C:\\w');
    expect(joinPath('C:\\w', 'f.ts')).toBe('C:\\w\\f.ts');
    expect(searchRelPath('C:\\w', 'C:\\w\\a\\b.txt')).toBe('a/b.txt');
  });

  it('非 Windows 运行时遇到 Windows 形态路径(盘符 / UNC)仍按 Windows 切分', () => {
    setPlatform('MacIntel');
    expect(basenameForChrome('C:\\w\\a.txt')).toBe('a.txt');
    expect(dirname('\\\\srv\\share\\a.txt')).toBe('\\\\srv\\share');
    expect(isSameOrInsidePath('C:\\w', 'C:\\w\\a.txt')).toBe(true);
    expect(stripRootPrefix('C:\\w', 'C:\\w\\a.txt')).toBe('a.txt');
  });
});
