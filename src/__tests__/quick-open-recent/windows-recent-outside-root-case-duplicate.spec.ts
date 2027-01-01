// @vitest-environment jsdom
// BDD: quick-open-recent / Windows 上同一个工作区外的文件先后以只差大小写的路径打开过(文件对话框给 `C:\out\x.md`、终端链接给
// `c:\out\x.md`):⌘P 空查询的「最近打开」只应列它一项,不应合成两条同名同文件的最近项。macOS 上同一工作区外文件的 NFC / NFD
// 两种写法同理(与 pathEquals 同口径的身份键)。现状:最近记录按码元去重、两种写法各存一条,工作区外的合成项没有走兜底身份键,
// 列出两条。VSCode 依据:编辑器历史按 uriIdentityService.extUri 去重(Windows / macOS 文件系统忽略路径大小写 / 规范化差异时视为同一资源),
// 同一文件在历史里只有一项。(边界审计第 265 轮)(边界审计第 265 轮)
import { beforeEach, describe, expect, it } from 'vitest';
import { editorHistoryFile, orderByRecent, recentFilesFor, recordRecentFile } from '@/plugins/quick-open/recent-files';
import type { QuickOpenFile } from '@/plugins/quick-open/store';
import { pinNavigatorPlatform } from '@/__tests__/_helpers/navigator-platform';

const file = (root: string, sep: string, rel: string): QuickOpenFile => ({
  absPath: `${root}${sep}${rel}`,
  relPath: rel,
  relPathLower: rel.toLowerCase(),
  name: rel,
});

beforeEach(() => {
  localStorage.clear();
});

describe('Windows:工作区外同一文件只差大小写的两次打开', () => {
  pinNavigatorPlatform('Win32');

  it('最近打开只列一项', () => {
    const root = 'C:\\w';
    recordRecentFile(root, 'C:\\out\\x.md');
    recordRecentFile(root, 'c:\\out\\x.md');
    const files = [file(root, '\\', 'a.md')];
    const { items, recentCount } = orderByRecent(files, recentFilesFor(root), (p) =>
      editorHistoryFile(p, root, new Set()),
    );
    expect(items.filter((f) => f.absPath.toLowerCase() === 'c:\\out\\x.md')).toHaveLength(1);
    expect(recentCount).toBe(1);
  });
});

describe('macOS:工作区外同一文件的 NFC / NFD 两种写法', () => {
  pinNavigatorPlatform('MacIntel');

  it('最近打开只列一项', () => {
    const root = '/w';
    recordRecentFile(root, '/out/e\u0301.md');
    recordRecentFile(root, '/out/\u00e9.md');
    const files = [file(root, '/', 'a.md')];
    const { items, recentCount } = orderByRecent(files, recentFilesFor(root), (p) =>
      editorHistoryFile(p, root, new Set()),
    );
    expect(items.filter((f) => f.absPath.normalize('NFC') === '/out/\u00e9.md')).toHaveLength(1);
    expect(recentCount).toBe(1);
  });
});
