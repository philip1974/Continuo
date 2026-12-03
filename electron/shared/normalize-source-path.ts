/**
 * 调试断点 source 的记录拼写:按平台 normalize(折叠 `..` / `.` / 重复分隔符;Windows 还把 `/` 统一成 `\`)。
 * main(DebugService:用户断点去重、发给 adapter、推给 renderer)与 renderer(gutter 判断点击是否真的新增用户断点)
 * 共用这一份,两边口径一致;renderer 沙箱里没有 node:path,故移植而不是直接 import。
 *
 * Ported from nodejs/node lib/path.js (v24.19.0: normalizeString / posix.normalize / win32.normalize; MIT,
 * © Joyent, Inc. and other Node contributors; see LICENSE-3RD-PARTY.md),逐行对应,
 * 由单测与 node:path 的 posix / win32 normalize 做随机输入对照。
 */

const SLASH = 0x2f; // /
const BACKSLASH = 0x5c; // \
const DOT = 0x2e; // .
const COLON = 0x3a; // :

const WINDOWS_RESERVED_NAMES: readonly string[] = [
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
  'COM\xb9', 'COM\xb2', 'COM\xb3',
  'LPT\xb9', 'LPT\xb2', 'LPT\xb3',
];

function isPathSeparator(code: number): boolean {
  return code === SLASH || code === BACKSLASH;
}

function isPosixPathSeparator(code: number): boolean {
  return code === SLASH;
}

function isWindowsReservedName(path: string, colonIndex: number): boolean {
  return WINDOWS_RESERVED_NAMES.includes(path.slice(0, colonIndex).toUpperCase());
}

function isWindowsDeviceRoot(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
}

/** 解析路径里的 `.` / `..` 段。 */
function normalizeString(
  path: string,
  allowAboveRoot: boolean,
  separator: string,
  isSeparator: (code: number) => boolean,
): string {
  let res = '';
  let lastSegmentLength = 0;
  let lastSlash = -1;
  let dots = 0;
  let code = 0;
  for (let i = 0; i <= path.length; ++i) {
    if (i < path.length) code = path.charCodeAt(i);
    else if (isSeparator(code)) break;
    else code = SLASH;

    if (isSeparator(code)) {
      if (lastSlash === i - 1 || dots === 1) {
        // NOOP
      } else if (dots === 2) {
        if (
          res.length < 2 ||
          lastSegmentLength !== 2 ||
          res.charCodeAt(res.length - 1) !== DOT ||
          res.charCodeAt(res.length - 2) !== DOT
        ) {
          if (res.length > 2) {
            const lastSlashIndex = res.length - lastSegmentLength - 1;
            if (lastSlashIndex === -1) {
              res = '';
              lastSegmentLength = 0;
            } else {
              res = res.slice(0, lastSlashIndex);
              lastSegmentLength = res.length - 1 - res.lastIndexOf(separator);
            }
            lastSlash = i;
            dots = 0;
            continue;
          } else if (res.length !== 0) {
            res = '';
            lastSegmentLength = 0;
            lastSlash = i;
            dots = 0;
            continue;
          }
        }
        if (allowAboveRoot) {
          res += res.length > 0 ? `${separator}..` : '..';
          lastSegmentLength = 2;
        }
      } else {
        if (res.length > 0) res += `${separator}${path.slice(lastSlash + 1, i)}`;
        else res = path.slice(lastSlash + 1, i);
        lastSegmentLength = i - lastSlash - 1;
      }
      lastSlash = i;
      dots = 0;
    } else if (code === DOT && dots !== -1) {
      ++dots;
    } else {
      dots = -1;
    }
  }
  return res;
}

function posixNormalize(path: string): string {
  if (path.length === 0) return '.';
  const isAbsolute = path.charCodeAt(0) === SLASH;
  const trailingSeparator = path.charCodeAt(path.length - 1) === SLASH;
  let out = normalizeString(path, !isAbsolute, '/', isPosixPathSeparator);
  if (out.length === 0) {
    if (isAbsolute) return '/';
    return trailingSeparator ? './' : '.';
  }
  if (trailingSeparator) out += '/';
  return isAbsolute ? `/${out}` : out;
}

