// @vitest-environment jsdom
// BDD: quick-open-recent / Windows 上工作区内某个不在扫描结果里的文件(被排除的目录 / 扫描尚未完成)曾以 `c:\w\dist\a.js` 打开过、
// 现已关闭(最近记录里还有这一条),同一文件此刻以 `C:\w\dist\a.js` 开着(会话恢复的 tab,接在最近记录之后)。⌘P 空查询应列出这个
// 打开着的文件一项。现状:按身份键去重时先看到已关闭的那种写法(工作区内已关闭、不在扫描结果 → 不合成),同键的打开着的写法被跳过,
// 打开着的文件从列表里消失。macOS 上 NFD / NFC 两种写法同理。
// VSCode 依据:getEditorHistoryPicks 总列出打开着的编辑器;历史按 uriIdentityService.extUri 去重只合并同一资源的多条,不会因此丢掉它。
// (边界审计第 266 轮)(边界审计第 266 轮)
import { beforeEach, describe, expect, it } from 'vitest';
import { editorHistoryFile, orderByRecent, recentFilesFor, recordRecentFile } from '@/plugins/quick-open/recent-files';
import type { QuickOpenFile } from '@/plugins/quick-open/store';
import { pinNavigatorPlatform } from '@/__tests__/_helpers/navigator-platform';

const file = (absPath: string, rel: string): QuickOpenFile => ({
  absPath,
  relPath: rel,
  relPathLower: rel.toLowerCase(),
  name: rel,
});

/** 同 QuickOpenModal:最近记录 + 不在记录里的打开着的 tab。 */
function emptyQueryList(root: string, scanned: readonly QuickOpenFile[], openTabs: readonly string[]) {
  const open = new Set(openTabs);
  const recent = recentFilesFor(root);
  const known = new Set(recent);
  const paths = [...recent, ...openTabs.filter((p) => !known.has(p))];
  return orderByRecent(scanned, paths, (p) => editorHistoryFile(p, root, open));
}

beforeEach(() => {
  localStorage.clear();
});

describe('Windows:已关闭的旧写法与打开着的新写法指向同一个未扫描到的文件', () => {
  pinNavigatorPlatform('Win32');

  it('打开着的文件仍列在最近项里', () => {
    recordRecentFile('C:\\w', 'c:\\w\\dist\\a.js');
    const r = emptyQueryList('C:\\w', [file('C:\\w\\x.md', 'x.md')], ['C:\\w\\dist\\a.js']);
    expect(r.items.map((f) => f.absPath)).toEqual(['C:\\w\\dist\\a.js', 'C:\\w\\x.md']);
    expect(r.recentCount).toBe(1);
  });
});

describe('macOS:已关闭的 NFD 写法与打开着的 NFC 写法指向同一个未扫描到的文件', () => {
  pinNavigatorPlatform('MacIntel');

  it('打开着的文件仍列在最近项里', () => {
    recordRecentFile('/w', '/w/dist/e\u0301.js');
    const r = emptyQueryList('/w', [file('/w/x.md', 'x.md')], ['/w/dist/\u00e9.js']);
    expect(r.items.map((f) => f.absPath)).toEqual(['/w/dist/\u00e9.js', '/w/x.md']);
    expect(r.recentCount).toBe(1);
  });
});
