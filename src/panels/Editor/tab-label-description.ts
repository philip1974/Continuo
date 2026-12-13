// 同名文件 tab 的区分描述(对齐 VSCode 编辑器标签 labelFormat=default,multiEditorTabsControl.shortenTabLabels):basename 重复时,
// 各 tab 的描述 = 父目录相对工作区根的路径(根目录下的文件为空串;工作区外为完整父目录),描述互不相同时经 `shorten` 缩成能互相
// 区分的最短片段(`x/…`、`…/a`、根目录 `./`);描述全相同(同一路径重复)或不重名的 tab 不显示。
//
// `shorten` Ported from microsoft/vscode (MIT, © Microsoft Corporation; see LICENSE-3RD-PARTY.md):
// src/vs/base/common/labels.ts `shorten`。
import { backslashIsSeparator, basename, dirname, isSameOrInsidePath, isWindowsRuntime, stripRootPrefix } from '@/lib/path-cross';

const ellipsis = '…';
const unc = '\\\\';
const urlSchemaRegexp = /^[^:/\\?#]+?:\/\//;
const home = '~';

/**
 * Shortens the paths but keeps them easy to distinguish.
 * Replaces not important parts with ellipsis.
 * Every shorten path matches only one original path and vice versa.
 * (VSCode labels.ts `shorten`;分隔符由调用方给出,对应 VSCode 的 `defaultPathSeparator`。)
 */
export function shorten(paths: readonly string[], defaultPathSeparator: string): string[] {
  const shortenedPaths: string[] = new Array<string>(paths.length);

  // for every path
  let match = false;
  for (let pathIndex = 0; pathIndex < paths.length; pathIndex++) {
    let pathSeparator = defaultPathSeparator;
    const originalPath = paths[pathIndex]!;

    if (originalPath === '') {
      shortenedPaths[pathIndex] = `.${pathSeparator}`;
      continue;
    }

    match = true;

    // trim for now and concatenate unc path (e.g. \\network) or root path (/etc, ~/etc) later
    let prefix = '';
    let trimmedPath = originalPath;
    if (urlSchemaRegexp.test(trimmedPath)) {
      prefix = trimmedPath.slice(0, trimmedPath.indexOf('//') + 2);
      trimmedPath = trimmedPath.slice(trimmedPath.indexOf('//') + 2);
      pathSeparator = '/';
    } else if (trimmedPath.indexOf(unc) === 0) {
      prefix = trimmedPath.slice(0, trimmedPath.indexOf(unc) + unc.length);
      trimmedPath = trimmedPath.slice(trimmedPath.indexOf(unc) + unc.length);
    } else if (trimmedPath.indexOf(pathSeparator) === 0) {
      prefix = trimmedPath.slice(0, trimmedPath.indexOf(pathSeparator) + pathSeparator.length);
      trimmedPath = trimmedPath.slice(trimmedPath.indexOf(pathSeparator) + pathSeparator.length);
    } else if (trimmedPath.indexOf(home) === 0) {
      prefix = trimmedPath.slice(0, trimmedPath.indexOf(home) + home.length);
      trimmedPath = trimmedPath.slice(trimmedPath.indexOf(home) + home.length);
    }

    // pick the first shortest subpath found
    const segments: string[] = trimmedPath.split(pathSeparator);
    for (let subpathLength = 1; match && subpathLength <= segments.length; subpathLength++) {
      for (let start = segments.length - subpathLength; match && start >= 0; start--) {
        match = false;
        let subpath = segments.slice(start, start + subpathLength).join(pathSeparator);

        // that is unique to any other path
        for (let otherPathIndex = 0; !match && otherPathIndex < paths.length; otherPathIndex++) {
          const otherPath = paths[otherPathIndex]!;
          // suffix subpath treated specially as we consider no match 'x' and 'x/...'
          if (otherPathIndex !== pathIndex && otherPath && otherPath.indexOf(subpath) > -1) {
            const isSubpathEnding: boolean = start + subpathLength === segments.length;

            // Adding separator as prefix for subpath, such that 'endsWith(src, trgt)' considers subpath as directory name instead of plain string.
            // prefix is not added when either subpath is root directory or path[otherPathIndex] does not have multiple directories.
            const subpathWithSep: string = start > 0 && otherPath.indexOf(pathSeparator) > -1 ? pathSeparator + subpath : subpath;
            const isOtherPathEnding: boolean = otherPath.endsWith(subpathWithSep);

            match = !isSubpathEnding || isOtherPathEnding;
          }
        }

        // found unique subpath
        if (!match) {
          let result = '';

          // preserve disk drive or root prefix
          if (segments[0]!.endsWith(':') || prefix !== '') {
            if (start === 1) {
              // extend subpath to include disk drive prefix
              start = 0;
              subpathLength++;
              subpath = segments[0] + pathSeparator + subpath;
            }

            if (start > 0) {
              result = segments[0] + pathSeparator;
            }

            result = prefix + result;
          }

          // add ellipsis at the beginning if needed
          if (start > 0) {
            result = result + ellipsis + pathSeparator;
          }

          result = result + subpath;

          // add ellipsis at the end if needed
          if (start + subpathLength < segments.length) {
            // If the last segment is empty, preserve the trailing slash.
            if (start + subpathLength === segments.length - 1 && segments[segments.length - 1] === '') {
              result = result + pathSeparator;
            } else {
              result = result + pathSeparator + ellipsis;
            }
          }

          shortenedPaths[pathIndex] = result;
        }
      }
    }

    if (match) {
      shortenedPaths[pathIndex] = originalPath; // use original path if no unique subpaths found
    }
  }

  return shortenedPaths;
}

/**
 * VSCode 文件编辑器的 MEDIUM 描述(AbstractResourceEditorInput:`getUriLabel(dirname(resource), { relative: true })`):
 * 父目录在工作区根内 → 相对根的路径(根本身为空串);否则完整父目录(VSCode 还会把主目录写成 `~`,此处不做)。
 */
function mediumDescription(filePath: string, root: string | null): string {
  const dir = dirname(filePath);
  return root !== null && isSameOrInsidePath(root, dir) ? stripRootPrefix(root, dir) : dir;
}

/** 与 `filePaths` 一一对应:需要区分的 tab 给出描述,其余为 null。root:当前工作区根(无则 null)。 */
export function tabLabelDescriptions(filePaths: readonly string[], root: string | null): (string | null)[] {
  const byName = new Map<string, number[]>();
  filePaths.forEach((p, i) => {
    const name = basename(p);
    const group = byName.get(name);
    if (group) group.push(i);
    else byName.set(name, [i]);
  });
  const out: (string | null)[] = filePaths.map(() => null);
  for (const group of byName.values()) {
    if (group.length < 2) continue;
    const descOf = new Map<number, string>(group.map((i) => [i, mediumDescription(filePaths[i]!, root)]));
    // 描述去重后再缩短(同 VSCode mapDescriptionToDuplicates);全相同 → 不显示
    const unique = [...new Set(descOf.values())];
    if (unique.length < 2) continue;
    const first = filePaths[group[0]!]!;
    const sep = isWindowsRuntime() || (backslashIsSeparator(first) && first.includes('\\')) ? '\\' : '/';
    const shortened = new Map(shorten(unique, sep).map((s, k) => [unique[k]!, s]));
    for (const i of group) out[i] = shortened.get(descOf.get(i)!)!;
  }
  return out;
}
