// BDD: explorer-git-decorations / 快照 → 每行装饰:文件字母、文件夹继承颜色(无字母)、删除 / 忽略不传播、整目录未跟踪 / 忽略
import { describe, expect, it } from 'vitest';
import {
  GIT_KIND_LABEL_KEY,
  GIT_KIND_TEXT_CLASS,
  buildGitDecorationIndex,
  fileGitDecoration,
  gitDecorationOf,
  gitRelPath,
} from '../../panels/Explorer/git-decorations';
import { pinNavigatorPlatform } from '../_helpers/navigator-platform';
import type { GitStatusEntry } from '../../../electron/shared/git-status';
import { en } from '../../../electron/shared/i18n-locales/en';
import { zh } from '../../../electron/shared/i18n-locales/zh';
import { ko } from '../../../electron/shared/i18n-locales/ko';

const idx = (entries: GitStatusEntry[]) => buildGitDecorationIndex(entries);

describe('文件', () => {
  it('按状态给种类与字母;无记录 → null', () => {
    const i = idx([
      ['src/a.ts', 'modified', 'M'],
      ['b.ts', 'untracked', 'U'],
      ['c.log', 'ignored', ''],
    ]);
    expect(gitDecorationOf(i, 'src/a.ts', false)).toEqual({ kind: 'modified', letter: 'M' });
    expect(gitDecorationOf(i, 'b.ts', false)).toEqual({ kind: 'untracked', letter: 'U' });
    expect(gitDecorationOf(i, 'c.log', false)).toEqual({ kind: 'ignored', letter: '' });
    expect(gitDecorationOf(i, 'src/clean.ts', false)).toBeNull();
  });
});

describe('文件夹继承子项颜色(不显示字母)', () => {
  it('各级祖先目录都继承;取优先级最高者:冲突 > 修改 > 新增 > 重命名 > 未跟踪', () => {
    const i = idx([
      ['src/deep/a.ts', 'untracked', 'U'],
      ['src/b.ts', 'modified', 'M'],
      ['lib/x.ts', 'added', 'A'],
      ['lib/y.ts', 'conflict', '!'],
    ]);
    expect(gitDecorationOf(i, 'src', true)).toEqual({ kind: 'modified', letter: '' });
    expect(gitDecorationOf(i, 'src/deep', true)).toEqual({ kind: 'untracked', letter: '' });
    expect(gitDecorationOf(i, 'lib', true)).toEqual({ kind: 'conflict', letter: '' });
    expect(gitDecorationOf(i, 'other', true)).toBeNull();
  });

  it('已删除、已忽略不向上传播(VSCode propagate 同款)', () => {
    const i = idx([
      ['src/gone.ts', 'deleted', 'D'],
      ['src/x.log', 'ignored', ''],
    ]);
    expect(gitDecorationOf(i, 'src', true)).toBeNull();
  });

  // 第 171 轮 B 组:复制(C)单独成类,提示「已复制」(VSCode「Index Copied」),颜色与继承优先级同重命名
  it('复制:提示文案独立于重命名;颜色同重命名;向上传播,高于未跟踪', () => {
    expect(GIT_KIND_LABEL_KEY.copied).toBe('panels.explorer.git.copied');
    expect(GIT_KIND_LABEL_KEY.copied).not.toBe(GIT_KIND_LABEL_KEY.renamed);
    expect(GIT_KIND_TEXT_CLASS.copied).toBe(GIT_KIND_TEXT_CLASS.renamed);
    for (const loc of [en, zh, ko] as Record<string, string>[]) {
      expect(loc['panels.explorer.git.copied']).toBeTruthy();
      expect(loc['panels.explorer.git.copied']).not.toBe(loc['panels.explorer.git.renamed']);
    }
    const i = idx([
      ['src/c.ts', 'copied', 'C'],
      ['src/u.ts', 'untracked', 'U'],
    ]);
    expect(gitDecorationOf(i, 'src/c.ts', false)).toEqual({ kind: 'copied', letter: 'C' });
    expect(gitDecorationOf(i, 'src', true)).toEqual({ kind: 'copied', letter: '' });
  });
});

