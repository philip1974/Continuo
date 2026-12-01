// 文件名排序比较器(资源管理器 / listDir 输出顺序的单一来源)。
//
// 对齐 VSCode `explorer.sortOrderLexicographicOptions: default` 的 compareFileNamesDefault(src/vs/base/common/comparers.ts):
// `Intl.Collator(undefined, { numeric: true })` —— 数字段按数值比(file-2 < file-10)、大小写混排(同名仅大小写不同时按
// 区域规则次序)、点文件不特殊处理(`.` 是标点,按 collator 自然排在字母前);numeric 让 `foo1` 与 `foo01` 相等时短的在前。
// 末级按 UTF-16 码元兜底,保证全序(canonical 等价的 NFC / NFD 同名等仍有确定次序)。

const collator = new Intl.Collator(undefined, { numeric: true });

export function compareFileNames(a: string, b: string): number {
  const r = collator.compare(a, b);
  if (r !== 0) return r;
  if (a.length !== b.length) return a.length < b.length ? -1 : 1;
  return a === b ? 0 : a < b ? -1 : 1;
}

/*---------------------------------------------------------------------------------------------
 *  Ported from microsoft/vscode src/vs/base/common/comparers.ts(compareFileExtensionsDefault / extractExtension /
 *  compareAndDisambiguateByLength)
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See https://github.com/microsoft/vscode/blob/main/LICENSE.txt
 *--------------------------------------------------------------------------------------------*/
// 资源管理器 explorer.sortOrder: type 的文件比较:先按扩展名(不分大小写、数字段按数值),同扩展名再按完整文件名
// (compareFileNames)。点文件(`.gitignore`)算作无扩展名的名字。与 VSCode 的差异:同名兜底沿用 compareFileNames 的码元全序。

const extensionCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'accent' });
const FILE_NAME_MATCH = /^(.*?)(\.([^.]*))?$/;

/** 文件名的扩展名(最后一个 `.` 之后;点文件 / 无 `.` → 空串)。 */
function extractExtension(name: string): string {
  const match = FILE_NAME_MATCH.exec(name);
  return (match && match[1] && match[1].charAt(0) !== '.' && match[3]) || '';
}

export function compareFileExtensions(a: string, b: string): number {
  const extA = extractExtension(a);
  const extB = extractExtension(b);
  const r = extensionCollator.compare(extA, extB);
  if (r !== 0) return r;
  if (extA.length !== extB.length) return extA.length < extB.length ? -1 : 1;
  return compareFileNames(a, b);
}

/*---------------------------------------------------------------------------------------------
 *  Ported from microsoft/vscode src/vs/base/common/comparers.ts(comparePaths / comparePathComponents)
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See https://github.com/microsoft/vscode/blob/main/LICENSE.txt
 *--------------------------------------------------------------------------------------------*/
/**
 * 搜索结果文件的次序(VSCode search.sortOrder: default → searchCompare.ts comparePaths):`/` 分隔的相对路径逐级比较,同一目录下
 * 文件先于子目录;目录段按小写码元,末段按 compareFileNames。在文件中查找(main 引擎与视图)与搜索编辑器共用。
 */
export function compareSearchPaths(one: string, other: string): number {
  const oneParts = one.split('/');
  const otherParts = other.split('/');
  const lastOne = oneParts.length - 1;
  const lastOther = otherParts.length - 1;
  for (let i = 0; ; i++) {
    const endOne = lastOne === i;
    const endOther = lastOther === i;
    if (endOne && endOther) return compareFileNames(oneParts[i]!, otherParts[i]!);
    if (endOne) return -1;
    if (endOther) return 1;
    const a = oneParts[i]!.toLowerCase();
    const b = otherParts[i]!.toLowerCase();
    if (a !== b) return a < b ? -1 : 1;
  }
}
