// 资源管理器排序方式(VSCode explorer.sortOrder / FileSorter)。见同目录 README。
import { describe, expect, it } from 'vitest';
import type { FileEntry } from '../../lib/fs/types';
import {
  EXPLORER_SORT_ORDERS,
  normalizeSortOrder,
  sortExplorerEntries,
  type ExplorerSortOrder,
} from '../../panels/Explorer/explorer-sort';
import { compareFileExtensions } from '../../../electron/shared/compare-file-names';
import { prepareTreeEntries } from '../../panels/Explorer/tree-config';
import { EXPLORER_SORT_ORDER } from '../../plugins/settings/core-setting-specs';
import { en } from '../../../electron/shared/i18n-locales/en';
import { zh } from '../../../electron/shared/i18n-locales/zh';
import { ko } from '../../../electron/shared/i18n-locales/ko';

const dir = (name: string, mtime?: number): FileEntry => ({ path: `/w/${name}`, name, isDirectory: true, mtime });
const file = (name: string, mtime?: number): FileEntry => ({ path: `/w/${name}`, name, isDirectory: false, mtime });

// listDir 的 default 顺序:目录在前,名字自然序
const listed: FileEntry[] = [
  dir('lib', 300),
  dir('src', 100),
  file('a.ts', 200),
  file('B.md', 500),
  file('c.json', 400),
  file('file-10.ts', 50),
  file('file-2.ts', 60),
];
const names = (order: ExplorerSortOrder, entries: readonly FileEntry[] = listed) =>
  sortExplorerEntries(entries, order).map((e) => e.name);

describe('sortExplorerEntries', () => {
  it('default:目录在前 + 名字自然序;已是这个顺序 → 原样返回(不复制)', () => {
    expect(names('default')).toEqual(['lib', 'src', 'a.ts', 'B.md', 'c.json', 'file-2.ts', 'file-10.ts']);
    const sorted = sortExplorerEntries(listed, 'default');
    expect(sortExplorerEntries(sorted, 'default')).toBe(sorted);
  });

  // main 与 renderer 默认语言可以不同(系统语言 ko、从 Finder 启动时 main 是 en-US):listDir 的顺序不能直接当 default 用,
  // 否则 CJK 名字的顺序随排序方式 / 启动方式乱跳(VSCode 所有排序都在 renderer 用同一个 collator)
  it('default:listDir 按另一种语言排出的顺序 → 按 renderer 的 collator 重排,与 mixed 同类之间的顺序一致', () => {
    const cjk = ['安装', '中文', '한글', 'abc', 'Äpfel', 'zeta'].map((n) => file(n));
    const enOrder = [...cjk].sort((a, b) => new Intl.Collator('en-US', { numeric: true }).compare(a.name, b.name));
    const zhOrder = [...cjk].sort((a, b) => new Intl.Collator('zh', { numeric: true }).compare(a.name, b.name));
    expect(names('default', enOrder)).toEqual(names('mixed', cjk));
    expect(names('default', zhOrder)).toEqual(names('mixed', cjk));
  });

  it('mixed:目录与文件混排,按名字(大小写混排、数字段按数值)', () => {
    expect(names('mixed')).toEqual(['a.ts', 'B.md', 'c.json', 'file-2.ts', 'file-10.ts', 'lib', 'src']);
  });

  it('filesFirst:文件在前,同类按名字', () => {
    expect(names('filesFirst')).toEqual(['a.ts', 'B.md', 'c.json', 'file-2.ts', 'file-10.ts', 'lib', 'src']);
    expect(names('filesFirst', [file('z.ts'), dir('a')])).toEqual(['z.ts', 'a']);
  });

  it('type:目录在前按名字;文件按扩展名分组,同扩展名按名字', () => {
    expect(names('type')).toEqual(['lib', 'src', 'c.json', 'B.md', 'a.ts', 'file-2.ts', 'file-10.ts']);
  });

  it('modified:目录在前;同类最近修改的在前;同时间按名字;缺修改时间的排最后', () => {
    expect(names('modified')).toEqual(['lib', 'src', 'B.md', 'c.json', 'a.ts', 'file-2.ts', 'file-10.ts']);
    expect(names('modified', [file('x', undefined), file('b', 5), file('a', 5)])).toEqual(['a', 'b', 'x']);
    expect(names('modified', [file('a', 5), file('x', undefined), file('b', 5)])).toEqual(['a', 'b', 'x']);
  });

  it('不改入参', () => {
    const copy = [...listed];
    sortExplorerEntries(listed, 'mixed');
    expect(listed).toEqual(copy);
  });
});

describe('compareFileExtensions(VSCode compareFileExtensionsDefault)', () => {
  it('按扩展名(不分大小写)再按完整名字;点文件算无扩展名;多段取最后一段', () => {
    const sorted = ['b.TS', 'a.ts', 'Makefile', '.gitignore', 'x.tar.gz', 'y.md'].sort(compareFileExtensions);
    expect(sorted).toEqual(['.gitignore', 'Makefile', 'x.tar.gz', 'y.md', 'a.ts', 'b.TS']);
  });

  it('扩展名里的数字段按数值', () => {
    expect(['a.mp10', 'a.mp4'].sort(compareFileExtensions)).toEqual(['a.mp4', 'a.mp10']);
  });
});

describe('prepareTreeEntries:先按显示隐藏文件过滤再排序', () => {
  it('不显示隐藏文件 + mixed', () => {
    const out = prepareTreeEntries([dir('src'), file('.env'), file('a.ts')], false, 'mixed').map((e) => e.name);
    expect(out).toEqual(['a.ts', 'src']);
  });
});

describe('设置项 explorer.sortOrder', () => {
  it('id / 默认 / 取值与 VSCode 一致(去掉 foldersNestsFiles),五个取值都有三语文案', () => {
    expect(EXPLORER_SORT_ORDER.id).toBe('explorer.sortOrder');
    expect(EXPLORER_SORT_ORDER.category).toBe('explorer');
    expect(EXPLORER_SORT_ORDER.type).toBe('select');
    expect(EXPLORER_SORT_ORDER.default).toBe('default');
    expect(EXPLORER_SORT_ORDER.enum!.map((o) => o.value)).toEqual([...EXPLORER_SORT_ORDERS]);
    expect(EXPLORER_SORT_ORDERS).toEqual(['default', 'mixed', 'filesFirst', 'type', 'modified']);
    for (const catalog of [en, zh, ko] as Record<string, string>[]) {
      expect(catalog[EXPLORER_SORT_ORDER.titleKey!]).toBeTruthy();
      expect(catalog[EXPLORER_SORT_ORDER.descriptionKey!]).toBeTruthy();
      for (const o of EXPLORER_SORT_ORDER.enum!) expect(catalog[o.labelKey!]).toBeTruthy();
    }
  });

  it('未知取值 → default', () => {
    expect(normalizeSortOrder('modified')).toBe('modified');
    expect(normalizeSortOrder('foldersNestsFiles')).toBe('default');
    expect(normalizeSortOrder(undefined)).toBe('default');
    expect(normalizeSortOrder(3)).toBe('default');
  });
});
