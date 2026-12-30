// @vitest-environment jsdom
// BDD: markdown-path-completion / macOS、Linux 上 `\` 是合法文件名字符(`a\b.md` 是一个文件,path-cross backslashIsSeparator):
//   路径补全列出目录下一级时,名字里带 `\` 的文件应原样作为一个文件候选,不应被拆成文件夹 `a`(VSCode readDirectory 返回磁盘原样名)。
//   现状:04b70477a 改用 `split(/[\\/]/)` 按段取名,不看平台一律把 `\` 当分隔符 → 出现不存在的文件夹 `a`,文件本身丢失
//   (04b70477a~1 按 splitPathSegments 只切 `/`,结果正确)。Windows 上 `\` 仍是分隔符。(边界审计第 377 轮)
import { pinNavigatorPlatform } from '../_helpers/navigator-platform';
import { describe, expect, it } from 'vitest';
import type { QuickOpenFile } from '@/plugins/quick-open/store';
import { directoryEntries } from '@/panels/Editor/codemirror-markdown-path-completion';

const file = (absPath: string): QuickOpenFile => {
  const relPath = absPath.slice('/w/'.length);
  return { absPath, relPath, relPathLower: relPath.toLowerCase(), name: absPath.slice(absPath.lastIndexOf('/') + 1) };
};

for (const platform of ['MacIntel', 'Linux x86_64']) {
  describe(`${platform}:文件名里带反斜杠`, () => {
    pinNavigatorPlatform(platform);

    it('`/w` 下的 `a\\b.md` 是一个文件候选', () => {
      expect(directoryEntries([file('/w/a\\b.md'), file('/w/c.md')], '/w')).toEqual([
        { name: 'a\\b.md', isDirectory: false },
        { name: 'c.md', isDirectory: false },
      ]);
    });

    it('名字带反斜杠的文件夹 `x\\y` 原样列出', () => {
      expect(directoryEntries([file('/w/x\\y/z.md')], '/w')).toEqual([{ name: 'x\\y', isDirectory: true }]);
    });
  });
}
