// @vitest-environment jsdom
// BDD: search-editor / Linux 上磁盘文件名是 NFD(如从 macOS 拷来的 café.md)时,搜索编辑器结果的文件行指向磁盘上的这个文件:
//   点文件行 / 结果行打开的是 `/root/cafe\u0301.md`(磁盘原样),不是只差规范化的 `/root/caf\u00e9.md`(Linux 上那是另一个文件
//   或不存在)。VSCode 搜索编辑器的文件行是结果 URI 的相对路径(labelService relative),非 macOS 不做 NFC 归一。
//   兄弟修复:aa500f945(git 装饰的 NFC 归一只在 macOS)。(边界审计第 262 轮)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runTextSearch } from '../../../electron/main/search/text-search';
import type { SearchFileResult } from '../../../electron/shared/workspace-search';
import { searchEditorFileLabel, searchEditorLocationAt } from '../../panels/SearchEditor/search-editor-serialization';
import { pinNavigatorPlatform } from '../_helpers/navigator-platform';

const NFD_NAME = 'cafe\u0301.md';

let root: string;
let platform: PropertyDescriptor | undefined;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'se-nfd-'));
  writeFileSync(path.join(root, NFD_NAME), 'TODO\n');
  platform = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
});
afterEach(() => {
  if (platform) Object.defineProperty(process, 'platform', platform);
  rmSync(root, { recursive: true, force: true });
});

describe('Linux:NFD 文件名的搜索编辑器结果', () => {
  pinNavigatorPlatform('Linux x86_64');

  it('文件行 / 结果行打开磁盘上的 NFD 文件', async () => {
    expect(readdirSync(root)).toContain(NFD_NAME); // 前提:磁盘按原样保存 NFD
    const found: SearchFileResult[] = [];
    await runTextSearch({
      root,
      query: { pattern: 'TODO', isRegex: false, matchCase: false, wholeWord: false, include: '', exclude: '' },
      onFiles: (fs) => found.push(...fs),
    });
    expect(found).toHaveLength(1);
    const text = `${searchEditorFileLabel(found[0]!)}:\n  1: TODO\n`;
    expect(searchEditorLocationAt(text, 0, 0, root)?.path).toBe(path.join(root, NFD_NAME));
    expect(searchEditorLocationAt(text, 1, 5, root)?.path).toBe(path.join(root, NFD_NAME));
  });
});
