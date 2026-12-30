// @vitest-environment jsdom
// BDD: markdown-path-completion / macOS(大小写不敏感的文件系统)上链接里写小写文件夹名、磁盘上是大写(`[t](notes/`,磁盘 `Notes/`):
//   应列出该文件夹下的文件 / 文件夹(VSCode MdPathCompletionProvider readDirectory 由文件系统找到同一目录)。
//   现状:c4cf3d531 只在「链接里的目录路径小写后有变化」时才把文件路径前缀换成链接写法;链接本来就是小写时直接拿磁盘原样路径去
//   剥目录前缀,剥不掉 → 把绝对路径第一段 `w` 当成子文件夹列出(此前为空列表,现在给出错误候选)。(边界审计第 376 轮)
import { pinNavigatorPlatform } from '../_helpers/navigator-platform';
import { describe, expect, it } from 'vitest';
import type { QuickOpenFile } from '@/plugins/quick-open/store';
import { directoryEntries } from '@/panels/Editor/codemirror-markdown-path-completion';

const file = (absPath: string): QuickOpenFile => {
  const relPath = absPath.slice('/w/'.length);
  return { absPath, relPath, relPathLower: relPath.toLowerCase(), name: absPath.slice(absPath.lastIndexOf('/') + 1) };
};

describe('macOS:链接里小写文件夹名、磁盘上大写', () => {
  pinNavigatorPlatform('MacIntel');

  it('`/w/notes` 列出磁盘 `/w/Notes` 下的文件与文件夹', () => {
    const files = [file('/w/Notes/A.md'), file('/w/Notes/Sub/b.md')];
    expect(directoryEntries(files, '/w/notes')).toEqual([
      { name: 'Sub', isDirectory: true },
      { name: 'A.md', isDirectory: false },
    ]);
  });

  it('只差大小写与规范化:`/w/café`(NFC 小写)列出磁盘 `/w/Café`(NFD)下的文件', () => {
    expect(directoryEntries([file('/w/Cafe\u0301/x.md')], '/w/caf\u00e9')).toEqual([{ name: 'x.md', isDirectory: false }]);
  });
});