// 第 299 轮 B 组:目录行自身就是 git 条目(指向目录的未跟踪符号链接、子模块、嵌套仓库根)→ 同文件一样显示字母;
// 仅有子项冒泡时才只着色无字母(VSCode decorationsService.getDecoration:containsChildren → 气泡,否则文字徽标)
describe('目录行自身的条目', () => {
  it('git 当文件列出的目录(指向目录的符号链接 / 子模块)→ 字母照常;忽略项无字母', () => {
    const i = idx([
      ['linkdir', 'untracked', 'U'],
      ['sub', 'modified', 'M'],
      ['out', 'ignored', ''],
    ]);
    expect(gitDecorationOf(i, 'linkdir', true)).toEqual({ kind: 'untracked', letter: 'U' });
    expect(gitDecorationOf(i, 'sub', true)).toEqual({ kind: 'modified', letter: 'M' });
    expect(gitDecorationOf(i, 'out', true)).toEqual({ kind: 'ignored', letter: '' });
  });

  // 第 300 轮 A1:子模块(main 按 .gitmodules 给 submodule / S,覆盖其 git status 记录)→ S + 子模块色 + 「子模块」;不向祖先传播
  //(VSCode collectSubmoduleDecorationData 最后执行,{ badge: 'S', tooltip: 'Submodule', color: submoduleResourceForeground },无 propagate)
  it('子模块:字母 S、子模块色与文案;祖先目录不继承', () => {
    const i = idx([['lib/sub', 'submodule', 'S']]);
    expect(gitDecorationOf(i, 'lib/sub', true)).toEqual({ kind: 'submodule', letter: 'S' });
    expect(gitDecorationOf(i, 'lib', true)).toBeNull();
    expect(GIT_KIND_TEXT_CLASS.submodule).toBe('text-git-submodule');
    expect(GIT_KIND_LABEL_KEY.submodule).toBe('panels.explorer.git.submodule');
    expect(
      [en, zh, ko].map((loc) => (loc as Record<string, string>)['panels.explorer.git.submodule']),
    ).toEqual(['Submodule', '子模块', '서브모듈']);
  });

  it('自身有条目且子项也冒泡 → 无字母(VSCode 气泡)', () => {
    const i = idx([
      ['d', 'modified', 'M'],
      ['d/x.ts', 'added', 'A'],
    ]);
    expect(gitDecorationOf(i, 'd', true)).toEqual({ kind: 'modified', letter: '' });
  });
});

describe('整目录条目(`dir/`)', () => {
  // 第 300 轮 A1:整目录条目(带尾斜杠)命中自身只着色、无字母无文案(VSCode 资源 URI 保留尾斜杠,与文件夹 URI 不匹配;
  // 第 116 轮登记「`?? dir/` 只给目录本身着色」);不带尾斜杠的自身条目(未跟踪符号链接)仍显示字母(见上)
  it('未跟踪目录条目(`-uall` 下即嵌套仓库):目录本身只着色、无字母,不向下展开(其内文件 / 子目录无装饰);祖先继承', () => {
    const i = idx([['a/nested/', 'untracked', 'U']]);
    expect(gitDecorationOf(i, 'a/nested', true)).toEqual({ kind: 'untracked', letter: '' });
    expect(gitDecorationOf(i, 'a/nested/committed.ts', false)).toBeNull();
    expect(gitDecorationOf(i, 'a/nested/sub', true)).toBeNull();
    expect(gitDecorationOf(i, 'a/nested/sub/deep.ts', false)).toBeNull();
    expect(gitDecorationOf(i, 'a', true)).toEqual({ kind: 'untracked', letter: '' });
    expect(gitDecorationOf(i, 'a/nestedness', false)).toBeNull();
  });

  it('未跟踪目录下的文件逐个列出(`-uall`):文件 U,含文件的子目录继承颜色,空子目录(无条目)不着色', () => {
    const i = idx([['fresh/sub/f.ts', 'untracked', 'U']]);
    expect(gitDecorationOf(i, 'fresh/sub/f.ts', false)).toEqual({ kind: 'untracked', letter: 'U' });
    expect(gitDecorationOf(i, 'fresh/sub', true)).toEqual({ kind: 'untracked', letter: '' });
    expect(gitDecorationOf(i, 'fresh', true)).toEqual({ kind: 'untracked', letter: '' });
    expect(gitDecorationOf(i, 'fresh/empty', true)).toBeNull();
  });

  it('忽略目录:目录及其下各项置灰,不向上传播', () => {
    const i = idx([['dist/', 'ignored', '']]);
    expect(gitDecorationOf(i, 'dist', true)).toEqual({ kind: 'ignored', letter: '' });
    expect(gitDecorationOf(i, 'dist/js/out.js', false)).toEqual({ kind: 'ignored', letter: '' });
    expect(gitDecorationOf(i, 'dist/js', true)).toEqual({ kind: 'ignored', letter: '' });
  });

  it("工作区根本身被忽略('')→ 全部置灰", () => {
    const i = idx([['', 'ignored', '']]);
    expect(gitDecorationOf(i, 'x.ts', false)).toEqual({ kind: 'ignored', letter: '' });
    expect(gitDecorationOf(i, 'src', true)).toEqual({ kind: 'ignored', letter: '' });
  });
});