function win32Normalize(path: string): string {
  const len = path.length;
  if (len === 0) return '.';
  let rootEnd = 0;
  let device: string | undefined;
  let isAbsolute = false;
  const code = path.charCodeAt(0);

  if (len === 1) return isPosixPathSeparator(code) ? '\\' : path;
  if (isPathSeparator(code)) {
    // 可能是 UNC 根
    isAbsolute = true;
    if (isPathSeparator(path.charCodeAt(1))) {
      let j = 2;
      let last = j;
      while (j < len && !isPathSeparator(path.charCodeAt(j))) j++;
      if (j < len && j !== last) {
        const firstPart = path.slice(last, j);
        last = j;
        while (j < len && isPathSeparator(path.charCodeAt(j))) j++;
        if (j < len && j !== last) {
          last = j;
          while (j < len && !isPathSeparator(path.charCodeAt(j))) j++;
          if (j === len || j !== last) {
            if (firstPart === '.' || firstPart === '?') {
              // 设备根(如 \\.\PHYSICALDRIVE0)
              device = `\\\\${firstPart}`;
              rootEnd = 4;
              const colonIndex = path.indexOf(':');
              // \\?\COM1: 之类保留设备名
              const possibleDevice = path.slice(4, colonIndex + 1);
              if (isWindowsReservedName(possibleDevice, possibleDevice.length - 1)) {
                device = `\\\\?\\${possibleDevice}`;
                rootEnd = 4 + possibleDevice.length;
              }
            } else if (j === len) {
              // 只有 UNC 根
              return `\\\\${firstPart}\\${path.slice(last)}\\`;
            } else {
              device = `\\\\${firstPart}\\${path.slice(last, j)}`;
              rootEnd = j;
            }
          }
        }
      }
    } else {
      rootEnd = 1;
    }
  } else {
    const colonIndex = path.indexOf(':');
    if (colonIndex > 0) {
      if (isWindowsDeviceRoot(code) && colonIndex === 1) {
        device = path.slice(0, 2);
        rootEnd = 2;
        if (len > 2 && isPathSeparator(path.charCodeAt(2))) {
          isAbsolute = true;
          rootEnd = 3;
        }
      } else if (isWindowsReservedName(path, colonIndex)) {
        device = path.slice(0, colonIndex + 1);
        rootEnd = colonIndex + 1;
      }
    }
  }

  let tail = rootEnd < len ? normalizeString(path.slice(rootEnd), !isAbsolute, '\\', isPathSeparator) : '';
  if (tail.length === 0 && !isAbsolute) tail = '.';
  if (tail.length > 0 && isPathSeparator(path.charCodeAt(len - 1))) tail += '\\';
  if (!isAbsolute && device === undefined && path.includes(':')) {
    // 相对路径不能被 normalize 成 Windows 会当作绝对路径的形式(CVE-2024-36139)
    if (tail.length >= 2 && isWindowsDeviceRoot(tail.charCodeAt(0)) && tail.charCodeAt(1) === COLON) {
      return `.\\${tail}`;
    }
    let index = path.indexOf(':');
    do {
      if (index === len - 1 || isPathSeparator(path.charCodeAt(index + 1))) return `.\\${tail}`;
    } while ((index = path.indexOf(':', index + 1)) !== -1);
  }
  const colonIndex = path.indexOf(':');
  if (isWindowsReservedName(path, colonIndex)) return `.\\${device ?? ''}${tail}`;
  if (device === undefined) return isAbsolute ? `\\${tail}` : tail;
  return isAbsolute ? `${device}\\${tail}` : `${device}${tail}`;
}

/** windows:按 Windows 规则(main 传 `platform() === 'win32'`,renderer 传 isWindowsRuntime())。 */
export function normalizeSourcePath(file: string, windows: boolean): string {
  return windows ? win32Normalize(file) : posixNormalize(file);
}
