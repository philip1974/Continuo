// @vitest-environment jsdom
// BDD: quick-open-recent / Windows 上 NTFS 不区分大小写:最近项 / 打开着的 tab 路径与扫描到的磁盘路径只差大小写(最常见是盘符,
// 终端链接 / 调试器报的 `c:\w\foo.md` 对扫描的 `C:\w\foo.md`)时是同一个文件,⌘P 空查询只应列一项(置顶为最近打开),
// 不应既合成一条「最近打开」又在下面再列一次磁盘上的同一文件。VSCode:编辑器历史与文件结果按 uriIdentityService.extUri 去重,
// Windows 上忽略路径大小写。(macOS 的同类问题 —— NFC / NFD 写法 —— 已由 NFC 兜底索引处理;Windows 的大小写没有兜底。)(边界审计第 264 轮)
import { describe, expect, it } from 'vitest';
import { editorHistoryFile, orderByRecent } from '@/plugins/quick-open/recent-files';
import type { QuickOpenFile } from '@/plugins/quick-open/store';
import { pinNavigatorPlatform } from '@/__tests__/_helpers/navigator-platform';

const ROOT = 'C:\\w';
const file = (rel: string): QuickOpenFile => ({
  absPath: `${ROOT}\\${rel}`,
  relPath: rel,
  relPathLower: rel.toLowerCase(),
  name: rel,
});

describe('Windows:最近项与扫描结果按不区分大小写的路径对上', () => {
  pinNavigatorPlatform('Win32');

  it('打开着的 tab 是小写盘符路径、扫描里是大写盘符的同一文件 → 只列一项,且置顶为最近打开', () => {
    const files = [file('a.md'), file('foo.md')];
    const tabPath = 'c:\\w\\foo.md';
    const open = new Set([tabPath]);
    const { items, recentCount } = orderByRecent(files, [tabPath], (p) => editorHistoryFile(p, ROOT, open));
    expect(items.filter((f) => f.absPath.toLowerCase() === 'c:\\w\\foo.md')).toHaveLength(1);
    expect(recentCount).toBe(1);
    expect(items).toHaveLength(2);
  });

  it('最近记录里的路径只差文件名大小写 → 命中扫描到的那一项', () => {
    const files = [file('a.md'), file('Foo.md')];
    const { items, recentCount } = orderByRecent(files, ['C:\\w\\foo.md']);
    expect(recentCount).toBe(1);
    expect(items.map((f) => f.absPath)).toEqual(['C:\\w\\Foo.md', 'C:\\w\\a.md']);
  });
});
