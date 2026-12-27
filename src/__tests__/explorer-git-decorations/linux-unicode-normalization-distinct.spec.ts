// @vitest-environment jsdom
// BDD: explorer-git-decorations / Linux 上只差 Unicode 规范化的两个文件(café.md 的 NFC 与 NFD 两种写法)是两个不同文件:
//   git 只报其中 NFC 那个已修改时,另一个干净的 NFD 文件(及其同名 NFD 文件夹)不应跟着显示 M / 着色。
//   VSCode git 扩展按 uri.toString() 精确查装饰表(不做规范化);NFC 归一只为 macOS(core.precomposeunicode、磁盘 NFD)。
//   兄弟修复:f03ee800e(sameNameKey 上级判定只在 macOS 折叠)。(边界审计第 260 轮)
import { describe, expect, it } from 'vitest';
import { buildGitDecorationIndex, fileGitDecoration, gitDecorationOf, gitRelPath } from '../../panels/Explorer/git-decorations';
import { pinNavigatorPlatform } from '../_helpers/navigator-platform';

describe('Linux:只差 Unicode 规范化的两个文件 / 文件夹各自装饰', () => {
  pinNavigatorPlatform('Linux x86_64');
  const nfc = 'caf\u00e9';
  const nfd = 'cafe\u0301';

  it('NFC 文件已修改、NFD 同名文件干净 → 只有 NFC 文件显示 M', () => {
    const index = buildGitDecorationIndex([[`${nfc}.md`, 'modified', 'M']], false);
    expect(fileGitDecoration(index, '/w', `/w/${nfc}.md`)).toEqual({ kind: 'modified', letter: 'M' });
    expect(fileGitDecoration(index, '/w', `/w/${nfd}.md`)).toBeNull();
  });

  it('NFC 文件夹里有改动、NFD 同名文件夹干净 → NFD 文件夹不继承颜色', () => {
    const index = buildGitDecorationIndex([[`${nfc}/a.ts`, 'modified', 'M']], false);
    expect(gitDecorationOf(index, gitRelPath('/w', `/w/${nfc}`), true)).toEqual({ kind: 'modified', letter: '' });
    expect(gitDecorationOf(index, gitRelPath('/w', `/w/${nfd}`), true)).toBeNull();
  });
});
