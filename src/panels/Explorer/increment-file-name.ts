/*---------------------------------------------------------------------------------------------
 *  Ported from microsoft/vscode src/vs/workbench/contrib/files/browser/fileActions.ts
 *  (incrementFileName,`explorer.incrementalNaming` 默认 'simple' 分支)
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See https://github.com/microsoft/vscode/blob/main/LICENSE.txt
 *--------------------------------------------------------------------------------------------*/

// 复制 / 粘贴遇同名时的下一个候选名(VSCode findValidPasteFileTarget 反复调用它直到不重名):
// `x.ts` → `x copy.ts` → `x copy 2.ts`;已是 `x copy.ts` / `x copy 5.ts` 的递增编号,不再叠 ` copy`;
// 文件夹不拆扩展名(`pkg.v1` → `pkg.v1 copy`)。

/** VSCode Constants.MAX_SAFE_SMALL_INTEGER(1 << 30)。 */
const MAX_SAFE_SMALL_INTEGER = 1 << 30;

/** basename 的扩展名(同 VSCode path.extname:开头的点不算扩展名,`.env` → '')。 */
function extname(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 && name !== '..' ? name.slice(dot) : '';
}

export function incrementFileName(name: string, isFolder: boolean): string {
  let namePrefix = name;
  let extSuffix = '';
  if (!isFolder) {
    extSuffix = extname(name);
    namePrefix = name.slice(0, name.length - extSuffix.length);
  }

  // name copy 5(.txt) => name copy 6(.txt)
  // name copy(.txt) => name copy 2(.txt)
  const suffixRegex = /^(.+ copy)( \d+)?$/;
  if (suffixRegex.test(namePrefix)) {
    return (
      namePrefix.replace(suffixRegex, (_match, g1: string, g2?: string) => {
        const number = g2 ? parseInt(g2) : 1;
        return number === 0 ? `${g1}` : number < MAX_SAFE_SMALL_INTEGER ? `${g1} ${number + 1}` : `${g1}${g2} copy`;
      }) + extSuffix
    );
  }

  // name(.txt) => name copy(.txt)
  return `${namePrefix} copy${extSuffix}`;
}