describe('树行路径 → 相对路径', () => {
  describe('Windows', () => {
    pinNavigatorPlatform('Win32');
    it('反斜杠是分隔符,归一到 /', () => {
      expect(gitRelPath('C:\\w', 'C:\\w\\src\\a.ts')).toBe('src/a.ts');
    });
  });

  // 第 299 轮 B 组:POSIX 上反斜杠是文件名里的普通字符(git 输出也原样),不能当分隔符换成 /
  describe.each(['MacIntel', 'Linux x86_64'])('POSIX(%s)', (platform) => {
    pinNavigatorPlatform(platform);
    it('反斜杠原样保留:根下 `a\\b.ts` 不挂 `a/b.ts` 的装饰;未跟踪 `n\\m.ts` 照常 U', () => {
      expect(gitRelPath('/w', '/w/src/a.ts')).toBe('src/a.ts');
      expect(gitRelPath('/w', '/w/a\\b.ts')).toBe('a\\b.ts');
      const i = idx([
        ['a/b.ts', 'modified', 'M'],
        ['n\\m.ts', 'untracked', 'U'],
      ]);
      expect(fileGitDecoration(i, '/w', '/w/a\\b.ts')).toBeNull();
      expect(fileGitDecoration(i, '/w', '/w/a/b.ts')).toEqual({ kind: 'modified', letter: 'M' });
      expect(fileGitDecoration(i, '/w', '/w/n\\m.ts')).toEqual({ kind: 'untracked', letter: 'U' });
    });
  });

  describe('macOS', () => {
    pinNavigatorPlatform('MacIntel');
    it('macOS NFC 归一:磁盘上 NFD 的名字(如韩文)与 git 输出的 NFC 键对得上(文件、文件夹继承、整目录)', () => {
      const nfd = '\u1112\u1161\u11ab'; // 한(NFD:初声 + 中声 + 终声)
      const nfc = nfd.normalize('NFC');
      expect(gitRelPath('/w', `/w/${nfd}/${nfd}.ts`)).toBe(`${nfc}/${nfc}.ts`);
      const i = idx([
        [`${nfc}/${nfc}.ts`, 'modified', 'M'],
        [`new-${nfc}/`, 'ignored', ''],
      ]);
      expect(gitDecorationOf(i, gitRelPath('/w', `/w/${nfd}/${nfd}.ts`), false)).toEqual({
        kind: 'modified',
        letter: 'M',
      });
      expect(gitDecorationOf(i, gitRelPath('/w', `/w/${nfd}`), true)).toEqual({
        kind: 'modified',
        letter: '',
      });
      expect(gitDecorationOf(i, gitRelPath('/w', `/w/new-${nfd}/x.ts`), false)).toEqual({
        kind: 'ignored',
        letter: '',
      });
    });
  });
});

// 磁盘名与 git 记录只差大小写(大小写不敏感卷上改过名、core.ignorecase):VSCode 装饰表按 extUri.ignorePathCasing
// 查(仅 Linux 敏感),这里同口径 —— 不敏感平台索引键与查询键都折叠大小写,敏感平台精确匹配。
describe.each([
  ['MacIntel', true],
  ['Win32', true],
  ['Linux x86_64', false],
] as const)('大小写(%s)', (platform, folds) => {
  pinNavigatorPlatform(platform);
  const entries: GitStatusEntry[] = [
    ['README.md', 'modified', 'M'],
    ['Src/App.ts', 'added', 'A'],
    ['Build/', 'ignored', ''],
  ];

  it(
    folds ? '不敏感:只差大小写的文件 / 文件夹继承 / 整目录照样命中' : '敏感:只差大小写不命中',
    () => {
      const i = idx(entries);
      const hit = (rel: string, dir: boolean) =>
        gitDecorationOf(i, gitRelPath('/w', `/w/${rel}`), dir);
      expect(hit('readme.md', false)).toEqual(folds ? { kind: 'modified', letter: 'M' } : null);
      expect(hit('src', true)).toEqual(folds ? { kind: 'added', letter: '' } : null);
      expect(hit('src/app.ts', false)).toEqual(folds ? { kind: 'added', letter: 'A' } : null);
      expect(hit('build/out.js', false)).toEqual(folds ? { kind: 'ignored', letter: '' } : null);
      // 原样大小写两边都命中
      expect(hit('README.md', false)).toEqual({ kind: 'modified', letter: 'M' });
      expect(hit('Src', true)).toEqual({ kind: 'added', letter: '' });
      expect(fileGitDecoration(i, '/w', '/w/readme.MD')).toEqual(
        folds ? { kind: 'modified', letter: 'M' } : null,
      );
    },
  );

  // 快照带了仓库的 core.ignorecase → 按它,不按平台:macOS 上的大小写敏感卷(core.ignorecase 未设)里,只差大小写的另一个
  // 干净文件此前也跟着标 U
  it('快照带 core.ignorecase → 按它决定是否折叠', () => {
    const exact = buildGitDecorationIndex([['a.txt', 'untracked', 'U']], false);
    expect(gitDecorationOf(exact, 'A.txt', false)).toBeNull();
    expect(gitDecorationOf(exact, 'a.txt', false)).toEqual({ kind: 'untracked', letter: 'U' });
    const folded = buildGitDecorationIndex([['a.txt', 'untracked', 'U']], true);
    expect(gitDecorationOf(folded, 'A.txt', false)).toEqual({ kind: 'untracked', letter: 'U' });
  });
});
