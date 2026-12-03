// 同名文件 tab 的区分描述(对齐 VSCode「workbench.editor.labelFormat: default」multiEditorTabsControl.shortenTabLabels:重名时
// 各 tab 的描述取父目录相对工作区根的路径,再经 labels.ts `shorten` 缩成能互相区分的片段;不重名的 tab 不显示)。
import { describe, expect, it } from 'vitest';
import { shorten, tabLabelDescriptions } from '../../panels/Editor/tab-label-description';

describe('tabLabelDescriptions — 同名 tab 的区分描述(VSCode shortenTabLabels)', () => {
  it('basename 不重复 → 都不显示', () => {
    expect(tabLabelDescriptions(['/w/a.ts', '/w/b.ts'], '/w')).toEqual([null, null]);
  });

  it('父目录名即可区分 → 只显示相对父目录', () => {
    expect(tabLabelDescriptions(['/w/a/index.ts', '/w/b/index.ts', '/w/c.ts'], '/w')).toEqual(['a', 'b', null]);
  });

  it('父目录同名 → 区分段后接 `…`(`x/…`、`y/…`)', () => {
    expect(tabLabelDescriptions(['/w/x/a/index.ts', '/w/y/a/index.ts'], '/w')).toEqual(['x/…', 'y/…']);
  });

  it('共同前缀 → 前接 `…`(`src/a` 对 `src/b` → `…/a`、`…/b`)', () => {
    expect(tabLabelDescriptions(['/w/src/a/x.ts', '/w/src/b/x.ts'], '/w')).toEqual(['…/a', '…/b']);
  });

  it('工作区根目录下的文件描述为 `./`', () => {
    expect(tabLabelDescriptions(['/w/index.ts', '/w/src/index.ts'], '/w')).toEqual(['./', 'src']);
  });

  it('工作区外的文件按完整父目录缩短;无工作区同', () => {
    expect(tabLabelDescriptions(['/w/a/x.ts', '/other/a/x.ts'], '/w')).toEqual(['a', '/other/…']);
    expect(tabLabelDescriptions(['/p/a/x.ts', '/p/b/x.ts'], null)).toEqual(['/p/a', '/p/b']);
  });

  it('同一路径重复(描述全相同)→ 不显示', () => {
    expect(tabLabelDescriptions(['/w/p/x.ts', '/w/p/x.ts'], '/w')).toEqual([null, null]);
  });

  it('Windows 路径按 `\\` 分段并沿用 `\\`', () => {
    expect(tabLabelDescriptions(['C:\\w\\a\\x.ts', 'C:\\w\\b\\x.ts'], 'C:\\w')).toEqual(['a', 'b']);
    expect(tabLabelDescriptions(['C:\\w\\a\\src\\x.ts', 'C:\\w\\b\\src\\x.ts'], 'C:\\w')).toEqual(['a\\…', 'b\\…']);
  });
});

// VSCode src/vs/base/test/common/labels.test.ts「shorten - not windows」子集,及「shorten - windows」子集(显式传 `\\`)
describe('shorten(VSCode labels.ts)', () => {
  const s = (paths: string[]) => shorten(paths, '/');
  const w = (paths: string[]) => shorten(paths, '\\');

  it('nothing to shorten', () => {
    expect(s(['a'])).toEqual(['a']);
    expect(s(['a', 'b'])).toEqual(['a', 'b']);
    expect(s(['/a', '/b'])).toEqual(['/a', '/b']);
    expect(s(['~/a/b/c', '~/a/b/c'])).toEqual(['~/a/b/c', '~/a/b/c']);
    expect(s(['a', 'b', 'c'])).toEqual(['a', 'b', 'c']);
  });

  it('completely different paths / same beginning', () => {
    expect(s(['a/b', 'c/d', 'e/f'])).toEqual(['…/b', '…/d', '…/f']);
    expect(s(['a', 'a/b'])).toEqual(['a', '…/b']);
    expect(s(['a/b', 'a/b/c'])).toEqual(['…/b', '…/c']);
    expect(s(['a', 'a/b', 'a/b/c'])).toEqual(['a', '…/b', '…/c']);
    expect(s(['/a/b', '/a/c'])).toEqual(['/a/b', '/a/c']);
  });

  it('same ending', () => {
    expect(s(['a', 'b/a'])).toEqual(['a', 'b/…']);
    expect(s(['a/b/c', 'd/b/c'])).toEqual(['a/…', 'd/…']);
    expect(s(['a/b/c/d', 'f/b/c/d'])).toEqual(['a/…', 'f/…']);
    expect(s(['d/e/a/b/c', 'd/b/c'])).toEqual(['…/a/…', 'd/b/…']);
    expect(s(['a/b/c/d', 'a/f/b/c/d'])).toEqual(['a/b/…', '…/f/…']);
    expect(s(['a/b/a', 'b/b/a'])).toEqual(['a/b/…', 'b/b/…']);
    expect(s(['d/f/a/b/c', 'h/d/b/c'])).toEqual(['…/a/…', 'h/…']);
    expect(s(['/x/b', '/y/b'])).toEqual(['/x/…', '/y/…']);
  });

  it('same name ending / middle / case-sensitive / empty', () => {
    expect(s(['a/b', 'a/c', 'a/e-b'])).toEqual(['…/b', '…/c', '…/e-b']);
    expect(s(['a/b/c', 'd/b/e'])).toEqual(['…/c', '…/e']);
    expect(s(['a/b/c', 'd/b/C'])).toEqual(['…/c', '…/C']);
    expect(s(['a', 'a/b', 'a/b/c', 'd/b/c', 'd/b'])).toEqual(['a', 'a/b', 'a/b/c', 'd/b/c', 'd/b']);
    expect(s(['a', 'a/b', 'b'])).toEqual(['a', 'a/b', 'b']);
    expect(s(['', 'a', 'b', 'b/c', 'a/c'])).toEqual(['./', 'a', 'b', 'b/c', 'a/c']);
  });

  it('url paths', () => {
    expect(s(['https://a.com/x/y', 'https://b.com/x/y'])).toEqual(['https://a.com/…', 'https://b.com/…']);
    expect(s(['https://a.com/b', 'https://a.com/b/c'])).toEqual(['https://a.com/b', 'https://a.com/…/c']);
    expect(s(['https://a.com/x/y/z', 'https://a.com/x/w/z'])).toEqual(['https://a.com/…/y/…', 'https://a.com/…/w/…']);
  });

  it('windows:盘符 / UNC 前缀保留', () => {
    expect(w(['\\\\x\\a', '\\\\x\\a'])).toEqual(['\\\\x\\a', '\\\\x\\a']);
    expect(w(['C:\\a', 'C:\\b'])).toEqual(['C:\\a', 'C:\\b']);
    expect(w(['x:\\a\\b', 'x:\\a\\c'])).toEqual(['x:\\…\\b', 'x:\\…\\c']);
    expect(w(['a\\b\\c', 'x:\\0\\a\\b\\c'])).toEqual(['a\\b\\c', 'x:\\0\\…']);
    expect(w(['x:\\a\\b', 'y:\\a\\b'])).toEqual(['x:\\…', 'y:\\…']);
    expect(w(['\\\\x\\b', '\\\\y\\b'])).toEqual(['\\\\x\\…', '\\\\y\\…']);
    expect(w(['', 'a'])).toEqual(['.\\', 'a']);
  });
});
