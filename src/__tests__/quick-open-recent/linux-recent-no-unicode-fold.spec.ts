// @vitest-environment jsdom
// BDD: quick-open-recent / Linux 上最近项不按 NFC 兜底匹配到另一个文件:`café.md`(NFC)与 `café.md`(NFD)在 ext4 上是两个文件,
// 最近只打开过 NFC 那个(它已不在扫描结果里,如已被删除 / 被排除)时,⌘P 空查询不应把从未打开过的 NFD 文件当成「最近打开」置顶
//(VSCode extUri 在非 macOS 不做 Unicode 规范化;NFC 兜底只该在 macOS —— APFS / HFS+ 才把两种写法视为同一文件)。(边界审计第 263 轮)
import { describe, expect, it } from 'vitest';
import { orderByRecent } from '@/plugins/quick-open/recent-files';
import { pinNavigatorPlatform } from '@/__tests__/_helpers/navigator-platform';

const NFC = '/w/caf\u00e9.md';
const NFD = '/w/cafe\u0301.md';

describe('Linux:最近项与扫描结果按原样路径匹配', () => {
  pinNavigatorPlatform('Linux x86_64');

  it('最近项是 NFC 路径、扫描里只有同名 NFD 文件 → 没有最近项,NFD 文件不被置顶', () => {
    const files = [{ absPath: '/w/a.md' }, { absPath: NFD }];
    const { items, recentCount } = orderByRecent(files, [NFC]);
    expect(recentCount).toBe(0);
    expect(items.map((f) => f.absPath)).toEqual(['/w/a.md', NFD]);
  });
});

describe('Windows:NTFS 区分规范化形式,同样不按 NFC 兜底', () => {
  pinNavigatorPlatform('Win32');

  it('最近项是 NFC 路径、扫描里只有同名 NFD 文件 → 没有最近项', () => {
    const files = [{ absPath: 'C:\\w\\a.md' }, { absPath: 'C:\\w\\cafe\u0301.md' }];
    const { recentCount } = orderByRecent(files, ['C:\\w\\caf\u00e9.md']);
    expect(recentCount).toBe(0);
  });
});
